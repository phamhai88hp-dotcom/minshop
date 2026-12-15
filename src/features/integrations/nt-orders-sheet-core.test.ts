import { describe, expect, it } from 'vitest';
import { buildOrdersCsv, parseAddress, phoneText, sheetMonths, type OrderLineRow } from './nt-orders-sheet-core';

const base: OrderLineRow = {
  order_id: 1, order_ref: 'ABC123', created_vn: '2026-12-13 22:10', email: 'k@example.com',
  ship_address: JSON.stringify({ name: 'Nguyễn Văn A', line1: '12 Hàng Gà', line2: null, city: 'Hà Nội', state: null, postal: null, country: 'VN' }),
  status: 'paid', fulfillment_status: 'unfulfilled', currency: 'vnd',
  amount_total_cents: 208000, shipping_cents: 30000, discount_cents: 0, refunded_cents: 0,
  sku: 'KVT-50305', item_name: 'Bình gốm đèn lồng đỏ', price_cents: 89000, quantity: 2,
};

describe('orders sheet', () => {
  it('writes Vietnamese header, customer, SKU, prices; order money only on first line', () => {
    const csv = buildOrdersCsv([base, { ...base, sku: 'MD-20285', item_name: 'Bình, "tim"', price_cents: 0, quantity: 1 }]);
    const lines = csv.replace('﻿', '').trim().split('\r\n');
    expect(lines[0]).toContain('Tên khách');
    expect(lines[1]).toBe('2026-12-13 22:10,ABC123,Web,Nguyễn Văn A,,k@example.com,"12 Hàng Gà, Hà Nội",KVT-50305,Bình gốm đèn lồng đỏ,2,89000,178000,30000,0,208000,0,Đã thanh toán,Chưa giao');
    expect(lines[2]).toContain(',"Bình, ""tim""",1,0,0,,,,,Đã thanh toán');
  });
  it('neutralises formula cells', () => {
    expect(buildOrdersCsv([{ ...base, item_name: '=HYPERLINK("x")' }])).toContain(`"'=HYPERLINK(""x"")"`);
  });
  it('tolerates missing or bad address', () => {
    expect(parseAddress(null)).toEqual({ name: '', address: '', phone: '', channel: 'Web' });
    expect(parseAddress('nope')).toEqual({ name: '', address: '', phone: '', channel: 'Web' });
  });
  it('reads phone and channel of orders entered by hand (FB, Zalo, shop)', () => {
    const a = parseAddress(JSON.stringify({ name: 'Chị B', phone: '0901234567', channel: 'zalo', line1: 'Q1', city: 'HCM' }));
    expect(a).toEqual({ name: 'Chị B', address: 'Q1, HCM', phone: '0901234567', channel: 'Zalo' });
    expect(parseAddress(JSON.stringify({ channel: 'offline' })).channel).toBe('Tại cửa hàng');
    expect(phoneText('0901234567')).toBe('0901 234 567');
    expect(phoneText('+84901234567')).toBe('84 901 234 567');
    expect(buildOrdersCsv([{ ...base, ship_address: JSON.stringify({ name: 'B', phone: '0901234567', channel: 'facebook' }) }])).toContain(',Facebook,B,0901 234 567,');
  });
  it('refreshes last and this month in Vietnam time', () => {
    expect(sheetMonths(Date.UTC(2026, 11, 31, 18))).toEqual(['2026-12', '2027-01']);
    expect(sheetMonths(Date.UTC(2026, 0, 10))).toEqual(['2025-12', '2026-01']);
  });
});
