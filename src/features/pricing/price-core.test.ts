import { describe, expect, it } from 'vitest';
import { parseFees, profitAt, quote, validateFees } from './price-core';

const f = { pack: 20000, ship: 30000, breakPct: 5, feePct: 10, marginPct: 30 };

describe('quote', () => {
  it('adds packaging, shipping and breakage, then grosses up for fee and margin', () => {
    // base = (200k + 20k + 30k) × 1.05 = 262.500
    const q = quote(200000, f);
    expect(q.base).toBe(262500);
    expect(q.minimum).toBe(292000); // 262.500 / 0.9 = 291.667 → 292.000
    expect(q.suggested).toBe(438000); // 262.500 / 0.6 = 437.500 → 438.000
  });
  it('with no fees the minimum is the cost itself', () => {
    const zero = { pack: 0, ship: 0, breakPct: 0, feePct: 0, marginPct: 0 };
    expect(quote(150000, zero)).toEqual({ base: 150000, minimum: 150000, suggested: 150000 });
  });
  it('profit at the minimum price is never negative, one đồng less per 1.000 is', () => {
    const q = quote(200000, f);
    expect(profitAt(q.minimum, 200000, f)).toBeGreaterThanOrEqual(0);
    expect(profitAt(q.minimum - 1000, 200000, f)).toBeLessThan(0);
  });
});

describe('validateFees', () => {
  const form = (v: Record<string, string>) => (k: string) => v[k];
  it('blank fields are 0, decimals with dot or comma', () => {
    const r = validateFees(form({ 'web.pack': '20000', 'shopee.feePct': '12,5', 'social.breakPct': '2.5' }));
    expect('ok' in r && r.ok.social.breakPct).toBe(2.5);
    expect('ok' in r && r.ok.web.pack).toBe(20000);
    expect('ok' in r && r.ok.shopee.feePct).toBe(12.5);
    expect('ok' in r && r.ok.tiktok.marginPct).toBe(0);
  });
  it('refuses negative, text and out-of-range values in Vietnamese', () => {
    expect(validateFees(form({ 'web.pack': '-1' }))).toEqual({ error: expect.stringContaining('Web') });
    expect(validateFees(form({ 'social.breakPct': 'abc' }))).toEqual({ error: expect.stringContaining('Facebook') });
    expect(validateFees(form({ 'tiktok.feePct': '60' }))).toHaveProperty('error');
  });
  it('fee + margin must leave room for costs', () => {
    expect(validateFees(form({ 'shopee.feePct': '40', 'shopee.marginPct': '55' }))).toEqual({ error: expect.stringContaining('tối đa 90%') });
  });
});

describe('parseFees', () => {
  it('missing or broken data reads as 0, not an error', () => {
    expect(parseFees(null)).toBeNull();
    expect(parseFees('not json')).toBeNull();
    const t = parseFees('{"web":{"pack":15000,"feePct":"x"}}');
    expect(t?.web).toEqual({ pack: 15000, ship: 0, breakPct: 0, feePct: 0, marginPct: 0 });
    expect(t?.shopee.pack).toBe(0);
  });
  it('clamps stored values to the allowed maximum', () => {
    expect(parseFees('{"web":{"marginPct":500}}')?.web.marginPct).toBe(80);
  });
});
