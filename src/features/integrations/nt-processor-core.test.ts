import { describe, expect, it } from 'vitest';
import { assessTechnical, parseVision } from './nt-processor-core';

describe('nt processor core', () => {
  it('passes a normal web photo', () => {
    expect(assessTechnical({ width: 1600, height: 1200 }, 300_000, 1_048_576).pass).toBe(true);
  });
  it('rejects small, oversized or odd photos', () => {
    expect(assessTechnical({ width: 500, height: 400 }, 1000, 1_048_576).pass).toBe(false);
    expect(assessTechnical({ width: 1600, height: 500 }, 1000, 1_048_576).problems).toContain('Ảnh quá dài/hẹp');
    expect(assessTechnical(null, 1000, 1_048_576).pass).toBe(false);
  });
  it('never passes an incomplete vision verdict', () => {
    expect(parseVision({ is_product_photo: true }, 'x')).toBeNull();
    const ok = { is_product_photo: true, sharp: true, well_lit: true, clean_background: false, matches_declared: true, defects_visible: false, notes: 'ok' };
    expect(parseVision(ok, 'x')!.pass).toBe(true);
    expect(parseVision({ ...ok, defects_visible: true }, 'x')!.pass).toBe(false);
    expect(parseVision({ ...ok, matches_declared: false }, 'x')!.pass).toBe(false);
  });
});
