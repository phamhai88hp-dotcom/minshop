/**
 * Bộ tính giá (mục 13). Pure: no DB, no UI. The calculator only SUGGESTS; it never
 * changes a price. All money is whole đồng.
 *
 *   base      = cost + packaging + shipping the shop pays, plus a breakage reserve (% of that)
 *   minimum   = the price where the channel's fee % still leaves `base` (below it = loss)
 *   suggested = the price that also leaves the wanted margin % of the selling price
 * Both are rounded UP to the next 1.000đ.
 */

export const CHANNELS = [
  { key: 'web', label: 'Web' },
  { key: 'social', label: 'Facebook / Zalo' },
  { key: 'shopee', label: 'Shopee' },
  { key: 'tiktok', label: 'TikTok Shop' },
] as const;
export type Channel = (typeof CHANNELS)[number]['key'];

export interface Fees {
  pack: number; // bao bì, đ / món
  ship: number; // phí ship shop chịu, đ / món
  breakPct: number; // dự phòng vỡ, %
  feePct: number; // phí sàn + thanh toán, % giá bán
  marginPct: number; // lãi mong muốn, % giá bán
}
export type FeeTable = Record<Channel, Fees>;

export const FEE_FIELDS = [
  { key: 'pack', label: 'Bao bì (đ)', max: 10_000_000 },
  { key: 'ship', label: 'Ship shop chịu (đ)', max: 10_000_000 },
  { key: 'breakPct', label: 'Dự phòng vỡ (%)', max: 50 },
  { key: 'feePct', label: 'Phí sàn, thanh toán (%)', max: 50 },
  { key: 'marginPct', label: 'Lãi mong muốn (%)', max: 80 },
] as const;

const ZERO: Fees = { pack: 0, ship: 0, breakPct: 0, feePct: 0, marginPct: 0 };
/** fee + margin must leave at least this share of the price for costs. */
const MIN_LEFT_PCT = 10;
const ROUND = 1000;

const num = (v: unknown): number | null => {
  // Number inputs send "12.5"; a typed "12,5" is accepted too.
  const s = String(v ?? '').trim().replace(',', '.');
  if (s === '') return 0;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

/** Stored JSON → a full table; anything missing or broken reads as 0. */
export function parseFees(raw: string | null): FeeTable | null {
  if (!raw) return null;
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return null; }
  if (!data || typeof data !== 'object') return null;
  const out = {} as FeeTable;
  for (const c of CHANNELS) {
    const row = (data as Record<string, unknown>)[c.key] as Record<string, unknown> | undefined;
    const f = { ...ZERO };
    for (const { key, max } of FEE_FIELDS) {
      const n = num(row?.[key]);
      f[key] = n === null ? 0 : Math.min(n, max);
    }
    out[c.key] = f;
  }
  return out;
}

/** Form fields named `<channel>.<field>` → a checked table, or the first problem in Vietnamese. */
export function validateFees(get: (name: string) => unknown): { ok: FeeTable } | { error: string } {
  const out = {} as FeeTable;
  for (const c of CHANNELS) {
    const f = { ...ZERO };
    for (const { key, label, max } of FEE_FIELDS) {
      const n = num(get(`${c.key}.${key}`));
      if (n === null || n > max) return { error: `${c.label}: "${label}" phải là số từ 0 đến ${max.toLocaleString('vi-VN')}.` };
      f[key] = key.endsWith('Pct') ? Math.round(n * 10) / 10 : Math.round(n);
    }
    if (f.feePct + f.marginPct > 100 - MIN_LEFT_PCT) return { error: `${c.label}: phí sàn + lãi mong muốn tối đa ${100 - MIN_LEFT_PCT}% giá bán.` };
    out[c.key] = f;
  }
  return { ok: out };
}

const up = (n: number) => Math.ceil(n / ROUND) * ROUND;

export interface Quote { base: number; minimum: number; suggested: number }

export function quote(cost: number, f: Fees): Quote {
  const base = (cost + f.pack + f.ship) * (1 + f.breakPct / 100);
  return {
    base: Math.round(base),
    minimum: up(base / (1 - f.feePct / 100)),
    suggested: up(base / (1 - (f.feePct + f.marginPct) / 100)),
  };
}

/** What one sale at `price` leaves after fee and `base` (negative = loss). */
export function profitAt(price: number, cost: number, f: Fees): number {
  return Math.round(price * (1 - f.feePct / 100) - quote(cost, f).base);
}
