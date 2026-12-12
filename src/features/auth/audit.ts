import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';
import { parseOrderOrLegacyPublicId } from '../ids/publicId';
import { diffSnapshots, flatten, type Changes } from './auditCore';
import type { AdminUser } from './permissions';

/**
 * Admin audit log: who changed what, when, with before/after values where the
 * target row can be read around the request. Written by src/middleware.ts for
 * every mutating Admin request; read by /admin/audit (owner only).
 */

type Snapshot = Record<string, Record<string, unknown> | null>;
interface Target {
  label: string;
  read: Array<[string, D1PreparedStatement]>;
}

const segment = (path: string, index: number) => decodeURIComponent(path.split('/')[index] ?? '');

/** The row(s) a request will change, when that can be known from the request. */
export function auditTarget(db: D1Database, path: string, form: FormData | null): Target | null {
  const field = (k: string) => String(form?.get(k) ?? '').trim();
  let m: RegExpMatchArray | null;
  if ((m = path.match(/^\/api\/admin\/products\/([^/]+)/))) {
    const id = segment(path, 4).toLowerCase();
    return {
      label: id,
      read: [
        ['products', db.prepare('SELECT name, slug, price_cents, stock, active, description, weight_grams, requires_shipping, variant_label FROM products WHERE public_id = ?').bind(id)],
        ['variants', db.prepare("SELECT group_concat(label || ': ' || price_cents || ' / tồn ' || stock || CASE WHEN active = 1 THEN '' ELSE ' (ẩn)' END, '; ') AS list FROM product_variants WHERE product_id = (SELECT id FROM products WHERE public_id = ?)").bind(id)],
        ['categories', db.prepare('SELECT group_concat(c.name, \', \') AS list FROM product_categories pc JOIN categories c ON c.id = pc.category_id WHERE pc.product_id = (SELECT id FROM products WHERE public_id = ?)').bind(id)],
        ['sku', db.prepare('SELECT sku FROM nt_skus WHERE item_id = ?').bind(id)],
        ['profile', db.prepare('SELECT technique, height_mm, mouth_mm, body_mm, glaze, supplier, cost_vnd, verified, notes FROM nt_profiles WHERE product_id = ?').bind(id)],
      ],
    };
  }
  if (path === '/api/admin/product-profile' && field('product_id')) {
    const id = field('product_id');
    return {
      label: id,
      read: [['profile', db.prepare('SELECT technique, height_mm, mouth_mm, body_mm, glaze, supplier, cost_vnd, verified, notes FROM nt_profiles WHERE product_id = ?').bind(id)]],
    };
  }
  if ((path === '/api/admin/inventory' || path === '/api/admin/inventory-count') && field('item')) {
    const id = field('item');
    return { label: id, read: [['stock', db.prepare('SELECT sku, name, available FROM nt_stock_units WHERE item_id = ?').bind(id)]] };
  }
  if ((m = path.match(/^\/api\/admin\/categories\/([^/]+)$/))) {
    const id = m[1].toLowerCase();
    return { label: id, read: [['categories', db.prepare('SELECT name, slug, parent_id FROM categories WHERE public_id = ?').bind(id)]] };
  }
  if ((m = path.match(/^\/api\/admin\/pages\/([^/]+)$/))) {
    const id = m[1].toLowerCase();
    return { label: id, read: [['pages', db.prepare('SELECT title, slug, published, layout, body_markdown FROM pages WHERE public_id = ?').bind(id)]] };
  }
  if ((m = path.match(/^\/api\/admin\/orders\/([^/]+)$/))) {
    const id = parseOrderOrLegacyPublicId(m[1], 'order');
    if (!id) return null;
    return { label: id, read: [['orders', db.prepare('SELECT * FROM orders WHERE public_id = ?').bind(id)]] };
  }
  if (path === '/admin/users') {
    const cols = 'SELECT username, display_name, permissions, active FROM admin_users';
    if (field('user_id')) {
      const id = Number(field('user_id'));
      if (!Number.isSafeInteger(id)) return null;
      return { label: `user #${id}`, read: [['user', db.prepare(`${cols} WHERE id = ?`).bind(id)]] };
    }
    // Create: read the new row by name afterwards, so the log shows the areas
    // actually saved, not the ones requested (a manager can't grant all of them).
    const username = field('username').toLowerCase();
    if (username) return { label: `@${username}`, read: [['user', db.prepare(`${cols} WHERE username = ?`).bind(username)]] };
  }
  return null;
}

/** Read the target rows. Any failure (column renamed, table missing) → null, so
 *  logging can never break the request it describes. */
export async function snapshot(db: D1Database, target: Target | null): Promise<Snapshot | null> {
  if (!target) return null;
  try {
    const results = await db.batch<Record<string, unknown>>(target.read.map(([, stmt]) => stmt));
    const out: Snapshot = {};
    target.read.forEach(([name], i) => {
      out[name] = (results[i]?.results?.[0] as Record<string, unknown> | undefined) ?? null;
    });
    return out;
  } catch {
    return null;
  }
}

export function changesFrom(before: Snapshot | null, after: Snapshot | null, fields: Changes): Changes {
  if (before && after) {
    const diff = diffSnapshots(flatten(before), flatten(after));
    if (Object.keys(diff).length > 0) return diff;
  }
  return fields;
}

export async function writeAudit(
  db: D1Database,
  entry: { user: AdminUser; method: string; path: string; action: string; target: string; status: number; changes: Changes },
): Promise<void> {
  await db
    .prepare(
      'INSERT INTO admin_audit_log (actor_id, actor_name, method, path, action, target, status, changes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .bind(
      entry.user.id,
      entry.user.owner
        ? entry.user.name === 'Chủ cửa hàng' ? entry.user.name : `${entry.user.name} (chủ cửa hàng)`
        : `${entry.user.name} (@${entry.user.username})`,
      entry.method,
      entry.path,
      entry.action,
      entry.target,
      entry.status,
      JSON.stringify(entry.changes),
    )
    .run();
}

export interface AuditRow {
  id: number;
  created_at: string;
  actor_id: number;
  actor_name: string;
  method: string;
  path: string;
  action: string;
  target: string;
  status: number;
  changes: string;
}

export const AUDIT_PAGE_SIZE = 50;

export async function listAudit(
  db: D1Database,
  opts: { actorId: number | null; beforeId: number | null },
): Promise<AuditRow[]> {
  const where: string[] = [];
  const binds: unknown[] = [];
  if (opts.actorId !== null) {
    where.push('actor_id = ?');
    binds.push(opts.actorId);
  }
  if (opts.beforeId !== null) {
    where.push('id < ?');
    binds.push(opts.beforeId);
  }
  const sql = `SELECT * FROM admin_audit_log ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ${AUDIT_PAGE_SIZE}`;
  const { results } = await db.prepare(sql).bind(...binds).all<AuditRow>();
  return results ?? [];
}

/** Everyone who appears in the log (incl. deleted/renamed staff), for the filter. */
export async function auditActors(db: D1Database): Promise<Array<{ actor_id: number; actor_name: string }>> {
  const { results } = await db
    .prepare('SELECT actor_id, MAX(actor_name) AS actor_name FROM admin_audit_log GROUP BY actor_id ORDER BY actor_id')
    .all<{ actor_id: number; actor_name: string }>();
  return results ?? [];
}
