import { env } from 'cloudflare:workers';
import { coreEnvironment, mediaReadiness } from '../integrations/nt-media';
import { db as supabase } from '../integrations/nt-media-core.mjs';
import { isQaProduct } from './core';
import { parseVideoMarker, videoNeedsWork, VIDEO_MAX_ATTEMPTS } from '../integrations/nt-processor-core';

/**
 * The daily web check (e2e/daily) asks this once a morning: what on the live
 * shop needs the owner's attention. Read-only: it runs SELECTs on D1, GETs on
 * Supabase and one R2 list, and never writes, queues or retries anything.
 *
 * Only names, SKUs and counts leave here (the job page of a public repo shows
 * them); no prices, costs, suppliers, orders or customers.
 */

export interface Finding {
  area: 'product' | 'description' | 'media' | 'backup';
  /** problem = something is broken or missing; notice = worth knowing (e.g. sold out). */
  level: 'problem' | 'notice';
  message: string;
}

export interface HealthReport {
  checkedAt: string;
  products: { total: number; onSale: number };
  findings: Finding[];
}

// A product description shorter than this is treated as missing.
const MIN_DESCRIPTION = 40;
// Background work (AI description, web image) normally finishes within one or
// two 5-minute cron ticks; past this it is stuck.
const STUCK_MINUTES = 60;
// Backups are taken before every deploy; older than this means none recently.
const BACKUP_MAX_DAYS = 7;

interface ProductRow {
  id: number;
  name: string;
  slug: string;
  sku: string | null;
  active: number;
  has_image: number;
  description_len: number;
  stock: number;
}

const minutesSince = (iso: string | null | undefined) => {
  if (!iso) return Infinity;
  // D1 datetime('now') has no zone; it is UTC.
  const t = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : iso.replace(' ', 'T') + 'Z');
  return Number.isFinite(t) ? (Date.now() - t) / 60000 : Infinity;
};

async function productFindings(findings: Finding[]) {
  const { results } = await env.DB.prepare(
    `SELECT p.id, p.name, p.slug, s.sku, p.active,
            (p.image_key IS NOT NULL AND p.image_key <> '') AS has_image,
            length(trim(coalesce(p.description, ''))) AS description_len,
            CASE WHEN EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = p.id AND v.active = 1)
                 THEN (SELECT coalesce(sum(v.stock), 0) FROM product_variants v WHERE v.product_id = p.id AND v.active = 1)
                 ELSE p.stock END AS stock
       FROM products p
       LEFT JOIN nt_skus s ON s.item_id = p.public_id AND s.kind = 'product'
      ORDER BY p.id`,
  ).all<ProductRow>();
  const real = results.filter((p) => !isQaProduct(p));
  const label = (p: ProductRow) => `${p.name}${p.sku ? ` (${p.sku})` : ''}`;
  for (const p of real) {
    if (!p.active) continue; // hidden products are drafts; the owner knows
    if (!p.has_image) findings.push({ area: 'product', level: 'problem', message: `Đang bán nhưng chưa có ảnh: ${label(p)}` });
    if (p.description_len < MIN_DESCRIPTION) findings.push({ area: 'description', level: 'problem', message: `Đang bán nhưng chưa có mô tả: ${label(p)}` });
    if (p.stock <= 0) findings.push({ area: 'product', level: 'notice', message: `Hết hàng (tồn kho 0): ${label(p)}` });
  }
  return { total: real.length, onSale: real.filter((p) => p.active).length };
}

