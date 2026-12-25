// Checklist phân loại bình + tên gợi ý từ ảnh (pure: no bindings, unit-tested).
//
// Owner's ask (Hải 2026-12-25): "check list phân loại bình để đưa đúng nhóm.
// Tự động đặt tên cho bình qua video và ảnh". Built from the shop's own goods
// (5 groups, 26 products, 38 Facebook photos, read 2026-12-25).
//
// The model only answers what it SEES, one checklist question at a time
// (có / không / không chắc). THIS CODE walks the checklist in a fixed order and
// picks the group, so the same answers always give the same group and every
// suggestion can say which question decided it. A "không chắc" on the question
// that would decide stops the walk: no group, the owner picks.
// The name is assembled here from short parts (loại món, dáng, hoa văn, men),
// never written freely by the model.

export type Answer = 'yes' | 'no' | 'unsure';
export type GroupCode = 'CC' | 'DN' | 'KV' | 'VV' | 'VT';

export interface CheckStep {
  key: 'tableware' | 'relief' | 'mold_ribs' | 'painted';
  /** Question shown to the owner, plain Vietnamese. */
  label: string;
  /** What to look for (also sent to the model). */
  look: string;
  /** Group when the answer is "có". */
  group: GroupCode;
}

/**
 * Ordered checklist. The first "có" decides the group; four "không" give VT
 * (vuốt tay, men trơn / men phun / men sôi / vân vuốt).
 */
export const CHECKLIST: readonly CheckStep[] = [
  {
    key: 'tableware',
    label: 'Là cốc, chén, ly uống nước hoặc đĩa (không phải bình cắm hoa)?',
    look: 'Đồ dùng để uống hoặc bày bàn ăn: cốc có quai, chén, tách kèm đĩa lót, đĩa. Bình, làn, ca sữa cắm hoa thì trả lời không.',
    group: 'CC',
  },
  {
    key: 'relief',
    label: 'Có hoa, lá hoặc cành đắp nổi lên khỏi mặt gốm?',
    look: 'Hoa lá là khối nổi gắn lên thân (cánh hoa có độ dày, đổ bóng, nhìn nghiêng thấy gồ lên), kể cả khi đã tô màu. Hoa vẽ phẳng trên men thì trả lời không.',
    group: 'DN',
  },
  {
    key: 'mold_ribs',
    label: 'Thân chia múi hoặc khía dọc đều nhau như quả lồng đèn (dáng đổ khuôn)?',
    look: 'Các múi/khía chạy dọc từ cổ xuống đáy, đều tăm tắp, dáng đối xứng hoàn hảo, giống lồng đèn. Vân ngang quanh thân (vết vuốt bàn xoay) hoặc dáng méo vặn bằng tay thì trả lời không.',
    group: 'KV',
  },
  {
    key: 'painted',
    label: 'Có hoa văn vẽ bằng cọ, phẳng trên mặt men?',
    look: 'Nét cọ có đậm nhạt, hình hoa/cành vẽ phẳng, không nổi. Men phun, men chấm, men chảy loang hay đốm tự nhiên của men thì trả lời không.',
    group: 'VV',
  },
] as const;

export const FALLBACK_GROUP: GroupCode = 'VT';

export const GROUP_LABELS: Record<GroupCode, string> = {
  CC: 'Cốc, chén',
  DN: 'Bình gốm vuốt đắp nổi',
  KV: 'Bình gốm khuôn vẽ tay',
  VV: 'Bình gốm vuốt vẽ tay',
  VT: 'Bình gốm vuốt tay',
};

/** Technique key on the product profile for each group (VT/CC have none). */
export const GROUP_TECHNIQUE: Partial<Record<GroupCode, 'relief' | 'mold-painted' | 'wheel-painted'>> = {
  DN: 'relief', KV: 'mold-painted', VV: 'wheel-painted',
};

/** Item types the model may pick, and the word that starts the name. */
export const ITEM_TYPES = { binh: 'Bình', lan: 'Làn gốm', ca: 'Ca sữa', coc: 'Cốc', chen: 'Chén', dia: 'Đĩa', khac: 'Bình' } as const;
export type ItemType = keyof typeof ITEM_TYPES;

/** Shapes the shop already sells (names as the owner writes them). */
export const SHAPES = ['lồng đèn', 'ốc xoắn', 'chuông', 'khế', 'mặt hồ', 'ly', 'vò', 'chun béo', 'hũ', 'tỏi', 'trụ', 'hồ lô', 'cầu'] as const;

export interface Observation {
  answers: Record<CheckStep['key'], Answer>;
  item_type: ItemType;
  /** How many pieces are the subject (2 = đôi). */
  count: number;
  shape: string | null;
  /** Main motif when decorated: "hoa đào", "hoa hồng đỏ"… */
  motif: string | null;
  /** Main glaze colour/finish in plain words: "trắng chấm nâu", "xanh rêu", "đỏ bóng". */
  glaze: string | null;
  /** One short sentence per answered question, what was seen. */
  seen: string[];
  /** The photos show no ceramic item at all. */
  not_ceramic: boolean;
}

