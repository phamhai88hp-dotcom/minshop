// Bộ quy tắc nhận dạng và phân loại gốm Nguyệt Thư, phiên bản 1.0
// (Hải 2026-12-25; nguyên văn trong thư mục chung: nguyet-thu/quy-tac-phan-loai-v1.0.md).
// Pure: no bindings, unit-tested against the rule book's cases (mục 12).
//
// Split of work (mục 2, nguyên tắc 1–2):
//  - The model only reports OBSERVATIONS: one row per checklist ID with a
//    status, the evidence level it claims, which photo it saw it in, and the
//    alternative explanation. Plus its read of the dominant decoration (mục 7)
//    and plain words for the name.
//  - THIS CODE caps each level at the rule book's maximum, turns rows the
//    photos cannot show into NOT_OBSERVABLE, derives every attribute and its
//    confidence (mục 5.3, 6, 9), walks the matrix C01–C14 (mục 8) and applies
//    the certainty gate. Same rows → same result, and every result says which
//    rows and rules it rests on.
//  - Nothing here writes data. The owner's review (HUMAN_APPROVED) is a
//    separate step (mục 9).

export const RULE_VERSION = '1.0';

export type Status = 'YES' | 'NO' | 'NOT_OBSERVABLE' | 'NA';
export type Level = 'E0' | 'E1' | 'E2' | 'E3';
export type Confidence = 'VERIFIED' | 'PROBABLE' | 'POSSIBLE' | 'UNKNOWN' | 'CONFLICT';
export type Code = 'VDN' | 'VVT' | 'KDN' | 'BM' | 'UNK' | 'OTH';
export type BodyForming = 'HAND_THROWN' | 'MOLD_FORMED' | 'OTHER' | 'UNKNOWN';
export type PrimaryDecoration = 'RELIEF' | 'PAINTING' | 'MINIMAL_RUSTIC' | 'MIXED' | 'OTHER' | 'UNKNOWN';
export type ReliefMethod = 'APPLIED' | 'INTEGRAL' | 'OTHER' | 'UNKNOWN' | 'NA';
export type PaintMethod = 'HAND_PAINTED' | 'PRINTED_TRANSFER' | 'MIXED' | 'OTHER' | 'UNKNOWN' | 'NA';
export type InputQuality = 'SUFFICIENT' | 'PARTIAL' | 'INSUFFICIENT';

export const CODE_LABELS: Record<Code, string> = {
  VDN: 'Vuốt đắp nổi', VVT: 'Vuốt vẽ tay', KDN: 'Khuôn đắp nổi', BM: 'Bình mộc', UNK: 'Chưa xác định', OTH: 'Ngoài danh mục',
};
export const CONFIDENCE_LABELS: Record<Confidence, string> = {
  VERIFIED: 'đã xác minh', PROBABLE: 'có khả năng cao', POSSIBLE: 'sơ bộ', UNKNOWN: 'chưa rõ', CONFLICT: 'bằng chứng mâu thuẫn',
};

interface CheckDef {
  id: string;
  sign: string;
  /** Highest level the rule book allows for this sign (none for A/B/D checks). */
  max?: Level;
  /** Photo the sign can only be seen on (A05 lòng bình, A06 đáy). */
  needs?: 'A05' | 'A06';
}

