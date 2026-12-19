// Pure part of "Phân tích khách hàng" (no D1, no `cloudflare:workers`).
//
// Admin sees everything as before. Only the AI payload is anonymised: a
// customer becomes a code (KH-0012), the address shrinks to the province, and
// names, phones, emails and street addresses never leave D1. `assertNoPii`
// re-checks the finished payload against every raw value before it is sent.
import { fold } from '../orders/external-core';

export interface AnalysisLine {
  order_id: number;
  created_vn: string; // 'YYYY-MM-DD HH:MM' Vietnam time
  status: string;
  channel: string; // 'web' for website orders
  total: number; // đồng, after refunds
  gross?: number; // đồng, before refunds (what a cancelled order was worth)
  shipping: number;
  email: string | null;
  ship_address: string | null;
  sku: string | null;
  item: string;
  qty: number;
  price: number; // đồng
}

/** Who the customer is: phone, else email, else name. Null = walk-in with no details. */
export function customerKey(email: string | null, shipAddress: string | null): string | null {
  let a: Record<string, unknown> = {};
  try { a = shipAddress ? JSON.parse(shipAddress) : {}; } catch { /* legacy */ }
  const phone = String(a.phone ?? '').replace(/\D/g, '');
  if (phone.length >= 9) return 'p:' + phone.slice(-9);
  if (email && email.includes('@')) return 'e:' + email.trim().toLowerCase();
  const name = fold(String(a.name ?? ''));
  if (name && !/^(khach le|khach|kh le)$/.test(name)) return 'n:' + name;
  return null;
}

// Provinces/cities after the July 2025 merger, plus the pre-merger names people still write.
const PROVINCES = [
  'Hà Nội', 'Hồ Chí Minh', 'Hải Phòng', 'Đà Nẵng', 'Cần Thơ', 'Huế', 'Lai Châu', 'Điện Biên', 'Sơn La', 'Lạng Sơn', 'Quảng Ninh',
  'Thanh Hóa', 'Nghệ An', 'Hà Tĩnh', 'Cao Bằng', 'Tuyên Quang', 'Lào Cai', 'Thái Nguyên', 'Phú Thọ', 'Bắc Ninh', 'Hưng Yên',
  'Ninh Bình', 'Quảng Trị', 'Quảng Ngãi', 'Gia Lai', 'Khánh Hòa', 'Lâm Đồng', 'Đắk Lắk', 'Đồng Nai', 'Tây Ninh', 'Vĩnh Long',
  'Đồng Tháp', 'Cà Mau', 'An Giang',
  'Hà Giang', 'Yên Bái', 'Bắc Kạn', 'Vĩnh Phúc', 'Bắc Giang', 'Hòa Bình', 'Hải Dương', 'Thái Bình', 'Hà Nam', 'Nam Định',
  'Quảng Bình', 'Thừa Thiên Huế', 'Quảng Nam', 'Kon Tum', 'Bình Định', 'Phú Yên', 'Ninh Thuận', 'Bình Thuận', 'Đắk Nông',
  'Bình Phước', 'Bình Dương', 'Bà Rịa - Vũng Tàu', 'Vũng Tàu', 'Long An', 'Tiền Giang', 'Bến Tre', 'Trà Vinh', 'Hậu Giang',
  'Sóc Trăng', 'Bạc Liêu', 'Kiên Giang', 'Sài Gòn', 'TP HCM', 'HCM',
];
const ALIASES: Record<string, string> = { 'Thừa Thiên Huế': 'Huế', 'Sài Gòn': 'Hồ Chí Minh', 'TP HCM': 'Hồ Chí Minh', HCM: 'Hồ Chí Minh', 'Vũng Tàu': 'Bà Rịa - Vũng Tàu' };
const FOLDED = PROVINCES.map((p) => [p, fold(p).replace(/-/g, ' ').replace(/\s+/g, ' ')] as const);

/** The province named in an address (the last one written), or '' when none. */
export function provinceOf(shipAddress: string | null): string {
  let a: Record<string, unknown> = {};
  try { a = shipAddress ? JSON.parse(shipAddress) : {}; } catch { return ''; }
  const text = ' ' + fold([a.line1, a.line2, a.city, a.state].filter(Boolean).join(', ')).replace(/[-.,;/]/g, ' ').replace(/\s+/g, ' ') + ' ';
  let best = '', at = -1;
  for (const [name, f] of FOLDED) {
    const i = text.lastIndexOf(' ' + f + ' ');
    if (i > at || (i === at && i >= 0 && f.length > fold(best).length)) { best = name; at = i; }
  }
  return at < 0 ? '' : ALIASES[best] ?? best;
}

