// D1 side of order requests (/dat-hang) and reply templates.
// The pure checks live in request-core.ts.
import { env } from 'cloudflare:workers';
import { getConfig } from '../../config';
import { toMajorUnits } from '../../money';
import type { OrderDraft } from './external-core';
import type { OrderRequest, ShopItem, TemplateProduct } from './request-core';

/** Rows the public form may offer: active, in stock, not QA test items. */
export async function shopItems(): Promise<ShopItem[]> {
  const currency = getConfig().currency;
  const { results } = await env.DB.prepare(
    `SELECT u.item_id, u.sku, u.name, u.available, p.slug, COALESCE(v.price_cents, p.price_cents) AS price_cents
       FROM nt_stock_units u
       JOIN nt_skus s ON s.item_id = u.item_id
       JOIN products p ON p.public_id = s.product_id
       LEFT JOIN product_variants v ON v.public_id = u.item_id
      WHERE u.active = 1 AND u.available > 0 AND p.active = 1 AND u.sku NOT LIKE 'QA-%'
      ORDER BY u.name LIMIT 500`,
  ).all<{ item_id: string; sku: string; name: string; available: number; slug: string; price_cents: number | null }>();
  return (results ?? []).map((r) => ({
    item_id: r.item_id, sku: r.sku, name: r.name, available: r.available, slug: r.slug,
    price: Math.round(toMajorUnits(r.price_cents ?? 0, currency)),
  }));
}

export class RequestLimitError extends Error {}

/**
 * Store a request. Limits that hold even when bot protection is off or
 * bypassed: at most 3 open requests per phone a day, and at most 40 new
 * requests an hour for the whole shop (a real day is a handful).
 */
