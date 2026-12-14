import { describe, expect, it } from 'vitest';
import { parseRange } from './range';

describe('video byte ranges (iPhone Safari needs 206)', () => {
  it('reads the usual forms', () => {
    expect(parseRange(null, 100)).toBeNull();
    expect(parseRange('bytes=0-1', 100)).toEqual({ offset: 0, length: 2 });
    expect(parseRange('bytes=10-', 100)).toEqual({ offset: 10, length: 90 });
    expect(parseRange('bytes=-20', 100)).toEqual({ offset: 80, length: 20 });
    expect(parseRange('bytes=50-500', 100)).toEqual({ offset: 50, length: 50 });
  });
  it('refuses what cannot be served', () => {
    expect(parseRange('bytes=100-', 100)).toBe('invalid');
    expect(parseRange('bytes=5-2', 100)).toBe('invalid');
    expect(parseRange('items=0-1', 100)).toBe('invalid');
    expect(parseRange('bytes=0-1,5-6', 100)).toBe('invalid');
  });
});
