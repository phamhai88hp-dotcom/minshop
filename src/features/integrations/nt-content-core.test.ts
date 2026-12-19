import { describe, expect, it } from 'vitest';
import { answerShape, draftFlags, photoSizeConflicts, tracedTo, fold, parseFill, factsKey, missingFacts, parseDraft, specMarkdown, templateDraft, webDescription, type ContentFacts } from './nt-content-core';

const base: ContentFacts = { sku: 'NT-ABC', name: 'Bình hút lộc', glaze: 'lam', height_mm: 300, mouth_mm: null, body_mm: null, technique: 'relief', weight_grams: null, profile_verified: false, notes: 'binh men lam cao 30 phan, mieng 12, than 20, nang 1.2kg, bo 2 chiec' };
const ai = { extracted: { height_mm: 300, mouth_mm: 120, body_mm: 200, weight_grams: 1200, glaze: 'lam', technique: 'Vuốt tay', other: ['Bộ 2 chiếc'] }, missing: [], intro: 'Bình men lam, dáng thon.', facebook: 'Bình men lam cao 30 cm 🏺', tiktok: 'Bình men lam #gom', zalo: 'Dạ mẫu bình men lam ạ.' };

describe('nt content core', () => {
  it('parses a model reply and clamps fields', () => {
    const d = parseDraft(ai)!;
    expect(d.extracted.mouth_mm).toBe(120);
    expect(parseDraft({ ...ai, intro: '' })).toBeNull();
    expect(parseDraft({ ...ai, extracted: { height_mm: -1 } })!.extracted.height_mm).toBeNull();
  });
  it('fills spec gaps from the notes but lets D1 win', () => {
    const d = parseDraft({ ...ai, extracted: { ...ai.extracted, height_mm: 310 } })!;
    const md = specMarkdown(base, d.extracted);
    expect(md).toContain('cao 30 cm');
    expect(md).toContain('miệng 12 cm');
    expect(md).toContain('Vuốt đắp nổi');
    expect(md).toContain('1,2 kg');
    expect(md).toContain('Bộ 2 chiếc');
    expect(md).not.toMatch(/giá vốn|nhà cung cấp/i);
    expect(webDescription(d, base).startsWith('Bình men lam')).toBe(true);
  });
  it('lists what is still missing', () => {
    expect(missingFacts({ ...base, notes: '' })).toEqual(['Đường kính miệng', 'Đường kính thân', 'Cân nặng']);
    expect(missingFacts(base, parseDraft(ai)!.extracted)).toEqual([]);
  });
  it('accepts numbers that come from the notes', () => {
    expect(draftFlags(parseDraft(ai)!, base)).toEqual([]);
  });
  it('flags invented measurements, prices and promises', () => {
    const d = parseDraft({ ...ai, facebook: 'Cao 45 cm, giảm giá 20%, còn hàng, chỉ 350k đ' })!;
    const flags = draftFlags(d, base);
    expect(flags.some((f) => f.includes('45 cm'))).toBe(true);
    expect(flags).toContain('Có nhắc khuyến mãi/giảm giá');
    expect(flags).toContain('Có nhắc tình trạng hàng');
  });
  it('flags extracted numbers not present in the notes', () => {
    const d = parseDraft({ ...ai, extracted: { ...ai.extracted, mouth_mm: 150 } })!;
    expect(draftFlags(d, base)).toContain('AI trích số đo không có trong ghi chú');
  });
  it('template fallback keeps the owner text instead of inventing', () => {
    const t = templateDraft(base);
    expect(t.intro).toBe(base.notes);
    expect(t.missing.length).toBe(1);
  });
  it('fingerprint changes when notes change', () => {
    expect(factsKey(base)).not.toBe(factsKey({ ...base, notes: 'khác' }));
  });
});

describe('parseFill', () => {
  const notes = 'binh hut loc men lam cao 30 phan, mieng 12, than to 20, vuot tay, nang ~1.2kg';
  it('keeps values traceable to the notes and converts units', () => {
    const f = parseFill({ name: 'Bình hút lộc men lam', category_id: 'cat_a', technique: 'wheel-painted', height_mm: 300, mouth_mm: 120, body_mm: 200, glaze: 'Men lam', weight_grams: 1200, other: [] }, notes, ['cat_a']);
    expect(f).toMatchObject({ name: 'Bình hút lộc men lam', category_id: 'cat_a', technique: 'wheel-painted', height_mm: 300, mouth_mm: 120, body_mm: 200, weight_grams: 1200 });
  });
  it('drops guessed numbers, unknown categories and unknown techniques', () => {
    const f = parseFill({ name: 'x', category_id: 'cat_zzz', technique: 'porcelain', height_mm: 350, mouth_mm: null, body_mm: 200, glaze: null, weight_grams: 900, other: [] }, notes, ['cat_a']);
    expect(f).toMatchObject({ category_id: null, technique: null, height_mm: null, body_mm: 200, weight_grams: null });
  });
  it('rejects a non-object answer', () => {
    expect(parseFill('nope', notes, [])).toBeNull();
  });
});