// Mục 4–7, word for word where short. Order = order in the rule book.
export const CHECKS: readonly CheckDef[] = [
  { id: 'A01', sign: 'Có ảnh toàn bộ sản phẩm, không cắt mất thân/miệng/đáy.' },
  { id: 'A02', sign: 'Nhìn rõ hình dáng và bề mặt thân bình.' },
  { id: 'A03', sign: 'Quan sát đủ bề mặt để xác định có/không có trang trí chủ đạo.' },
  { id: 'A04', sign: 'Có góc nghiêng hoặc ánh sáng chiếu xiên.' },
  { id: 'A05', sign: 'Có ảnh/video lòng bình, thấy thành trong.' },
  { id: 'A06', sign: 'Có ảnh/video đáy và chân đế.' },
  { id: 'A07', sign: 'Có ảnh miệng và cổ bình.' },
  { id: 'A08', sign: 'Có video quay đủ 360° thân bình.' },
  { id: 'A09', sign: 'Có ảnh nhiều sản phẩm cùng mẫu hoặc thông tin lô.' },
  { id: 'A10', sign: 'Có video quá trình tạo thân/trang trí hoặc hồ sơ nhà sản xuất.' },
  { id: 'A11', sign: 'Đủ sáng, đúng nét, không phản chiếu mạnh làm mất chi tiết.' },
  { id: 'A12', sign: 'Không bị bộ lọc, làm đẹp, AI chỉnh sửa hoặc watermark che dấu vết.' },
  { id: 'A13', sign: 'Các ảnh/khung video thực sự thuộc cùng sản phẩm.' },
  { id: 'T01', sign: 'Video người thợ trực tiếp kéo đất lên, tạo thành và điều chỉnh dáng thân trên bàn xoay.', max: 'E3' },
  { id: 'T02', sign: 'Có hồ sơ/thông tin nguồn hàng xác nhận thân bình vuốt tay.', max: 'E3' },
  { id: 'T03', sign: 'Vân vuốt ngang/xoắn quanh thành trong, tự nhiên và có biến thiên.', max: 'E2', needs: 'A05' },
  { id: 'T04', sign: 'Vân vuốt theo chu vi ở bề mặt ngoài.', max: 'E1' },
  { id: 'T05', sign: 'Vết tiện/gọt hình vòng đồng tâm dưới chân đế.', max: 'E1', needs: 'A06' },
  { id: 'T06', sign: 'Có biến thiên nhỏ ở miệng, đường cong hoặc độ dày thành.', max: 'E1' },
  { id: 'T07', sign: 'Các bình cùng mẫu khác nhau nhẹ về dáng/kích thước.', max: 'E1' },
  { id: 'M01', sign: 'Video đổ hồ gốm, ép đất vào khuôn hoặc tháo thân bình khỏi khuôn tạo dáng.', max: 'E3' },
  { id: 'M02', sign: 'Hồ sơ/thông tin nguồn hàng xác nhận thân bình tạo hình bằng khuôn.', max: 'E3' },
  { id: 'M03', sign: 'Đường ráp khuôn rõ, có hình thái phù hợp với mặt phân khuôn.', max: 'E2' },
  { id: 'M04', sign: 'Nhiều bình trùng lặp sát nhau về biên dạng, kích thước và chi tiết đặc trưng của thân.', max: 'E2' },
  { id: 'M05', sign: 'Thành trong nhẵn, không quan sát thấy vết vuốt.', max: 'E1', needs: 'A05' },
  { id: 'M06', sign: 'Hình khối/phần bất đối xứng lặp lại chính xác, phù hợp với cấu tạo khuôn.', max: 'E1' },
  { id: 'M07', sign: 'Dấu gọt bavia tại vị trí nghi là đường phân khuôn.', max: 'E2' },
  { id: 'R01', sign: 'Họa tiết nhô rõ ra khỏi bề mặt, nhìn thấy ở góc nghiêng.', max: 'E2' },
  { id: 'R02', sign: 'Bóng đổ thay đổi phù hợp khi góc chiếu sáng thay đổi.', max: 'E2' },
  { id: 'R03', sign: 'Có khe/hốc, cánh hoa hoặc lá tách ra khỏi mặt bình.', max: 'E2' },
  { id: 'R04', sign: 'Có mối tiếp giáp, vết miết, nối đất hoặc đường gắn chi tiết lên thân.', max: 'E2' },
  { id: 'R05', sign: 'Chi tiết tương tự có khác biệt nhỏ về hình dạng hoặc vị trí.', max: 'E1' },
  { id: 'R06', sign: 'Video người thợ gắn chi tiết đất đã tạo riêng lên thân.', max: 'E3' },
  { id: 'R07', sign: 'Video nặn, vê, tạo từng chi tiết trang trí bằng tay.', max: 'E3' },
  { id: 'R08', sign: 'Video ép/đúc chi tiết riêng bằng khuôn rồi gắn lên thân.', max: 'E3' },
  { id: 'R09', sign: 'Họa tiết nổi liền thân, có dấu phân khuôn tương ứng hoặc trùng lặp chính xác ở nhiều mẫu.', max: 'E2' },
  { id: 'R10', sign: 'Video tháo khuôn cho thấy thân bình và họa tiết nổi hình thành cùng lúc.', max: 'E3' },
  { id: 'R11', sign: 'Bề mặt chỉ có gờ men, hạt men hoặc vân đất tự nhiên.', max: 'E2' },
  { id: 'P01', sign: 'Họa tiết màu chủ yếu nằm trên mặt bình, không tạo hình khối nổi riêng.', max: 'E2' },
  { id: 'P02', sign: 'Có nét bút với độ rộng, độ đậm nhạt và điểm đầu/cuối biến thiên tự nhiên.', max: 'E2' },
  { id: 'P03', sign: 'Có lớp màu chồng, chuyển sắc và nét giao nhau phù hợp thao tác bút.', max: 'E2' },
  { id: 'P04', sign: 'Các họa tiết lặp lại có sai khác nhỏ về nét, vị trí, hình dạng.', max: 'E1' },
  { id: 'P05', sign: 'Video người thợ trực tiếp vẽ họa tiết tương ứng lên sản phẩm.', max: 'E3' },
  { id: 'P06', sign: 'Nhiều họa tiết/mẫu có chi tiết trùng lặp chính xác.', max: 'E1' },
  { id: 'P07', sign: 'Có mép decal, điểm in, lưới tram hoặc dấu chuyển hình rõ ràng.', max: 'E2' },
  { id: 'P08', sign: 'Video/hồ sơ xác nhận in, decal hoặc chuyển hình.', max: 'E3' },
  { id: 'B01', sign: 'Đã quan sát đủ các mặt, không có họa tiết vẽ làm chủ đạo.' },
  { id: 'B02', sign: 'Không có họa tiết đắp nổi hoặc trang trí nổi mang tính chủ đạo.' },
  { id: 'B03', sign: 'Hình khối, chất đất, vân bề mặt hoặc hiệu ứng men là điểm nhấn chính.' },
  { id: 'B04', sign: 'Bề mặt có vân đất, vân vuốt, nhám, rạn hoặc hỏa biến.' },
  { id: 'B05', sign: 'Màu sắc tự nhiên, ít màu hoặc hiệu ứng men hữu cơ.' },
  { id: 'B06', sign: 'Sản phẩm đã hoàn thiện và được dùng như bình trang trí.' },
  { id: 'B07', sign: 'Không có men hoặc dùng men tạo hiệu ứng mộc.' },
  { id: 'D01', sign: 'Họa tiết nổi có phải điểm nhấn chính của sản phẩm không?' },
  { id: 'D02', sign: 'Nét vẽ/họa tiết màu phẳng có phải điểm nhấn chính không?' },
  { id: 'D03', sign: 'Dáng bình và chất liệu/bề mặt có phải điểm nhấn chính, trang trí tối giản không?' },
  { id: 'D04', sign: 'Có đồng thời vẽ tay và đắp nổi không?' },
  { id: 'D05', sign: 'Màu được tô trực tiếp lên chi tiết đắp nổi (YES) hay là họa tiết vẽ độc lập (NO)?' },
  { id: 'D06', sign: 'Kết cấu nổi là họa tiết tạo hình riêng (YES) hay chỉ là vân tạo dáng, khắc, men, vết chế tác (NO)?' },
  { id: 'D07', sign: 'Hai kỹ thuật có vai trò tương đương và không thể chọn một kỹ thuật chính không?' },
] as const;

