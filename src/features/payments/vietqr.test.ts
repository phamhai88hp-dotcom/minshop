import { describe, expect, it } from 'vitest';
import { BANKS, crc16, parseBank, transferNote, validateBank, vietQrPayload } from './vietqr';

/** Read an EMVCo TLV string back into { id: value }. */
function readTlv(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  let i = 0;
  while (i < s.length) {
    const id = s.slice(i, i + 2);
    const len = Number(s.slice(i + 2, i + 4));
    out[id] = s.slice(i + 4, i + 4 + len);
    i += 4 + len;
  }
  return out;
}

const bank = { bin: '970436', account: '0123456789', holder: 'NGUYEN VAN A' };

describe('crc16 (CCITT-FALSE)', () => {
  it('matches the standard check value', () => {
    expect(crc16('123456789')).toBe('29B1');
  });
});

describe('vietQrPayload', () => {
  const p = vietQrPayload(bank, 450000, transferNote('k7m2qx8vn6'));
  const t = readTlv(p);

  it('is a dynamic NAPAS transfer QR in VND for Vietnam', () => {
    expect(t['00']).toBe('01');
    expect(t['01']).toBe('12');
    expect(t['53']).toBe('704');
    expect(t['58']).toBe('VN');
  });

  it('carries the bank, account, amount and note exactly', () => {
    const m = readTlv(t['38']);
    expect(m['00']).toBe('A000000727');
    expect(m['02']).toBe('QRIBFTTA');
    const acct = readTlv(m['01']);
    expect(acct['00']).toBe('970436');
    expect(acct['01']).toBe('0123456789');
    expect(t['54']).toBe('450000');
    expect(readTlv(t['62'])['08']).toBe('NT K7M2QX8VN6');
  });

  it('ends with a CRC over everything before it', () => {
    expect(p.slice(-8, -4)).toBe('6304');
    expect(t['63']).toBe(crc16(p.slice(0, -4)));
  });

  it('refuses amounts that are not whole positive đồng', () => {
    expect(() => vietQrPayload(bank, 0, 'NT A')).toThrow();
    expect(() => vietQrPayload(bank, -5, 'NT A')).toThrow();
    expect(() => vietQrPayload(bank, 10.5, 'NT A')).toThrow();
  });
});

describe('transferNote', () => {
  it('keeps only ASCII letters and digits after "NT"', () => {
    expect(transferNote('ord_ab-12/đ')).toBe('NT ORDAB12D');
  });
  it('never exceeds 25 characters', () => {
    expect(transferNote('x'.repeat(60)).length).toBe(25);
  });
});

describe('validateBank / parseBank', () => {
  it('accepts a listed bank and cleans the input', () => {
    expect(validateBank({ bin: '970436', account: '0123 456.789', holder: 'Nguyễn Văn Đức' })).toEqual({
      ok: { bin: '970436', account: '0123456789', holder: 'NGUYEN VAN DUC' },
    });
  });
  it('rejects an unknown bank, a bad account or an empty holder, in Vietnamese', () => {
    expect(validateBank({ bin: '123456', account: '0123456789', holder: 'A B C' })).toHaveProperty('error');
    expect(validateBank({ bin: '970436', account: '12ab', holder: 'A B C' })).toHaveProperty('error');
    expect(validateBank({ bin: '970436', account: '0123456789', holder: ' ' })).toHaveProperty('error');
  });
  it('reads back only a valid stored value', () => {
    expect(parseBank(JSON.stringify(bank))).toEqual(bank);
    expect(parseBank('{"bin":"1","account":"x"}')).toBeNull();
    expect(parseBank('not json')).toBeNull();
    expect(parseBank(null)).toBeNull();
  });
  it('lists each BIN once', () => {
    expect(new Set(BANKS.map((b) => b.bin)).size).toBe(BANKS.length);
  });
});