describe('parseDraft tolerance', () => {
  it('unwraps an array or a single wrapper key', () => {
    expect(parseDraft([ai])!.intro).toBe(ai.intro);
    expect(parseDraft({ draft: ai })!.intro).toBe(ai.intro);
  });
  it('keeps the draft when only captions are missing', () => {
    const d = parseDraft({ ...ai, tiktok: undefined, zalo: '' })!;
    expect(d.intro).toBe(ai.intro);
    expect(d.tiktok).toBe('');
  });
  it('describes an unusable answer by keys only', () => {
    expect(answerShape({ text: 'x', foo: 1 })).toBe('text,foo');
    expect(answerShape('nope')).toBe('string');
  });
});

describe('plain web wording', () => {
  it('flags flowery intro wording so it is not auto-published', () => {
    const d = parseDraft({ ...ai, intro: 'Bình gốm sở hữu kiểu dáng đèn lồng, khoác lên mình sắc đỏ.' })!;
    expect(draftFlags(d, base)).toContain('Văn phong hoa mỹ, nên viết lại đơn giản');
  });
  it('accepts a plain intro', () => {
    expect(draftFlags(parseDraft(ai)!, base)).toEqual([]);
  });

  it('drops technique/glaze/other rows that are not in the owner text', () => {
    const plain: ContentFacts = { ...base, technique: 'unknown', glaze: null, notes: 'binh cao 30' };
    const d = parseDraft({ ...ai, extracted: { ...ai.extracted, glaze: '>', technique: ',', other: ['Bộ 1 chiếc', '>'] } })!;
    const md = specMarkdown(plain, d.extracted);
    expect(md).not.toMatch(/Kỹ thuật|Men:|Bộ 1 chiếc|>/);
    const guessed = parseDraft({ ...ai, extracted: { ...ai.extracted, technique: 'Vẽ tay' } })!;
    expect(specMarkdown(plain, guessed.extracted)).not.toContain('Vẽ tay');
  });
  it('traces phrases without caring about accents', () => {
    expect(tracedTo('Bộ 2 chiếc', fold('bo 2 chiec'))).toBe(true);
    expect(tracedTo('Bộ 3 chiếc', fold('bo 2 chiec'))).toBe(false);
    expect(tracedTo('>', 'abc')).toBe(false);
  });
  it('holds drafts that add a technique or a set size on their own', () => {
    const f: ContentFacts = { ...base, name: 'Bình gốm Bát Tràng D08', technique: 'unknown', notes: 'cao 29 phinh 18' };
    const d = parseDraft({ ...ai, intro: 'Bình gốm vẽ tay, bộ 2 chiếc, một đôi rất đẹp.', facebook: 'x', tiktok: 'x', zalo: 'x', extracted: { ...ai.extracted, other: [], height_mm: 290, mouth_mm: null, body_mm: 180, weight_grams: null } })!;
    const flags = draftFlags(d, f);
    expect(flags.some((x) => x.includes('vẽ tay'))).toBe(true);
    expect(flags.some((x) => x.includes('bộ 2'))).toBe(true);
    expect(flags.some((x) => x.includes('đôi'))).toBe(true);
    const relief = parseDraft({ ...ai, intro: 'Bình đắp nổi hoa trắng.', facebook: 'x', tiktok: 'x', zalo: 'x', extracted: { ...ai.extracted, other: [], height_mm: null, mouth_mm: null, body_mm: null, weight_grams: null } })!;
    expect(draftFlags(relief, { ...f, technique: 'relief' })).toEqual([]);
  });
  it('holds drafts when the model or the photo disagrees with the profile', () => {
    const f: ContentFacts = { ...base, height_mm: 290, mouth_mm: null, body_mm: 180, notes: '' };
    expect(photoSizeConflicts('C29 - M18 - R28', f)).toEqual([
      'Ảnh ghi miệng 18 cm nhưng hồ sơ chưa có',
      'Số đo trên ảnh khác hồ sơ: thân 28 cm trên ảnh, 18 cm trong hồ sơ',
    ]);
    expect(photoSizeConflicts('C29 - R18', f)).toEqual([]);
    expect(photoSizeConflicts(null, f)).toEqual([]);
    const d = parseDraft({ ...ai, conflicts: ['Ảnh là bình đắp nổi, tên ghi vẽ tay'] })!;
    expect(draftFlags(d, base).some((x) => x.includes('đắp nổi'))).toBe(true);
  });
});

describe('product-specific intros', () => {
  it('holds the stock "phòng khách, bàn trà hoặc kệ tủ" sentence for a rewrite', () => {
    const d = parseDraft({ ...ai, intro: 'Bình men lam. Hợp đặt phòng khách, bàn trà hoặc kệ tủ.' })!;
    expect(draftFlags(d, base)).toContain('Câu dùng chung cho mọi sản phẩm, nên viết riêng');
    const ok = parseDraft({ ...ai, intro: 'Bình men lam, dáng thon.\n\nMiệng nhỏ nên hợp cắm 1 đến 3 cành mảnh.' })!;
    expect(draftFlags(ok, base)).toEqual([]);
  });
});
