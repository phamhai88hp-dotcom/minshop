// Hourly: copy this month's and last month's orders to Google Drive as
// Don_hang/"Don hang YYYY-MM" (Google Sheet). View/print only: the sheet is
// rewritten from D1 each time, so edits made in the sheet are overwritten.
// Writes only when the content changed (hash kept in D1 nt_ai_runtime).
import { env } from 'cloudflare:workers';
import { getConfig } from '../../config';
import { orderReference } from '../orders/number';
import { coreEnvironment } from './nt-media';
import { digest, saveOrdersSheet } from './nt-media-core.mjs';
import { buildOrdersCsv, sheetMonths, type OrderLineRow } from './nt-orders-sheet-core';

const RUN_KEY = 'orders_sheet:last_run';

export async function syncOrdersSheet(now = Date.now()): Promise<'not_configured' | 'not_due' | 'done'> {
  const e = await coreEnvironment();
  if (!e.googleRefreshToken || !e.googleFolderId) return 'not_configured';
  const last = await env.DB.prepare('SELECT value FROM nt_ai_runtime WHERE key=?').bind(RUN_KEY).first<{ value: string }>();
  if (last && now - Number(last.value) < 55 * 60_000) return 'not_due';
  await env.DB.prepare("INSERT INTO nt_ai_runtime(key,value,updated_at) VALUES(?,?,datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at").bind(RUN_KEY, String(now)).run();
  const cfg = getConfig().orderNumber;
  for (const month of sheetMonths(now)) {
    const rows = (await env.DB.prepare(`SELECT o.id AS order_id, o.public_id, strftime('%Y-%m-%d %H:%M', o.created_at, '+7 hours') AS created_vn,
        o.email, o.ship_address, o.status, o.fulfillment_status, o.currency, o.amount_total_cents, o.shipping_cents, o.discount_cents, o.refunded_cents,
        s.sku, oi.name AS item_name, oi.price_cents, oi.quantity
      FROM orders o JOIN order_items oi ON oi.order_id=o.id
      LEFT JOIN products p ON p.id=oi.product_id
      LEFT JOIN product_variants v ON v.id=oi.variant_id
      LEFT JOIN nt_skus s ON s.item_id=COALESCE(v.public_id, p.public_id)
      WHERE strftime('%Y-%m', o.created_at, '+7 hours')=?
      ORDER BY o.created_at, o.id, oi.id`).bind(month).all<OrderLineRow & { public_id: string | null }>()).results ?? [];
    if (!rows.length) continue; // no empty sheets
    const csv = buildOrdersCsv(rows.map((r) => ({ ...r, order_ref: orderReference(r.public_id, r.order_id, cfg) })));
    const hash = await digest(new TextEncoder().encode(csv));
    const key = 'orders_sheet:' + month;
    const prev = await env.DB.prepare('SELECT value FROM nt_ai_runtime WHERE key=?').bind(key).first<{ value: string }>();
    if (prev?.value === hash) continue;
    try {
      const res = await saveOrdersSheet(e, month, csv);
      await env.DB.prepare("INSERT INTO nt_ai_runtime(key,value,updated_at) VALUES(?,?,datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at").bind(key, hash).run();
      console.log(JSON.stringify({ event: 'nt_orders_sheet', month, state: res.state, lines: rows.length }));
    } catch (err) {
      console.warn(JSON.stringify({ event: 'nt_orders_sheet_failed', month, code: err instanceof Error ? err.message.slice(0, 60) : 'error' }));
    }
  }
  return 'done';
}
