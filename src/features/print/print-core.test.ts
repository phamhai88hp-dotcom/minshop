import { describe, expect, it } from 'vitest';
import { pages, parseSelection, quoteTotals, shortDescription, specs } from './print-core';

const q = (s: string) => parseSelection(new URLSearchParams(s));

describe('parseSelection', () => {
  it('catalogue hides prices unless ticked; a quote always shows them', () => {
    expect(q('sp=prod_abcd1234').showPrice).toBe(false);
    expect(q('sp=prod_abcd1234&gia=1').showPrice).toBe(true);
    expect(q('loai=bao-gia&sp=prod_abcd1234').showPrice).toBe(true);
  });
  it('keeps valid, unique product ids with their quantities', () => {
    const s = q('loai=bao-gia&sp=prod_abcd1234&sp=prod_abcd1234&sp=bad&sp=prod_zz99zz99&sl_prod_zz99zz99=3&sl_prod_abcd1234=-5');
    expect(s.items).toEqual([{ id: 'prod_abcd1234', qty: 1 }, { id: 'prod_zz99zz99', qty: 3 }]);
  });
  it('clamps discount, validity and unknown templates', () => {
    const s = q('giam=150&hieu_luc=500&mau=xyz');
    expect(s.discountPct).toBe(90);
    expect(s.validDays).toBe(90);
    expect(s.template).toBe('luoi');
    expect(q('giam=7,5').discountPct).toBe(7.5);
    expect(q('giam=abc').discountPct).toBe(0);
  });
  it('strips control characters and trims the customer name', () => {
    expect(q('khach=%20Ch%E1%BB%8B%0A%20Lan%20').customer).toBe('Chị Lan');
  });
});

describe('quoteTotals', () => {
  it('subtracts the discount from the sum', () => {
    expect(quoteTotals([{ price: 450000, qty: 2 }, { price: 300000, qty: 1 }], 10)).toEqual({ subtotal: 1200000, discount: 120000, total: 1080000 });
  });
  it('rounds the discount to whole đồng', () => {
    expect(quoteTotals([{ price: 333333, qty: 1 }], 7.5).discount).toBe(25000);
  });
});

describe('shortDescription / specs', () => {
  it('drops markdown and the Thông số block', () => {
    expect(shortDescription('Bình **men lam**.\n\n**Thông số**\n- Cao 20 cm')).toBe('Bình men lam.');
  });
  it('lists only measured specs in cm, never guessed', () => {
    expect(specs({ height_mm: 140, mouth_mm: 45, body_mm: null, glaze: '', technique: 'relief' })).toEqual([['Cao', '14 cm'], ['Miệng', '4,5 cm'], ['Kỹ thuật', 'Vuốt đắp nổi']]);
  });
  it('pages splits into fixed groups', () => {
    expect(pages([1, 2, 3, 4, 5], 4)).toEqual([[1, 2, 3, 4], [5]]);
  });
});
