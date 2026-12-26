import { describe, expect, it } from 'vitest';
import { formatSku, groupCode, nextNumber, parseGroups } from './skuCode';
import { slugify } from './slug';

describe('product codes XX-NNN', () => {
  it('uses the configured group of a category, else its last two initials', () => {
    const groups = parseGroups('{"cat_a":"VT","cat_b":"bad","cat_c":5}');
    expect(groups).toEqual({ cat_a: 'VT' });
    expect(groupCode({ public_id: 'cat_a', slug: 'men-dom' }, groups)).toBe('VT');
    expect(groupCode({ public_id: 'cat_x', slug: 'binh-gom-khuon-ve-tay' }, groups)).toBe('VT');
    expect(groupCode({ public_id: null, slug: '1' }, groups)).toBe('SP');
    expect(parseGroups('not json')).toEqual({});
  });
  it('numbers the whole shop in one sequence, never reusing a number', () => {
    expect(nextNumber([])).toBe(1);
    expect(nextNumber(['VT-001', 'DN-022', 'kv-003', 'NT-ABC123', 'QA-E2E-1'])).toBe(23);
    expect(formatSku('DN', 23)).toBe('DN-023');
    expect(formatSku('CC', 999)).toBe('CC-999');
  });
  it('keeps đ in slugs', () => {
    expect(slugify('Bình lồng đèn')).toBe('binh-long-den');
    expect(slugify('Bình gốm đôi')).toBe('binh-gom-doi');
  });
});

describe('variant suffixes', () => {
  it('fills blanks with -01, -02 and follows a product code change', async () => {
    const { planVariantSkus } = await import('./skuCode');
    expect(planVariantSkus('VT-005', [{ id: 1, sku: null }, { id: 2, sku: '' }])).toEqual([{ id: 1, sku: 'VT-005-01' }, { id: 2, sku: 'VT-005-02' }]);
    expect(planVariantSkus('VT-005', [{ id: 1, sku: 'VT-005-02' }, { id: 2, sku: null }])).toEqual([{ id: 2, sku: 'VT-005-01' }]);
    expect(planVariantSkus('KV-002', [{ id: 1, sku: 'KVT-1-01' }, { id: 2, sku: 'NT-OLD-01' }, { id: 3, sku: 'VT-004-03' }])).toEqual([{ id: 3, sku: 'KV-002-03' }]);
    expect(planVariantSkus('NT-ABC', [{ id: 1, sku: null }])).toEqual([]);
  });
});
