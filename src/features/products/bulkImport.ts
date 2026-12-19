// "Nhập hàng loạt": a list of products prepared ahead (e.g. read from the shop's
// Facebook export and approved by the owner) is stored in D1 under
// nt_ai_runtime key "bulk_import:<id>". The Admin page shows it, the owner picks
// the photo/video files on their computer, and the browser creates each product
// through the normal "Thêm sản phẩm" path (hidden), then sends its originals to
// Drive. This module only validates the stored list; nothing here writes.
import type { D1Database } from '@cloudflare/workers-types';

export interface BulkItem {
  sku: string;
  name: string;
  description: string;
  /** VND; null = not stated in the source, owner fills it in later. */
  price: number | null;
  stock: number | null;
  height_mm: number | null;
  mouth_mm: number | null;
  body_mm: number | null;
  /** File names (no folders) to upload as originals for this SKU. */
  files: string[];
  note: string;
}

export interface BulkList {
  id: string;
  title: string;
  items: BulkItem[];
}

const SKU = /^[A-Za-z0-9][A-Za-z0-9_-]{1,31}$/;
const FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const num = (v: unknown, max: number) =>
  v === null || v === undefined || v === '' ? null : Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) <= max ? (v as number) : NaN;

/** Validate one stored list. Returns a user-facing error string when it is unusable. */
export function parseBulkList(id: string, raw: string): BulkList | string {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return 'Danh sách nhập bị lỗi định dạng.';
  }
  if (!data || typeof data !== 'object' || !Array.isArray((data as { items?: unknown }).items)) return 'Danh sách nhập không có mục nào.';
  const d = data as { title?: unknown; items: unknown[] };
  if (d.items.length === 0 || d.items.length > 100) return 'Danh sách nhập cần từ 1 đến 100 sản phẩm.';
  const items: BulkItem[] = [];
  const seen = new Set<string>();
  for (const [i, it] of d.items.entries()) {
    const row = (it ?? {}) as Record<string, unknown>;
    const sku = str(row.sku, 32);
    const name = str(row.name, 200);
    if (!SKU.test(sku)) return `Dòng ${i + 1}: mã sản phẩm không hợp lệ.`;
    if (seen.has(sku.toLowerCase())) return `Dòng ${i + 1}: mã ${sku} bị trùng.`;
    seen.add(sku.toLowerCase());
    if (!name) return `Dòng ${i + 1}: thiếu tên sản phẩm.`;
    const price = num(row.price, 1_000_000_000);
    const stock = num(row.stock, 100_000);
    const dims = [row.height_mm, row.mouth_mm, row.body_mm].map((v) => num(v, 100_000));
    if ([price, stock, ...dims].some((n) => Number.isNaN(n)) || dims.some((n) => n === 0)) return `Dòng ${i + 1}: số không hợp lệ.`;
    const files = Array.isArray(row.files) ? row.files.map((f) => str(f, 121)) : [];
    if (files.length > 20 || files.some((f) => !FILE.test(f))) return `Dòng ${i + 1}: tên file không hợp lệ.`;
    items.push({
      sku,
      name,
      description: str(row.description, 4000),
      price,
      stock,
      height_mm: dims[0],
      mouth_mm: dims[1],
      body_mm: dims[2],
      files,
      note: str(row.note, 300),
    });
  }
  return { id, title: str(d.title, 200) || 'Danh sách nhập', items };
}

/** All stored lists (normally one), newest key last. */
export async function loadBulkLists(db: D1Database): Promise<Array<BulkList | { id: string; error: string }>> {
  const { results } = await db
    .prepare("SELECT key, value FROM nt_ai_runtime WHERE key LIKE 'bulk_import:%' ORDER BY key LIMIT 5")
    .all<{ key: string; value: string }>();
  return results.map((r) => {
    const id = r.key.slice('bulk_import:'.length);
    const parsed = parseBulkList(id, r.value);
    return typeof parsed === 'string' ? { id, error: parsed } : parsed;
  });
}

/** sku -> product public id for SKUs that already exist (case-insensitive). */
export async function existingSkus(db: D1Database, skus: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < skus.length; i += 50) {
    const part = skus.slice(i, i + 50);
    if (!part.length) continue;
    const { results } = await db
      .prepare(`SELECT sku, product_id FROM nt_skus WHERE kind='product' AND sku COLLATE NOCASE IN (${part.map(() => '?').join(',')})`)
      .bind(...part)
      .all<{ sku: string; product_id: string }>();
    for (const r of results) out.set(r.sku.toLowerCase(), r.product_id);
  }
  return out;
}
