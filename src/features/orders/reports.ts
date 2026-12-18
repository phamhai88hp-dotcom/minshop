// D1 reads for Admin → Báo cáo. Read-only; the math lives in report-core.ts.
// Demo-checkout orders (payment_method 'demo') are test orders, never counted.
import { env } from 'cloudflare:workers';
import { getConfig } from '../../config';
import { toMajorUnits } from '../../money';
import type { LineRow, OrderRow, StockRow } from './report-core';

const dong = (minor: number | null) => Math.round(toMajorUnits(minor ?? 0, getConfig().currency));

export async function salesRows(from: string, to: string): Promise<{ orders: OrderRow[]; lines: LineRow[] }> {
  const [o, l] = await Promise.all([
    env.DB.prepare(
      `SELECT o.id, o.status, o.amount_total_cents AS total, o.provider_refunded_cents + o.external_refunded_cents AS refunded,
              o.shipping_cents AS shipping, COALESCE(x.channel, 'web') AS channel, x.outcome
         FROM orders o LEFT JOIN nt_external_orders x ON x.order_id = o.id
        WHERE o.created_at >= ? AND o.created_at < ? AND o.payment_method <> 'demo'`,
    ).bind(from, to).all<OrderRow>(),
    env.DB.prepare(
      `SELECT oi.order_id, p.public_id AS product_id, oi.name, oi.quantity AS qty, oi.price_cents AS price, f.cost_vnd AS cost
         FROM order_items oi JOIN orders o ON o.id = oi.order_id
         LEFT JOIN products p ON p.id = oi.product_id
         LEFT JOIN nt_profiles f ON f.product_id = p.public_id
        WHERE o.created_at >= ? AND o.created_at < ? AND o.payment_method <> 'demo'`,
    ).bind(from, to).all<LineRow>(),
  ]);
  return {
    orders: (o.results ?? []).map((r) => ({ ...r, total: dong(r.total), refunded: dong(r.refunded), shipping: dong(r.shipping) })),
    lines: (l.results ?? []).map((r) => ({ ...r, price: dong(r.price) })),
  };
}

/** One row per sellable SKU (product without variants, or each active variant). */
export async function stockRows(): Promise<{ rows: StockRow[]; historyDays: number }> {
  const [r, h] = await Promise.all([
    env.DB.prepare(
      `WITH sold AS (
         SELECT oi.product_id AS pid, oi.variant_id AS vid,
                SUM(CASE WHEN o.created_at >= datetime('now','-30 days') THEN oi.quantity ELSE 0 END) AS q30,
                CAST(julianday('now') - julianday(MAX(o.created_at)) AS INTEGER) AS last
           FROM order_items oi JOIN orders o ON o.id = oi.order_id
          WHERE o.status <> 'canceled' AND o.payment_method <> 'demo'
          GROUP BY oi.product_id, oi.variant_id)
       SELECT u.item_id, u.sku, u.name, u.available, COALESCE(v.price_cents, p.price_cents) AS price, f.cost_vnd AS cost,
              COALESCE(sd.q30, 0) AS sold30, sd.last AS lastSaleDays,
              COALESCE((SELECT CAST(julianday('now') - julianday(MIN(e.created_at)) AS INTEGER) FROM nt_stock_events e WHERE e.item_id = u.item_id), 0) AS ageDays
         FROM nt_stock_units u JOIN nt_skus s ON s.item_id = u.item_id
         JOIN products p ON p.public_id = s.product_id
         LEFT JOIN product_variants v ON v.public_id = u.item_id AND s.kind = 'variant'
         LEFT JOIN nt_profiles f ON f.product_id = p.public_id
         LEFT JOIN sold sd ON (s.kind = 'product' AND sd.pid = p.id AND sd.vid IS NULL) OR (s.kind = 'variant' AND sd.vid = v.id)
        WHERE u.active = 1 AND u.sku NOT LIKE 'QA-%'
        ORDER BY u.sku LIMIT 2000`,
    ).all<StockRow>(),
    env.DB.prepare("SELECT CAST(julianday('now') - julianday(MIN(created_at)) AS INTEGER) AS d FROM nt_stock_events").first<{ d: number | null }>(),
  ]);
  return { rows: (r.results ?? []).map((x) => ({ ...x, price: dong(x.price) })), historyDays: h?.d ?? 0 };
}

export interface Waiting { requests: number; codUnpaid: number; openOld: number; drafts: number; noImage: number; noDescription: number }

/** Things waiting for the owner, each with a link on the page. */
export async function waitingCounts(): Promise<Waiting> {
  const r = await env.DB.prepare(
    `SELECT
       (SELECT COUNT(*) FROM nt_order_requests WHERE state = 'new') AS requests,
       (SELECT COUNT(*) FROM orders WHERE status = 'pending' AND payment_method = 'external') AS codUnpaid,
       (SELECT COUNT(*) FROM orders o JOIN nt_external_orders x ON x.order_id = o.id
          WHERE x.outcome IS NULL AND o.status <> 'canceled' AND o.created_at < datetime('now','-5 days')) AS openOld,
       (SELECT COUNT(*) FROM nt_content_drafts WHERE state = 'ready') AS drafts,
       (SELECT COUNT(*) FROM products WHERE active = 1 AND image_key IS NULL) AS noImage,
       (SELECT COUNT(*) FROM products WHERE active = 1 AND COALESCE(TRIM(description), '') = '') AS noDescription`,
  ).first<Waiting>();
  return r ?? { requests: 0, codUnpaid: 0, openOld: 0, drafts: 0, noImage: 0, noDescription: 0 };
}
