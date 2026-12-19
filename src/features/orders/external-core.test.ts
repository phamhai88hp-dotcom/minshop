import { describe, expect, it } from 'vitest';
import {
  amountsIn, createdAtFor, mapSheet, normalizeDate, normalizePhone, parseAiOrder, parseCsv, parseChannel, phonesIn,
  sheetToDrafts, validateSave, type CatalogEntry,
} from './external-core';

const NOW = Date.parse('2026-12-13T10:00:00Z');
const catalog: CatalogEntry[] = [
  { sku: 'KVT-50305', name: 'Bình gốm vuốt tay men lam', price: 450000, available: 3, item_id: 'prd_aaaaaaaaaa' },
  { sku: 'MD-20285', name: 'Lọ hoa men rạn', price: 320000, available: 0, item_id: 'prd_bbbbbbbbbb' },
];

describe('phones and amounts', () => {
  it('normalises Vietnamese phone numbers', () => {
    expect(normalizePhone('0912 345 678')).toBe('0912345678');
    expect(normalizePhone('+84 912.345.678')).toBe('0912345678');
    expect(normalizePhone('912345678')).toBe('0912345678'); // Excel dropped the 0
    expect(normalizePhone('12345')).toBe('');
    expect(phonesIn('sđt 0912-345-678 nhé, hoặc +84987654321')).toEqual(['0912345678', '0987654321']);
  });
  it('reads Vietnamese money shorthand', () => {
    const a = amountsIn('bình 450k, lọ 1tr2, ship 30.000đ, tổng 1,5tr, 2 triệu');
    for (const n of [450000, 1200000, 30000, 1500000, 2000000]) expect(a).toContain(n);
  });
  it('reads dates and refuses the future', () => {
    expect(normalizeDate('12/12/2026', NOW)).toBe('2026-12-12');
    expect(normalizeDate('2026-12-01', NOW)).toBe('2026-12-01');
    expect(normalizeDate('5/12', NOW)).toBe('2026-12-05');
    expect(normalizeDate(46368, NOW)).toBe('2026-12-12');
    expect(normalizeDate('20/12/2026', NOW)).toBe('');
    expect(normalizeDate('31/02/2026', NOW)).toBe('');
  });
  it('maps channels', () => {
    expect(parseChannel('FB')).toBe('facebook');
    expect(parseChannel('Zalo OA')).toBe('zalo');
    expect(parseChannel('Tại cửa hàng')).toBe('offline');
  });
});

describe('AI answer is checked against the message', () => {
  const text = 'Chị Lan 0912 345 678, 12 Lê Lợi, Huế. Lấy 1 bình KVT-50305 giá 450k, ship 30k, đã chuyển khoản.';
  it('keeps values that are in the text', () => {
    const d = parseAiOrder({
      name: 'Chị Lan', phone: '0912345678', address: '12 Lê Lợi, Huế', channel: '', date: '',
      items: [{ sku: 'KVT-50305', text: 'bình', qty: 1, price: 450000 }], shipping: 30000, paid: 'yes', note: '', ref: '',
    }, text, catalog, NOW)!;
    expect(d).toMatchObject({ name: 'Chị Lan', phone: '0912345678', address: '12 Lê Lợi, Huế', shipping: 30000, paid: true });
    expect(d.lines).toEqual([{ sku: 'KVT-50305', text: 'bình', qty: 1, price: 450000 }]);
  });
  it('drops invented values and unknown codes', () => {
    const d = parseAiOrder({
      name: 'Nguyễn Thị Lan Anh', phone: '0999999999', address: 'Số 5 Trần Phú, Hà Nội',
      items: [{ sku: 'MD-20285', text: 'lọ', qty: 2, price: 999000 }, { sku: 'XX-1', text: 'đĩa', qty: 1, price: 0 }], shipping: 50000, paid: '',
    }, text, catalog, NOW)!;
    expect(d.name).toBe('');
    expect(d.phone).toBe('0912345678'); // the only phone in the text
    expect(d.address).toBe('');
    expect(d.shipping).toBeNull();
    expect(d.paid).toBeNull();
    const lo = d.lines.find((l) => l.text === 'lọ')!;
    expect(lo).toEqual({ sku: '', text: 'lọ', qty: null, price: null });
    expect(d.lines.find((l) => l.text === 'đĩa')!.sku).toBe('');
    // KVT-50305 is written in the text, so it is added even though the AI missed it.
    expect(d.lines.some((l) => l.sku === 'KVT-50305')).toBe(true);
  });
  it('rejects a non-object answer', () => {
    expect(parseAiOrder('hello', text, catalog, NOW)).toBeNull();
    expect(parseAiOrder({ foo: 1 }, text, catalog, NOW)).toBeNull();
  });
});

