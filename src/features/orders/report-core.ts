// Pure part of Admin → Báo cáo (sales, stock & capital, rule-based advice).
// No D1 and no AI: rows come in, numbers and plain advice go out, all unit-tested.
//
// Rules this module keeps:
//  - Money is whole đồng. A cancelled order (incl. returned / broken) is not revenue.
//  - Profit is only counted where a cost price was entered; the share of revenue
//    without a cost is reported, never guessed.
//  - Advice needs enough history (MIN_HISTORY_DAYS of stock records); before
//    that the page says "chưa đủ dữ liệu" instead of advising on noise.

export const MIN_HISTORY_DAYS = 60;
export const SLOW_DAYS = 90;
export const LOW_MARGIN = 0.2;

export const PERIODS = {
  today: 'Hôm nay', yesterday: 'Hôm qua', '7d': '7 ngày', '30d': '30 ngày', month: 'Tháng này', lastmonth: 'Tháng trước',
} as const;
export type Period = keyof typeof PERIODS;

const VN = 7 * 3_600_000;
const sql = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');

/** [from, to) in UTC "YYYY-MM-DD HH:MM:SS", for calendar days in Vietnam time. */
export function periodRange(p: Period, now = Date.now()): { from: string; to: string; label: string } {
  const local = new Date(now + VN);
  const dayStart = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - VN;
  const DAY = 86_400_000;
  const y = local.getUTCFullYear(), m = local.getUTCMonth();
  const r: Record<Period, [number, number]> = {
    today: [dayStart, dayStart + DAY],
    yesterday: [dayStart - DAY, dayStart],
    '7d': [dayStart - 6 * DAY, dayStart + DAY],
    '30d': [dayStart - 29 * DAY, dayStart + DAY],
    month: [Date.UTC(y, m, 1) - VN, dayStart + DAY],
    lastmonth: [Date.UTC(y, m - 1, 1) - VN, Date.UTC(y, m, 1) - VN],
  };
  const [a, b] = r[p];
  return { from: sql(a), to: sql(b), label: PERIODS[p] };
}

export interface OrderRow { id: number; status: string; total: number; refunded: number; shipping: number; channel: string; outcome: string | null }
export interface LineRow { order_id: number; product_id: string | null; name: string; qty: number; price: number; cost: number | null }

export interface SalesReport {
  orders: number; revenue: number; collected: number; unpaid: number; goods: number; avg: number;
  canceled: number; returned: number; broken: number; done: number;
  byChannel: Array<{ channel: string; orders: number; revenue: number }>;
  top: Array<{ name: string; qty: number; revenue: number }>;
  profit: number | null; margin: number | null; costedShare: number;
}

export function salesReport(orders: OrderRow[], lines: LineRow[]): SalesReport {
  const live = orders.filter((o) => o.status !== 'canceled');
  const liveIds = new Set(live.map((o) => o.id));
  const net = (o: OrderRow) => Math.max(0, o.total - o.refunded);
  const revenue = live.reduce((s, o) => s + net(o), 0);
  const collected = live.filter((o) => o.status === 'paid').reduce((s, o) => s + net(o), 0);
  const ch = new Map<string, { orders: number; revenue: number }>();
  for (const o of live) {
    const c = ch.get(o.channel) ?? { orders: 0, revenue: 0 };
    c.orders++; c.revenue += net(o); ch.set(o.channel, c);
  }
  const sold = lines.filter((l) => liveIds.has(l.order_id));
  const top = new Map<string, { name: string; qty: number; revenue: number }>();
  let goods = 0, costedRevenue = 0, profit = 0;
  for (const l of sold) {
    const key = l.product_id ?? 'name:' + l.name;
    const t = top.get(key) ?? { name: l.name, qty: 0, revenue: 0 };
    t.qty += l.qty; t.revenue += l.qty * l.price; top.set(key, t);
    goods += l.qty * l.price;
    if (l.cost != null) { costedRevenue += l.qty * l.price; profit += l.qty * (l.price - l.cost); }
  }
  const count = (k: string) => orders.filter((o) => o.outcome === k).length;
  return {
    orders: live.length, revenue, collected, unpaid: revenue - collected, goods,
    avg: live.length ? Math.round(revenue / live.length) : 0,
    canceled: count('canceled') + orders.filter((o) => o.status === 'canceled' && !o.outcome).length,
    returned: count('returned'), broken: count('broken'), done: count('done'),
    byChannel: [...ch].map(([channel, v]) => ({ channel, ...v })).sort((a, b) => b.revenue - a.revenue),
    top: [...top.values()].sort((a, b) => b.qty - a.qty || b.revenue - a.revenue).slice(0, 10),
    profit: costedRevenue ? profit : null,
    margin: costedRevenue ? profit / costedRevenue : null,
    costedShare: goods ? costedRevenue / goods : 0,
  };
}

export interface StockRow {
  item_id: string; sku: string; name: string; available: number; price: number; cost: number | null;
  sold30: number; lastSaleDays: number | null; ageDays: number;
}

export interface Advice { sku: string; name: string; kind: 'restock' | 'slow' | 'margin'; text: string }

export interface StockReport {
  skus: number; units: number; retailValue: number; costValue: number; uncostedUnits: number;
  low: StockRow[]; slow: StockRow[]; noCost: StockRow[];
  advice: Advice[]; enoughHistory: boolean; historyDays: number;
}

export function stockReport(rows: StockRow[], historyDays: number): StockReport {
  const inStock = rows.filter((r) => r.available > 0);
  const enoughHistory = historyDays >= MIN_HISTORY_DAYS;
  const quiet = (r: StockRow) => (r.lastSaleDays ?? r.ageDays) >= SLOW_DAYS;
  const low = rows.filter((r) => r.available <= 1 && r.sold30 > 0);
  const slow = inStock.filter(quiet).sort((a, b) => (b.lastSaleDays ?? b.ageDays) - (a.lastSaleDays ?? a.ageDays));
  const noCost = inStock.filter((r) => r.cost == null);
  const advice: Advice[] = [];
  if (enoughHistory) {
    for (const r of rows) {
      if (r.sold30 >= 2 && r.available <= 1) advice.push({ sku: r.sku, name: r.name, kind: 'restock', text: `Bán ${r.sold30} trong 30 ngày, còn ${r.available}: nên nhập thêm.` });
      if (r.available > 0 && quiet(r)) advice.push({ sku: r.sku, name: r.name, kind: 'slow', text: `${r.lastSaleDays ?? r.ageDays} ngày chưa bán, còn ${r.available}: cân nhắc giảm giá, ghép set quà hoặc đưa lên bài đăng.` });
    }
  }
  for (const r of inStock) {
    if (r.cost != null && r.price > 0 && (r.price - r.cost) / r.price < LOW_MARGIN) {
      advice.push({ sku: r.sku, name: r.name, kind: 'margin', text: `Lãi gộp ${Math.round(((r.price - r.cost) / r.price) * 100)}% (dưới ${LOW_MARGIN * 100}%): xem lại giá bán.` });
    }
  }
  return {
    skus: inStock.length,
    units: inStock.reduce((s, r) => s + r.available, 0),
    retailValue: inStock.reduce((s, r) => s + r.available * r.price, 0),
    costValue: inStock.reduce((s, r) => s + r.available * (r.cost ?? 0), 0),
    uncostedUnits: noCost.reduce((s, r) => s + r.available, 0),
    low, slow, noCost, advice, enoughHistory, historyDays,
  };
}
