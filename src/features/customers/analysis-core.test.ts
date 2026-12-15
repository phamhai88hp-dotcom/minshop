import { describe, expect, it } from 'vitest';
import { aiPayload, analyse, customerKey, findPii, parseInsight, provinceOf, type AnalysisLine } from './analysis-core';

const addr = (name: string, phone: string | null, line1: string, channel = 'facebook') =>
  JSON.stringify({ name, phone, line1, line2: null, city: null, state: null, postal: null, country: 'VN', channel });

const line = (o: Partial<AnalysisLine> & { order_id: number }): AnalysisLine => ({
  created_vn: '2026-12-01 10:00', status: 'paid', channel: 'facebook', total: 0, shipping: 0, email: null,
  ship_address: null, sku: 'KVT-1', item: 'Bình lam', qty: 1, price: 0, ...o,
});

const lines: AnalysisLine[] = [
  line({ order_id: 1, total: 480000, ship_address: addr('Chị Lan', '0912345678', '12 Lê Lợi, Phú Hội, TP Huế'), sku: 'KVT-1', item: 'Bình lam', price: 450000, created_vn: '2026-11-02 09:00' }),
  line({ order_id: 2, total: 770000, ship_address: addr('Chị Lan', '0912 345 678', '12 Lê Lợi, Huế'), sku: 'KVT-1', item: 'Bình lam', price: 450000, created_vn: '2026-12-02 09:00' }),
  line({ order_id: 2, total: 770000, ship_address: addr('Chị Lan', '0912 345 678', '12 Lê Lợi, Huế'), sku: 'MD-2', item: 'Lọ rạn', price: 320000, created_vn: '2026-12-02 09:00' }),
  line({ order_id: 3, total: 320000, channel: 'zalo', ship_address: addr('Anh Tuấn', '0987654321', '5 Trần Phú, Hải Châu, Đà Nẵng', 'zalo'), sku: 'MD-2', item: 'Lọ rạn', price: 320000 }),
  line({ order_id: 4, total: 770000, channel: 'web', email: 'khach@example.com', ship_address: JSON.stringify({ name: 'Bà Tư', line1: '1 Nguyễn Huệ', city: 'Hồ Chí Minh' }), sku: 'KVT-1', item: 'Bình lam', price: 450000 }),
  line({ order_id: 4, total: 770000, channel: 'web', email: 'khach@example.com', sku: 'MD-2', item: 'Lọ rạn', price: 320000, ship_address: JSON.stringify({ name: 'Bà Tư', line1: '1 Nguyễn Huệ', city: 'Hồ Chí Minh' }) }),
  line({ order_id: 5, total: 450000, channel: 'offline', ship_address: addr('Khách lẻ', null, '', 'offline'), sku: 'KVT-1', item: 'Bình lam', price: 450000 }),
  line({ order_id: 6, total: 0, status: 'canceled', ship_address: addr('Chị Lan', '0912345678', 'Huế'), price: 999 }),
];

describe('customer identity and province', () => {
  it('uses the phone first, then email, then name; walk-ins have none', () => {
    expect(customerKey(null, addr('A', '+84 912 345 678', ''))).toBe(customerKey(null, addr('B', '0912345678', '')));
    expect(customerKey('X@Mail.com ', null)).toBe('e:x@mail.com');
    expect(customerKey(null, addr('Khách lẻ', null, ''))).toBeNull();
  });
  it('reads the province from the address', () => {
    expect(provinceOf(addr('', null, '12 Lê Lợi, Phú Hội, TP Huế'))).toBe('Huế');
    expect(provinceOf(addr('', null, '5 Trần Phú, Hải Châu, Đà Nẵng'))).toBe('Đà Nẵng');
    expect(provinceOf(addr('', null, 'Q.1, TP HCM'))).toBe('Hồ Chí Minh');
    expect(provinceOf(addr('', null, 'Phường 3'))).toBe('');
  });
});

describe('analyse', () => {
  const a = analyse(lines);
  it('counts orders, customers and repeat buyers, skipping cancelled orders', () => {
    expect(a.orders).toBe(5);
    expect(a.revenue).toBe(480000 + 770000 + 320000 + 770000 + 450000);
    expect(a.customers).toBe(3);
    expect(a.repeatCustomers).toBe(1);
    expect(a.anonymousOrders).toBe(1);
    expect(a.avgDaysBetweenOrders).toBe(30);
  });
  it('groups by channel, province, item and finds items bought together', () => {
    expect(a.byChannel.map((c) => c.channel).sort()).toEqual(['facebook', 'offline', 'web', 'zalo']);
    expect(a.byProvince.find((p) => p.province === 'Huế')?.orders).toBe(2);
    expect(a.topItems[0]).toMatchObject({ sku: 'KVT-1', qty: 4 });
    expect(a.pairs).toEqual([{ a: 'KVT-1', b: 'MD-2', orders: 2 }]);
  });
  it('sends the AI codes and numbers only, and the guard catches a leak', () => {
    const payload = aiPayload(a, (k) => 'KH-' + k.length);
    expect(findPii(payload, lines)).toBeNull();
    const text = JSON.stringify(payload);
    for (const s of ['0912345678', 'Lan', 'Tuấn', 'Lê Lợi', 'khach@example.com', 'Nguyễn Huệ']) expect(text).not.toContain(s);
    expect(findPii({ ...payload, x: 'Chị Lan' }, lines)).toBe('name');
    expect(findPii({ ...payload, x: '0912 345 678' }, lines)).toBe('phone');
    expect(findPii({ ...payload, x: 'khach@example.com' }, lines)).toBe('email');
    expect(findPii({ ...payload, x: '5 Trần Phú, Hải Châu, Đà Nẵng' }, lines)).toBe('address');
  });
});

describe('parseInsight', () => {
  it('needs a summary and at least one finding', () => {
    expect(parseInsight({ summary: 'Ổn', findings: [{ title: 'Kênh', detail: 'Facebook dẫn đầu' }], actions: ['Đăng thêm'] })).toMatchObject({ summary: 'Ổn' });
    expect(parseInsight({ summary: '', findings: [] })).toBeNull();
  });
});

describe('cancelled orders', () => {
  it('are left out of revenue but summarised on their own', () => {
    const ls = [
      ...lines,
      line({ order_id: 7, status: 'canceled', channel: 'zalo', total: 0, gross: 500000, ship_address: addr('Anh Tuấn', '0987654321', 'Đà Nẵng', 'zalo'), sku: 'MD-2', item: 'Lọ rạn', qty: 2, price: 250000 }),
    ];
    const a = analyse(ls);
    expect(a.orders).toBe(5);
    expect(a.cancelled.orders).toBe(2);
    expect(a.cancelled.value).toBe(500000); // order 6 has no gross, counts its 0 total
    expect(a.cancelled.rate).toBeCloseTo(2 / 7);
    expect(a.cancelled.byChannel.find((c) => c.channel === 'zalo')).toMatchObject({ orders: 1, value: 500000, rate: 0.5 });
    expect(a.cancelled.topItems.find((i) => i.sku === 'MD-2')).toMatchObject({ orders: 1, qty: 2 });
    expect(a.cancelled.repeatCancellers).toBe(0);
    expect(findPii(aiPayload(a, () => 'KH-1'), ls)).toBeNull();
  });
});