async function draftFindings(findings: Finding[]) {
  const { results } = await env.DB.prepare(
    `SELECT d.state, d.created_at, d.updated_at, d.error_code, s.sku
       FROM nt_content_drafts d LEFT JOIN nt_skus s ON s.item_id = d.item_id
      WHERE d.state = 'queued' OR (d.state = 'failed' AND d.updated_at >= datetime('now', '-2 days'))`,
  ).all<{ state: string; created_at: string; updated_at: string; error_code: string | null; sku: string | null }>();
  for (const d of results) {
    if (d.sku && d.sku.toUpperCase().startsWith('QA-E2E-')) continue;
    if (d.state === 'queued' && minutesSince(d.created_at) > STUCK_MINUTES) {
      findings.push({ area: 'description', level: 'problem', message: `AI viết mô tả bị kẹt hơn ${STUCK_MINUTES} phút: ${d.sku ?? 'không rõ SKU'}` });
    }
    if (d.state === 'failed') {
      findings.push({ area: 'description', level: 'problem', message: `AI viết mô tả thất bại${d.error_code ? ` (${d.error_code})` : ''}: ${d.sku ?? 'không rõ SKU'}` });
    }
  }
}

interface Asset { id: string; product_id: string; mime_type: string; state: string; created_at: string }
interface Job { asset_id: string; kind: string; state: string; attempts: number; created_at: string }
interface Derivative { asset_id: string; state: string; created_at: string; report: { vision_status?: string; technical_pass?: boolean } | null }
interface NtProduct { id: string; sku: string }

async function mediaFindings(findings: Finding[]) {
  const ready = await mediaReadiness();
  if (!ready.supabase || !ready.drive) {
    findings.push({ area: 'media', level: 'problem', message: 'Kho ảnh Drive/Supabase chưa kết nối: ảnh gốc không vào được Drive và không có ảnh web tự động.' });
    return;
  }
  if (!ready.gemini) findings.push({ area: 'media', level: 'problem', message: 'Chưa có Gemini API key: AI không viết mô tả và không kiểm tra ảnh.' });
  if (!ready.images) findings.push({ area: 'media', level: 'problem', message: 'Worker thiếu Images binding: không làm được ảnh web.' });

  const e = await coreEnvironment();
  const since = new Date(Date.now() - 14 * 86400000).toISOString();
  const [assets, jobs, derivatives, products] = (await Promise.all([
    supabase(e, 'nt_assets', `?select=id,product_id,mime_type,state,created_at&created_at=gte.${since}`),
    supabase(e, 'nt_jobs', `?select=asset_id,kind,state,attempts,created_at&created_at=gte.${since}`),
    supabase(e, 'nt_web_derivatives', `?select=asset_id,state,created_at,report&created_at=gte.${since}`),
    supabase(e, 'nt_products', '?select=id,sku'),
  ])) as [Asset[], Job[], Derivative[], NtProduct[]];
  const sku = new Map(products.map((p) => [p.id, p.sku]));
  const skuOf = (a: Asset) => sku.get(a.product_id) ?? 'không rõ SKU';
  const isQa = (a: Asset) => skuOf(a).toUpperCase().startsWith('QA-E2E-');

  for (const a of assets) {
    if (isQa(a)) continue;
    const age = minutesSince(a.created_at);
    const kind = a.mime_type.startsWith('video/') ? 'video' : 'ảnh';
    if ((a.state === 'pending' || a.state === 'uploading') && age > 24 * 60) {
      findings.push({ area: 'media', level: 'notice', message: `File gốc tải lên Drive dở dang hơn 1 ngày (${kind}): ${skuOf(a)}` });
      continue;
    }
    if (a.state !== 'verified' || age <= STUCK_MINUTES) continue;
    if (kind === 'video') {
      // Videos become web photos through the frame worker (nt-video-frames.ts),
      // which keeps its progress in nt_ai_runtime, not in nt_jobs.
      const row = await env.DB.prepare('SELECT value FROM nt_ai_runtime WHERE key=?').bind('video_frames:' + a.id).first<{ value: string }>();
      const m = parseVideoMarker(row?.value);
      if (m?.state === 'done') continue;
      if (m?.state === 'failed' && !videoNeedsWork(m)) {
        findings.push({ area: 'media', level: 'problem', message: `Lấy ảnh từ video thất bại sau ${m.attempts}/${VIDEO_MAX_ATTEMPTS} lần${m.code ? ` (${m.code})` : ''}: ${skuOf(a)}` });
      } else if (minutesSince(m ? new Date(m.at).toISOString() : a.created_at) > STUCK_MINUTES) {
        findings.push({ area: 'media', level: 'problem', message: `Video trên Drive chưa ra ảnh web sau hơn ${STUCK_MINUTES} phút: ${skuOf(a)}` });
      }
      continue;
    }
    const mine = jobs.filter((j) => j.asset_id === a.id);
    const derived = derivatives.filter((d) => d.asset_id === a.id);
    const stuck = mine.filter((j) => (j.state === 'queued' || j.state === 'running') && minutesSince(j.created_at) > STUCK_MINUTES);
    const failed = mine.filter((j) => j.state === 'failed');
    if (stuck.length) findings.push({ area: 'media', level: 'problem', message: `Xử lý ${kind} bị kẹt hơn ${STUCK_MINUTES} phút: ${skuOf(a)}` });
    else if (failed.length) findings.push({ area: 'media', level: 'problem', message: `Xử lý ${kind} thất bại sau ${Math.max(...failed.map((j) => j.attempts))} lần thử: ${skuOf(a)}` });
    else if (!derived.length && !mine.some((j) => j.state === 'queued' || j.state === 'running')) {
      findings.push({ area: 'media', level: 'problem', message: `Đã có ${kind} gốc trên Drive nhưng chưa ra ảnh web: ${skuOf(a)}` });
    }
    for (const d of derived) {
      if (d.state === 'needs_review' && d.report?.vision_status !== 'passed') {
        findings.push({ area: 'media', level: 'notice', message: `Ảnh web bị AI đánh dấu, chờ duyệt tay: ${skuOf(a)}` });
      }
    }
  }
}

