/**
 * Catalogue + báo giá (mục 9). Pure: reads the choices from the URL and does the
 * sums; no DB, no UI. Everything is a GET, so printing never writes anything.
 */

export const TEMPLATES = [
  { key: 'chi-tiet', label: 'Chi tiết: 1 sản phẩm/trang, ảnh lớn', perPage: 1 },
  { key: 'luoi', label: 'Lưới: 4 sản phẩm/trang', perPage: 4 },
] as const;
export type Template = (typeof TEMPLATES)[number]['key'];

export const MAX_ITEMS = 60;
export const MAX_QTY = 9999;
export const MAX_DISCOUNT = 90;

export interface Selection {
  kind: 'catalogue' | 'quote';
  template: Template;
  showPrice: boolean;
  title: string;
  items: { id: string; qty: number }[];
  discountPct: number;
  customer: string;
  validDays: number;
}

const ID = /^prod_[a-z0-9]{4,40}$/;
const text = (v: string | null, max: number) => (v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const int = (v: string | null, min: number, max: number, fallback: number) => {
  const n = Math.round(Number((v ?? '').replace(',', '.')));
  return Number.isFinite(n) && (v ?? '').trim() !== '' ? Math.min(Math.max(n, min), max) : fallback;
};

export function parseSelection(q: URLSearchParams): Selection {
  const kind = q.get('loai') === 'bao-gia' ? 'quote' : 'catalogue';
  const template = TEMPLATES.some((t) => t.key === q.get('mau')) ? (q.get('mau') as Template) : 'luoi';
  const seen = new Set<string>();
  const items: Selection['items'] = [];
  for (const id of q.getAll('sp')) {
    if (!ID.test(id) || seen.has(id) || items.length >= MAX_ITEMS) continue;
    seen.add(id);
    items.push({ id, qty: int(q.get('sl_' + id), 1, MAX_QTY, 1) });
  }
  const pct = Number((q.get('giam') ?? '').replace(',', '.'));
  return {
    kind,
    template,
    showPrice: kind === 'quote' || q.get('gia') === '1',
    title: text(q.get('tieu_de'), 80),
    items,
    discountPct: Number.isFinite(pct) ? Math.min(Math.max(Math.round(pct * 10) / 10, 0), MAX_DISCOUNT) : 0,
    customer: text(q.get('khach'), 80),
    validDays: int(q.get('hieu_luc'), 1, 90, 7),
  };
}

export interface QuoteLine { price: number; qty: number }

/** Sum, discount (rounded to whole đồng) and total of a quote. */
export function quoteTotals(lines: QuoteLine[], discountPct: number) {
  const subtotal = lines.reduce((s, l) => s + l.price * l.qty, 0);
  const discount = Math.round((subtotal * discountPct) / 100);
  return { subtotal, discount, total: subtotal - discount };
}

/** The opening paragraphs of a product description, without markdown and the spec block. */
export function shortDescription(md: string | null, max = 320): string {
  const body = (md ?? '').split(/\n\s*\**\s*Thông số/i)[0];
  const plain = body
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_#>`]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (plain.length <= max) return plain;
  const cut = plain.slice(0, max);
  return cut.slice(0, Math.max(cut.lastIndexOf('. ') + 1, cut.lastIndexOf(' '))).trim() + '…';
}

const TECHNIQUE: Record<string, string> = { relief: 'Vuốt đắp nổi', 'wheel-painted': 'Vuốt vẽ tay', 'mold-painted': 'Khuôn vẽ tay', rustic: 'Gốm mộc' };
const cm = (mm: number | null | undefined) => (mm && mm > 0 ? (mm / 10).toLocaleString('vi-VN', { maximumFractionDigits: 1 }) + ' cm' : '');

/** Measured specs only; empty values are left out, never guessed. */
export function specs(p: { height_mm?: number | null; mouth_mm?: number | null; body_mm?: number | null; glaze?: string | null; technique?: string | null }): [string, string][] {
  const rows: [string, string][] = [
    ['Cao', cm(p.height_mm)],
    ['Miệng', cm(p.mouth_mm)],
    ['Thân', cm(p.body_mm)],
    ['Men', (p.glaze ?? '').trim()],
    ['Kỹ thuật', TECHNIQUE[p.technique ?? ''] ?? ''],
  ];
  return rows.filter(([, v]) => v);
}

/** Split into pages of `size`. */
export function pages<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}
