// Pure part of "Nhập đơn ngoài" (orders closed on Facebook, Zalo, at the shop…).
// No D1, no `cloudflare:workers`: shared by the Admin page script (Excel/CSV
// mapping) and the server (AI answer checks, save validation), and unit-tested.
//
// Rules this module enforces:
//  - Nothing is invented. A value the AI returns that cannot be found in the
//    pasted text (phone, amounts, name) is dropped and the box stays empty.
//  - Product codes must exist in the catalog; otherwise the line keeps only the
//    words it was written with and the code stays empty for a person to pick.
//  - Price and stock are never taken from the catalog silently.

export const CHANNELS = ['facebook', 'zalo', 'tiktok', 'shopee', 'offline', 'other'] as const;
export type Channel = (typeof CHANNELS)[number];
export const CHANNEL_LABELS: Record<Channel, string> = {
  facebook: 'Facebook', zalo: 'Zalo', tiktok: 'TikTok', shopee: 'Shopee', offline: 'Tại cửa hàng', other: 'Khác',
};

export interface DraftLine { sku: string; text: string; qty: number | null; price: number | null }
export interface OrderDraft {
  channel: Channel | '';
  date: string; // YYYY-MM-DD (Vietnam), '' when unknown
  name: string;
  phone: string;
  address: string;
  lines: DraftLine[];
  shipping: number | null;
  paid: boolean | null;
  note: string;
  ref: string; // order code written in the source, if any
}

export interface CatalogEntry { sku: string; name: string; price: number; available: number; item_id: string }

export const emptyDraft = (): OrderDraft => ({
  channel: '', date: '', name: '', phone: '', address: '', lines: [], shipping: null, paid: null, note: '', ref: '',
});

