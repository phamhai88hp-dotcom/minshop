// Pure part of the monthly orders sheet in Drive (Don_hang/Don hang YYYY-MM).
// One row per order line; order-level money (ship, discount, total) only on the
// order's first line so a column sum gives the real figure.
import { toMajorUnits } from '../../money';

export interface OrderLineRow {
  order_id: number; order_ref: string; created_vn: string; email: string | null; ship_address: string | null;
  status: string; fulfillment_status: string; currency: string;
  amount_total_cents: number; shipping_cents: number; discount_cents: number; refunded_cents: number;
  sku: string | null; item_name: string; price_cents: number; quantity: number;
}

export const ORDER_SHEET_HEADER = [
  'Ngày (giờ VN)', 'Mã đơn', 'Kênh', 'Tên khách', 'SĐT', 'Email', 'Địa chỉ giao', 'Mã SP', 'Tên SP', 'Số lượng', 'Đơn giá', 'Thành tiền',
  'Phí ship', 'Giảm giá', 'Tổng đơn', 'Đã hoàn tiền', 'Thanh toán', 'Giao hàng',
];

const PAY: Record<string, string> = { paid: 'Đã thanh toán', pending: 'Chờ thanh toán', refunded: 'Đã hoàn tiền', partially_refunded: 'Hoàn một phần', failed: 'Thất bại', canceled: 'Đã huỷ', cancelled: 'Đã huỷ' };
const SHIP: Record<string, string> = { unfulfilled: 'Chưa giao', fulfilled: 'Đã giao', shipped: 'Đang giao', delivered: 'Đã nhận', partial: 'Giao một phần' };

const esc = (v: unknown): string => {
  let s = v == null ? '' : String(v);
  // A cell starting with = + - @ would run as a formula in Google Sheets.
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
// Google Sheets turns "0901234567" into the number 901234567; spaced digits stay text.
export function phoneText(raw: string): string {
  const d = raw.replace(/[^\d+]/g, '');
  if (/^0\d{9}$/.test(d)) return d.slice(0, 4) + ' ' + d.slice(4, 7) + ' ' + d.slice(7);
  if (/^\+?\d{8,15}$/.test(d)) return d.replace(/^\+/, '').replace(/(\d{2})(\d{3})(\d{3})(\d*)/, '$1 $2 $3 $4').trim();
  return raw;
}
const money = (minor: number, currency: string) => String(toMajorUnits(minor, currency));

const CHANNEL: Record<string, string> = { web: 'Web', facebook: 'Facebook', zalo: 'Zalo', tiktok: 'TikTok', shopee: 'Shopee', offline: 'Tại cửa hàng', other: 'Khác' };

export function parseAddress(raw: string | null): { name: string; address: string; phone: string; channel: string } {
  if (!raw) return { name: '', address: '', phone: '', channel: 'Web' };
  try {
    const a = JSON.parse(raw) as Record<string, string | null>;
    const address = [a.line1, a.line2, a.city, a.state, a.postal].filter((x) => x && String(x).trim()).join(', ');
    const ch = String(a.channel ?? 'web').trim().toLowerCase();
    return { name: (a.name ?? '').trim(), address, phone: String(a.phone ?? '').trim(), channel: CHANNEL[ch] ?? ch };
  } catch { return { name: '', address: '', phone: '', channel: 'Web' }; }
}

export function buildOrdersCsv(rows: OrderLineRow[]): string {
  const seen = new Set<number>();
  const lines = rows.map((r) => {
    const first = !seen.has(r.order_id); seen.add(r.order_id);
    const { name, address, phone, channel } = parseAddress(r.ship_address);
    const c = r.currency;
    return [
      r.created_vn, r.order_ref, channel, name, phoneText(phone), r.email ?? '', address, r.sku ?? '', r.item_name, r.quantity,
      money(r.price_cents, c), money(r.price_cents * r.quantity, c),
      first ? money(r.shipping_cents, c) : '', first ? money(r.discount_cents, c) : '',
      first ? money(r.amount_total_cents, c) : '', first ? money(r.refunded_cents, c) : '',
      PAY[r.status] ?? r.status, SHIP[r.fulfillment_status] ?? r.fulfillment_status,
    ];
  });
  return '﻿' + [ORDER_SHEET_HEADER, ...lines].map((l) => l.map(esc).join(',')).join('\r\n') + '\r\n';
}

// Months to refresh: this month and last month (late payments/deliveries), in VN time.
export function sheetMonths(now: number): string[] {
  const vn = new Date(now + 7 * 3_600_000);
  const y = vn.getUTCFullYear(), m = vn.getUTCMonth();
  const prev = new Date(Date.UTC(y, m - 1, 1));
  const fmt = (d: Date) => d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0');
  return [fmt(prev), fmt(new Date(Date.UTC(y, m, 1)))];
}