export interface Analysis {
  period: { from: string; to: string };
  orders: number;
  revenue: number;
  avgOrder: number;
  customers: number;
  repeatCustomers: number;
  repeatRevenueShare: number; // 0..1
  anonymousOrders: number;
  byMonth: Array<{ month: string; orders: number; revenue: number }>;
  byChannel: Array<{ channel: string; orders: number; revenue: number }>;
  byProvince: Array<{ province: string; orders: number; revenue: number }>;
  topItems: Array<{ sku: string; item: string; qty: number; revenue: number }>;
  pairs: Array<{ a: string; b: string; orders: number }>;
  topCustomers: Array<{ key: string; orders: number; revenue: number; first: string; last: string; channels: string[]; province: string }>;
  avgDaysBetweenOrders: number | null;
  cancelled: {
    orders: number;
    value: number; // đồng the cancelled orders were worth
    rate: number; // 0..1 of all orders placed
    byChannel: Array<{ channel: string; orders: number; value: number; rate: number }>;
    topItems: Array<{ sku: string; item: string; qty: number; orders: number }>;
    repeatCancellers: number; // customers with 2+ cancelled orders
  };
}

const CANCELLED = new Set(['canceled', 'cancelled', 'failed', 'refunded']);

export function analyse(lines: AnalysisLine[]): Analysis {
  const orders = new Map<number, { line: AnalysisLine; key: string | null; skus: Set<string> }>();
  const items = new Map<string, { sku: string; item: string; qty: number; revenue: number }>();
  const cancelled = new Map<number, { line: AnalysisLine; key: string | null; items: Map<string, { sku: string; item: string; qty: number }> }>();
  const placedByChannel = new Map<string, number>();
  const seen = new Set<number>();
  for (const l of lines) {
    if (!seen.has(l.order_id)) { seen.add(l.order_id); placedByChannel.set(l.channel || 'web', (placedByChannel.get(l.channel || 'web') ?? 0) + 1); }
    if (CANCELLED.has(l.status)) {
      let c = cancelled.get(l.order_id);
      if (!c) { c = { line: l, key: customerKey(l.email, l.ship_address), items: new Map() }; cancelled.set(l.order_id, c); }
      const id = l.sku || l.item;
      const it = c.items.get(id) ?? { sku: l.sku ?? '', item: l.item, qty: 0 };
      it.qty += l.qty; c.items.set(id, it);
      continue;
    }
    let o = orders.get(l.order_id);
    if (!o) { o = { line: l, key: customerKey(l.email, l.ship_address), skus: new Set() }; orders.set(l.order_id, o); }
    const id = l.sku || l.item;
    o.skus.add(id);
    const it = items.get(id) ?? { sku: l.sku ?? '', item: l.item, qty: 0, revenue: 0 };
    it.qty += l.qty; it.revenue += l.qty * l.price; items.set(id, it);
  }
  const all = [...orders.values()];
  const sum = (xs: Array<{ line: AnalysisLine }>) => xs.reduce((s, o) => s + o.line.total, 0);
  const group = <K extends string>(f: (o: (typeof all)[number]) => K) => {
    const m = new Map<K, typeof all>();
    for (const o of all) { const k = f(o); m.set(k, [...(m.get(k) ?? []), o]); }
    return m;
  };
  const revenue = sum(all);
  const cust = group((o) => o.key ?? '');
  cust.delete('');
  const repeat = [...cust.values()].filter((os) => os.length >= 2);
  const gaps: number[] = [];
  for (const os of repeat) {
    const ds = os.map((o) => Date.parse(o.line.created_vn.slice(0, 10))).sort((a, b) => a - b);
    for (let i = 1; i < ds.length; i++) gaps.push((ds[i] - ds[i - 1]) / 86_400_000);
  }
  const pairCount = new Map<string, number>();
  for (const o of all) {
    const s = [...o.skus].sort();
    for (let i = 0; i < s.length; i++) for (let j = i + 1; j < s.length; j++) {
      const k = s[i] + '\u0000' + s[j]; pairCount.set(k, (pairCount.get(k) ?? 0) + 1);
    }
  }
  const dates = all.map((o) => o.line.created_vn.slice(0, 10)).sort();
  const rows = <K extends string>(m: Map<K, typeof all>, name: string) =>
    [...m.entries()].map(([k, os]) => ({ [name]: k, orders: os.length, revenue: sum(os) })).sort((a, b) => b.revenue - a.revenue);
  return {
    period: { from: dates[0] ?? '', to: dates[dates.length - 1] ?? '' },
    orders: all.length,
    revenue,
    avgOrder: all.length ? Math.round(revenue / all.length) : 0,
    customers: cust.size,
    repeatCustomers: repeat.length,
    repeatRevenueShare: revenue ? repeat.reduce((s, os) => s + sum(os), 0) / revenue : 0,
    anonymousOrders: all.filter((o) => !o.key).length,
    byMonth: rows(group((o) => o.line.created_vn.slice(0, 7)), 'month').sort((a, b) => String(a.month).localeCompare(String(b.month))) as Analysis['byMonth'],
    byChannel: rows(group((o) => o.line.channel || 'web'), 'channel') as Analysis['byChannel'],
    byProvince: rows(group((o) => provinceOf(o.line.ship_address) || 'Không rõ'), 'province') as Analysis['byProvince'],
    topItems: [...items.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 15),
    pairs: [...pairCount.entries()].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, 10)
      .map(([k, n]) => { const [a, b] = k.split('\u0000'); return { a, b, orders: n }; }),
    topCustomers: [...cust.entries()].map(([key, os]) => {
      const ds = os.map((o) => o.line.created_vn.slice(0, 10)).sort();
      return {
        key, orders: os.length, revenue: sum(os), first: ds[0], last: ds[ds.length - 1],
        channels: [...new Set(os.map((o) => o.line.channel || 'web'))],
        province: provinceOf(os[os.length - 1].line.ship_address),
      };
    }).sort((a, b) => b.revenue - a.revenue || b.orders - a.orders).slice(0, 30),
    avgDaysBetweenOrders: gaps.length ? Math.round(gaps.reduce((s, g) => s + g, 0) / gaps.length) : null,
    cancelled: cancelledSummary([...cancelled.values()], seen.size, placedByChannel),
  };
}

