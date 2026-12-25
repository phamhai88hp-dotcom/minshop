import { describe, expect, it } from 'vitest';
import { buildResult, nameClashes, normaliseObservations, shopName } from './nt-classify-v1';

// Cases follow mục 12 of quy tắc v1.0 where photos can express them.
const SRC = ['image_01', 'image_02', 'video_01@00:03'];
type Row = [id: string, status?: string, level?: string | null, source?: string | null];
const row = ([id, status = 'YES', level = null, source = 'image_01']: Row) => ({ check_id: id, status, evidence_level: level, source, description: 'x', region: null, alternative_explanation: null });
const GOOD_PHOTOS: Row[] = [['A01'], ['A02'], ['A03'], ['A04'], ['A11'], ['A12'], ['A13']];
const answer = (rows: Row[], extra: Record<string, unknown> = {}) => ({
  product_count: 1, observations: [...GOOD_PHOTOS, ...rows].map(row), primary_decoration: 'UNKNOWN', secondary_decorations: [],
  relief_detail_forming: 'UNKNOWN', finish_status: 'FINISHED', glaze: 'GLAZED', surface_description: null,
  name_parts: { item_type: 'binh', count: 1, shape: null, motif: 'hoa đào', color: 'xanh ngọc' }, ...extra,
});
const run = (rows: Row[], extra: Record<string, unknown> = {}) => buildResult(answer(rows, extra), SRC)!;

