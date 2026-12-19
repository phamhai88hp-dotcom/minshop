/**
 * Phiếu kho Xuất / Nhập (Hải 2026-12-18): the Admin form shows only two kinds;
 * this maps the shopper-facing choice onto the stored operation codes, which
 * the database triggers (migration 0040) already understand.
 * Pure: unit-testable without `cloudflare:workers`.
 */
export const OUT_CHOICES = [
  ['offline', 'Bán lẻ tại cửa hàng'],
  ['facebook', 'Bán Facebook'],
  ['tiktok', 'Bán TikTok'],
  ['zalo', 'Bán Zalo'],
  ['shopee', 'Bán Shopee'],
  ['other', 'Bán kênh khác'],
  ['damage', 'Hư hỏng / vỡ'],
  ['internal', 'Tặng, mẫu, dùng nội bộ'],
] as const;

/** Suggestions only: "Nhập từ" is free text and optional. */
export const IN_SUGGESTIONS = ['Xưởng Bát Tràng', 'Nhà cung cấp', 'Khách trả hàng', 'Hàng làm thêm'] as const;
export const RETURN_SOURCE = 'Khách trả hàng';

export type SlipPlan = { op: 'issue' | 'damage' | 'receive' | 'return'; channel: string; source: string };

export function slipOperation(type: 'out' | 'in', choice: string, source: string): SlipPlan | null {
  if (type === 'in') {
    const s = source.trim();
    return { op: s.toLowerCase() === RETURN_SOURCE.toLowerCase() ? 'return' : 'receive', channel: '', source: s };
  }
  if (choice === 'damage') return { op: 'damage', channel: '', source: '' };
  if (choice === 'internal') return { op: 'issue', channel: '', source: '' };
  if (OUT_CHOICES.some(([k]) => k === choice)) return { op: 'issue', channel: choice, source: '' };
  return null;
}

const CHANNEL_LABEL: Record<string, string> = Object.fromEntries(OUT_CHOICES.map(([k, v]) => [k, v]));

/** One history row as Hải reads it: kind (Xuất/Nhập) + what for / where from. */
export function describeSlip(c: { operation: string; channel: string; source?: string | null }): { kind: string; detail: string } {
  switch (c.operation) {
    case 'issue': return { kind: 'Xuất', detail: CHANNEL_LABEL[c.channel] ?? 'Tặng, mẫu, dùng nội bộ' };
    case 'damage': return { kind: 'Xuất', detail: 'Hư hỏng / vỡ' };
    case 'external': return { kind: 'Xuất', detail: `Đơn ngoài web · ${CHANNEL_LABEL[c.channel]?.replace(/^Bán /, '') ?? c.channel}` };
    case 'receive': return { kind: 'Nhập', detail: c.source || '' };
    case 'return': return { kind: 'Nhập', detail: c.source || RETURN_SOURCE };
    case 'cancel': return { kind: 'Nhập', detail: 'Hủy đơn ngoài web' };
    case 'count': return { kind: 'Kiểm kê', detail: 'Điều chỉnh số cho bán' };
    default: return { kind: c.operation, detail: '' };
  }
}
