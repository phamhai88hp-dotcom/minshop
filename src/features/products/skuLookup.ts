import type { D1Database } from '@cloudflare/workers-types';
import type { Product } from './db';

/**
 * The shop's product code (VT-001, DN-022…) for each product, by public id.
 * Shown under the name on cards and the product page (Hải 2026-12-16: "dùng mã
 * sản phẩm để thống nhất" instead of D01…D08 in names). One query per page;
 * a missing table or row only means no code is shown.
 */
export async function productSkus(db: D1Database, products: Array<Pick<Product, 'public_id'>>): Promise<Map<string, string>> {
  const ids = [...new Set(products.map((p) => p.public_id).filter((id): id is string => Boolean(id)))];
  if (!ids.length) return new Map();
  try {
    const rows = await db
      .prepare(`SELECT product_id, sku FROM nt_skus WHERE kind='product' AND product_id IN (${ids.map(() => '?').join(',')})`)
      .bind(...ids)
      .all<{ product_id: string; sku: string }>();
    return new Map((rows.results ?? []).filter((r) => !r.sku.startsWith('QA-')).map((r) => [r.product_id, r.sku]));
  } catch {
    return new Map();
  }
}