/** Lower-case, no Vietnamese tone marks, single spaces. */
export function fold(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Vietnamese mobile/landline: 0xxxxxxxxx (10 digits) or +84 / 84 prefix. Returns 0-form or ''. */
export function normalizePhone(raw: string): string {
  let d = String(raw ?? '').replace(/[^\d+]/g, '');
  if (d.startsWith('+84')) d = '0' + d.slice(3);
  else if (/^84\d{9}$/.test(d)) d = '0' + d.slice(2);
  else if (/^[1-9]\d{8}$/.test(d)) d = '0' + d; // Excel drops the leading 0
  d = d.replace(/\+/g, '');
  return /^0\d{9}$/.test(d) ? d : '';
}

/** Every phone number written in the text, normalised. */
export function phonesIn(text: string): string[] {
  const out = new Set<string>();
  for (const m of String(text).matchAll(/(?:\+?84|0)[\d .-]{8,14}\d/g)) {
    const p = normalizePhone(m[0]);
    if (p) out.add(p);
  }
  return [...out];
}

/**
 * Every money amount written in the text, in đồng, reading Vietnamese shorthand:
 * 350k, 350 nghìn, 1tr2, 1,5tr, 2 triệu, 1.200.000, 1200000đ, 350.000 vnđ.
 * Plain small numbers (quantities) are included too: a caller checks presence only.
 */
export function amountsIn(text: string): number[] {
  const out = new Set<number>();
  const t = fold(text);
  const add = (n: number) => { if (Number.isFinite(n) && n >= 0) out.add(Math.round(n)); };
  // 1tr2, 1tr, 1,5tr, 2 trieu, 1 trieu 2
  for (const m of t.matchAll(/(\d+(?:[.,]\d+)?)\s*(?:tr|trieu|m)(?![a-z])\s*(\d{1,3})?/g)) {
    const base = Number(m[1].replace(',', '.'));
    let n = base * 1_000_000;
    if (m[2]) n += Number(m[2]) * 10 ** (6 - m[2].length);
    add(n);
  }
  // 350k, 350 nghin, 350 ngan, 350 ng
  for (const m of t.matchAll(/(\d+(?:[.,]\d+)?)\s*(?:k|nghin|ngan|ng)(?![a-z])/g)) add(Number(m[1].replace(',', '.')) * 1000);
  // 1.200.000 / 1,200,000 / 1200000 / 350000d
  for (const m of t.matchAll(/\d{1,3}(?:[.,]\d{3})+|\d+/g)) add(Number(m[0].replace(/[.,]/g, '')));
  return [...out];
}

const mentioned = (n: number, amounts: number[]) => amounts.includes(n);

/** Today's date in Vietnam as YYYY-MM-DD. */
export function vnToday(now = Date.now()): string {
  return new Date(now + 7 * 3_600_000).toISOString().slice(0, 10);
}

/** Accepts YYYY-MM-DD, DD/MM/YYYY, DD-MM-YY, DD/MM (current year) or an Excel serial. */
export function normalizeDate(raw: unknown, now = Date.now()): string {
  if (typeof raw === 'number' && raw > 30000 && raw < 80000) {
    return new Date(Date.UTC(1899, 11, 30) + Math.round(raw) * 86_400_000).toISOString().slice(0, 10);
  }
  const s = String(raw ?? '').trim();
  let y: number, mo: number, d: number;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
  else if ((m = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?/.exec(s))) {
    d = +m[1]; mo = +m[2];
    y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : +vnToday(now).slice(0, 4);
  } else return '';
  const iso = `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const dt = new Date(iso + 'T00:00:00Z');
  if (Number.isNaN(dt.getTime()) || dt.toISOString().slice(0, 10) !== iso) return '';
  if (iso > vnToday(now) || y < 2020) return '';
  return iso;
}

export function parseChannel(raw: unknown): Channel | '' {
  const s = fold(String(raw ?? ''));
  if (!s) return '';
  if (/\bfb\b|facebook|face|messenger|fanpage/.test(s)) return 'facebook';
  if (/zalo/.test(s)) return 'zalo';
  if (/tiktok|tik tok/.test(s)) return 'tiktok';
  if (/shopee/.test(s)) return 'shopee';
  if (/cua hang|tai shop|offline|truc tiep|showroom/.test(s)) return 'offline';
  if ((CHANNELS as readonly string[]).includes(s)) return s as Channel;
  return 'other';
}

/** Money cell from a sheet: 350000, "350.000", "350k", "1tr2". */
export function parseMoney(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) && raw >= 0 ? Math.round(raw) : null;
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const a = amountsIn(s);
  if (!a.length) return null;
  return Math.max(...a);
}

function positiveInt(raw: unknown, max = 10_000): number | null {
  const n = typeof raw === 'number' ? raw : Number(String(raw ?? '').replace(/[^\d]/g, ''));
  return Number.isSafeInteger(n) && n > 0 && n <= max ? n : null;
}

/** Find a catalog SKU by exact code (case/space-insensitive). */
export function findSku(code: string, catalog: CatalogEntry[]): CatalogEntry | null {
  const c = String(code ?? '').toUpperCase().replace(/\s+/g, '');
  if (!c) return null;
  return catalog.find((e) => e.sku.toUpperCase().replace(/\s+/g, '') === c) ?? null;
}

/** SKUs whose exact code is written somewhere in the text. */
export function skusIn(text: string, catalog: CatalogEntry[]): CatalogEntry[] {
  const t = String(text).toUpperCase().replace(/\s+/g, '');
  return catalog.filter((e) => e.sku.length >= 3 && t.includes(e.sku.toUpperCase().replace(/\s+/g, '')));
}

const clip = (s: unknown, n: number) => String(s ?? '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, n);

// ---------------------------------------------------------------- AI answer

export const ORDER_SCHEMA = {
  type: 'object',
  properties: {
    channel: { type: 'string' },
    date: { type: 'string' },
    name: { type: 'string' },
    phone: { type: 'string' },
    address: { type: 'string' },
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: { sku: { type: 'string' }, text: { type: 'string' }, qty: { type: 'number' }, price: { type: 'number' } },
        required: ['sku', 'text', 'qty', 'price'],
      },
    },
    shipping: { type: 'number' },
    paid: { type: 'string' },
    note: { type: 'string' },
    ref: { type: 'string' },
  },
  required: ['name', 'phone', 'address', 'items'],
} as const;

export const ORDER_SYSTEM = [
  'Bạn đọc một đơn hàng của cửa hàng gốm (tin nhắn khách hoặc ảnh chụp đơn) và chép thông tin ra JSON.',
  'CHỈ chép những gì có trong nội dung. Không đoán, không bịa. Thiếu thông tin nào thì để chuỗi rỗng "" hoặc số 0.',
  'name: tên người nhận. phone: số điện thoại đúng như viết. address: địa chỉ giao hàng đầy đủ như viết.',
  'items: mỗi món một dòng. sku: mã sản phẩm CHỈ khi mã đó nằm trong danh sách mã được cung cấp, nếu không thì "". text: tên món như khách viết. qty: số lượng (không ghi thì 0). price: đơn giá bằng đồng (350k = 350000, 1tr2 = 1200000), không ghi thì 0.',
  'shipping: phí ship bằng đồng, không ghi thì 0. paid: "yes" nếu nội dung nói đã chuyển khoản/đã thanh toán, "no" nếu nói COD/thu hộ/chưa thanh toán, còn lại "".',
  'channel: facebook, zalo, tiktok, shopee, offline (mua tại cửa hàng) nếu nội dung cho biết, nếu không thì "". date: ngày đặt dạng YYYY-MM-DD nếu có. ref: mã đơn nếu có. note: ghi chú của khách (giờ giao, gói quà...).',
  'Chỉ trả về JSON.',
].join('\n');

export function orderPrompt(source: string | null, catalog: CatalogEntry[]): string {
  const list = catalog.slice(0, 300).map((e) => `${e.sku}: ${e.name}`).join('\n');
  return `Danh sách mã sản phẩm của cửa hàng:\n${list || '(chưa có)'}\n\n` +
    (source ? `Nội dung đơn hàng:\n"""\n${source}\n"""` : 'Nội dung đơn hàng nằm trong ảnh đính kèm.');
}

/**
 * Turn an AI answer into a draft, keeping only what can be trusted.
 * `source` is the pasted text; for a photo it is null and values cannot be
 * cross-checked, so the page tells the person to compare with the photo.
 */
export function parseAiOrder(data: unknown, source: string | null, catalog: CatalogEntry[], now = Date.now()): OrderDraft | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const d = data as Record<string, unknown>;
  if (!('items' in d) && !('name' in d) && !('phone' in d)) return null;
  const out = emptyDraft();
  const text = source ?? '';
  const folded = fold(text);
  const amounts = source ? amountsIn(text) : [];
  const phones = source ? phonesIn(text) : [];

  const phone = normalizePhone(clip(d.phone, 30));
  if (phone && (!source || phones.includes(phone))) out.phone = phone;
  else if (source && phones.length === 1) out.phone = phones[0];

  const name = clip(d.name, 120);
  if (name && (!source || folded.includes(fold(name)))) out.name = name;
  const address = clip(d.address, 400);
  // An address is long and often re-punctuated: keep it when most of its words are in the text.
  if (address) {
    const words = fold(address).split(/[\s,.;]+/).filter((w) => w.length > 1);
    const hit = words.filter((w) => folded.includes(w)).length;
    if (!source || (words.length && hit / words.length >= 0.7)) out.address = address;
  }

  const ch = parseChannel(d.channel);
  if (ch && ch !== 'other') out.channel = ch;
  const date = normalizeDate(d.date, now);
  if (date) out.date = date;
  out.note = source ? '' : clip(d.note, 300);
  if (source) {
    const note = clip(d.note, 300);
    if (note && folded.includes(fold(note).slice(0, 20))) out.note = note;
  }
  const ref = clip(d.ref, 40);
  if (ref && (!source || folded.includes(fold(ref)))) out.ref = ref;
  const paid = fold(String(d.paid ?? ''));
  out.paid = paid === 'yes' ? true : paid === 'no' ? false : null;
  const ship = typeof d.shipping === 'number' ? Math.round(d.shipping) : null;
  if (ship && ship > 0 && (!source || mentioned(ship, amounts))) out.shipping = ship;
  else if (ship === 0 && source && /free ?ship|mien phi ship|mien ship|freeship/.test(folded)) out.shipping = 0;

  const items = Array.isArray(d.items) ? d.items.slice(0, 30) : [];
  const named = source ? skusIn(text, catalog) : [];
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const it = raw as Record<string, unknown>;
    const hit = findSku(clip(it.sku, 40), catalog);
    // From text the code must also be written there (or the product name is).
    const trusted = hit && (!source || named.includes(hit) || folded.includes(fold(hit.name)));
    const qty = positiveInt(it.qty, 1000);
    const price = typeof it.price === 'number' && it.price > 0 ? Math.round(it.price) : null;
    out.lines.push({
      sku: trusted ? hit.sku : '',
      text: clip(it.text, 160) || (trusted ? hit.name : ''),
      qty: qty && (!source || mentioned(qty, amounts) || qty === 1) ? qty : null,
      price: price && (!source || mentioned(price, amounts)) ? price : null,
    });
  }
  // A code written in the text the AI did not list still becomes a line.
  for (const e of named) if (!out.lines.some((l) => l.sku === e.sku)) out.lines.push({ sku: e.sku, text: e.name, qty: null, price: null });
  out.lines = out.lines.filter((l) => l.sku || l.text);
  return out;
}

// ------------------------------------------------------------ Excel / CSV

/** Column → field, by header words (tone marks and case ignored). */
const HEADER_ALIASES: Array<[keyof RowFields, RegExp]> = [
  ['ref', /^(ma don|so don|ma dh|order|don hang|ma don hang|stt don)$/],
  ['date', /^(ngay|ngay dat|ngay ban|ngay mua|thoi gian|date)$/],
  ['channel', /^(kenh|kenh ban|nguon|channel)$/],
  ['name', /^(ten|ten khach|ho ten|ho va ten|khach|khach hang|ten khach hang|nguoi nhan|ten nguoi nhan)$/],
  ['phone', /^(sdt|so dien thoai|dien thoai|dt|phone|so dt|sđt)$/],
  ['address', /^(dia chi|dia chi giao|dia chi nhan|dia chi giao hang|address)$/],
  ['sku', /^(ma sp|ma san pham|ma hang|sku|ma)$/],
  ['product', /^(san pham|ten sp|ten san pham|ten hang|mat hang|hang)$/],
  ['qty', /^(sl|so luong|qty|s\.l)$/],
  ['price', /^(gia|don gia|gia ban|gia sp)$/],
  ['shipping', /^(ship|phi ship|phi van chuyen|van chuyen|phi giao)$/],
  ['paid', /^(thanh toan|trang thai|tt|da thanh toan|hinh thuc thanh toan)$/],
  ['note', /^(ghi chu|note|luu y)$/],
];
export interface RowFields { ref: string; date: string; channel: string; name: string; phone: string; address: string; sku: string; product: string; qty: string; price: string; shipping: string; paid: string; note: string }

export interface SheetMapping { header: number; columns: Partial<Record<keyof RowFields, number>>; dropped: string[] }

/**
 * Find the header row (within the first 10 rows) and map columns by name, then
 * check each mapped column's values look like what the name says: a "SĐT"
 * column of empty cells, or a "Giá" column of words, is not trusted.
 */
export function mapSheet(rows: unknown[][]): SheetMapping | null {
  let best: SheetMapping | null = null;
  let bestScore = 0;
  for (let r = 0; r < Math.min(rows.length, 10); r++) {
    const cols: SheetMapping['columns'] = {};
    (rows[r] ?? []).forEach((cell, i) => {
      const h = fold(String(cell ?? '')).replace(/[:*]/g, '').trim();
      for (const [field, re] of HEADER_ALIASES) if (re.test(h) && cols[field] === undefined) { cols[field] = i; break; }
    });
    const score = Object.keys(cols).length;
    if (score > bestScore) { bestScore = score; best = { header: r, columns: cols, dropped: [] }; }
  }
  if (!best || bestScore < 2) return null;
  const body = rows.slice(best.header + 1).filter((row) => row.some((c) => String(c ?? '').trim()));
  const sample = (i: number) => body.map((row) => row[i]).filter((v) => String(v ?? '').trim() !== '');
  const shape: Partial<Record<keyof RowFields, (v: unknown) => boolean>> = {
    phone: (v) => normalizePhone(String(v)) !== '',
    qty: (v) => positiveInt(v) !== null,
    price: (v) => parseMoney(v) !== null,
    shipping: (v) => parseMoney(v) !== null,
    date: (v) => normalizeDate(v) !== '',
  };
  for (const [field, test] of Object.entries(shape) as Array<[keyof RowFields, (v: unknown) => boolean]>) {
    const i = best.columns[field];
    if (i === undefined) continue;
    const vals = sample(i);
    if (!vals.length || vals.filter(test).length / vals.length < 0.6) {
      delete best.columns[field];
      best.dropped.push(field);
    }
  }
  if (best.columns.name === undefined && best.columns.phone === undefined && best.columns.ref === undefined) return null;
  return best;
}

/**
 * Rows → orders. A row starts a new order when it has a different order code,
 * or (without codes) a name/phone; a row with only product cells adds a line to
 * the order above it.
 */
export function sheetToDrafts(rows: unknown[][], mapping: SheetMapping, catalog: CatalogEntry[], now = Date.now()): OrderDraft[] {
  const c = mapping.columns;
  const cell = (row: unknown[], f: keyof RowFields) => (c[f] === undefined ? '' : row[c[f]!]);
  const str = (row: unknown[], f: keyof RowFields, n = 300) => clip(cell(row, f), n);
  const drafts: OrderDraft[] = [];
  let cur: OrderDraft | null = null;
  for (const row of rows.slice(mapping.header + 1)) {
    if (!row.some((v) => String(v ?? '').trim())) continue;
    const ref = str(row, 'ref', 40), name = str(row, 'name', 120), phone = normalizePhone(String(cell(row, 'phone') ?? ''));
    const startsNew = !cur || (ref ? ref !== cur.ref : (name && name !== cur.name) || (phone && phone !== cur.phone));
    if (startsNew) {
      cur = emptyDraft();
      cur.ref = ref; cur.name = name; cur.phone = phone;
      cur.address = str(row, 'address', 400);
      cur.date = normalizeDate(cell(row, 'date'), now);
      const ch = parseChannel(cell(row, 'channel'));
      cur.channel = ch;
      cur.note = str(row, 'note', 300);
      const p = fold(String(cell(row, 'paid') ?? ''));
      cur.paid = !p ? null : /chua|cod|thu ho|no\b|khong/.test(p) ? false : /da|roi|ck|chuyen khoan|paid|yes|x/.test(p) ? true : null;
      cur.shipping = parseMoney(cell(row, 'shipping'));
      drafts.push(cur);
    }
    const sku = str(row, 'sku', 40), product = str(row, 'product', 160);
    if (sku || product) {
      const hit = findSku(sku, catalog);
      cur!.lines.push({ sku: hit ? hit.sku : '', text: product || (hit ? hit.name : sku), qty: positiveInt(cell(row, 'qty'), 1000), price: parseMoney(cell(row, 'price')) });
    }
    if (!startsNew && !cur!.address) cur!.address = str(row, 'address', 400);
  }
  return drafts.slice(0, 200);
}

/** CSV text → rows (RFC 4180, comma or semicolon). */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const first = src.split(/\r?\n/, 1)[0] ?? '';
  const sep = (first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? ';' : first.includes('\t') && !first.includes(',') ? '\t' : ',';
  const rows: string[][] = [];
  let row: string[] = [], field = '', q = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (q) {
      if (ch === '"') { if (src[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += ch;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

// ------------------------------------------------------------------ save

export interface SaveLine { sku: string; text: string; qty: number; price: number; skip_stock: boolean }
export interface SaveOrder {
  channel: Channel; date: string; name: string; phone: string; address: string;
  lines: SaveLine[]; shipping: number; paid: boolean; note: string; ref: string;
  allow_duplicate: boolean;
}

/** Check one order from the review form. Returns the cleaned order or a Vietnamese error. */
export function validateSave(raw: unknown, now = Date.now()): { ok: SaveOrder } | { error: string } {
  if (!raw || typeof raw !== 'object') return { error: 'Dữ liệu đơn không hợp lệ.' };
  const o = raw as Record<string, unknown>;
  const channel = String(o.channel ?? '');
  if (!(CHANNELS as readonly string[]).includes(channel)) return { error: 'Chọn kênh bán (Facebook, Zalo, tại cửa hàng…).' };
  const date = o.date ? normalizeDate(o.date, now) : vnToday(now);
  if (!date) return { error: 'Ngày đặt không hợp lệ (không nhận ngày trong tương lai).' };
  const name = clip(o.name, 120);
  const phoneRaw = clip(o.phone, 30);
  const phone = phoneRaw ? normalizePhone(phoneRaw) : '';
  if (phoneRaw && !phone) return { error: 'Số điện thoại không đúng dạng (10 số, bắt đầu bằng 0).' };
  const address = clip(o.address, 400);
  if (channel !== 'offline' && !name && !phone) return { error: 'Cần tên hoặc số điện thoại của khách.' };
  const shipping = o.shipping === '' || o.shipping == null ? 0 : Number(o.shipping);
  if (!Number.isSafeInteger(shipping) || shipping < 0 || shipping > 100_000_000) return { error: 'Phí ship không hợp lệ.' };
  const lines: SaveLine[] = [];
  for (const l of Array.isArray(o.lines) ? o.lines.slice(0, 50) : []) {
    if (!l || typeof l !== 'object') continue;
    const x = l as Record<string, unknown>;
    const sku = clip(x.sku, 40), text = clip(x.text, 160);
    if (!sku && !text) continue;
    const qty = Number(x.qty), price = Number(x.price);
    if (!Number.isSafeInteger(qty) || qty < 1 || qty > 1000) return { error: `Số lượng của "${sku || text}" chưa có hoặc không hợp lệ.` };
    if (x.price === '' || x.price == null || !Number.isSafeInteger(price) || price < 0 || price > 1_000_000_000) return { error: `Giá bán của "${sku || text}" chưa có hoặc không hợp lệ.` };
    lines.push({ sku, text, qty, price, skip_stock: x.skip_stock === true });
  }
  if (!lines.length) return { error: 'Đơn chưa có sản phẩm nào.' };
  return {
    ok: {
      channel: channel as Channel, date, name, phone, address, lines, shipping,
      paid: o.paid === true, note: clip(o.note, 300), ref: clip(o.ref, 40), allow_duplicate: o.allow_duplicate === true,
    },
  };
}

export const orderTotal = (o: Pick<SaveOrder, 'lines' | 'shipping'>) => o.lines.reduce((s, l) => s + l.qty * l.price, 0) + o.shipping;

/** SQLite created_at for the order: now when the date is today, else noon Vietnam time that day. */
export function createdAtFor(date: string, now = Date.now()): string {
  if (date === vnToday(now)) return new Date(now).toISOString().slice(0, 19).replace('T', ' ');
  return `${date} 05:00:00`;
}

/** Safe Drive/R2 file name part. */
export function safeName(name: string): string {
  const base = fold(name).replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return base || 'bang-chung';
}
