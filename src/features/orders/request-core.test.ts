import { describe, expect, it } from 'vitest';
import { clean, cleanNote, fillTemplate, PROVINCES, requestSummary, validateRequest, type ShopItem, type TemplateProduct } from './request-core';

const items: ShopItem[] = [
  { item_id: 'aaaaaaaa1', sku: 'KVT-1', name: 'Bình men lam', price: 450000, available: 2, slug: 'binh-men-lam' },
  { item_id: 'bbbbbbbb2', sku: 'KVT-2', name: 'Hũ gốm mộc', price: 120000, available: 5, slug: 'hu-gom-moc' },
];

function form(over: Record<string, string | string[]> = {}) {
  const base: Record<string, string | string[]> = {
    name: 'Nguyễn Lan', phone: '0912 345 678', province: 'Huế', ward: 'Phường Thuận Hóa', street: '12 Lê Lợi',
    payment: 'cod', channel: 'zalo', item: ['aaaaaaaa1', ''], qty: ['1', '1'], note: '',
    ...over,
  };
  const get = (k: string) => { const v = base[k]; return Array.isArray(v) ? v[0] : v; };
  const all = (k: string) => { const v = base[k]; return v === undefined ? [] : Array.isArray(v) ? v : [v]; };
  return validateRequest(get, all, items);
}

describe('validateRequest', () => {
  it('accepts a normal request and prices it from the catalog', () => {
    const r = form({ item: ['aaaaaaaa1', 'bbbbbbbb2'], qty: ['2', '3'] });
    expect('ok' in r).toBe(true);
    if (!('ok' in r)) return;
    expect(r.ok.phone).toBe('0912345678');
    expect(r.ok.subtotal).toBe(2 * 450000 + 3 * 120000);
    expect(r.ok.lines.map((l) => l.price)).toEqual([450000, 120000]);
  });
  it('ignores any price the shopper sends', () => {
    const r = form({ price: '1' });
    expect('ok' in r && r.ok.subtotal).toBe(450000);
  });
  it('merges the same product picked twice and checks stock on the sum', () => {
    const r = form({ item: ['aaaaaaaa1', 'aaaaaaaa1'], qty: ['1', '2'] });
    expect(r).toMatchObject({ field: 'qty' });
  });
  it('rejects unknown products, bad phones, unknown provinces, silly quantities', () => {
    expect(form({ item: ['zzzzzzzz9'] })).toMatchObject({ field: 'item' });
    expect(form({ item: [''] })).toMatchObject({ field: 'item' });
    expect(form({ phone: '12345' })).toMatchObject({ field: 'phone' });
    expect(form({ province: 'Hà Tây' })).toMatchObject({ field: 'province' });
    expect(form({ qty: ['0'] })).toMatchObject({ field: 'qty' });
    expect(form({ qty: ['999'] })).toMatchObject({ field: 'qty' });
    expect(form({ payment: 'card' })).toMatchObject({ field: 'payment' });
  });
  it('falls back to "other" for an unknown channel', () => {
    const r = form({ channel: '<script>' });
    expect('ok' in r && r.ok.channel).toBe('other');
  });
  it('caps and strips text fields', () => {
    const r = form({ name: 'A\u0000B‮C ' + 'x'.repeat(500), note: 'line1\r\n\r\n\r\n\r\nline2\u0007' });
    expect('ok' in r).toBe(true);
    if (!('ok' in r)) return;
    expect(r.ok.name.length).toBeLessThanOrEqual(80);
    expect(r.ok.name).not.toMatch(/[\u0000‮]/);
    expect(r.ok.note).toBe('line1\n\nline2');
  });
  it('only reads the first 5 lines', () => {
    const many = Array(20).fill('bbbbbbbb2');
    const r = form({ item: many, qty: Array(20).fill('1') });
    expect('ok' in r && r.ok.lines[0].qty).toBe(5);
  });
});

describe('PROVINCES', () => {
  it('has the 34 post-2025 units, no duplicates', () => {
    expect(PROVINCES.length).toBe(34);
    expect(new Set(PROVINCES).size).toBe(34);
  });
});

describe('clean helpers', () => {
  it('clean collapses whitespace and caps', () => expect(clean('  a \n b  ', 3)).toBe('a b'));
  it('cleanNote keeps single breaks', () => expect(cleanNote('a\nb', 10)).toBe('a\nb'));
});

describe('requestSummary', () => {
  it('lists what the carrier form needs', () => {
    const r = form();
    if (!('ok' in r)) throw new Error('bad');
    const s = requestSummary(r.ok, 1500);
    expect(s).toContain('Người nhận: Nguyễn Lan');
    expect(s).toContain('SĐT: 0912345678');
    expect(s).toContain('Địa chỉ: 12 Lê Lợi, Phường Thuận Hóa, Huế');
    expect(s).toContain('Bình men lam (KVT-1) x 1');
    expect(s).toContain('COD');
    expect(s).toContain('Kênh: Zalo');
  });
});

describe('fillTemplate', () => {
  const p: TemplateProduct = { name: 'Bình men lam', sku: 'KVT-1', price: 450000, available: 2, slug: 'binh-men-lam', height_mm: 305, mouth_mm: null, body_mm: 180, glaze: 'men lam', technique: 'relief' };
  it('fills known values and the order link', () => {
    const s = fillTemplate('{ten} {gia} cao {cao} {link_dat}', p, 'https://x.vn', { relief: 'vuốt đắp nổi' });
    expect(s).toContain('Bình men lam');
    expect(s).toContain('30,5 cm');
    expect(s).toContain('https://x.vn/dat-hang?sp=binh-men-lam');
    expect(s).toMatch(/450\.000đ/);
  });
  it('marks missing facts instead of inventing them, and leaves unknown words', () => {
    expect(fillTemplate('miệng {mieng} {abc}', p, 'https://x.vn', {})).toBe('miệng [chưa có đường kính miệng] {abc}');
  });
  it('works without a product for the generic order link', () => {
    expect(fillTemplate('{link_dat}', null, 'https://x.vn', {})).toBe('https://x.vn/dat-hang');
  });
});