async function backupFindings(findings: Finding[]) {
  const bucket = (env as unknown as { BACKUPS?: import('@cloudflare/workers-types').R2Bucket }).BACKUPS;
  if (!bucket) {
    findings.push({ area: 'backup', level: 'problem', message: 'Worker không gắn kho sao lưu (BACKUPS).' });
    return;
  }
  let latest: string | null = null;
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix: 'manifests/', cursor });
    for (const o of page.objects) if (!latest || o.key > latest) latest = o.key;
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  const stamp = latest?.slice('manifests/'.length, -'.json'.length) ?? '';
  const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/.exec(stamp);
  if (!m) {
    findings.push({ area: 'backup', level: 'problem', message: 'Chưa có bản sao lưu D1/R2 nào.' });
    return;
  }
  const at = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`;
  const days = minutesSince(at) / 1440;
  if (days > BACKUP_MAX_DAYS) findings.push({ area: 'backup', level: 'notice', message: `Bản sao lưu mới nhất đã ${Math.floor(days)} ngày (${at.slice(0, 10)}).` });
  const mirror = await env.DB.prepare('SELECT value FROM settings WHERE key = ?').bind('nt_backup_drive:' + stamp).first<{ value: string }>();
  if (mirror && mirror.value.startsWith('retry:') && minutesSince(at) > STUCK_MINUTES) {
    findings.push({ area: 'backup', level: 'problem', message: `Chưa chép được bản sao lưu ${at.slice(0, 10)} sang Google Drive (đang thử lại).` });
  }
}

export async function healthReport(): Promise<HealthReport> {
  const findings: Finding[] = [];
  const guard = async (area: Finding['area'], what: string, fn: () => Promise<unknown>) => {
    try {
      return await fn();
    } catch (err) {
      console.error(JSON.stringify({ event: 'qa_health_failed', area, message: err instanceof Error ? err.message : String(err) }));
      findings.push({ area, level: 'problem', message: `Không đọc được ${what} (lỗi máy chủ).` });
    }
  };
  const products = ((await guard('product', 'danh sách sản phẩm', () => productFindings(findings))) as HealthReport['products'] | undefined) ?? { total: 0, onSale: 0 };
  await guard('description', 'hàng đợi AI viết mô tả', () => draftFindings(findings));
  await guard('media', 'hàng đợi ảnh trên Supabase', () => mediaFindings(findings));
  await guard('backup', 'kho sao lưu', () => backupFindings(findings));
  return { checkedAt: new Date().toISOString(), products, findings };
}
