// Product codes (Hải 2026-12-16): XX-NNN.
//   XX  = main group, set per category (VT vuốt tay, DN vuốt đắp nổi, VV vuốt vẽ tay,
//         KV khuôn, CC cốc chén). Kept in D1 nt_ai_runtime 'sku_groups' as
//         {"cat_…": "VT"} so no schema change is needed.
//   NNN = one running number for the whole shop, 001–999, never reused: deleted
//         products keep their nt_skus row, so the highest number only grows.
import type { D1Database } from '@cloudflare/workers-types';

export const SKU_GROUPS_KEY = 'sku_groups';
export const SKU_PATTERN = /^([A-Z]{2})-(\d{3})$/;

export function parseGroups(raw: string | null | undefined): Record<string, string> {
  try {
    const v = JSON.parse(raw ?? '{}') as unknown;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    const out: Record<string, string> = {};
    for (const [k, code] of Object.entries(v)) if (typeof code === 'string' && /^[A-Z]{2}$/.test(code)) out[k] = code;
    return out;
  } catch {
    return {};
  }
}

/** Two-letter group of a category: the configured code, else the first letters of its last two words. */
export function groupCode(category: { public_id: string | null; slug: string }, groups: Record<string, string>): string {
  const set = category.public_id ? groups[category.public_id] : undefined;
  if (set) return set;
  const words = category.slug.split('-').filter(Boolean);
  const two = words.slice(-2).map((w) => w[0]).join('').toUpperCase();
  return /^[A-Z]{2}$/.test(two) ? two : 'SP';
}

export function formatSku(code: string, n: number): string {
  return `${code}-${String(n).padStart(3, '0')}`;
}

/** Highest NNN of any XX-NNN code ever given out, plus one. */
export function nextNumber(skus: string[]): number {
  let max = 0;
  for (const s of skus) {
    const m = SKU_PATTERN.exec(s.toUpperCase());
    if (m) max = Math.max(max, Number(m[2]));
  }
  return max + 1;
}

export async function skuContext(db: D1Database): Promise<{ groups: Record<string, string>; next: number }> {
  const [groups, rows] = await Promise.all([
    db.prepare('SELECT value FROM nt_ai_runtime WHERE key=?').bind(SKU_GROUPS_KEY).first<{ value: string }>(),
    db.prepare("SELECT sku FROM nt_skus WHERE sku GLOB '[A-Z][A-Z]-[0-9][0-9][0-9]'").all<{ sku: string }>(),
  ]);
  return { groups: parseGroups(groups?.value), next: nextNumber((rows.results ?? []).map((r) => r.sku)) };
}

/**
 * Colour/size options of one product share its code plus a two-digit suffix
 * (Hải 2026-12-16: "thêm hậu tố vào mã nếu có nhiều hơn 1 màu"): DN-012-01, DN-012-02.
 * Fills blank variant codes, and moves suffixed codes along when the product code
 * changes. Codes typed by hand in another shape are left alone.
 */
export function planVariantSkus(base: string, variants: Array<{ id: number; sku: string | null }>): Array<{ id: number; sku: string }> {
  if (!SKU_PATTERN.test(base)) return [];
  const suffixed = /^[A-Z]{2}-\d{3}-(\d{2})$/;
  const used = new Set<string>();
  for (const v of variants) {
    const m = suffixed.exec((v.sku ?? '').toUpperCase());
    if (m) used.add(m[1]);
  }
  const out: Array<{ id: number; sku: string }> = [];
  let n = 0;
  const nextFree = () => {
    do n++; while (used.has(String(n).padStart(2, '0')));
    const s = String(n).padStart(2, '0');
    used.add(s);
    return s;
  };
  for (const v of variants) {
    const cur = (v.sku ?? '').trim().toUpperCase();
    const m = suffixed.exec(cur);
    if (m) { if (!cur.startsWith(base + '-')) out.push({ id: v.id, sku: `${base}-${m[1]}` }); continue; }
    if (!cur) out.push({ id: v.id, sku: `${base}-${nextFree()}` });
  }
  return out;
}

/** Apply planVariantSkus and keep nt_skus (used by stock and external orders) in step. */
export async function syncVariantSkus(db: D1Database, productPublicId: string): Promise<void> {
  const [base, rows] = await Promise.all([
    db.prepare("SELECT sku FROM nt_skus WHERE item_id=? AND kind='product'").bind(productPublicId).first<{ sku: string }>(),
    db.prepare('SELECT v.id, v.sku, v.public_id FROM product_variants v JOIN products p ON p.id=v.product_id WHERE p.public_id=? ORDER BY v.position, v.id').bind(productPublicId).all<{ id: number; sku: string | null; public_id: string | null }>(),
  ]);
  const variants = rows.results ?? [];
  if (!base) return;
  const plan = new Map(planVariantSkus(base.sku.toUpperCase(), variants).map((p) => [p.id, p.sku]));
  for (const v of variants) {
    const sku = plan.get(v.id) ?? v.sku?.trim();
    if (plan.has(v.id)) await db.prepare('UPDATE product_variants SET sku=? WHERE id=?').bind(sku, v.id).run();
    // A code another item already uses is kept as it was rather than failing the save.
    if (sku && v.public_id) await db.prepare('UPDATE OR IGNORE nt_skus SET sku=? WHERE item_id=? AND sku<>?').bind(sku, v.public_id, sku).run();
  }
}