const CHECK = new Map(CHECKS.map((c) => [c.id, c]));
const LEVEL_RANK: Record<Level, number> = { E0: 0, E1: 1, E2: 2, E3: 3 };

export interface Observation {
  check_id: string;
  status: Status;
  evidence_level: Level | null;
  source: string | null;
  region: string | null;
  description: string;
  alternative_explanation: string | null;
}

/** Photo labels the browser sends: image_01…, or video_01@00:03 for a still from a video. */
export const SOURCE_RE = /^(image_\d{2}|video_\d{2}@\d{2}:\d{2})$/;

const STATUS = new Set<Status>(['YES', 'NO', 'NOT_OBSERVABLE', 'NA']);
const LEVELS = new Set<Level>(['E0', 'E1', 'E2', 'E3']);
const text = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.replace(/\s+/g, ' ').trim().slice(0, max);
  return t || null;
};
const uniq = <T>(xs: T[]) => [...new Set(xs)];

/**
 * Model rows → rule-book rows. Unknown IDs dropped; one row per ID (first wins);
 * levels capped at the rule book's maximum; E3 needs a continuous process video
 * or a verified document, and stills from a phone video are neither, so stills
 * give at most E2 (mục 3.2); a YES without a source that was actually sent is
 * not evidence (mục 11.1); a sign that can only be seen inside or under the
 * vase is NOT_OBSERVABLE without that photo; every ID the model skipped is
 * NOT_OBSERVABLE (mục 11.1).
 */
export function normaliseObservations(raw: unknown, sources: readonly string[]): { rows: Observation[]; notes: string[] } {
  const notes: string[] = [];
  const seen = new Map<string, Observation>();
  for (const r of Array.isArray(raw) ? raw : []) {
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    const id = typeof o.check_id === 'string' ? o.check_id.trim().toUpperCase() : '';
    const def = CHECK.get(id);
    if (!def || seen.has(id)) continue;
    let status: Status = STATUS.has(o.status as Status) ? (o.status as Status) : 'NOT_OBSERVABLE';
    let level: Level | null = LEVELS.has(o.evidence_level as Level) ? (o.evidence_level as Level) : null;
    let source = text(o.source, 40);
    if (source && !sources.includes(source)) { notes.push(`${id}: nguồn "${source}" không có trong ảnh gửi lên, bỏ bằng chứng`); source = null; }
    if (status === 'YES' && def.max) {
      if (!source) { status = 'NOT_OBSERVABLE'; level = null; }
      else {
        if (!level) level = def.max === 'E3' ? 'E2' : def.max;
        if (LEVEL_RANK[level] > LEVEL_RANK[def.max]) { notes.push(`${id}: hạ ${level} xuống ${def.max} theo bảng`); level = def.max; }
        if (level === 'E3') { notes.push(`${id}: ảnh tĩnh không phải video chế tác liên tục, hạ E3 xuống E2`); level = 'E2'; }
      }
    }
    if (status !== 'YES') level = null;
    seen.set(id, {
      check_id: id, status, evidence_level: level, source,
      region: text(o.region, 80), description: text(o.description, 240) ?? '',
      alternative_explanation: text(o.alternative_explanation, 200),
    });
  }
  const has = (id: string) => seen.get(id)?.status === 'YES';
  for (const [id, row] of seen) {
    const need = CHECK.get(id)?.needs;
    if (need && !has(need) && (row.status === 'YES' || row.status === 'NO')) {
      seen.set(id, { ...row, status: 'NOT_OBSERVABLE', evidence_level: null, description: `Chưa có ảnh ${need === 'A05' ? 'lòng bình' : 'đáy'}.` });
    }
  }
  const rows = CHECKS.map((c) => seen.get(c.id) ?? { check_id: c.id, status: 'NOT_OBSERVABLE' as Status, evidence_level: null, source: null, region: null, description: '', alternative_explanation: null });
  return { rows, notes };
}

export interface Attr<T> { value: T; confidence: Confidence; evidence_ids: string[] }

const statusOf = (rows: Observation[], id: string) => rows.find((r) => r.check_id === id)?.status;
const yes = (rows: Observation[], id: string) => statusOf(rows, id) === 'YES';
const lvl = (rows: Observation[], id: string) => {
  const r = rows.find((x) => x.check_id === id);
  return r?.status === 'YES' && r.evidence_level ? LEVEL_RANK[r.evidence_level] : -1;
};

/**
 * Two competing methods, each with its own signs (mục 5.3, 6):
 *  - E3 on one side, nothing of E2+ on the other → VERIFIED
 *  - E2 on one side plus another independent sign there, nothing of E2+ on the other → PROBABLE
 *  - E2+ on both sides → CONFLICT
 *  - anything less → POSSIBLE for the side that has signs, else UNKNOWN
 * Each check ID counts once (mục 3.2).
 */
