import { describe, expect, it } from 'vitest';
import { buildSuggestion, categoryForGroup, decideGroup, nameClashes, parseObservation, suggestName, type Observation } from './nt-classify-core';

const obs = (a: Partial<Observation['answers']>, rest: Partial<Observation> = {}): Observation => ({
  answers: { tableware: 'no', relief: 'no', mold_ribs: 'no', painted: 'no', ...a },
  item_type: 'binh', count: 1, shape: null, motif: null, glaze: null, seen: [], not_ceramic: false, ...rest,
});

// Groups as stored live (nt_ai_runtime sku_groups, 2026-12-25).
const GROUPS = { cat_12b1fe0221: 'VT', cat_d8a7536453: 'DN', cat_dv4yt6d4cx: 'VV', cat_wxe9qb8jt1: 'KV', cat_9nyztd610a: 'CC' };

describe('checklist order decides the group', () => {
  it('first "có" wins, in the fixed order', () => {
    expect(decideGroup(obs({ tableware: 'yes', painted: 'yes' }).answers).group).toBe('CC');
    expect(decideGroup(obs({ relief: 'yes', painted: 'yes' }).answers).group).toBe('DN');
    expect(decideGroup(obs({ mold_ribs: 'yes', painted: 'yes' }).answers).group).toBe('KV');
    expect(decideGroup(obs({ painted: 'yes' }).answers).group).toBe('VV');
    expect(decideGroup(obs({}).answers)).toEqual({ group: 'VT', step: 4, stop: null });
  });
  it('"không chắc" on the deciding question stops: owner picks', () => {
    const d = decideGroup(obs({ relief: 'unsure', painted: 'yes' }).answers);
    expect(d.group).toBeNull();
    expect(d.step).toBe(1);
    expect(d.stop).toContain('câu 2');
  });
  it('"không chắc" after a decisive "có" does not matter', () => {
    expect(decideGroup(obs({ relief: 'yes', mold_ribs: 'unsure' }).answers).group).toBe('DN');
  });
});

describe('names follow the shop pattern', () => {
  it('relief vase: Bình đắp nổi hoa đào (like DN-015…019)', () => {
    expect(suggestName(obs({ relief: 'yes' }, { motif: 'hoa đào', glaze: 'xanh ngọc' }), 'DN')).toBe('Bình đắp nổi hoa đào');
  });
  it('painted vase: Bình vẽ tay hoa đào (like VV-020)', () => {
    expect(suggestName(obs({ painted: 'yes' }, { motif: 'Hoa đào' }), 'VV')).toBe('Bình vẽ tay hoa đào');
  });
  it('molded lantern without paint: shape + glaze (like KV-003)', () => {
    expect(suggestName(obs({ mold_ribs: 'yes' }, { shape: 'lồng đèn', glaze: 'men trắng chấm nâu' }), 'KV')).toBe('Bình lồng đèn men trắng chấm nâu');
  });
  it('plain wheel vase: shape + glaze (like VT-010)', () => {
    expect(suggestName(obs({}, { shape: 'vò', glaze: 'xanh rêu' }), 'VT')).toBe('Bình vò men xanh rêu');
  });
  it('basket and pair (like DN-012, DN-023)', () => {
    expect(suggestName(obs({ relief: 'yes' }, { item_type: 'lan', motif: 'đỏ', shape: 'chuông' }), 'DN')).toBe('Làn gốm đắp nổi hoa đỏ');
    expect(suggestName(obs({ relief: 'yes' }, { count: 2, motif: 'hoa vàng' }), 'DN')).toBe('Đôi bình đắp nổi hoa vàng');
  });
  it('painted cup (like CC-026)', () => {
    expect(suggestName(obs({ tableware: 'yes', painted: 'yes' }, { item_type: 'coc', motif: 'hoa hồng' }), 'CC')).toBe('Cốc vẽ tay hoa hồng');
  });
  it('no group yet: no technique word is invented', () => {
    expect(suggestName(obs({ relief: 'unsure' }, { motif: 'hoa đào', glaze: 'trắng' }), null)).toBe('Bình men trắng');
  });
  it('counts same-name products already in the shop', () => {
    expect(nameClashes('Bình đắp nổi hoa đào', ['Bình đắp nổi hoa đào', 'binh dap noi hoa dao', 'Bình vẽ tay hoa đào'])).toBe(2);
  });
});

describe('model answers are read strictly', () => {
  it('odd or missing answers become "không chắc", never a guess', () => {
    const o = parseObservation({ answers: { tableware: 'no', relief: 'maybe' }, item_type: 'xyz', count: 7, shape: 'kỳ lạ', seen: ['a1', 42] })!;
    expect(o.answers).toEqual({ tableware: 'no', relief: 'unsure', mold_ribs: 'unsure', painted: 'unsure' });
    expect(o.item_type).toBe('binh');
    expect(o.count).toBe(1);
    expect(o.shape).toBeNull();
    expect(buildSuggestion(o).group).toBeNull();
  });
  it('no answers object: unusable', () => {
    expect(parseObservation({ item_type: 'binh' })).toBeNull();
    expect(parseObservation('x')).toBeNull();
  });
  it('not a ceramic photo: no suggestion', () => {
    const s = buildSuggestion(obs({}, { not_ceramic: true }));
    expect(s.group).toBeNull();
    expect(s.name).toBeNull();
  });
  it('full suggestion carries the walked checklist and the technique', () => {
    const s = buildSuggestion(obs({ relief: 'yes' }, { motif: 'hoa mai', seen: ['bình cắm hoa', 'hoa nổi có bóng'] }));
    expect(s.group).toBe('DN');
    expect(s.technique).toBe('relief');
    expect(s.steps[1]).toMatchObject({ answer: 'yes', seen: 'hoa nổi có bóng', decided: true });
    expect(categoryForGroup(s.group, GROUPS)).toBe('cat_d8a7536453');
  });
  it('a group code used by two categories picks none', () => {
    expect(categoryForGroup('VT', { a: 'VT', b: 'VT' })).toBeNull();
    expect(categoryForGroup(null, GROUPS)).toBeNull();
  });
});
