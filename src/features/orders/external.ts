// "Nhập đơn ngoài": orders closed on Facebook, Zalo, TikTok or at the shop.
//
//  - extract*: the AI reads a pasted message or a photo of an order and
//    proposes values. Nothing is written; the person checks and saves.
//    Customer data only goes to Workers AI (Cloudflare-hosted, zero data
//    retention), never to the free Gemini/Groq tiers used for product text.
//  - saveExternalOrders: writes the order into the normal orders/order_items
//    tables (so the dashboard and the monthly sheet include it), takes stock
//    out through the inventory ledger (operation 'external', one line per
//    product), and keeps the original file/text as evidence in the private
//    FILES bucket. The 5-minute cron copies evidence to Drive Don_hang/Bang_chung.
import { env } from 'cloudflare:workers';
import { getConfig } from '../../config';
import { generatePublicId, publicIdToken } from '../ids/publicId';
import { purgeCacheTags } from '../cache/purge';
import { CACHE_TAG } from '../cache/tags';
import { loadMediaConfig } from '../integrations/nt-media';
import { checkScope } from '../integrations/nt-media-core.mjs';
import { toMajorUnits, toMinorUnits } from '../../money';
import {
  CHANNEL_LABELS, ORDER_SCHEMA, ORDER_SYSTEM, createdAtFor, orderPrompt, orderTotal, parseAiOrder, safeName,
  type CatalogEntry, type OrderDraft, type SaveOrder,
} from './external-core';

export class ExternalOrderError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

const TEXT_MODELS = ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/meta/llama-4-scout-17b-16e-instruct'] as const;
const VISION_MODELS = ['@cf/meta/llama-4-scout-17b-16e-instruct'] as const;
export const MAX_EVIDENCE_BYTES = 10 * 1024 * 1024;
const MAX_TEXT = 6000;

/** Active SKUs with name, web price (đồng) and stock, for matching and the review form. */
export async function loadCatalog(): Promise<CatalogEntry[]> {
  const currency = getConfig().currency;
  const { results } = await env.DB.prepare(
    `SELECT u.sku, u.name, u.available, u.item_id, COALESCE(v.price_cents, p.price_cents) AS price_cents
       FROM nt_stock_units u
       JOIN nt_skus s ON s.item_id = u.item_id
       JOIN products p ON p.public_id = s.product_id
       LEFT JOIN product_variants v ON v.public_id = u.item_id
      ORDER BY u.sku LIMIT 2000`,
  ).all<{ sku: string; name: string; available: number; item_id: string; price_cents: number | null }>();
  return (results ?? []).map((r) => ({ sku: r.sku, name: r.name, available: r.available, item_id: r.item_id, price: Math.round(toMajorUnits(r.price_cents ?? 0, currency)) }));
}

type AiRun = { run(model: string, input: unknown): Promise<unknown> };