export function weigh<A extends string, B extends string>(rows: Observation[], a: { value: A; ids: string[] }, b: { value: B; ids: string[] }): Attr<A | B | 'UNKNOWN'> {
  const side = (ids: string[]) => {
    const hits = ids.filter((id) => yes(rows, id));
    return { hits, top: Math.max(-1, ...hits.map((id) => lvl(rows, id))) };
  };
  const sa = side(a.ids), sb = side(b.ids);
  if (sa.top >= 2 && sb.top >= 2) return { value: 'UNKNOWN', confidence: 'CONFLICT', evidence_ids: [...sa.hits, ...sb.hits] };
  for (const [s, v, other] of [[sa, a.value, sb], [sb, b.value, sa]] as const) {
    if (!s.hits.length || other.top >= 2) continue;
    if (s.top >= 3) return { value: v, confidence: 'VERIFIED', evidence_ids: s.hits };
    if (s.top >= 2 && s.hits.length >= 2) return { value: v, confidence: 'PROBABLE', evidence_ids: s.hits };
  }
  if (sa.hits.length && !sb.hits.length) return { value: a.value, confidence: 'POSSIBLE', evidence_ids: sa.hits };
  if (sb.hits.length && !sa.hits.length) return { value: b.value, confidence: 'POSSIBLE', evidence_ids: sb.hits };
  return { value: 'UNKNOWN', confidence: sa.hits.length && sb.hits.length ? 'CONFLICT' : 'UNKNOWN', evidence_ids: [...sa.hits, ...sb.hits] };
}

export const HAND_IDS = ['T01', 'T02', 'T03', 'T04', 'T05', 'T06', 'T07'];
export const MOLD_IDS = ['M01', 'M02', 'M03', 'M04', 'M05', 'M06', 'M07'];

const CONF_RANK: Record<Confidence, number> = { CONFLICT: -1, UNKNOWN: 0, POSSIBLE: 1, PROBABLE: 2, VERIFIED: 3 };
const weakest = (...c: Confidence[]): Confidence => c.reduce((m, x) => (CONF_RANK[x] < CONF_RANK[m] ? x : m), 'VERIFIED' as Confidence);
const settled = (c: Confidence) => c === 'VERIFIED' || c === 'PROBABLE';

export interface ModelRead {
  primary_decoration: PrimaryDecoration;
  secondary_decorations: string[];
  relief_detail_forming: 'HAND_MODELED' | 'MOLD_FORMED' | 'MIXED' | 'UNKNOWN' | 'NA';
  finish_status: 'FINISHED' | 'UNFINISHED' | 'UNKNOWN';
  glaze: 'GLAZED' | 'UNGLAZED' | 'UNKNOWN';
  surface_description: string | null;
  product_count: number;
}

export interface Attributes {
  body_forming: Attr<BodyForming>;
  primary_decoration: Attr<PrimaryDecoration>;
  secondary_decorations: string[];
  relief_present: Attr<'YES' | 'NO' | 'UNKNOWN'>;
  relief_method: Attr<ReliefMethod>;
  relief_detail_forming: ModelRead['relief_detail_forming'];
  paint_method: Attr<PaintMethod>;
  finish_status: ModelRead['finish_status'];
  glaze: ModelRead['glaze'];
  surface_description: string | null;
}

export function deriveAttributes(rows: Observation[], read: ModelRead): Attributes {
  const body = weigh(rows, { value: 'HAND_THROWN' as const, ids: HAND_IDS }, { value: 'MOLD_FORMED' as const, ids: MOLD_IDS }) as Attr<BodyForming>;

  // Relief present = what is plainly visible (R01–R03); two cues together on
  // the same object count as seen directly.
  const reliefSeen = ['R01', 'R02', 'R03'].filter((id) => yes(rows, id));
  const reliefChecked = ['R01', 'R02', 'R03'].every((id) => statusOf(rows, id) === 'NO') && yes(rows, 'A03');
  const relief: Attr<'YES' | 'NO' | 'UNKNOWN'> = reliefSeen.length
    ? { value: 'YES', confidence: reliefSeen.length >= 2 ? 'VERIFIED' : 'PROBABLE', evidence_ids: reliefSeen }
    : reliefChecked ? { value: 'NO', confidence: 'PROBABLE', evidence_ids: ['A03'] }
      : { value: 'UNKNOWN', confidence: 'UNKNOWN', evidence_ids: [] };

  const reliefMethod: Attr<ReliefMethod> = relief.value !== 'YES'
    ? { value: relief.value === 'NO' ? 'NA' : 'UNKNOWN', confidence: relief.value === 'NO' ? relief.confidence : 'UNKNOWN', evidence_ids: [] }
    : (weigh(rows, { value: 'APPLIED' as const, ids: ['R04', 'R05', 'R06', 'R07', 'R08'] }, { value: 'INTEGRAL' as const, ids: ['R09', 'R10'] }) as Attr<ReliefMethod>);

  let paint: Attr<PaintMethod>;
  if (!yes(rows, 'P01')) paint = { value: statusOf(rows, 'P01') === 'NO' ? 'NA' : 'UNKNOWN', confidence: 'UNKNOWN', evidence_ids: [] };
  else {
    const w = weigh(rows, { value: 'HAND_PAINTED' as const, ids: ['P02', 'P03', 'P04', 'P05'] }, { value: 'PRINTED_TRANSFER' as const, ids: ['P06', 'P07', 'P08'] });
    paint = (w.confidence === 'CONFLICT' ? { ...w, value: 'MIXED' } : w) as Attr<PaintMethod>;
  }

  // Dominant decoration is the model's visual judgment (mục 7), checked against
  // the rows it must rest on, and never surer than "enough of the surface seen".
  let pd: PrimaryDecoration = read.primary_decoration;
  const pdIds: string[] = [];
  if (yes(rows, 'D07')) pd = 'MIXED';
  if (pd === 'RELIEF') { if (relief.value !== 'YES' || statusOf(rows, 'D06') === 'NO') pd = 'UNKNOWN'; else pdIds.push('D01', ...reliefSeen); }
  if (pd === 'PAINTING') { if (!yes(rows, 'P01')) pd = 'UNKNOWN'; else pdIds.push('D02', 'P01'); }
  if (pd === 'MINIMAL_RUSTIC') { if (!yes(rows, 'D03') || yes(rows, 'D01') || yes(rows, 'D02')) pd = 'UNKNOWN'; else pdIds.push('D03'); }
  const surfaceSeen = yes(rows, 'A03') && yes(rows, 'A11');
  const pdConf: Confidence = pd === 'UNKNOWN' || pd === 'MIXED' ? 'UNKNOWN' : surfaceSeen ? 'PROBABLE' : 'POSSIBLE';

  return {
    body_forming: body,
    primary_decoration: { value: pd, confidence: pdConf, evidence_ids: pdIds.filter((id) => yes(rows, id)) },
    secondary_decorations: read.secondary_decorations.slice(0, 4),
    relief_present: relief,
    relief_method: reliefMethod,
    relief_detail_forming: relief.value === 'YES' ? read.relief_detail_forming : 'NA',
    paint_method: paint,
    finish_status: read.finish_status,
    glaze: read.glaze,
    surface_description: read.surface_description,
  };
}

