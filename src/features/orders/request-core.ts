// Pure part of the public order request form (/dat-hang) and the reply
// templates. No D1, no `cloudflare:workers`: unit-tested, and shared by the
// public page, the Admin request list and the template page.
//
// The public form is the only place a stranger can write to the shop, so this
// module is strict: every field has a length cap, control characters are
// removed, the phone must be a Vietnamese number, products must exist and be in
// stock, and prices always come from the shop's catalog, never from the form.
import { normalizePhone, CHANNELS, CHANNEL_LABELS, type Channel } from './external-core';

/** Provinces and cities after the 1 July 2025 merger (34 units). */
export const PROVINCES = [
  'Hà Nội', 'TP. Hồ Chí Minh', 'Hải Phòng', 'Đà Nẵng', 'Cần Thơ', 'Huế',
  'An Giang', 'Bắc Ninh', 'Cà Mau', 'Cao Bằng', 'Đắk Lắk', 'Điện Biên', 'Đồng Nai', 'Đồng Tháp',
  'Gia Lai', 'Hà Tĩnh', 'Hưng Yên', 'Khánh Hòa', 'Lai Châu', 'Lâm Đồng', 'Lạng Sơn', 'Lào Cai',
  'Nghệ An', 'Ninh Bình', 'Phú Thọ', 'Quảng Ngãi', 'Quảng Ninh', 'Quảng Trị', 'Sơn La', 'Tây Ninh',
  'Thái Nguyên', 'Thanh Hóa', 'Tuyên Quang', 'Vĩnh Long',
] as const;

export const PAYMENTS = { cod: 'Nhận hàng rồi trả tiền (COD)', bank: 'Chuyển khoản trước' } as const;
export type Payment = keyof typeof PAYMENTS;

export const MAX_LINES = 5;
export const MAX_QTY = 20;

/** What the public form may offer: active, in stock, priced. */
export interface ShopItem { item_id: string; sku: string; name: string; price: number; available: number; slug: string }
export interface RequestLine { item_id: string; sku: string; name: string; qty: number; price: number }
export interface OrderRequest {
  name: string; phone: string; province: string; ward: string; street: string;
  lines: RequestLine[]; subtotal: number; payment: Payment; channel: Channel; note: string;
}

/** One line of text: no control characters, single spaces, capped. */
export function clean(raw: unknown, max: number): string {
  // eslint-disable-next-line no-control-regex
  return String(raw ?? '').replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** Multi-line note: keeps line breaks, nothing else invisible. */
export function cleanNote(raw: unknown, max: number): string {
  // eslint-disable-next-line no-control-regex
  return String(raw ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f​-‏‪-‮⁦-⁩]/g, ' ')
    .split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
}

type Field = (name: string) => unknown;

/**
 * Check a submitted form. `get` reads one field, `all` reads a repeated one
 * (item/qty pairs). Returns the request or the first error, in Vietnamese,
 * written for the shopper.
 */
export function validateRequest(get: Field, all: (name: string) => unknown[], items: ShopItem[]): { ok: OrderRequest } | { error: string; field: string } {
  const name = clean(get('name'), 80);
  if (name.length < 2) return { error: 'Vui lòng nhập họ tên người nhận.', field: 'name' };
  const phone = normalizePhone(clean(get('phone'), 20));
  if (!phone) return { error: 'Số điện thoại chưa đúng. Ví dụ: 0912 345 678.', field: 'phone' };
  const province = clean(get('province'), 40);
  if (!(PROVINCES as readonly string[]).includes(province)) return { error: 'Vui lòng chọn Tỉnh/Thành phố.', field: 'province' };
  const ward = clean(get('ward'), 80);
  if (ward.length < 2) return { error: 'Vui lòng nhập Phường/Xã.', field: 'ward' };
  const street = clean(get('street'), 160);
  if (street.length < 3) return { error: 'Vui lòng nhập số nhà, tên đường.', field: 'street' };
  const payment = String(get('payment') ?? '');
  if (payment !== 'cod' && payment !== 'bank') return { error: 'Vui lòng chọn cách thanh toán.', field: 'payment' };
  const ch = String(get('channel') ?? 'other');
  const channel = ((CHANNELS as readonly string[]).includes(ch) ? ch : 'other') as Channel;

  const ids = all('item').slice(0, MAX_LINES).map((v) => String(v ?? ''));
  const qtys = all('qty').slice(0, MAX_LINES);
  const merged = new Map<string, number>();
  for (const [i, id] of ids.entries()) {
    if (!id) continue;
    const q = Number.parseInt(String(qtys[i] ?? '1'), 10);
    if (!Number.isInteger(q) || q < 1 || q > MAX_QTY) return { error: `Số lượng từ 1 đến ${MAX_QTY}.`, field: 'qty' };
    merged.set(id, (merged.get(id) ?? 0) + q);
  }
  if (!merged.size) return { error: 'Vui lòng chọn ít nhất một sản phẩm.', field: 'item' };
  const lines: RequestLine[] = [];
  for (const [id, qty] of merged) {
    const it = items.find((x) => x.item_id === id);
    if (!it) return { error: 'Có sản phẩm không còn bán. Vui lòng chọn lại.', field: 'item' };
    if (qty > it.available) return { error: `"${it.name}" chỉ còn ${it.available} sản phẩm.`, field: 'qty' };
    lines.push({ item_id: it.item_id, sku: it.sku, name: it.name, qty, price: it.price });
  }
  const subtotal = lines.reduce((s, l) => s + l.qty * l.price, 0);
  return { ok: { name, phone, province, ward, street, lines, subtotal, payment, channel, note: cleanNote(get('note'), 500) } };
}