export async function createRequest(r: OrderRequest): Promise<void> {
  const row = await env.DB.prepare(
    `SELECT (SELECT COUNT(*) FROM nt_order_requests WHERE phone = ? AND created_at >= datetime('now','-1 day')) AS by_phone,
            (SELECT COUNT(*) FROM nt_order_requests WHERE created_at >= datetime('now','-1 hour')) AS last_hour`,
  ).bind(r.phone).first<{ by_phone: number; last_hour: number }>();
  if ((row?.by_phone ?? 0) >= 3 || (row?.last_hour ?? 0) >= 40) throw new RequestLimitError();
  await env.DB.prepare(
    `INSERT INTO nt_order_requests(name, phone, province, ward, street, lines, subtotal_vnd, payment, channel, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(r.name, r.phone, r.province, r.ward, r.street, JSON.stringify(r.lines), r.subtotal, r.payment, r.channel, r.note).run();
}

export interface RequestRow extends OrderRequest { id: number; state: string; order_public_id: string | null; created_at: string; weight_grams: number | null }

type Raw = Omit<RequestRow, 'lines' | 'subtotal' | 'weight_grams'> & { lines: string; subtotal_vnd: number };

function parse(r: Raw): Omit<RequestRow, 'weight_grams'> {
  let lines: OrderRequest['lines'] = [];
  try { lines = JSON.parse(r.lines); } catch { /* keep empty */ }
  const { subtotal_vnd, ...rest } = r;
  return { ...rest, lines, subtotal: subtotal_vnd };
}

const COLS = 'id, state, name, phone, province, ward, street, lines, subtotal_vnd, payment, channel, note, order_public_id, created_at';

/** Newest first; open requests on top. Weight from the products, for the carrier form. */
export async function listRequests(limit = 100): Promise<RequestRow[]> {
  const { results } = await env.DB.prepare(
    `SELECT ${COLS} FROM nt_order_requests ORDER BY state = 'new' DESC, id DESC LIMIT ?`,
  ).bind(limit).all<Raw>();
  const rows = (results ?? []).map(parse);
  const ids = [...new Set(rows.flatMap((r) => r.lines.map((l) => l.item_id)))];
  const weights = new Map<string, number>();
  if (ids.length) {
    const { results: w } = await env.DB.prepare(
      `SELECT s.item_id, COALESCE(v.weight_grams, p.weight_grams) AS g FROM nt_skus s JOIN products p ON p.public_id = s.product_id
         LEFT JOIN product_variants v ON v.public_id = s.item_id WHERE s.item_id IN (${ids.map(() => '?').join(',')})`,
    ).bind(...ids).all<{ item_id: string; g: number | null }>();
    for (const x of w ?? []) if (x.g) weights.set(x.item_id, x.g);
  }
  return rows.map((r) => {
    const known = r.lines.every((l) => weights.has(l.item_id));
    return { ...r, weight_grams: known && r.lines.length ? r.lines.reduce((s, l) => s + l.qty * (weights.get(l.item_id) ?? 0), 0) : null };
  });
}

export async function getRequest(id: number): Promise<Omit<RequestRow, 'weight_grams'> | null> {
  const r = await env.DB.prepare(`SELECT ${COLS} FROM nt_order_requests WHERE id = ?`).bind(id).first<Raw>();
  return r ? parse(r) : null;
}

export function countOpenRequests(): Promise<number> {
  return env.DB.prepare("SELECT COUNT(*) AS n FROM nt_order_requests WHERE state = 'new'").first<{ n: number }>().then((r) => r?.n ?? 0);
}

/** A request as a "Nhập đơn ngoài" draft: the owner checks it and saves. */
export function requestToDraft(r: Omit<RequestRow, 'weight_grams'>): OrderDraft {
  return {
    channel: r.channel, date: '', name: r.name, phone: r.phone,
    address: `${r.street}, ${r.ward}, ${r.province}`,
    lines: r.lines.map((l) => ({ sku: l.sku, text: l.name, qty: l.qty, price: l.price })),
    shipping: null, paid: r.payment === 'bank' ? null : false,
    note: [r.payment === 'cod' ? 'COD' : 'Chuyển khoản', r.note].filter(Boolean).join(' · ').slice(0, 500),
    ref: `YC-${r.id}`,
  };
}

export async function setRequestState(id: number, state: 'done' | 'dropped' | 'new', orderPublicId: string | null = null): Promise<boolean> {
  const r = await env.DB.prepare(
    "UPDATE nt_order_requests SET state = ?, order_public_id = COALESCE(?, order_public_id), updated_at = datetime('now') WHERE id = ?",
  ).bind(state, orderPublicId, id).run();
  return (r.meta.changes ?? 0) > 0;
}

/** Cron: requests that never became orders hold personal data for no reason after 30 days. */
export async function purgeOldRequests(): Promise<number> {
  const r = await env.DB.prepare(
    "DELETE FROM nt_order_requests WHERE state <> 'done' AND created_at < datetime('now','-30 days')",
  ).run();
  return r.meta.changes ?? 0;
}

// ------------------------------------------------------------ reply templates

export interface ReplyTemplate { id: number; grp: string; title: string; body: string; position: number }

export async function listTemplates(): Promise<ReplyTemplate[]> {
  const { results } = await env.DB.prepare('SELECT id, grp, title, body, position FROM nt_reply_templates ORDER BY position, id LIMIT 300').all<ReplyTemplate>();
  return results ?? [];
}

export async function saveTemplate(t: { id: number | null; grp: string; title: string; body: string; position: number }): Promise<void> {
  if (t.id) {
    await env.DB.prepare("UPDATE nt_reply_templates SET grp = ?, title = ?, body = ?, position = ?, updated_at = datetime('now') WHERE id = ?")
      .bind(t.grp, t.title, t.body, t.position, t.id).run();
  } else {
    const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM nt_reply_templates').first<{ n: number }>();
    if ((n?.n ?? 0) >= 300) throw new RequestLimitError();
    await env.DB.prepare('INSERT INTO nt_reply_templates(grp, title, body, position) VALUES (?, ?, ?, ?)').bind(t.grp, t.title, t.body, t.position).run();
  }
}

export async function deleteTemplate(id: number): Promise<void> {
  await env.DB.prepare('DELETE FROM nt_reply_templates WHERE id = ?').bind(id).run();
}

/** Every active product with the facts templates may quote. */
export async function templateProducts(): Promise<TemplateProduct[]> {
  const currency = getConfig().currency;
  const { results } = await env.DB.prepare(
    `SELECT p.name, s.sku, p.slug, p.price_cents, p.stock AS available, f.height_mm, f.mouth_mm, f.body_mm, NULLIF(f.glaze,'') AS glaze,
            NULLIF(f.technique,'unknown') AS technique
       FROM products p JOIN nt_skus s ON s.item_id = p.public_id AND s.kind = 'product'
       LEFT JOIN nt_profiles f ON f.product_id = p.public_id
      WHERE p.active = 1 AND s.sku NOT LIKE 'QA-%' ORDER BY p.name LIMIT 1000`,
  ).all<Omit<TemplateProduct, 'price'> & { price_cents: number | null }>();
  return (results ?? []).map(({ price_cents, ...r }) => ({ ...r, price: Math.round(toMajorUnits(price_cents ?? 0, currency)) }));
}