export interface Classification {
  official_code: Code;
  candidate_codes: Code[];
  confidence: Confidence;
  rule_ids: string[];
  reason: string;
  missing_evidence: string[];
  review_required: true;
  publish_technical_claims: false;
}

/** Mục 4: a core check failing = INSUFFICIENT; all core plus inside and 360° = SUFFICIENT. */
export function inputQuality(rows: Observation[], productCount: number): InputQuality {
  if (productCount > 1) return 'INSUFFICIENT';
  if (['A01', 'A02', 'A11', 'A12', 'A13'].some((id) => statusOf(rows, id) === 'NO')) return 'INSUFFICIENT';
  const core = ['A01', 'A02', 'A03', 'A11', 'A12', 'A13'].every((id) => yes(rows, id));
  return core && yes(rows, 'A05') && yes(rows, 'A08') ? 'SUFFICIENT' : 'PARTIAL';
}

/** Mục 8 + 9. The result's confidence is never above its weakest required attribute. */
export function classify(rows: Observation[], a: Attributes, quality: InputQuality): Classification {
  const out = (code: Code, conf: Confidence, rule: string, reason: string, more: Code[] = []): Classification => {
    // Gate (mục 8 "Điều kiện áp dụng", mục 9): official only when VERIFIED; otherwise UNK + candidates.
    const official: Code = conf === 'VERIFIED' && code !== 'UNK' ? code : 'UNK';
    const candidate_codes = official === 'UNK' ? uniq([...(code !== 'UNK' ? [code] : []), ...more]).filter((c) => c !== 'UNK') : [];
    return {
      official_code: official, candidate_codes, confidence: conf, rule_ids: [rule], reason,
      missing_evidence: missingEvidence(rows, a, code), review_required: true, publish_technical_claims: false,
    };
  };
  if (quality === 'INSUFFICIENT') return out('UNK', 'UNKNOWN', 'A01-A13', 'Ảnh chưa đủ chất lượng hoặc có nhiều sản phẩm khác nhau (mục 4).');
  const pd = a.primary_decoration, body = a.body_forming;

  if (pd.value === 'MINIMAL_RUSTIC') {
    if (a.finish_status === 'UNFINISHED') return out('OTH', 'PROBABLE', 'S19', 'Phôi chưa hoàn thiện, không tự xếp BM.');
    if (!['B01', 'B02', 'B03', 'B06'].every((id) => yes(rows, id))) {
      return out('UNK', 'POSSIBLE', 'C04', 'Phong cách mộc nhưng chưa đủ B01, B02, B03, B06 (quan sát đủ các mặt, đã hoàn thiện).', ['BM']);
    }
    // BM needs no body method (mục 6.3, 9): clear photos of every side are enough.
    const clear = ['A01', 'A02', 'A11'].every((id) => yes(rows, id)) && (yes(rows, 'A03') || yes(rows, 'A08'));
    return out('BM', clear ? 'VERIFIED' : 'PROBABLE', 'C04', 'Dáng, chất đất, bề mặt là điểm nhấn; không có họa tiết vẽ hoặc đắp nổi chủ đạo; đã hoàn thiện.');
  }

  if ((pd.value === 'RELIEF' || pd.value === 'PAINTING') && body.confidence === 'CONFLICT') {
    return out('UNK', 'CONFLICT', 'S17', 'Dấu hiệu vuốt và khuôn mâu thuẫn; chặn tự động ghi nhóm.', pd.value === 'RELIEF' ? ['VDN', 'KDN'] : ['VVT', 'OTH']);
  }

  if (pd.value === 'RELIEF') {
    const rm = a.relief_method;
    if (settled(rm.confidence) && rm.value === 'INTEGRAL') return out('OTH', weakest(rm.confidence, pd.confidence), 'C09', 'Họa tiết nổi liền thân: ngoài phạm vi v1.0 (KDN chỉ gồm đắp riêng).');
    if (!settled(rm.confidence) || rm.value !== 'APPLIED') {
      if (settled(body.confidence)) {
        return out('UNK', 'POSSIBLE', 'C06', 'Có họa tiết nổi chủ đạo, chưa xác định họa tiết đắp riêng hay nổi liền thân.', body.value === 'HAND_THROWN' ? ['VDN', 'OTH'] : ['KDN', 'OTH']);
      }
      return out('UNK', 'POSSIBLE', 'C05', 'Có họa tiết nổi chủ đạo, chưa xác định phương pháp tạo thân và cách tạo họa tiết nổi.', ['VDN', 'KDN', 'OTH']);
    }
    if (!settled(body.confidence)) return out('UNK', 'POSSIBLE', 'C05', 'Họa tiết đắp riêng, chưa xác định thân vuốt hay khuôn.', ['VDN', 'KDN']);
    const conf = weakest(body.confidence, rm.confidence, pd.confidence);
    if (body.value === 'HAND_THROWN') return out('VDN', conf, 'C01', 'Thân vuốt, họa tiết đắp riêng là trang trí chủ đạo.');
    if (body.value === 'MOLD_FORMED') return out('KDN', conf, 'C03', 'Thân khuôn, họa tiết đắp riêng là trang trí chủ đạo.');
    return out('OTH', conf, 'C14', 'Họa tiết đắp riêng trên thân tạo hình cách khác.');
  }

  if (pd.value === 'PAINTING') {
    const pm = a.paint_method;
    if (settled(pm.confidence) && pm.value === 'PRINTED_TRANSFER') return out('OTH', weakest(pm.confidence, pd.confidence), 'C11', 'Họa tiết chủ đạo là in/decal.');
    if (!settled(pm.confidence) || pm.value !== 'HAND_PAINTED') {
      return out('UNK', 'POSSIBLE', 'C08', 'Họa tiết vẽ chủ đạo, chưa phân biệt vẽ tay hay in/decal.', settled(body.confidence) && body.value === 'MOLD_FORMED' ? ['OTH'] : ['VVT', 'OTH']);
    }
    if (!settled(body.confidence)) return out('UNK', 'POSSIBLE', 'C07', 'Vẽ tay chủ đạo, chưa xác định thân vuốt hay khuôn.', ['VVT', 'OTH']);
    const conf = weakest(body.confidence, pm.confidence, pd.confidence);
    if (body.value === 'HAND_THROWN') return out('VVT', conf, 'C02', 'Thân vuốt, họa tiết vẽ tay chủ đạo.');
    return out('OTH', conf, 'C10', 'Vẽ tay trên thân khuôn hoặc thân tạo hình khác: ngoài phạm vi v1.0.');
  }

  if (pd.value === 'OTHER') return out('OTH', pd.confidence, 'C13', 'Kiểu trang trí không thuộc bốn nhóm.');
  return out('UNK', 'UNKNOWN', 'C12', pd.value === 'MIXED' ? 'Vẽ và đắp nổi có vai trò tương đương; cần chọn kỹ thuật chủ đạo.' : 'Chưa xác định được trang trí chủ đạo.');
}