export interface Decision {
  group: GroupCode | null;
  /** Index in CHECKLIST of the question that decided (or stopped) the walk; 4 = fell through to VT. */
  step: number;
  /** Why there is no group (owner must pick), else null. */
  stop: string | null;
}

/** Walk the checklist in order. Same answers → same group. */
export function decideGroup(answers: Record<CheckStep['key'], Answer>): Decision {
  for (let i = 0; i < CHECKLIST.length; i++) {
    const a = answers[CHECKLIST[i].key];
    if (a === 'yes') return { group: CHECKLIST[i].group, step: i, stop: null };
    if (a !== 'no') return { group: null, step: i, stop: `AI không chắc câu ${i + 1}: "${CHECKLIST[i].label}"` };
  }
  return { group: FALLBACK_GROUP, step: CHECKLIST.length, stop: null };
}

const clean = (s: unknown, max: number): string | null => {
  if (typeof s !== 'string') return null;
  const t = s.replace(/\s+/g, ' ').replace(/[."“”]/g, '').trim().slice(0, max).trim();
  return t && /\p{L}{2,}/u.test(t) ? t : null;
};
const lower = (s: string) => s.toLocaleLowerCase('vi');

/** Drop a leading word the name already says ("men xanh" → "xanh", "hoa đào" stays). */
function stripLead(s: string | null, lead: string): string | null {
  if (!s) return null;
  const t = lower(s).startsWith(lead + ' ') ? s.slice(lead.length + 1) : s;
  return t.trim() || null;
}

/**
 * Name from parts, in the shop's own pattern:
 *   [Đôi] Bình|Làn gốm|Ca|Cốc  [dáng]  [đắp nổi|vẽ tay]  [hoa văn]  |  [men …] when plain
 * e.g. "Bình đắp nổi hoa đào", "Bình lồng đèn men trắng chấm nâu", "Đôi bình đắp nổi hoa vàng".
 */
export function suggestName(o: Observation, group: GroupCode | null): string {
  let head: string = ITEM_TYPES[o.item_type] ?? 'Bình';
  if (o.count === 2) head = 'Đôi ' + lower(head);
  const parts = [head];
  // Shape words only for bình (a làn or a cốc is already its shape).
  const shape = o.shape && (o.item_type === 'binh' || o.item_type === 'khac') ? lower(o.shape) : null;
  if (shape) parts.push(shape);
  const technique = group === 'DN' ? 'đắp nổi' : group && group !== 'VT' && o.answers.painted === 'yes' ? 'vẽ tay' : null;
  if (technique) parts.push(technique);
  const motif = technique ? clean(o.motif, 40) : null;
  const glaze = stripLead(clean(o.glaze, 40), 'men');
  if (motif) parts.push(/^(hoa|cành|lá)(\s|$)/u.test(lower(motif)) ? lower(motif) : 'hoa ' + lower(motif));
  else if (glaze) parts.push('men ' + lower(glaze));
  return parts.join(' ').replace(/\s+/g, ' ').trim().slice(0, 120);
}

/** "Bình đắp nổi hoa đào" already sold 5 times: add what tells them apart. */
export function nameClashes(name: string, existing: string[]): number {
  const k = fold(name);
  return existing.filter((e) => fold(e) === k).length;
}

export function fold(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/\s+/g, ' ').trim();
}

// ---------------------------------------------------------------- model I/O

export const CLASSIFY_SYSTEM = [
  'Bạn xem ảnh sản phẩm của cửa hàng gốm trang trí Nguyệt Thư (bình gốm Bát Tràng, làn gốm, cốc chén).',
  'Bạn chỉ trả lời những gì NHÌN THẤY trong ảnh, theo từng câu hỏi kiểm tra. Không đoán xuất xứ, nghệ nhân, kích thước.',
  'Mỗi câu trả lời là "yes", "no" hoặc "unsure". Ảnh mờ, xa, bị che hoặc không nhìn rõ chi tiết thì trả "unsure", không đoán.',
  'Tên hoa chỉ ghi khi nhận ra chắc chắn (hoa đào, hoa mai, hoa hồng, hoa cúc, hoa sen, hoa lan, hướng dương…); không chắc thì chỉ ghi màu, ví dụ "hoa đỏ".',
  'Trả lời bằng tiếng Việt có dấu, ngắn gọn.',
].join('\n');

export function classifyPrompt(imageCount: number): string {
  return [
    `Kèm theo là ${imageCount} ảnh của CÙNG MỘT sản phẩm (có thể là ảnh chụp hoặc khung hình cắt từ video).`,
    '',
    'Câu hỏi kiểm tra (trả lời từng câu, dựa trên ảnh):',
    ...CHECKLIST.map((c, i) => `${i + 1}. ${c.key}: ${c.label} Cách nhìn: ${c.look}`),
    '',
    'Trả về JSON:',
    '- not_ceramic: true nếu ảnh không có món gốm nào làm chủ thể.',
    '- answers: { tableware, relief, mold_ribs, painted } mỗi ô là "yes" | "no" | "unsure".',
    '- seen: đúng 4 câu ngắn, câu thứ i nói đã thấy gì cho câu hỏi thứ i.',
    `- item_type: một trong ${Object.keys(ITEM_TYPES).join(', ')} (lan = làn/giỏ có quai xách, ca = ca có quai và vòi rót).`,
    '- count: số món là chủ thể (1, hoặc 2 nếu là một đôi bình giống nhau).',
    `- shape: dáng bình nếu giống một dáng shop đang bán (${SHAPES.join(', ')}), không giống thì null.`,
    '- motif: hoa văn chính (đắp nổi hoặc vẽ), ví dụ "hoa đào", "hoa hồng cam"; không có hoa văn thì null.',
    '- glaze: màu men chính bằng lời thường, ví dụ "trắng chấm nâu", "xanh rêu", "đỏ bóng", "nâu đất"; tối đa 4 chữ.',
  ].join('\n');
}

const ans = { type: 'string', enum: ['yes', 'no', 'unsure'] } as const;
export const CLASSIFY_SCHEMA = {
  type: 'object',
  properties: {
    not_ceramic: { type: 'boolean' },
    answers: {
      type: 'object',
      properties: { tableware: ans, relief: ans, mold_ribs: ans, painted: ans },
      required: ['tableware', 'relief', 'mold_ribs', 'painted'],
    },
    seen: { type: 'array', items: { type: 'string' } },
    item_type: { type: 'string', enum: Object.keys(ITEM_TYPES) },
    count: { type: 'integer' },
    shape: { type: 'string', nullable: true },
    motif: { type: 'string', nullable: true },
    glaze: { type: 'string', nullable: true },
  },
  required: ['not_ceramic', 'answers', 'seen', 'item_type', 'count', 'shape', 'motif', 'glaze'],
} as const;

const asAnswer = (v: unknown): Answer | null => {
  if (v === true) return 'yes';
  if (v === false) return 'no';
  if (typeof v !== 'string') return null;
  const t = fold(v);
  if (['yes', 'co', 'true'].includes(t)) return 'yes';
  if (['no', 'khong', 'false'].includes(t)) return 'no';
  if (['unsure', 'khong chac', 'unknown', 'null'].includes(t)) return 'unsure';
  return null;
};

/** Strict: a missing or odd answer is "unsure", never a guess; a missing answers object = unusable. */
export function parseObservation(data: unknown): Observation | null {
  let d = data;
  if (Array.isArray(d) && d.length === 1) d = d[0];
  if (!d || typeof d !== 'object' || Array.isArray(d)) return null;
  const o = d as Record<string, unknown>;
  if (!o.answers || typeof o.answers !== 'object') return null;
  const a = o.answers as Record<string, unknown>;
  const answers = Object.fromEntries(CHECKLIST.map((c) => [c.key, asAnswer(a[c.key]) ?? 'unsure'])) as Observation['answers'];
  const item = typeof o.item_type === 'string' && o.item_type in ITEM_TYPES ? (o.item_type as ItemType) : 'binh';
  const count = Number(o.count) === 2 ? 2 : 1;
  const shapeRaw = clean(o.shape, 30);
  const shape = shapeRaw && (SHAPES as readonly string[]).includes(lower(shapeRaw)) ? lower(shapeRaw) : null;
  const seen = Array.isArray(o.seen) ? o.seen.map((s) => clean(s, 200)).filter((s): s is string => !!s).slice(0, CHECKLIST.length) : [];
  return {
    answers, item_type: item, count, shape,
    motif: clean(o.motif, 40), glaze: clean(o.glaze, 40), seen,
    not_ceramic: o.not_ceramic === true,
  };
}

export interface Suggestion {
  group: GroupCode | null;
  group_label: string | null;
  technique: 'relief' | 'mold-painted' | 'wheel-painted' | null;
  name: string | null;
  /** Checklist as walked: question, answer, what was seen, and whether it decided. */
  steps: Array<{ label: string; answer: Answer; seen: string | null; decided: boolean }>;
  stop: string | null;
  glaze: string | null;
}

export function buildSuggestion(o: Observation): Suggestion {
  if (o.not_ceramic) {
    return { group: null, group_label: null, technique: null, name: null, steps: [], stop: 'AI không thấy món gốm nào trong ảnh.', glaze: null };
  }
  const d = decideGroup(o.answers);
  const steps = CHECKLIST.map((c, i) => ({ label: c.label, answer: o.answers[c.key], seen: o.seen[i] ?? null, decided: i === d.step }));
  // Name needs the technique word only when the group is known; without one,
  // still name what is plainly there (item, shape, glaze).
  const name = suggestName(o, d.group);
  return {
    group: d.group,
    group_label: d.group ? GROUP_LABELS[d.group] : null,
    technique: d.group ? GROUP_TECHNIQUE[d.group] ?? null : null,
    name,
    steps,
    stop: d.stop,
    glaze: o.glaze,
  };
}

/** Group code of each category public_id → the category to pick for a group. */
export function categoryForGroup(group: GroupCode | null, groups: Record<string, string>): string | null {
  if (!group) return null;
  const hits = Object.entries(groups).filter(([, code]) => code === group).map(([id]) => id);
  return hits.length === 1 ? hits[0] : null;
}