export const vnd = (n: number) => n.toLocaleString('vi-VN') + 'đ';

/**
 * The block the owner pastes into GHN/GHTK (or reads out on the phone): one
 * fact per line, in the order the carrier forms ask for them.
 */
export function requestSummary(r: OrderRequest, weightGrams: number | null): string {
  const rows = [
    `Người nhận: ${r.name}`,
    `SĐT: ${r.phone}`,
    `Địa chỉ: ${r.street}, ${r.ward}, ${r.province}`,
    'Hàng:',
    ...r.lines.map((l) => `- ${l.name} (${l.sku}) x ${l.qty} = ${vnd(l.qty * l.price)}`),
    `Tiền hàng: ${vnd(r.subtotal)} (chưa gồm ship)`,
    `Thanh toán: ${PAYMENTS[r.payment]}`,
  ];
  if (weightGrams) rows.push(`Khối lượng hàng: khoảng ${(weightGrams / 1000).toLocaleString('vi-VN')} kg (chưa gồm thùng)`);
  rows.push('Ghi chú giao: Hàng gốm dễ vỡ, cho xem hàng');
  if (r.note) rows.push(`Khách ghi: ${r.note.replace(/\n/g, ' / ')}`);
  rows.push(`Kênh: ${CHANNEL_LABELS[r.channel]}`);
  return rows.join('\n');
}

// ------------------------------------------------------------ reply templates

export interface TemplateProduct {
  name: string; sku: string; price: number; available: number; slug: string;
  height_mm: number | null; mouth_mm: number | null; body_mm: number | null;
  glaze: string | null; technique: string | null;
}

const cm = (mm: number | null) => (mm ? `${(mm / 10).toLocaleString('vi-VN')} cm` : '');

/** Placeholders a template may use, with what each becomes. */
export const PLACEHOLDERS: Record<string, string> = {
  ten: 'tên sản phẩm', ma: 'mã SKU', gia: 'giá bán', ton: 'số còn trong kho', cao: 'chiều cao', mieng: 'đường kính miệng',
  than: 'đường kính thân', men: 'men', ky_thuat: 'kỹ thuật', link: 'link sản phẩm', link_dat: 'link đặt hàng',
};

/**
 * Fill {placeholders} from the chosen product. A value the shop has not
 * entered becomes "[chưa có …]" so the owner sees the gap before sending,
 * instead of the template inventing a number. Unknown {words} stay as typed.
 */
export function fillTemplate(body: string, p: TemplateProduct | null, origin: string, techniqueLabels: Record<string, string>): string {
  const v: Record<string, string> = p ? {
    ten: p.name, ma: p.sku, gia: vnd(p.price), ton: String(p.available),
    cao: cm(p.height_mm), mieng: cm(p.mouth_mm), than: cm(p.body_mm),
    men: p.glaze ?? '', ky_thuat: p.technique ? (techniqueLabels[p.technique] ?? '') : '',
    link: `${origin}/products/${p.slug}`, link_dat: `${origin}/dat-hang?sp=${encodeURIComponent(p.slug)}`,
  } : { link_dat: `${origin}/dat-hang` };
  return body.replace(/\{([a-z_]+)\}/g, (all, key: string) => {
    if (!(key in PLACEHOLDERS)) return all;
    const val = v[key];
    return val ? val : `[chưa có ${PLACEHOLDERS[key]}]`;
  });
}