/** Mục 10.1, fewest asks with the most deciding value first (mục 14 bước 9). */
export function missingEvidence(rows: Observation[], a: Attributes, code: Code): string[] {
  const out: string[] = [];
  const need = (s: string) => { if (!out.includes(s)) out.push(s); };
  if (!yes(rows, 'A01') || !yes(rows, 'A02')) need('Ảnh toàn thân rõ nét');
  if (a.primary_decoration.value === 'UNKNOWN' && !yes(rows, 'A03')) need('Ảnh mặt đối diện và hai bên (hoặc video 360°)');
  if (a.relief_present.value === 'UNKNOWN' && !yes(rows, 'A04')) need('Ảnh cận góc nghiêng hoặc video đổi góc chiếu sáng');
  if (a.primary_decoration.value === 'RELIEF' && !settled(a.relief_method.confidence)) need('Ảnh cận chân họa tiết và đường nối');
  if (a.primary_decoration.value === 'PAINTING' && !settled(a.paint_method.confidence)) need('Ảnh cận nét bút, mép họa tiết');
  if (code !== 'BM' && (a.primary_decoration.value === 'RELIEF' || a.primary_decoration.value === 'PAINTING') && !settled(a.body_forming.confidence)) {
    if (!yes(rows, 'A05')) need('Video soi đèn vào lòng bình');
    need('Ảnh hai bên thân (tìm đường ráp khuôn)');
    need('Thông tin nguồn hàng: thân vuốt hay khuôn');
  }
  if (a.primary_decoration.value === 'MINIMAL_RUSTIC') {
    if (!yes(rows, 'B01')) need('Ảnh đủ các mặt của bình');
    if (a.finish_status !== 'FINISHED') need('Xác nhận bình đã hoàn thiện');
  }
  return out.slice(0, 3);
}

// ------------------------------------------------------------- shop name

export const ITEM_WORDS = { binh: 'Bình', lan: 'Làn gốm', ca: 'Ca sữa', coc: 'Cốc', chen: 'Chén', khac: 'Bình' } as const;
export type ItemType = keyof typeof ITEM_WORDS;
export const SHAPES = ['lồng đèn', 'ốc xoắn', 'chuông', 'khế', 'mặt hồ', 'ly', 'vò', 'chun béo', 'hũ', 'tỏi', 'trụ', 'hồ lô', 'cầu'] as const;

export interface NameParts { item_type: ItemType; count: number; shape: string | null; motif: string | null; color: string | null }