function answerJson(out: unknown): unknown {
  const r = (out as { response?: unknown })?.response ?? out;
  if (r && typeof r === 'object') return r;
  const s = String(r ?? '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  const i = s.indexOf('{'), j = s.lastIndexOf('}');
  if (i < 0 || j <= i) throw new SyntaxError('no json');
  return JSON.parse(s.slice(i, j + 1));
}

async function runModels(models: readonly string[], messages: unknown[], check: (d: unknown) => OrderDraft | null): Promise<{ provider: string; draft: OrderDraft }> {
  const ai = env.AI as unknown as AiRun | undefined;
  if (!ai) throw new ExternalOrderError(503, 'AI đọc đơn chưa được bật trên máy chủ. Nhập tay hoặc dùng file Excel.');
  const tried: string[] = [];
  for (const model of models) {
    for (const structured of [true, false]) {
      try {
        const out = await ai.run(model, {
          messages,
          ...(structured ? { response_format: { type: 'json_schema', json_schema: ORDER_SCHEMA } } : {}),
          temperature: 0.1,
          max_tokens: 2000,
        });
        const draft = check(answerJson(out));
        if (draft) return { provider: 'workers-ai:' + model.split('/').pop(), draft };
        tried.push(model + (structured ? ':schema' : '') + '=bad_shape');
      } catch (err) {
        tried.push(model + (structured ? ':schema' : '') + '=' + (err instanceof SyntaxError ? 'bad_json' : 'error'));
      }
    }
  }
  // Log only which tries failed: never the customer's text.
  console.error(JSON.stringify({ event: 'nt_external_order_ai_failed', tried }));
  throw new ExternalOrderError(503, 'AI chưa đọc được đơn này. Thử lại, hoặc gõ tay các ô bên dưới.');
}

export async function extractFromText(text: string): Promise<{ provider: string; draft: OrderDraft }> {
  const t = text.trim();
  if (!t) throw new ExternalOrderError(400, 'Hãy dán nội dung tin nhắn trước.');
  if (t.length > MAX_TEXT) throw new ExternalOrderError(400, 'Tin nhắn quá dài (tối đa 6.000 ký tự). Dán từng đơn một.');
  const catalog = await loadCatalog();
  return runModels(TEXT_MODELS, [
    { role: 'system', content: ORDER_SYSTEM },
    { role: 'user', content: orderPrompt(t, catalog) },
  ], (d) => parseAiOrder(d, t, catalog));
}

export async function extractFromImage(mime: string, base64: string): Promise<{ provider: string; draft: OrderDraft }> {
  if (!/^image\/(jpeg|png|webp)$/.test(mime)) throw new ExternalOrderError(415, 'Chỉ nhận ảnh JPG, PNG hoặc WebP.');
  if (!base64 || base64.length > 4_000_000) throw new ExternalOrderError(413, 'Ảnh quá lớn.');
  const catalog = await loadCatalog();
  return runModels(VISION_MODELS, [
    { role: 'system', content: ORDER_SYSTEM },
    { role: 'user', content: [
      { type: 'text', text: orderPrompt(null, catalog) },
      { type: 'image_url', image_url: { url: `data:${mime};base64,${base64}` } },
    ] },
  ], (d) => parseAiOrder(d, null, catalog));
}

export interface Evidence { bytes: ArrayBuffer; name: string; mime: string; kind: 'text' | 'image' | 'sheet' | 'manual' }

export interface SaveResult { index: number; ok: boolean; ref?: string; url?: string; error?: string; duplicate?: string }

const minor = (dong: number) => toMinorUnits(dong, getConfig().currency);

/**
 * Save reviewed orders. Each order is one D1 batch (order + lines + stock
 * ledger + source row), so a failure leaves nothing half-written. The evidence
 * file is stored once for the batch and shared by its orders.
 */
export async function saveExternalOrders(orders: SaveOrder[], evidence: Evidence | null, createdBy: string, aiProvider: string | null, now = Date.now()): Promise<SaveResult[]> {
  const batchId = crypto.randomUUID();
  let evidenceKey: string | null = null;
  if (evidence && evidence.bytes.byteLength) {
    if (evidence.bytes.byteLength > MAX_EVIDENCE_BYTES) throw new ExternalOrderError(413, 'File bằng chứng quá lớn (tối đa 10 MB).');
    evidenceKey = `order-evidence/${new Date(now + 7 * 3_600_000).toISOString().slice(0, 7)}/${batchId}/${safeName(evidence.name)}`;
    await env.FILES.put(evidenceKey, evidence.bytes, { httpMetadata: { contentType: evidence.mime || 'application/octet-stream' } });
  }
  const currency = getConfig().currency;
  const results: SaveResult[] = [];
  for (const [index, o] of orders.entries()) {
    try {
      // Fresh stock for every order: the one before may have taken the same SKU.
      const catalog = await loadCatalog();
      results.push({ index, ...(await saveOne(o, catalog, currency, { batchId, evidenceKey, evidence, createdBy, aiProvider, now })) });
    } catch (err) {
      const msg = err instanceof ExternalOrderError ? err.message : 'Không lưu được đơn này. Thử lại.';
      if (!(err instanceof ExternalOrderError)) console.error(JSON.stringify({ event: 'nt_external_order_save_failed', message: err instanceof Error ? err.message.slice(0, 120) : 'error' }));
      results.push({ index, ok: false, error: msg, ...(err instanceof DuplicateError ? { duplicate: err.ref } : {}) });
    }
  }
  if (evidenceKey && !results.some((r) => r.ok)) await env.FILES.delete(evidenceKey).catch(() => {});
  return results;
}

class DuplicateError extends ExternalOrderError {
  constructor(readonly ref: string) { super(409, `Có vẻ trùng đơn #${ref} (cùng SĐT, cùng tổng tiền, trong 7 ngày). Kiểm tra lại, nếu đúng là đơn khác thì tích "Vẫn lưu".`); }
}

async function saveOne(o: SaveOrder, catalog: CatalogEntry[], currency: string, ctx: { batchId: string; evidenceKey: string | null; evidence: Evidence | null; createdBy: string; aiProvider: string | null; now: number }): Promise<Omit<SaveResult, 'index'>> {
  const total = orderTotal(o);
  if (o.phone && !o.allow_duplicate) {
    const dup = await env.DB.prepare(
      `SELECT public_id FROM orders WHERE json_extract(ship_address,'$.phone') = ? AND amount_total_cents = ?
         AND created_at >= datetime(?, '-7 days') AND status <> 'canceled' LIMIT 1`,
    ).bind(o.phone, minor(total), createdAtFor(o.date, ctx.now)).first<{ public_id: string }>();
    if (dup) throw new DuplicateError(publicIdToken(dup.public_id, 'order') ?? dup.public_id);
  }
  if (o.ref) {
    const dupRef = await env.DB.prepare(
      `SELECT o.public_id FROM nt_external_orders x JOIN orders o ON o.id = x.order_id WHERE x.channel = ? AND json_extract(o.ship_address,'$.source_ref') = ? LIMIT 1`,
    ).bind(o.channel, o.ref).first<{ public_id: string }>();
    if (dupRef && !o.allow_duplicate) throw new DuplicateError(publicIdToken(dupRef.public_id, 'order') ?? dupRef.public_id);
  }

  const publicId = generatePublicId('order');
  const token = publicIdToken(publicId, 'order') ?? publicId;
  const session = 'external:' + crypto.randomUUID();
  const created = createdAtFor(o.date, ctx.now);
  const address = JSON.stringify({
    name: o.name || null, phone: o.phone || null, line1: o.address || null, line2: null, city: null, state: null, postal: null, country: 'VN',
    channel: o.channel, source_ref: o.ref || null,
  });
  const stmts: D1PreparedStatement[] = [
    env.DB.prepare(
      `INSERT INTO orders (provider_session_id, public_id, email, amount_total_cents, shipping_cents, delivery_method, currency, ship_address,
                           status, payment_method, settlement_token, fulfillment_status, fulfilled_at, created_at)
       VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, 'external', ?, ?, ?, ?)`,
    ).bind(session, publicId, minor(total), minor(o.shipping), o.channel === 'offline' ? 'pickup' : 'shipping', currency, address,
      o.paid ? 'paid' : 'pending', crypto.randomUUID(), o.channel === 'offline' ? 'fulfilled' : 'unfulfilled', o.channel === 'offline' ? created : null, created),
  ];
  const purge = new Set<string>();
  // Same SKU on two lines: check stock against the sum.
  const need = new Map<string, number>();
  for (const l of o.lines) if (l.sku && !l.skip_stock) need.set(l.sku.toUpperCase(), (need.get(l.sku.toUpperCase()) ?? 0) + l.qty);
  const running = new Map<string, number>();
  for (const [n, l] of o.lines.entries()) {
    const hit = l.sku ? catalog.find((e) => e.sku.toUpperCase() === l.sku.toUpperCase()) : null;
    if (l.sku && !hit) throw new ExternalOrderError(400, `Mã "${l.sku}" không có trong kho. Chọn lại mã hoặc để trống mã.`);
    const ids = hit ? await env.DB.prepare(
      `SELECT p.id AS product_id, v.id AS variant_id, p.public_id AS product_public_id
         FROM nt_skus s LEFT JOIN product_variants v ON v.public_id = s.item_id AND s.kind = 'variant'
         JOIN products p ON p.public_id = s.product_id WHERE s.item_id = ?`,
    ).bind(hit.item_id).first<{ product_id: number; variant_id: number | null; product_public_id: string }>() : null;
    const itemId = generatePublicId('orderItem');
    stmts.push(env.DB.prepare('INSERT INTO order_item_ids (public_id, order_public_id) VALUES (?, ?)').bind(itemId, publicId));
    stmts.push(env.DB.prepare(
      `INSERT INTO order_items (order_id, product_id, variant_id, name, price_cents, quantity, public_id)
       SELECT id, ?, ?, ?, ?, ?, ? FROM orders WHERE provider_session_id = ?`,
    ).bind(ids?.product_id ?? null, ids?.variant_id ?? null, (hit?.name ?? l.text).slice(0, 200), minor(l.price), l.qty, itemId, session));
    if (hit && !l.skip_stock) {
      const before = running.get(hit.sku) ?? hit.available;
      const totalNeed = need.get(hit.sku.toUpperCase()) ?? l.qty;
      if (hit.available < totalNeed) throw new ExternalOrderError(409, `Kho chỉ còn ${hit.available} ${hit.sku}, đơn cần ${totalNeed}. Sửa số lượng hoặc tích "Không trừ kho" cho dòng này.`);
      running.set(hit.sku, before - l.qty);
      stmts.push(env.DB.prepare(
        `INSERT INTO nt_stock_commands(command_id,item_id,operation,qty,channel,reference,note,price_vnd,before_qty,after_qty)
         VALUES(?,?,'external',?,?,?,?,?,?,?)`,
      ).bind(crypto.randomUUID(), hit.item_id, l.qty, o.channel, `${token}-${n + 1}`, `Đơn ngoài #${token} (${CHANNEL_LABELS[o.channel]})`, l.price, before, before - l.qty));
      if (ids) purge.add(ids.product_public_id);
    }
  }
  stmts.push(env.DB.prepare(
    `INSERT INTO nt_external_orders (order_id, channel, source_kind, batch_id, evidence_key, evidence_name, evidence_mime, ai_provider, note, created_by)
     SELECT id, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM orders WHERE provider_session_id = ?`,
  ).bind(o.channel, ctx.evidence?.kind ?? 'manual', ctx.batchId, ctx.evidenceKey, ctx.evidence ? ctx.evidence.name.slice(0, 120) : null,
    ctx.evidence?.mime ?? null, ctx.aiProvider, o.note, ctx.createdBy.slice(0, 80), session));
  try {
    await env.DB.batch(stmts);
  } catch (err) {
    const m = err instanceof Error ? err.message : '';
    if (/stock_changed|after_qty|CHECK/i.test(m)) throw new ExternalOrderError(409, 'Tồn kho vừa thay đổi trong lúc lưu. Tải lại trang rồi lưu lại.');
    if (/inactive_item/.test(m)) throw new ExternalOrderError(409, 'Có sản phẩm đang ẩn/ngừng bán. Tích "Không trừ kho" cho dòng đó hoặc mở bán lại.');
    throw err;
  }
  if (purge.size) {
    try { await purgeCacheTags([CACHE_TAG.catalog, ...[...purge].map((p) => CACHE_TAG.product(p))]); }
    catch { console.warn('External order cache purge failed after commit'); }
  }
  return { ok: true, ref: token, url: `/admin/orders/${publicId}` };
}

export type ExternalAction = 'paid' | 'done' | 'cancel' | 'returned' | 'broken';
export const EXTERNAL_ACTIONS: readonly ExternalAction[] = ['paid', 'done', 'cancel', 'returned', 'broken'];

/**
 * What the owner records on an order entered outside the web:
 *  - paid:     cash on delivery collected (payment is matched by hand)
 *  - done:     delivered, finished
 *  - cancel:   customer cancelled before delivery → stock back, out of revenue
 *  - returned: customer sent it back → stock back, out of revenue
 *  - broken:   broke in transit → out of revenue, stock NOT back (it is gone);
 *              counted later for the breakage report.
 */
export async function updateExternalOrder(publicId: string, action: ExternalAction): Promise<void> {
  const o = await env.DB.prepare(
    `SELECT o.id, o.status, o.public_id, o.amount_total_cents FROM orders o JOIN nt_external_orders x ON x.order_id = o.id WHERE o.public_id = ?`,
  ).bind(publicId).first<{ id: number; status: string; public_id: string; amount_total_cents: number }>();
  if (!o) throw new ExternalOrderError(404, 'Không tìm thấy đơn ngoài này.');
  if (o.status === 'canceled') throw new ExternalOrderError(409, 'Đơn đã huỷ.');
  const outcome = env.DB.prepare("UPDATE nt_external_orders SET outcome = ?, outcome_at = datetime('now') WHERE order_id = ?");
  if (action === 'paid') {
    await env.DB.prepare("UPDATE orders SET status = 'paid' WHERE id = ? AND status = 'pending'").bind(o.id).run();
    return;
  }
  if (action === 'done') {
    await env.DB.batch([
      env.DB.prepare("UPDATE orders SET fulfillment_status = 'fulfilled', fulfilled_at = COALESCE(fulfilled_at, datetime('now')) WHERE id = ?").bind(o.id),
      outcome.bind('done', o.id),
    ]);
    return;
  }
  const token = publicIdToken(o.public_id, 'order') ?? o.public_id;
  const label = action === 'returned' ? 'Khách trả hàng' : action === 'broken' ? 'Hỏng/vỡ khi giao' : 'Huỷ đơn ngoài';
  const stmts: D1PreparedStatement[] = [];
  let tags: string[] = [];
  if (action !== 'broken') {
    // Put the stock back through the ledger, once per line.
    const { results } = await env.DB.prepare(
      `SELECT c.item_id, c.qty, c.channel, c.reference, u.available, s.product_id
         FROM nt_stock_commands c JOIN nt_stock_units u ON u.item_id = c.item_id JOIN nt_skus s ON s.item_id = c.item_id
        WHERE c.operation = 'external' AND c.reference LIKE ? AND NOT EXISTS (
          SELECT 1 FROM nt_stock_commands k WHERE k.operation = 'cancel' AND k.channel = c.channel AND k.reference = c.reference)`,
    ).bind(token + '-%').all<{ item_id: string; qty: number; channel: string; reference: string; available: number; product_id: string }>();
    const avail = new Map<string, number>();
    for (const c of results ?? []) {
      const before = avail.get(c.item_id) ?? c.available;
      avail.set(c.item_id, before + c.qty);
      stmts.push(env.DB.prepare(
        `INSERT INTO nt_stock_commands(command_id,item_id,operation,qty,channel,reference,note,before_qty,after_qty) VALUES(?,?,'cancel',?,?,?,?,?,?)`,
      ).bind(crypto.randomUUID(), c.item_id, c.qty, c.channel, c.reference, `${label} #${token}`, before, before + c.qty));
    }
    tags = [...new Set((results ?? []).map((c) => c.product_id))];
  }
  stmts.push(env.DB.prepare(
    "UPDATE orders SET status = 'canceled', external_refunded_cents = amount_total_cents - provider_refunded_cents WHERE id = ? AND status <> 'canceled'",
  ).bind(o.id));
  stmts.push(outcome.bind(action === 'cancel' ? 'canceled' : action, o.id));
  await env.DB.batch(stmts);
  if (tags.length) await purgeCacheTags([CACHE_TAG.catalog, ...tags.map((p) => CACHE_TAG.product(p))]).catch(() => {});
}

export interface ExternalSource { outcome: string | null; channel: string; source_kind: string; evidence_key: string | null; evidence_name: string | null; drive_file_id: string | null; ai_provider: string | null; note: string; created_by: string }

export function externalSource(orderId: number): Promise<ExternalSource | null> {
  return env.DB.prepare('SELECT outcome, channel, source_kind, evidence_key, evidence_name, drive_file_id, ai_provider, note, created_by FROM nt_external_orders WHERE order_id = ?')
    .bind(orderId).first<ExternalSource>();
}

/** Evidence bytes for the Admin, only for a key that belongs to an external order. */
export async function readEvidence(key: string): Promise<Response> {
  const row = await env.DB.prepare('SELECT evidence_mime, evidence_name FROM nt_external_orders WHERE evidence_key = ? LIMIT 1').bind(key).first<{ evidence_mime: string | null; evidence_name: string | null }>();
  if (!row) throw new ExternalOrderError(404, 'Không có bằng chứng này.');
  const obj = await env.FILES.get(key);
  if (!obj) throw new ExternalOrderError(404, 'File bằng chứng không còn.');
  const mime = row.evidence_mime || 'application/octet-stream';
  const inline = /^image\/(jpeg|png|webp)$|^text\/plain/.test(mime);
  return new Response(obj.body as unknown as BodyInit, {
    headers: {
      'content-type': inline ? mime : 'application/octet-stream',
      'content-disposition': `${inline ? 'inline' : 'attachment'}; filename="${safeName(row.evidence_name ?? 'bang-chung')}"`,
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
    },
  });
}

// ------------------------------------------------------ Drive copy (cron)

const FOLDER_MIME = 'application/vnd.google-apps.folder';
const q = (s: string) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

async function driveToken(cfg: { googleClientId?: string; googleClientSecret?: string; googleRefreshToken?: string }): Promise<string> {
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: cfg.googleClientId ?? '', client_secret: cfg.googleClientSecret ?? '', refresh_token: cfg.googleRefreshToken ?? '', grant_type: 'refresh_token' }),
  });
  if (!r.ok) throw new Error('drive_token_' + r.status);
  const t = (await r.json()) as { access_token?: string; scope?: string };
  if (!t.access_token || (t.scope && !checkScope(t.scope))) throw new Error('drive_scope');
  return t.access_token;
}

