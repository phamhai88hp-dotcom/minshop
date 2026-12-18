import { describe, expect, it } from 'vitest';
import { periodRange, salesReport, stockReport, type LineRow, type OrderRow, type StockRow } from './report-core';

describe('periodRange', () => {
  // 2026-12-18 06:10 UTC = 13:10 Vietnam time.
  const now = Date.UTC(2026, 11, 18, 6, 10);
  it('uses Vietnam calendar days', () => {
    expect(periodRange('today', now)).toMatchObject({ from: '2026-12-17 17:00:00', to: '2026-12-18 17:00:00' });
    expect(periodRange('yesterday', now)).toMatchObject({ from: '2026-12-16 17:00:00', to: '2026-12-17 17:00:00' });
    expect(periodRange('7d', now).from).toBe('2026-12-11 17:00:00');
    expect(periodRange('month', now).from).toBe('2026-11-30 17:00:00');
    expect(periodRange('lastmonth', now)).toMatchObject({ from: '2026-10-31 17:00:00', to: '2026-11-30 17:00:00' });
  });
  it('rolls over the year for last month in January', () => {
    expect(periodRange('lastmonth', Date.UTC(2027, 0, 5)).from).toBe('2026-11-30 17:00:00');
  });
});

describe('salesReport', () => {
  const orders: OrderRow[] = [
    { id: 1, status: 'paid', total: 480000, refunded: 0, shipping: 30000, channel: 'zalo', outcome: 'done' },
    { id: 2, status: 'pending', total: 150000, refunded: 0, shipping: 30000, channel: 'facebook', outcome: null },
    { id: 3, status: 'canceled', total: 900000, refunded: 900000, shipping: 0, channel: 'zalo', outcome: 'broken' },
    { id: 4, status: 'canceled', total: 100000, refunded: 100000, shipping: 0, channel: 'web', outcome: 'returned' },
  ];
  const lines: LineRow[] = [
    { order_id: 1, product_id: 'p1', name: 'Bình A', qty: 1, price: 450000, cost: 300000 },
    { order_id: 2, product_id: 'p2', name: 'Hũ B', qty: 1, price: 120000, cost: null },
    { order_id: 3, product_id: 'p1', name: 'Bình A', qty: 2, price: 450000, cost: 300000 },
  ];
  const r = salesReport(orders, lines);
  it('leaves cancelled, returned and broken orders out of revenue', () => {
    expect(r.orders).toBe(2);
    expect(r.revenue).toBe(630000);
    expect(r.collected).toBe(480000);
    expect(r.unpaid).toBe(150000);
    expect(r.top[0]).toEqual({ name: 'Bình A', qty: 1, revenue: 450000 });
  });
  it('counts outcomes', () => expect([r.done, r.broken, r.returned]).toEqual([1, 1, 1]));
  it('computes profit only where cost is known and says how much was costed', () => {
    expect(r.profit).toBe(150000);
    expect(r.margin).toBeCloseTo(1 / 3);
    expect(r.costedShare).toBeCloseTo(450000 / 570000);
  });
  it('has no profit when no cost is entered', () => {
    expect(salesReport(orders, lines.map((l) => ({ ...l, cost: null }))).profit).toBeNull();
  });
  it('groups by channel, biggest first', () => {
    expect(r.byChannel.map((c) => c.channel)).toEqual(['zalo', 'facebook']);
  });
});

describe('stockReport', () => {
  const row = (over: Partial<StockRow>): StockRow => ({ item_id: 'i', sku: 'VT-001', name: 'Bình', available: 1, price: 400000, cost: null, sold30: 0, lastSaleDays: null, ageDays: 10, ...over });
  it('values stock at cost and retail, lists items without cost', () => {
    const r = stockReport([row({ available: 2, cost: 250000 }), row({ sku: 'VT-002', available: 3 }), row({ sku: 'VT-003', available: 0 })], 5);
    expect([r.skus, r.units, r.retailValue, r.costValue, r.uncostedUnits]).toEqual([2, 5, 2000000, 500000, 3]);
    expect(r.noCost.map((x) => x.sku)).toEqual(['VT-002']);
  });
  it('gives no restock/slow advice before 60 days of history', () => {
    const r = stockReport([row({ sold30: 3, available: 0 }), row({ ageDays: 120 })], 30);
    expect(r.enoughHistory).toBe(false);
    expect(r.advice).toEqual([]);
    expect(r.slow.length).toBe(1);
  });
  it('advises restock, slow movers and low margin once there is history', () => {
    const r = stockReport([
      row({ sku: 'A', sold30: 3, available: 1 }),
      row({ sku: 'B', lastSaleDays: 100, ageDays: 200 }),
      row({ sku: 'C', cost: 350000 }),
    ], 90);
    expect(r.advice.map((a) => `${a.sku}:${a.kind}`)).toEqual(['A:restock', 'B:slow', 'C:margin']);
  });
});
