import { describe, expect, it } from 'vitest';
import { assessTechnical, parseVideoMarker, parseVision, pickFrames, videoNeedsWork } from './nt-processor-core';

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

describe('video frames', () => {
  const now = 1_000_000_000;
  it('works a video once, retries failures a few times, never a done one', () => {
    expect(videoNeedsWork(null, now)).toBe(true);
    expect(videoNeedsWork({ state: 'done', attempts: 1, at: 0 }, now)).toBe(false);
    expect(videoNeedsWork({ state: 'running', attempts: 1, at: now - 60_000 }, now)).toBe(false);
    expect(videoNeedsWork({ state: 'running', attempts: 1, at: now - 20 * 60_000 }, now)).toBe(true);
    expect(videoNeedsWork({ state: 'failed', attempts: 1, at: now - 11 * 60_000 }, now)).toBe(true);
    expect(videoNeedsWork({ state: 'failed', attempts: 3, at: 0 }, now)).toBe(false);
  });
  it('reads markers defensively', () => {
    expect(parseVideoMarker('not json')).toBeNull();
    expect(parseVideoMarker(null)).toBeNull();
    expect(parseVideoMarker('{"state":"done","attempts":"2","at":5}')).toEqual({ state: 'done', attempts: 2, at: 5 });
  });
  it('publishes only frames that pass both checks, at most two, most detailed first', () => {
    const f = (time: string, bytes: number, t: boolean, v: boolean) => ({ time, bytes, technicalPass: t, visionPass: v });
    const picked = pickFrames([f('1s', 100, true, true), f('2s', 300, true, false), f('3s', 200, true, true), f('4s', 900, false, true), f('5s', 150, true, true)]);
    expect(picked.map((p) => p.time)).toEqual(['3s', '5s']);
  });
});
