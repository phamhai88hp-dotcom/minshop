// Reads for the print pages (catalogue, báo giá). Read-only; QA items left out.
import { env } from 'cloudflare:workers';
import { getConfig, toMajorUnits } from '../../config';
import { productImageUrl } from '../products/image';

export interface PrintProduct {
  id: string; name: string; sku: string | null; price: number; description: string | null;
  images: string[]; height_mm: number | null; mouth_mm: number | null; body_mm: number | null; glaze: string | null; technique: string | null;
}

const base = () => getConfig().images?.baseUrl ?? '';
const dong = (minor: number) => Math.round(toMajorUnits(minor, getConfig().currency));

/** Active products for the picker, newest code first. */
export async function pickerProducts() {
  const r = await env.DB.prepare(
    `SELECT p.public_id AS id, p.name, p.price_cents, p.image_key, s.sku
       FROM products p LEFT JOIN nt_skus s ON s.product_id = p.public_id AND s.kind = 'product'
      WHERE p.active = 1 AND COALESCE(s.sku, '') NOT LIKE 'QA-%'
      ORDER BY s.sku IS NULL, s.sku LIMIT 500`,
  ).all<{ id: string; name: string; price_cents: number; image_key: string | null; sku: string | null }>();
  return (r.results ?? []).map((x) => ({ ...x, price: dong(x.price_cents), thumb: productImageUrl(x.image_key, base()) }));
}

/** The chosen products in the chosen order, with every photo (primary first). */
export async function printProducts(ids: string[]): Promise<PrintProduct[]> {
  if (!ids.length) return [];
  const marks = ids.map(() => '?').join(',');
  const [p, i] = await Promise.all([
    env.DB.prepare(
      `SELECT p.public_id AS id, p.name, p.price_cents, p.description, p.image_key, s.sku,
              f.height_mm, f.mouth_mm, f.body_mm, f.glaze, f.technique
         FROM products p LEFT JOIN nt_skus s ON s.product_id = p.public_id AND s.kind = 'product'
         LEFT JOIN nt_profiles f ON f.product_id = p.public_id
        WHERE p.public_id IN (${marks}) AND p.active = 1`,
    ).bind(...ids).all<Record<string, unknown>>(),
    env.DB.prepare(
      `SELECT p.public_id AS id, i.image_key FROM product_images i JOIN products p ON p.id = i.product_id
        WHERE p.public_id IN (${marks}) ORDER BY i.position, i.id`,
    ).bind(...ids).all<{ id: string; image_key: string }>(),
  ]);
  const byId = new Map((p.results ?? []).map((r) => [r.id as string, r]));
  return ids.flatMap((id) => {
    const r = byId.get(id);
    if (!r) return [];
    const keys = [r.image_key as string | null, ...(i.results ?? []).filter((x) => x.id === id).map((x) => x.image_key)].filter((k): k is string => !!k);
    return [{
      id, name: r.name as string, sku: r.sku as string | null, price: dong(r.price_cents as number), description: r.description as string | null,
      images: [...new Set(keys)].slice(0, 6).map((k) => productImageUrl(k, base())),
      height_mm: r.height_mm as number | null, mouth_mm: r.mouth_mm as number | null, body_mm: r.body_mm as number | null,
      glaze: r.glaze as string | null, technique: r.technique as string | null,
    }];
  });
}
