// "Xem mẫu" on Phân tích khách hàng: made-up orders built in memory while the
// page is open. Nothing is written to D1 (no orders, no stock, no customer
// codes), so the real revenue, the monthly sheet and the order list never see
// them. Same seed → same sample, so the page reads the same on every visit.
import type { AnalysisLine } from './analysis-core';

const ITEMS = [
  { sku: 'MAU-BINH-01', item: 'Bình gốm men lam vuốt tay (mẫu)', price: 450000 },
  { sku: 'MAU-BINH-02', item: 'Bình hút lộc men rạn (mẫu)', price: 680000 },
  { sku: 'MAU-LO-01', item: 'Lọ hoa men hỏa biến (mẫu)', price: 320000 },
  { sku: 'MAU-LO-02', item: 'Lọ cắm hoa đắp nổi sen (mẫu)', price: 390000 },
  { sku: 'MAU-DIA-01', item: 'Đĩa trang trí vẽ tay (mẫu)', price: 250000 },
  { sku: 'MAU-CHAU-01', item: 'Chậu gốm mộc (mẫu)', price: 180000 },
];
const NAMES = ['Khách Mẫu An', 'Khách Mẫu Bình', 'Khách Mẫu Chi', 'Khách Mẫu Dũng', 'Khách Mẫu Giang', 'Khách Mẫu Hà', 'Khách Mẫu Khoa',
  'Khách Mẫu Linh', 'Khách Mẫu Mai', 'Khách Mẫu Nam', 'Khách Mẫu Oanh', 'Khách Mẫu Phúc', 'Khách Mẫu Quyên', 'Khách Mẫu Sơn',
  'Khách Mẫu Thảo', 'Khách Mẫu Uyên', 'Khách Mẫu Vy', 'Khách Mẫu Xuân', 'Khách Mẫu Yến', 'Khách Mẫu Tâm'];
const PLACES = ['Phú Hội, Huế', 'Hải Châu, Đà Nẵng', 'Quận 3, Hồ Chí Minh', 'Ba Đình, Hà Nội', 'Ninh Kiều, Cần Thơ', 'Nha Trang, Khánh Hòa', 'Hội An, Quảng Nam'];
const CHANNELS = ['facebook', 'facebook', 'facebook', 'zalo', 'zalo', 'web', 'tiktok', 'offline'];

function rng(seed: number) {
  let x = seed >>> 0 || 1;
  return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 0x1_0000_0000; };
}

/** About 60 sample orders over the last 8 months, ~12% cancelled, some repeat buyers. */
export function sampleLines(now = Date.now(), seed = 20261215): AnalysisLine[] {
  const r = rng(seed);
  const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  const out: AnalysisLine[] = [];
  for (let id = 1; id <= 60; id++) {
    // Earlier customers come back more often: a few loyal buyers, many one-offs.
    const who = Math.floor(Math.pow(r(), 1.8) * NAMES.length);
    const walkIn = r() < 0.08;
    const channel = walkIn ? 'offline' : pick(CHANNELS);
    const daysAgo = Math.floor(r() * 240);
    const at = new Date(now + 7 * 3_600_000 - daysAgo * 86_400_000).toISOString();
    const lines = [pick(ITEMS)];
    if (r() < 0.3) lines.push(lines[0].sku === 'MAU-BINH-01' || r() < 0.5 ? ITEMS[2] : pick(ITEMS)); // bình + lọ often go together
    const unique = [...new Map(lines.map((l) => [l.sku, l])).values()];
    const qty = unique.map(() => (r() < 0.15 ? 2 : 1));
    const shipping = channel === 'offline' ? 0 : pick([0, 25000, 30000, 40000]);
    const gross = unique.reduce((s, l, i) => s + l.price * qty[i], 0) + shipping;
    // Cancellation is likelier on TikTok and for COD-heavy Facebook orders, as in real shops.
    const cancelled = r() < (channel === 'tiktok' ? 0.3 : channel === 'facebook' ? 0.15 : 0.04);
    const phone = '0900' + String(100000 + who * 7919).slice(-6);
    const address = walkIn ? null : JSON.stringify({
      name: NAMES[who], phone, line1: `Số ${1 + (who % 40)} đường Mẫu, ${PLACES[who % PLACES.length]}`, line2: null, city: null, state: null, postal: null, country: 'VN', channel,
    });
    unique.forEach((l, i) => out.push({
      order_id: id, created_vn: at.slice(0, 10) + ' ' + at.slice(11, 16), status: cancelled ? 'canceled' : 'paid', channel,
      total: cancelled ? 0 : gross, gross, shipping, email: null, ship_address: address,
      sku: l.sku, item: l.item, qty: qty[i], price: l.price,
    }));
  }
  return out.sort((a, b) => a.created_vn.localeCompare(b.created_vn) || a.order_id - b.order_id);
}