function cancelledSummary(
  cs: Array<{ line: AnalysisLine; key: string | null; items: Map<string, { sku: string; item: string; qty: number }> }>,
  placed: number, placedByChannel: Map<string, number>,
): Analysis['cancelled'] {
  const worth = (c: (typeof cs)[number]) => c.line.gross ?? c.line.total;
  const ch = new Map<string, { orders: number; value: number }>();
  const items = new Map<string, { sku: string; item: string; qty: number; orders: number }>();
  const byKey = new Map<string, number>();
  for (const c of cs) {
    const k = c.line.channel || 'web';
    const e = ch.get(k) ?? { orders: 0, value: 0 }; e.orders++; e.value += worth(c); ch.set(k, e);
    for (const [id, it] of c.items) {
      const x = items.get(id) ?? { ...it, qty: 0, orders: 0 }; x.qty += it.qty; x.orders++; items.set(id, x);
    }
    if (c.key) byKey.set(c.key, (byKey.get(c.key) ?? 0) + 1);
  }
  return {
    orders: cs.length,
    value: cs.reduce((s, c) => s + worth(c), 0),
    rate: placed ? cs.length / placed : 0,
    byChannel: [...ch.entries()].map(([channel, e]) => ({ channel, ...e, rate: e.orders / (placedByChannel.get(channel) || 1) })).sort((a, b) => b.orders - a.orders),
    topItems: [...items.values()].sort((a, b) => b.orders - a.orders || b.qty - a.qty).slice(0, 10),
    repeatCancellers: [...byKey.values()].filter((n) => n >= 2).length,
  };
}

