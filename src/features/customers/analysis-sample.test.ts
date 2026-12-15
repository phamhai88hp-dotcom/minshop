import { describe, expect, it } from 'vitest';
import { sampleLines } from './analysis-sample';
import { aiPayload, analyse, findPii } from './analysis-core';

describe('sample data', () => {
  const NOW = Date.parse('2026-12-15T05:00:00Z');
  it('is stable, clearly marked, and gives every section something to show', () => {
    const ls = sampleLines(NOW);
    expect(sampleLines(NOW)).toEqual(ls);
    expect(ls.every((l) => l.item.includes('(mẫu)') && l.sku?.startsWith('MAU-'))).toBe(true);
    const a = analyse(ls);
    expect(a.orders + a.cancelled.orders).toBe(60);
    expect(a.cancelled.orders).toBeGreaterThan(2);
    expect(a.repeatCustomers).toBeGreaterThan(2);
    expect(a.byChannel.length).toBeGreaterThan(3);
    expect(a.byProvince.length).toBeGreaterThan(4);
    expect(a.pairs.length).toBeGreaterThan(0);
    expect(findPii(aiPayload(a, (k) => 'KH-M' + k.length), ls)).toBeNull();
  });
});
