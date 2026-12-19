import { describe, expect, it } from 'vitest';
import { parseBulkList } from './bulkImport';

const ok = (items: unknown[]) => JSON.stringify({ title: 'FB', items });

describe('parseBulkList', () => {
  it('keeps blank price/stock as null and validates files', () => {
    const r = parseBulkList('fb', ok([{ sku: 'LV01', name: 'Làn gốm', price: 289000, stock: 1, height_mm: 150, files: ['1184113464152179.jpg'] }, { sku: 'NT-1', name: 'Bình đôi', price: null, files: [] }]));
    expect(typeof r).toBe('object');
    if (typeof r === 'string') return;
    expect(r.items[0]).toMatchObject({ sku: 'LV01', price: 289000, stock: 1, height_mm: 150, mouth_mm: null });
    expect(r.items[1]).toMatchObject({ price: null, stock: null, files: [] });
  });
  it('rejects bad SKUs, duplicates, odd numbers and path-like file names', () => {
    expect(parseBulkList('x', ok([{ sku: 'a b', name: 'x' }]))).toMatch(/mã/);
    expect(parseBulkList('x', ok([{ sku: 'AB', name: 'x' }, { sku: 'ab', name: 'y' }]))).toMatch(/trùng/);
    expect(parseBulkList('x', ok([{ sku: 'AB', name: 'x', price: -1 }]))).toMatch(/số/);
    expect(parseBulkList('x', ok([{ sku: 'AB', name: 'x', price: 1.5 }]))).toMatch(/số/);
    expect(parseBulkList('x', ok([{ sku: 'AB', name: 'x', files: ['../a.jpg'] }]))).toMatch(/file/);
    expect(parseBulkList('x', 'nope')).toMatch(/định dạng/);
    expect(parseBulkList('x', ok([]))).toMatch(/1 đến 100/);
  });
});