async function ensureFolder(t: string, parent: string, name: string, marker: string): Promise<string> {
  const query = `trashed = false and mimeType = '${FOLDER_MIME}' and '${q(parent)}' in parents and appProperties has { key='nt_folder' and value='${q(marker)}' }`;
  const l = await fetch('https://www.googleapis.com/drive/v3/files?' + new URLSearchParams({ q: query, fields: 'files(id)', spaces: 'drive', pageSize: '10' }), { headers: { authorization: 'Bearer ' + t } });
  if (!l.ok) throw new Error('drive_list_' + l.status);
  const found = ((await l.json()) as { files?: Array<{ id: string }> }).files ?? [];
  if (found.length) return found[0].id;
  const r = await fetch('https://www.googleapis.com/drive/v3/files?fields=id', {
    method: 'POST', headers: { authorization: 'Bearer ' + t, 'content-type': 'application/json; charset=UTF-8' },
    body: JSON.stringify({ name, parents: [parent], mimeType: FOLDER_MIME, appProperties: { nt_folder: marker } }),
  });
  if (!r.ok) throw new Error('drive_folder_' + r.status);
  return ((await r.json()) as { id: string }).id;
}

/**
 * Copy up to `limit` evidence files to Drive: <root>/Don_hang/Bang_chung/<YYYY-MM>/.
 * Same "Don_hang" folder marker as the monthly orders sheet. A file shared by
 * several orders (one Excel) is uploaded once. Gives up on a file after 5 tries.
 */