const lower = (s: string) => s.toLocaleLowerCase('vi');
const cleanWord = (v: unknown, max: number) => {
  const t = text(v, max)?.replace(/[."“”]/g, '').trim();
  return t && /\p{L}{2,}/u.test(t) ? t : null;
};

/**
 * Name in the shop's pattern. "đắp nổi" / "vẽ tay" are technical claims, so
 * they go in only for an official or approved code (mục 11.1
 * publish_technical_claims); before that the name says only what is plainly
 * seen: "Bình hoa đào", "Bình lồng đèn men trắng chấm nâu".
 */
export function shopName(p: NameParts, code: Code | null): string {
  let head: string = ITEM_WORDS[p.item_type] ?? 'Bình';
  if (p.count === 2) head = 'Đôi ' + lower(head);
  const parts = [head];
  if (p.shape && (p.item_type === 'binh' || p.item_type === 'khac')) parts.push(lower(p.shape));
  if (code === 'VDN' || code === 'KDN') parts.push('đắp nổi');
  if (code === 'VVT') parts.push('vẽ tay');
  const motif = cleanWord(p.motif, 40);
  const color = cleanWord(p.color, 40);
  if (motif) parts.push(/^(hoa|cành|lá)(\s|$)/u.test(lower(motif)) ? lower(motif) : 'hoa ' + lower(motif));
  else if (color) parts.push('men ' + lower(color).replace(/^men\s+/u, ''));
  return parts.join(' ').replace(/\s+/g, ' ').trim().slice(0, 120);
}

export function parseNameParts(v: unknown): NameParts {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const shape = cleanWord(o.shape, 30);
  return {
    item_type: typeof o.item_type === 'string' && o.item_type in ITEM_WORDS ? (o.item_type as ItemType) : 'binh',
    count: Number(o.count) === 2 ? 2 : 1,
    shape: shape && (SHAPES as readonly string[]).includes(lower(shape)) ? lower(shape) : null,
    motif: cleanWord(o.motif, 40),
    color: cleanWord(o.color, 40),
  };
}

export function fold(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/\s+/g, ' ').trim();
}
export function nameClashes(name: string, existing: string[]): number {
  const k = fold(name);
  return existing.filter((e) => fold(e) === k).length;
}

// ------------------------------------------------------------- model I/O

export const CLASSIFY_SYSTEM = [
  'Bạn là bộ nhận dạng theo Bộ quy tắc nhận dạng và phân loại gốm Nguyệt Thư, phiên bản 1.0.',
  'Bạn KHÔNG chọn nhóm sản phẩm. Bạn chỉ ghi lại dấu hiệu nhìn thấy trong ảnh theo mã checklist; hệ thống tự áp ma trận phân loại.',
  'Chỉ dùng dấu hiệu quan sát được. Không nhìn thấy không có nghĩa là không có: không đủ góc nhìn thì NOT_OBSERVABLE, không trả NO.',
  'NO chỉ khi điều kiện quan sát phù hợp mà dấu hiệu không xuất hiện. Không mặc định: không đồng đều là vuốt tay, đồng đều là khuôn, họa tiết nổi là đắp tay, họa tiết màu là vẽ tay, bình nhám là không men.',
  'Không dùng giá, thương hiệu, xuất xứ, kích thước, độ đẹp, độ nặng hay chữ quảng cáo làm căn cứ. Không tự nhận độc bản, hoàn toàn thủ công, cao cấp. Không đưa ra phần trăm.',
  'Mỗi dấu hiệu YES phải ghi source đúng một nhãn ảnh được cung cấp, vùng quan sát, mô tả ngắn và giải thích thay thế nếu có. Viết thật ngắn.',
  'Trả lời bằng tiếng Việt có dấu, ngắn gọn.',
].join('\n');

export function classifyPrompt(sources: readonly string[]): string {
  return [
    `Kèm theo là ${sources.length} ảnh của một sản phẩm, theo thứ tự có nhãn: ${sources.join(', ')}. Nhãn video_xx@mm:ss là ảnh tĩnh cắt từ video tại thời điểm đó, không phải video liên tục.`,
    '',
    'Checklist. CHỈ ghi các mã bạn trả YES hoặc NO; mã nào ảnh không cho thấy hoặc không áp dụng thì BỎ QUA, hệ thống tự ghi NOT_OBSERVABLE (cho câu trả lời ngắn):',
    ...CHECKS.map((c) => `${c.id}: ${c.sign}${c.max ? ` (mức tối đa ${c.max})` : ''}`),
    '',
    'Mức bằng chứng: E3 trực tiếp/xác minh (video chế tác liên tục, hồ sơ đúng lô), E2 dấu hiệu phân biệt, E1 bổ trợ, E0 không có giá trị.',
    '',
    'Trả JSON:',
    '- product_count: số sản phẩm khác nhau làm chủ thể trong các ảnh.',
    '- observations: mảng { check_id, status (YES|NO), evidence_level (E0-E3, null khi NO), source (nhãn ảnh), region (tối đa 6 chữ), description (tối đa 15 chữ), alternative_explanation (tối đa 12 chữ, null nếu không có) }.',
    '- primary_decoration: RELIEF | PAINTING | MINIMAL_RUSTIC | MIXED | OTHER | UNKNOWN, theo D01–D07 (điểm nhấn thị giác, chủ thể trang trí, chiều sâu, bố cục; tô màu lên hoa đắp nổi không làm thành PAINTING).',
    '- secondary_decorations: kỹ thuật phụ nhìn thấy (ví dụ "tô màu chi tiết đắp"), có thể rỗng.',
    '- relief_detail_forming: HAND_MODELED | MOLD_FORMED | MIXED | UNKNOWN | NA.',
    '- finish_status: FINISHED | UNFINISHED | UNKNOWN. glaze: GLAZED | UNGLAZED | UNKNOWN (không kết luận chỉ từ độ bóng/nhám).',
    '- surface_description: mô tả ngắn bề mặt, men, màu.',
    `- name_parts: { item_type (${Object.keys(ITEM_WORDS).join('|')}), count (1, hoặc 2 nếu là một đôi), shape (một trong: ${SHAPES.join(', ')}; không giống thì null), motif (hoa văn chính, ví dụ "hoa đào"; chỉ ghi tên hoa khi nhận ra chắc chắn, không thì ghi màu như "hoa đỏ"; không có thì null), color (màu men chính bằng lời thường, tối đa 4 chữ) }.`,
  ].join('\n');
}

const E = (vals: readonly string[]) => ({ type: 'string', enum: [...vals] });
export const CLASSIFY_SCHEMA = {
  type: 'object',
  properties: {
    product_count: { type: 'integer' },
    observations: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          check_id: { type: 'string' }, status: E(['YES', 'NO', 'NOT_OBSERVABLE', 'NA']),
          evidence_level: { type: 'string', enum: ['E0', 'E1', 'E2', 'E3'], nullable: true },
          source: { type: 'string', nullable: true }, region: { type: 'string', nullable: true },
          description: { type: 'string' }, alternative_explanation: { type: 'string', nullable: true },
        },
        required: ['check_id', 'status', 'evidence_level', 'source', 'description'],
      },
    },
    primary_decoration: E(['RELIEF', 'PAINTING', 'MINIMAL_RUSTIC', 'MIXED', 'OTHER', 'UNKNOWN']),
    secondary_decorations: { type: 'array', items: { type: 'string' } },
    relief_detail_forming: E(['HAND_MODELED', 'MOLD_FORMED', 'MIXED', 'UNKNOWN', 'NA']),
    finish_status: E(['FINISHED', 'UNFINISHED', 'UNKNOWN']),
    glaze: E(['GLAZED', 'UNGLAZED', 'UNKNOWN']),
    surface_description: { type: 'string', nullable: true },
    name_parts: {
      type: 'object',
      properties: {
        item_type: E(Object.keys(ITEM_WORDS)), count: { type: 'integer' },
        shape: { type: 'string', nullable: true }, motif: { type: 'string', nullable: true }, color: { type: 'string', nullable: true },
      },
      required: ['item_type', 'count', 'shape', 'motif', 'color'],
    },
  },
  required: ['product_count', 'observations', 'primary_decoration', 'secondary_decorations', 'relief_detail_forming', 'finish_status', 'glaze', 'surface_description', 'name_parts'],
} as const;

