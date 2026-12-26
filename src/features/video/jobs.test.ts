import { describe, expect, it } from 'vitest';
import { audioKind, cleanScript, draftScript, parseQc, pickSources, VideoError } from './jobs';

describe('draftScript', () => {
  it('uses only the facts it is given', () => {
    const s = draftScript({ name: 'Bình đèn lồng đỏ', glaze: 'Men đỏ', technique: 'Vuốt tay', height_mm: 300, mouth_mm: 125, description: '## Ý nghĩa\nMàu đỏ của **may mắn**. Hợp ngày Tết! [Xem thêm](https://x.y)' });
    expect(s).toBe('Đây là Bình đèn lồng đỏ. Men đỏ, vuốt tay. Cao khoảng 30 cm, miệng 12,5 cm. Màu đỏ của may mắn. Hợp ngày Tết! Xem thêm. Gốm Nguyệt Thư.');
  });
  it('leaves out what is unknown', () => {
    expect(draftScript({ name: 'Giỏ hoa' })).toBe('Đây là Giỏ hoa. Gốm Nguyệt Thư.');
  });
});

describe('cleanScript', () => {
  it('collapses spaces and enforces the length', () => {
    expect(cleanScript('  Một   câu đủ dài để đọc lên.\n')).toBe('Một câu đủ dài để đọc lên.');
    expect(() => cleanScript('ngắn')).toThrow(VideoError);
    expect(() => cleanScript('a'.repeat(701))).toThrow(VideoError);
  });
});

describe('pickSources', () => {
  it('keeps only the product’s own files, in order, once', () => {
    const out = pickSources(['media/c.mp4', 'media/a.webp', 'media/x.webp', 'media/a.webp', 'media/b.webp'], ['media/a.webp', 'media/b.webp'], ['media/c.mp4']);
    expect(out).toEqual([
      { kind: 'clip', key: 'media/c.mp4', label: 'Clip 1' },
      { kind: 'image', key: 'media/a.webp', label: 'Ảnh 1' },
      { kind: 'image', key: 'media/b.webp', label: 'Ảnh 2' },
    ]);
  });
  it('refuses an empty pick', () => {
    expect(() => pickSources(['media/x.webp'], ['media/a.webp'], [])).toThrow(VideoError);
  });
});

describe('audioKind', () => {
  const b = (...x: number[]) => new Uint8Array([...x, ...new Array(12).fill(0)]);
  const t = (s: string) => new Uint8Array([...s].map((c) => c.charCodeAt(0)).concat(new Array(12).fill(0)));
  it('needs extension and content to agree', () => {
    expect(audioKind('a.mp3', t('ID3'))).toBe('mp3');
    expect(audioKind('a.mp3', b(0xff, 0xfb))).toBe('mp3');
    expect(audioKind('a.wav', t('RIFF\0\0\0\0WAVE'))).toBe('wav');
    expect(audioKind('a.m4a', t('\0\0\0 ftypM4A'))).toBe('m4a');
    expect(audioKind('a.mp3', t('<html>'))).toBeNull();
    expect(audioKind('a.exe', t('ID3'))).toBeNull();
  });
});

describe('parseQc', () => {
  it('tolerates junk', () => {
    expect(parseQc('nope')).toBeNull();
    expect(parseQc('{"passed":true,"duration":1,"checks":[],"shots":[]}')?.passed).toBe(true);
  });
});