describe('quy tắc v1.0: ma trận và cổng chắc chắn', () => {
  it('S06: one front photo of a relief vase, no inside or bottom → UNK, candidates VDN/KDN/OTH', () => {
    const r = run([['R01', 'YES', 'E2'], ['R03', 'YES', 'E2'], ['D01'], ['D06']], { primary_decoration: 'RELIEF' });
    expect(r.attributes.relief_present.value).toBe('YES');
    expect(r.attributes.body_forming.value).toBe('UNKNOWN');
    expect(r.classification).toMatchObject({ official_code: 'UNK', candidate_codes: ['VDN', 'KDN', 'OTH'], rule_ids: ['C05'], review_required: true, publish_technical_claims: false });
    expect(r.classification.missing_evidence).toContain('Ảnh cận chân họa tiết và đường nối');
  });

  it('missing bottom alone does not block: inside swirl + outer rings + applied seam → VDN PROBABLE, still UNK officially', () => {
    const r = run([['A05'], ['T03', 'YES', 'E2', 'video_01@00:03'], ['T04', 'YES', 'E1'], ['R01', 'YES', 'E2'], ['R03', 'YES', 'E2'], ['R04', 'YES', 'E2'], ['R05', 'YES', 'E1'], ['D01'], ['D06']], { primary_decoration: 'RELIEF' });
    expect(r.observations.find((o) => o.check_id === 'A06')!.status).toBe('NOT_OBSERVABLE');
    expect(r.attributes.body_forming).toMatchObject({ value: 'HAND_THROWN', confidence: 'PROBABLE' });
    expect(r.attributes.relief_method).toMatchObject({ value: 'APPLIED', confidence: 'PROBABLE' });
    expect(r.classification).toMatchObject({ official_code: 'UNK', candidate_codes: ['VDN'], confidence: 'PROBABLE', rule_ids: ['C01'] });
  });

  it('S07 without a photo of the inside: the inside swirl cannot count', () => {
    const r = run([['T03', 'YES', 'E2'], ['T04', 'YES', 'E1']]);
    expect(r.observations.find((o) => o.check_id === 'T03')!.status).toBe('NOT_OBSERVABLE');
    expect(r.attributes.body_forming).toMatchObject({ value: 'HAND_THROWN', confidence: 'POSSIBLE' });
  });

  it('S08: clear mold seam + identical bodies + applied seam → KDN candidate', () => {
    const r = run([['M03', 'YES', 'E2'], ['M04', 'YES', 'E2'], ['R01', 'YES', 'E2'], ['R04', 'YES', 'E2'], ['R05', 'YES', 'E1'], ['D01'], ['D06']], { primary_decoration: 'RELIEF' });
    expect(r.classification).toMatchObject({ official_code: 'UNK', candidate_codes: ['KDN'], confidence: 'PROBABLE' });
  });

  it('S09: plain rustic vase, all sides seen, body unknown → BM official', () => {
    const r = run([['A08'], ['B01'], ['B02'], ['B03'], ['B04'], ['B06'], ['D03'], ['R01', 'NO'], ['R02', 'NO'], ['R03', 'NO'], ['P01', 'NO']], { primary_decoration: 'MINIMAL_RUSTIC' });
    expect(r.attributes.body_forming.value).toBe('UNKNOWN');
    expect(r.classification).toMatchObject({ official_code: 'BM', confidence: 'VERIFIED', rule_ids: ['C04'], review_required: true });
    expect(r.review.status).toBe('PENDING');
  });

  it('S10: one plain side, other side unseen → UNK with BM candidate', () => {
    const r = run([['B02'], ['B03'], ['B06'], ['D03']], { primary_decoration: 'MINIMAL_RUSTIC' });
    expect(r.classification).toMatchObject({ official_code: 'UNK', candidate_codes: ['BM'] });
  });

  it('S12 / C10: painted by hand on a mold body → OTH candidate', () => {
    const r = run([['M03', 'YES', 'E2'], ['M04', 'YES', 'E2'], ['P01', 'YES', 'E2'], ['P02', 'YES', 'E2'], ['P03', 'YES', 'E2'], ['D02']], { primary_decoration: 'PAINTING' });
    expect(r.classification).toMatchObject({ official_code: 'UNK', candidate_codes: ['OTH'], rule_ids: ['C10'] });
  });

  it('S13 / D05: colour on relief flowers is not PAINTING', () => {
    const r = run([['R01', 'YES', 'E2'], ['D01'], ['D05'], ['D06'], ['P01', 'NO']], { primary_decoration: 'RELIEF', secondary_decorations: ['tô màu chi tiết đắp'] });
    expect(r.attributes.primary_decoration.value).toBe('RELIEF');
    expect(r.attributes.secondary_decorations).toEqual(['tô màu chi tiết đắp']);
  });

  it('S14 / D07: two techniques of equal weight → UNK C12', () => {
    const r = run([['R01', 'YES', 'E2'], ['P01', 'YES', 'E2'], ['D04'], ['D07']], { primary_decoration: 'RELIEF' });
    expect(r.attributes.primary_decoration.value).toBe('MIXED');
    expect(r.classification).toMatchObject({ official_code: 'UNK', rule_ids: ['C12'] });
  });

  it('S17: strong signs for both hand and mold → CONFLICT, blocks the group', () => {
    const r = run([['A05'], ['T03', 'YES', 'E2'], ['M03', 'YES', 'E2'], ['R01', 'YES', 'E2'], ['D01'], ['D06']], { primary_decoration: 'RELIEF' });
    expect(r.attributes.body_forming.confidence).toBe('CONFLICT');
    expect(r.classification).toMatchObject({ official_code: 'UNK', confidence: 'CONFLICT' });
  });

  it('S18 / R11: glaze texture only, no relief → model saying RELIEF is not trusted', () => {
    const r = run([['R11', 'YES', 'E2'], ['R01', 'NO'], ['R02', 'NO'], ['R03', 'NO'], ['D06', 'NO']], { primary_decoration: 'RELIEF' });
    expect(r.attributes.relief_present.value).toBe('NO');
    expect(r.attributes.primary_decoration.value).toBe('UNKNOWN');
  });

  it('S19: unfinished blank → OTH, never BM', () => {
    const r = run([['B01'], ['B02'], ['B03'], ['D03']], { primary_decoration: 'MINIMAL_RUSTIC', finish_status: 'UNFINISHED' });
    expect(r.classification.candidate_codes).toEqual(['OTH']);
  });

  it('S20 / mục 14: two different vases in the photos → INSUFFICIENT, UNK', () => {
    const r = run([['R01', 'YES', 'E2']], { product_count: 2, primary_decoration: 'RELIEF' });
    expect(r.input_quality).toBe('INSUFFICIENT');
    expect(r.classification.official_code).toBe('UNK');
    expect(r.shop.notes.join(' ')).toContain('tách từng sản phẩm');
  });
});