describe('Excel / CSV', () => {
  const csv = [
    'Ngày;Mã đơn;Kênh;Tên khách;SĐT;Địa chỉ;Mã SP;Số lượng;Giá;Phí ship;Thanh toán',
    '12/12/2026;FB01;Facebook;Chị Lan;912345678;"12 Lê Lợi; Huế";KVT-50305;1;450.000;30000;Đã CK',
    ';FB01;;;;;MD-20285;2;320k;;',
    '13/12/2026;Z02;Zalo;Anh Minh;0987654321;Đà Nẵng;ABC;1;100000;0;COD',
  ].join('\n');
  it('groups lines by order code and maps columns by name', () => {
    const rows = parseCsv(csv);
    const m = mapSheet(rows)!;
    expect(m.dropped).toEqual([]);
    const ds = sheetToDrafts(rows, m, catalog, NOW);
    expect(ds).toHaveLength(2);
    expect(ds[0]).toMatchObject({ ref: 'FB01', channel: 'facebook', name: 'Chị Lan', phone: '0912345678', address: '12 Lê Lợi; Huế', date: '2026-12-12', shipping: 30000, paid: true });
    expect(ds[0].lines).toEqual([
      { sku: 'KVT-50305', text: 'Bình gốm vuốt tay men lam', qty: 1, price: 450000 },
      { sku: 'MD-20285', text: 'Lọ hoa men rạn', qty: 2, price: 320000 },
    ]);
    expect(ds[1]).toMatchObject({ channel: 'zalo', paid: false, shipping: 0 });
    expect(ds[1].lines[0]).toMatchObject({ sku: '', text: 'ABC' });
  });
  it('does not trust a column whose values do not look like its name', () => {
    const rows = [['Tên khách', 'SĐT', 'Giá'], ['Lan', '', 'liên hệ'], ['Minh', '', 'thương lượng']];
    const m = mapSheet(rows)!;
    expect(m.columns.phone).toBeUndefined();
    expect(m.columns.price).toBeUndefined();
    expect(m.dropped.sort()).toEqual(['phone', 'price']);
  });
});

describe('save validation', () => {
  const base = { channel: 'zalo', date: '2026-12-12', name: 'Lan', phone: '0912345678', address: 'Huế', shipping: 30000, paid: false, lines: [{ sku: 'KVT-50305', text: '', qty: 1, price: 450000 }] };
  it('accepts a complete order', () => {
    const r = validateSave(base, NOW);
    expect('ok' in r && r.ok.lines[0].skip_stock).toBe(false);
  });
  it('asks for what is missing, in Vietnamese', () => {
    expect(validateSave({ ...base, channel: '' }, NOW)).toEqual({ error: expect.stringContaining('kênh') });
    expect(validateSave({ ...base, lines: [{ sku: 'KVT-50305', qty: 1, price: '' }] }, NOW)).toEqual({ error: expect.stringContaining('Giá bán') });
    expect(validateSave({ ...base, phone: '123' }, NOW)).toEqual({ error: expect.stringContaining('điện thoại') });
    expect(validateSave({ ...base, name: '', phone: '' }, NOW)).toEqual({ error: expect.stringContaining('tên hoặc số điện thoại') });
    expect(validateSave({ ...base, date: '2027-01-01' }, NOW)).toEqual({ error: expect.stringContaining('Ngày') });
  });
  it('dates an older order at noon Vietnam time, today at now', () => {
    expect(createdAtFor('2026-12-01', NOW)).toBe('2026-12-01 05:00:00');
    expect(createdAtFor('2026-12-13', NOW)).toBe('2026-12-13 10:00:00');
  });
});