const pick = <T extends string>(v: unknown, allowed: readonly T[], dflt: T): T => (typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : dflt);

export interface ResultJson {
  rule_version: string;
  product_id: string | null;
  input_quality: InputQuality;
  observations: Observation[];
  attributes: Attributes;
  classification: Classification;
  review: { status: 'PENDING' | 'REOPENED'; reviewed_by: null; reviewed_at: null; reason: string | null };
  /** Shop additions outside mục 11: name suggestion, and every change the code made to the model's rows. */
  shop: { name: string; name_by_code: Partial<Record<Code, string>>; notes: string[] };
}

/** Model answer → the rule book's JSON (mục 11). null = unusable answer. */
export function buildResult(data: unknown, sources: readonly string[], productId: string | null = null): ResultJson | null {
  let d = data;
  if (Array.isArray(d) && d.length === 1) d = d[0];
  if (!d || typeof d !== 'object' || Array.isArray(d)) return null;
  const o = d as Record<string, unknown>;
  if (!Array.isArray(o.observations)) return null;
  const { rows, notes } = normaliseObservations(o.observations, sources);
  const read: ModelRead = {
    primary_decoration: pick(o.primary_decoration, ['RELIEF', 'PAINTING', 'MINIMAL_RUSTIC', 'MIXED', 'OTHER', 'UNKNOWN'] as const, 'UNKNOWN'),
    secondary_decorations: Array.isArray(o.secondary_decorations) ? o.secondary_decorations.map((s) => text(s, 60)).filter((s): s is string => !!s) : [],
    relief_detail_forming: pick(o.relief_detail_forming, ['HAND_MODELED', 'MOLD_FORMED', 'MIXED', 'UNKNOWN', 'NA'] as const, 'UNKNOWN'),
    finish_status: pick(o.finish_status, ['FINISHED', 'UNFINISHED', 'UNKNOWN'] as const, 'UNKNOWN'),
    glaze: pick(o.glaze, ['GLAZED', 'UNGLAZED', 'UNKNOWN'] as const, 'UNKNOWN'),
    surface_description: text(o.surface_description, 200),
    product_count: Math.max(1, Math.round(Number(o.product_count) || 1)),
  };
  const attributes = deriveAttributes(rows, read);
  const quality = inputQuality(rows, read.product_count);
  if (read.product_count > 1) notes.push(`Ảnh có ${read.product_count} sản phẩm khác nhau: tách từng sản phẩm rồi chạy lại (mục 14 bước 1).`);
  const classification = classify(rows, attributes, quality);
  const parts = parseNameParts(o.name_parts);
  const technical = (c: Code) => c === 'VDN' || c === 'VVT' || c === 'KDN';
  const name_by_code: Partial<Record<Code, string>> = {};
  for (const c of [classification.official_code, ...classification.candidate_codes]) if (technical(c)) name_by_code[c] = shopName(parts, c);
  return {
    rule_version: RULE_VERSION, product_id: productId, input_quality: quality, observations: rows, attributes, classification,
    review: { status: 'PENDING', reviewed_by: null, reviewed_at: null, reason: null },
    // The AI's own name never carries a technique word: that waits for the owner's approval.
    shop: { name: shopName(parts, null), name_by_code, notes },
  };
}

/** Codes a person may approve (mục 1; UNK is not an approval). */
export const APPROVABLE: readonly Code[] = ['VDN', 'VVT', 'KDN', 'BM', 'OTH'];