export async function syncEvidenceToDrive(limit = 3): Promise<number> {
  const { results } = await env.DB.prepare(
    `SELECT evidence_key, MIN(evidence_name) AS evidence_name, MIN(evidence_mime) AS evidence_mime, MIN(created_at) AS created_at
       FROM nt_external_orders WHERE evidence_key IS NOT NULL AND drive_file_id IS NULL AND drive_attempts < 5
      GROUP BY evidence_key ORDER BY MIN(created_at) LIMIT ?`,
  ).bind(limit).all<{ evidence_key: string; evidence_name: string | null; evidence_mime: string | null; created_at: string }>();
  if (!results?.length) return 0;
  const { config } = await loadMediaConfig();
  if (!config.googleRefreshToken || !config.googleFolderId || !config.googleClientId || !config.googleClientSecret) return 0;
  const t = await driveToken(config);
  const orders = await ensureFolder(t, config.googleFolderId, 'Don_hang', 'Don_hang');
  const evidenceRoot = await ensureFolder(t, orders, 'Bang_chung', 'Don_hang/Bang_chung');
  let done = 0;
  for (const row of results) {
    try {
      const month = row.evidence_key.split('/')[1] ?? row.created_at.slice(0, 7);
      const folder = await ensureFolder(t, evidenceRoot, month, 'Don_hang/Bang_chung/' + month);
      const obj = await env.FILES.get(row.evidence_key);
      if (!obj) throw new Error('missing');
      const refs = (await env.DB.prepare('SELECT o.public_id FROM nt_external_orders x JOIN orders o ON o.id = x.order_id WHERE x.evidence_key = ? ORDER BY o.id').bind(row.evidence_key).all<{ public_id: string }>()).results ?? [];
      const label = refs.slice(0, 3).map((r) => publicIdToken(r.public_id, 'order') ?? '').join('_') + (refs.length > 3 ? `_va-${refs.length - 3}-don` : '');
      const name = `${label || 'don'}-${safeName(row.evidence_name ?? 'bang-chung')}`;
      const boundary = 'nt' + crypto.randomUUID().replace(/-/g, '');
      const meta = { name, parents: [folder], appProperties: { nt_evidence: row.evidence_key.slice(0, 120) } };
      const body = new Blob([`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: ${row.evidence_mime || 'application/octet-stream'}\r\n\r\n`, await obj.arrayBuffer(), `\r\n--${boundary}--`]);
      const r = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', {
        method: 'POST', headers: { authorization: 'Bearer ' + t, 'content-type': 'multipart/related; boundary=' + boundary }, body,
      });
      if (!r.ok) throw new Error('drive_upload_' + r.status);
      const id = ((await r.json()) as { id: string }).id;
      await env.DB.prepare('UPDATE nt_external_orders SET drive_file_id = ? WHERE evidence_key = ?').bind(id, row.evidence_key).run();
      done++;
    } catch (err) {
      await env.DB.prepare('UPDATE nt_external_orders SET drive_attempts = drive_attempts + 1 WHERE evidence_key = ?').bind(row.evidence_key).run();
      console.warn(JSON.stringify({ event: 'nt_external_evidence_drive_failed', code: err instanceof Error ? err.message.slice(0, 40) : 'error' }));
    }
  }
  return done;
}