describe('quy tắc v1.0: bằng chứng', () => {
  it('caps levels at the table maximum; stills never give E3; unknown sources are dropped', () => {
    const { rows, notes } = normaliseObservations([
      row(['T04', 'YES', 'E3']), row(['T01', 'YES', 'E3', 'video_01@00:03']), row(['M03', 'YES', 'E2', 'image_09']), row(['ZZZ', 'YES']),
    ], SRC);
    expect(rows.find((r) => r.check_id === 'T04')!.evidence_level).toBe('E1');
    expect(rows.find((r) => r.check_id === 'T01')!.evidence_level).toBe('E2');
    expect(rows.find((r) => r.check_id === 'M03')!.status).toBe('NOT_OBSERVABLE');
    expect(rows.some((r) => r.check_id === 'ZZZ')).toBe(false);
    expect(notes.length).toBe(3);
  });
  it('every checklist ID the model skipped is NOT_OBSERVABLE, never NO', () => {
    const { rows } = normaliseObservations([], SRC);
    expect(rows.length).toBe(60);
    expect(rows.every((r) => r.status === 'NOT_OBSERVABLE')).toBe(true);
  });
  it('a NO about the inside without an inside photo becomes NOT_OBSERVABLE (mục 3.1)', () => {
    const { rows } = normaliseObservations([row(['M05', 'NO'])], SRC);
    expect(rows.find((r) => r.check_id === 'M05')!.status).toBe('NOT_OBSERVABLE');
  });
  it('an answer without observations is unusable', () => {
    expect(buildResult({ primary_decoration: 'RELIEF' }, SRC)).toBeNull();
    expect(buildResult('x', SRC)).toBeNull();
  });
});

describe('tên gợi ý', () => {
  it('no technique word before approval; with an approved code it follows the shop pattern', () => {
    const r = run([['R01', 'YES', 'E2'], ['D01'], ['D06']], { primary_decoration: 'RELIEF' });
    expect(r.shop.name).toBe('Bình hoa đào');
    expect(r.shop.name_by_code).toEqual({ VDN: 'Bình đắp nổi hoa đào', KDN: 'Bình đắp nổi hoa đào' });
  });
  it('plain molded lantern; basket; pair', () => {
    expect(shopName({ item_type: 'binh', count: 1, shape: 'lồng đèn', motif: null, color: 'men trắng chấm nâu' }, null)).toBe('Bình lồng đèn men trắng chấm nâu');
    expect(shopName({ item_type: 'lan', count: 1, shape: 'chuông', motif: 'đỏ', color: null }, 'VDN')).toBe('Làn gốm đắp nổi hoa đỏ');
    expect(shopName({ item_type: 'binh', count: 2, shape: null, motif: 'hoa vàng', color: null }, 'VDN')).toBe('Đôi bình đắp nổi hoa vàng');
    expect(shopName({ item_type: 'binh', count: 1, shape: null, motif: 'Hoa đào', color: null }, 'VVT')).toBe('Bình vẽ tay hoa đào');
  });
  it('counts same names already in the shop', () => {
    expect(nameClashes('Bình đắp nổi hoa đào', ['Bình đắp nổi hoa đào', 'binh dap noi hoa dao', 'Bình vẽ tay hoa đào'])).toBe(2);
  });
});