/** What the AI receives: numbers, codes, provinces, product names. No customer identity. */
export function aiPayload(a: Analysis, codeOf: (key: string) => string) {
  return {
    period: a.period, orders: a.orders, revenue_vnd: a.revenue, avg_order_vnd: a.avgOrder,
    customers: a.customers, repeat_customers: a.repeatCustomers, repeat_revenue_share: Math.round(a.repeatRevenueShare * 100) / 100,
    orders_without_customer_details: a.anonymousOrders, avg_days_between_repeat_orders: a.avgDaysBetweenOrders,
    by_month: a.byMonth, by_channel: a.byChannel, by_province: a.byProvince,
    top_items: a.topItems, bought_together: a.pairs,
    cancelled: { orders: a.cancelled.orders, value_vnd: a.cancelled.value, rate: Math.round(a.cancelled.rate * 100) / 100, by_channel: a.cancelled.byChannel.map((c) => ({ ...c, rate: Math.round(c.rate * 100) / 100 })), items: a.cancelled.topItems, customers_with_2plus_cancelled: a.cancelled.repeatCancellers },
    top_customers: a.topCustomers.map((c) => ({ code: codeOf(c.key), orders: c.orders, revenue_vnd: c.revenue, first: c.first, last: c.last, channels: c.channels, province: c.province })),
  };
}

/**
 * Last line of defence before anything goes to the AI: no phone number, email
 * or customer name/street from the raw orders may appear in the payload.
 * Returns the offending kind, or null when clean.
 */
export function findPii(payload: unknown, lines: AnalysisLine[]): string | null {
  const text = JSON.stringify(payload);
  const folded = fold(text);
  if (/(?:\+?84|0)\d{9}\b/.test(text.replace(/[\s.-]/g, ''))) return 'phone';
  if (/[^\s"@]+@[^\s"@]+\.[a-z]{2,}/i.test(text)) return 'email';
  for (const l of lines) {
    let a: Record<string, unknown> = {};
    try { a = l.ship_address ? JSON.parse(l.ship_address) : {}; } catch { continue; }
    const name = fold(String(a.name ?? ''));
    if (name.length >= 4 && !/^(khach le|khach)$/.test(name) && folded.includes(name)) return 'name';
    const street = fold(String(a.line1 ?? ''));
    if (street.length >= 8 && folded.includes(street)) return 'address';
  }
  return null;
}

export const INSIGHT_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    findings: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, detail: { type: 'string' } }, required: ['title', 'detail'] } },
    actions: { type: 'array', items: { type: 'string' } },
  },
  required: ['summary', 'findings', 'actions'],
} as const;

export const INSIGHT_SYSTEM = [
  'Bạn là trợ lý phân tích bán hàng cho một cửa hàng gốm trang trí nhỏ ở Việt Nam (bán qua web, Facebook, Zalo, TikTok và tại cửa hàng).',
  'Chỉ dùng số liệu được cung cấp. Không bịa số, không đoán thông tin không có. Số liệu ít thì nói rõ là chưa đủ để kết luận.',
  'Khách hàng chỉ có mã (KH-xxxx). Gọi khách bằng mã đó.',
  'Viết tiếng Việt, ngắn gọn, dễ hiểu, không văn hoa. Tiền viết dạng 1.250.000 đ.',
  'Doanh thu đã trừ đơn huỷ. Mục cancelled là đơn huỷ: tỉ lệ huỷ theo kênh, món hay bị huỷ.',
  'summary: 2–3 câu tóm tắt. findings: 3–6 điều đáng chú ý (kênh, khách mua lại, mặt hàng, món hay mua cùng, tỉnh/thành, xu hướng theo tháng, đơn huỷ). actions: 2–5 việc cụ thể nên làm tiếp.',
  'Chỉ trả về JSON.',
].join('\n');

export interface Insight { summary: string; findings: Array<{ title: string; detail: string }>; actions: string[] }

export function parseInsight(d: unknown): Insight | null {
  if (!d || typeof d !== 'object') return null;
  const o = d as Record<string, unknown>;
  const s = (v: unknown, n: number) => String(v ?? '').trim().slice(0, n);
  const summary = s(o.summary, 800);
  const findings = (Array.isArray(o.findings) ? o.findings : []).slice(0, 8)
    .map((f) => ({ title: s((f as Record<string, unknown>)?.title, 120), detail: s((f as Record<string, unknown>)?.detail, 600) })).filter((f) => f.title && f.detail);
  const actions = (Array.isArray(o.actions) ? o.actions : []).slice(0, 6).map((x) => s(x, 300)).filter(Boolean);
  if (!summary || !findings.length) return null;
  return { summary, findings, actions };
}
