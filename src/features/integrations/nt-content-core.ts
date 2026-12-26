// Pure logic for AI product-content drafts (no bindings: unit-tested).
//
// Flow: photos first, then the owner types free-form notes (messy or
// incomplete is fine). The model reads the notes plus the photo, pulls out the
// facts, writes a plain web description and channel captions, and lists what is
// still missing. Spec lines on the page come from D1 when set, else from what
// the model extracted from the owner's own notes (marked for the reviewer).
// Every number the model writes must appear in D1 or in the notes.

export interface ContentFacts {
  sku: string;
  name: string;
  category?: string | null;
  technique?: string | null;
  height_mm?: number | null;
  mouth_mm?: number | null;
  body_mm?: number | null;
  glaze?: string | null;
  weight_grams?: number | null;
  price_minor?: number | null;
  currency?: string | null;
  profile_verified: boolean;
  /** Owner's free-form notes for this SKU. */
  notes?: string | null;
}

/** Facts the model read out of the owner's notes. */
export interface Extracted {
  height_mm: number | null; mouth_mm: number | null; body_mm: number | null; weight_grams: number | null;
  glaze: string | null; technique: string | null; other: string[];
}

export interface DraftText {
  extracted: Extracted;
  missing: string[];
  /** Contradictions the model saw between the data and the photo (any → wait for review). */
  conflicts?: string[];
  /** Text printed on the photo, e.g. "C14 - M4.5 - R12" (checked against the sizes). */
  photo_text?: string | null;
  intro: string;
  facebook: string;
  tiktok: string;
  zalo: string;
}

export const TECHNIQUE_LABELS: Record<string, string> = {
  relief: 'Vuốt đắp nổi',
  'wheel-painted': 'Vuốt vẽ tay',
  'mold-painted': 'Khuôn vẽ tay',
  rustic: 'Gốm mộc',
};

const cm = (mm: number) => {
  const v = mm / 10;
  return (Number.isInteger(v) ? String(v) : v.toFixed(1).replace('.', ',')) + ' cm';
};
const techniqueLabel = (t: string | null | undefined) => (t && t !== 'unknown' ? TECHNIQUE_LABELS[t] ?? t : null);

export const EMPTY_EXTRACTED: Extracted = { height_mm: null, mouth_mm: null, body_mm: null, weight_grams: null, glaze: null, technique: null, other: [] };

/** Everything the owner actually gave for this SKU, lower-cased: name, notes, profile. */
export function sourceText(f: ContentFacts): string {
  return fold([f.name, f.notes ?? '', f.category ?? '', techniqueLabel(f.technique) ?? '', f.glaze ?? ''].join('\n'));
}

/** Lower-case and drop Vietnamese accents: owners often type notes without them. */
export function fold(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
}

/**
 * True when a short phrase from the model can be traced to the owner's own
 * text: every word of 3+ letters and every number in it appears there. Keeps
 * "Bộ 2 chiếc" when the notes say so; drops "Bộ 1 chiếc" invented from nothing.
 */
export function tracedTo(phrase: string, source: string): boolean {
  const p = fold(phrase);
  const words = p.match(/[\p{L}]{3,}/gu) ?? [];
  const nums = p.match(/\d+(?:[.,]\d+)?/g) ?? [];
  if (!words.length && !nums.length) return false;
  return words.every((w) => source.includes(w)) && nums.every((n) => source.includes(n) || source.includes(n.replace(',', '.')) || source.includes(n.replace('.', ',')));
}

/** D1 value wins; the owner's notes (via the model) fill the gap. */
export function mergedFacts(f: ContentFacts, x: Extracted) {
  const src = sourceText(f);
  return {
    height_mm: f.height_mm || x.height_mm || null,
    mouth_mm: f.mouth_mm || x.mouth_mm || null,
    body_mm: f.body_mm || x.body_mm || null,
    weight_grams: f.weight_grams ?? x.weight_grams ?? null,
    glaze: f.glaze?.trim() || (x.glaze && tracedTo(x.glaze, src) ? x.glaze : null),
    // A technique is only shown when the owner set it or wrote it in the notes:
    // the model guessed "vẽ tay" for a relief vase from its name once.
    technique: techniqueLabel(f.technique) ?? (x.technique && tracedTo(x.technique, src) ? x.technique : null),
  };
}

/** Facts still empty after D1 + notes: shown to the reviewer as "cần bổ sung". */
export function missingFacts(f: ContentFacts, x: Extracted = EMPTY_EXTRACTED): string[] {
  const m = mergedFacts(f, x);
  const out: string[] = [];
  if (!m.technique) out.push('Kỹ thuật');
  if (!m.height_mm) out.push('Chiều cao');
  if (!m.mouth_mm) out.push('Đường kính miệng');
  if (!m.body_mm) out.push('Đường kính thân');
  if (!m.glaze) out.push('Màu men');
  if (m.weight_grams == null) out.push('Cân nặng');
  return out;
}

/** Spec list. Never includes supplier or cost. */
export function specMarkdown(f: ContentFacts, x: Extracted = EMPTY_EXTRACTED): string {
  const m = mergedFacts(f, x);
  const rows: string[] = [`- **Mã sản phẩm:** ${f.sku}`];
  const size = [
    m.height_mm ? 'cao ' + cm(m.height_mm) : '',
    m.mouth_mm ? 'miệng ' + cm(m.mouth_mm) : '',
    m.body_mm ? 'thân ' + cm(m.body_mm) : '',
  ].filter(Boolean);
  if (size.length) rows.push(`- **Kích thước:** ${size.join(', ')}`);
  if (m.glaze) rows.push(`- **Men:** ${m.glaze}`);
  if (m.technique) rows.push(`- **Kỹ thuật:** ${m.technique}`);
  if (m.weight_grams != null && m.weight_grams > 0) {
    rows.push(`- **Cân nặng:** ${m.weight_grams >= 1000 ? String(m.weight_grams / 1000).replace('.', ',') + ' kg' : m.weight_grams + ' g'}`);
  }
  for (const o of x.other.slice(0, 6)) if (tracedTo(o, sourceText(f))) rows.push(`- ${o}`);
  if (f.category?.trim()) rows.push(`- **Danh mục:** ${f.category.trim()}`);
  // Same care line on every product (Hải 2026-12-16: tư vấn vệ sinh, not flower care).
  rows.push('- **Vệ sinh:** lau bằng khăn ẩm');
  return rows.join('\n');
}

export function webDescription(d: DraftText, f: ContentFacts): string {
  const text = d.intro.trim();
  return (text ? text + '\n\n' : '') + '**Thông số**\n\n' + specMarkdown(f, d.extracted);
}

/** Facts given to the model. Only catalog data and the owner's notes, never customer data. */
export function factsForPrompt(f: ContentFacts): string {
  const lines = [`Tên: ${f.name}`, `Mã: ${f.sku}`];
  if (f.category) lines.push(`Danh mục: ${f.category}`);
  const t = techniqueLabel(f.technique);
  if (t) lines.push(`Kỹ thuật: ${t}`);
  if (f.height_mm) lines.push(`Chiều cao: ${cm(f.height_mm)}`);
  if (f.mouth_mm) lines.push(`Đường kính miệng: ${cm(f.mouth_mm)}`);
  if (f.body_mm) lines.push(`Đường kính thân: ${cm(f.body_mm)}`);
  if (f.glaze?.trim()) lines.push(`Men: ${f.glaze.trim()}`);
  if (f.weight_grams) lines.push(`Cân nặng: ${f.weight_grams} g`);
  return lines.join('\n');
}

export const CONTENT_SYSTEM = [
  'Bạn soạn thông tin sản phẩm cho website cửa hàng gốm trang trí Nguyệt Thư.',
  'Văn phong: thông tin sản phẩm trên web, câu ngắn, rõ ràng, tự nhiên như người bán mô tả hàng cho khách. Không viết kiểu báo hay quảng cáo, không bay bổng, không phóng đại.',
  'Không dùng các cụm hoa mỹ như "sở hữu", "khoác lên mình", "toát lên", "mang hơi thở", "tuyệt tác", "mê hoặc", "đẳng cấp", "nâng tầm không gian". Nói thẳng: dáng gì, màu gì, kích thước, hợp đặt ở đâu.',
  'Chủ shop có thể ghi chú lộn xộn, viết tắt, sai chính tả hoặc thiếu. Hãy đọc kỹ, nhận diện thông số trong đó rồi viết lại cho gọn gàng.',
  'Chỉ dùng dữ kiện được cung cấp, ghi chú của chủ shop và những gì nhìn thấy rõ trong ảnh. Không bịa kích thước, chất liệu, xuất xứ, nghệ nhân hay công dụng.',
  'Nếu dữ liệu hệ thống và ghi chú mâu thuẫn, dùng dữ liệu hệ thống và nêu mâu thuẫn trong missing.',
  'Không tự kết luận kỹ thuật (vẽ tay, đắp nổi, vuốt tay, khuôn, thủ công), số lượng trong bộ hay chất liệu nếu dữ liệu không ghi rõ. Mô tả từ ảnh chỉ nói màu và hoa văn nhìn thấy rõ.',
  'Nếu ảnh mâu thuẫn với dữ liệu (ví dụ tên ghi vẽ tay nhưng ảnh là hoa đắp nổi, hoặc số đo in trên ảnh khác số đo trong dữ liệu), ghi rõ vào conflicts.',
  'Không nhắc giá, giảm giá, khuyến mãi, phí ship, thời gian giao hàng, tình trạng còn hàng hay cam kết đổi trả.',
  'Không dùng emoji trong phần giới thiệu web.',
  'Mỗi sản phẩm phải có mô tả riêng. Không dùng câu chung chung lặp lại ở mọi sản phẩm như "hợp đặt phòng khách, bàn trà hoặc kệ tủ".',
  'Gợi ý cách dùng phải dựa vào kích thước: miệng nhỏ (dưới 6 cm) hợp 1 đến 3 cành mảnh hoặc hoa khô; bình cao từ 30 cm hợp cành dài, đặt sàn, kệ thấp hoặc góc phòng; bình thấp dưới 18 cm hợp bàn làm việc, bàn ăn, bậu cửa sổ; miệng rộng từ 12 cm hợp bó hoa nhiều cành. Không có số đo thì không đoán cách dùng theo cỡ.',
].join('\n');

export function contentPrompt(f: ContentFacts, hasImage: boolean): string {
  return [
    'Dữ liệu trong hệ thống:',
    factsForPrompt(f),
    '',
    'Ghi chú của chủ shop (có thể lộn xộn hoặc chưa đầy đủ):',
    f.notes?.trim() ? f.notes.trim().slice(0, 4000) : '(không có)',
    '',
    hasImage ? 'Kèm theo là ảnh sản phẩm.' : 'Không có ảnh.',
    '',
    'Hãy trả về JSON gồm:',
    '- extracted: thông số đọc được từ ghi chú (đổi về mm và gam; không có thì null). technique là tên kỹ thuật bằng tiếng Việt. other là các đặc điểm thực tế khác có trong ghi chú (ví dụ: "Bộ 2 chiếc", "Có lỗ thoát nước"), tối đa 6 dòng ngắn.',
    '- missing: những thông tin khách thường cần mà còn thiếu hoặc mâu thuẫn, viết ngắn.',
    '- conflicts: mâu thuẫn giữa ảnh và dữ liệu (kỹ thuật, màu, số lượng, số đo), mảng rỗng nếu không có.',
    '- photo_text: chữ số đo in trên ảnh nếu có (ví dụ "C14 - M4.5 - R12"), không có thì null.',
    '- intro: 3 đến 5 câu ngắn, đơn giản, chia 2 đoạn: (1) đây là sản phẩm gì, dáng, màu men, hoa văn nhìn thấy rõ; (2) cắm hoa gì và đặt ở đâu cho hợp với cỡ bình và miệng bình. Không viết cách chăm hoa (thay nước, tưới...). Không lặp lại bảng thông số. Ví dụ giọng văn: "Bình dáng chuông thấp, men nâu lốm đốm, hoa trắng nhỏ trên thân.\\n\\nMiệng bình nhỏ nên hợp cắm 1 đến 3 cành hoa mảnh, đặt bàn làm việc hoặc bậu cửa sổ."',
    '- facebook: bài đăng Facebook 3 đến 6 câu, có thể xuống dòng, tối đa 2 emoji, kết bằng lời mời nhắn tin tư vấn.',
    '- tiktok: caption TikTok 1 đến 2 câu ngắn kèm 3 đến 5 hashtag tiếng Việt.',
    '- zalo: tin nhắn Zalo tư vấn 2 đến 3 câu, lịch sự, ngắn.',
  ].join('\n');
}

const num = { type: 'number', nullable: true } as const;
const str = { type: 'string', nullable: true } as const;
export const CONTENT_SCHEMA = {
  type: 'object',
  properties: {
    extracted: {
      type: 'object',
      properties: {
        height_mm: num, mouth_mm: num, body_mm: num, weight_grams: num, glaze: str, technique: str,
        other: { type: 'array', items: { type: 'string' } },
      },
      required: ['height_mm', 'mouth_mm', 'body_mm', 'weight_grams', 'glaze', 'technique', 'other'],
    },
    missing: { type: 'array', items: { type: 'string' } },
    conflicts: { type: 'array', items: { type: 'string' } },
    photo_text: str,
    intro: { type: 'string' },
    facebook: { type: 'string' },
    tiktok: { type: 'string' },
    zalo: { type: 'string' },
  },
  required: ['extracted', 'missing', 'intro', 'facebook', 'tiktok', 'zalo'],
} as const;

const LIMITS = { intro: 1200, facebook: 2000, tiktok: 600, zalo: 800 } as const;
const posInt = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= max ? Math.round(v) : null);
const shortStr = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
/** A label must contain a real word: the model once returned ">" and "," as the technique. */
const wordStr = (v: unknown, max: number) => {
  const s = shortStr(v, max);
  return s && /\p{L}{2,}/u.test(s) ? s : null;
};
const strList = (v: unknown, n: number, max: number) => (Array.isArray(v) ? v.map((x) => shortStr(x, max)).filter((x): x is string => !!x).slice(0, n) : []);

/** Models sometimes wrap the object: [ {...} ] or { "draft": {...} }. */
export function unwrapAnswer(data: unknown): Record<string, unknown> | null {
  let d = data;
  for (let i = 0; i < 3; i++) {
    if (Array.isArray(d) && d.length === 1) { d = d[0]; continue; }
    if (d && typeof d === 'object' && !Array.isArray(d)) {
      const o = d as Record<string, unknown>;
      const keys = Object.keys(o);
      if (keys.length === 1 && o[keys[0]] && typeof o[keys[0]] === 'object') { d = o[keys[0]]; continue; }
      return o;
    }
    return null;
  }
  return d && typeof d === 'object' && !Array.isArray(d) ? (d as Record<string, unknown>) : null;
}

/** Short, non-content description of what came back (for error codes only). */
export function answerShape(data: unknown): string {
  const d = unwrapAnswer(data);
  if (!d) return Array.isArray(data) ? 'array' : typeof data;
  return Object.keys(d).slice(0, 8).join(',').slice(0, 80) || 'empty';
}

export function parseDraft(data: unknown): DraftText | null {
  const d = unwrapAnswer(data);
  if (!d) return null;
  // The web intro is required; a missing caption falls back to a factual line
  // so one absent field never throws the whole draft away.
  const texts = {} as Pick<DraftText, keyof typeof LIMITS>;
  for (const k of Object.keys(LIMITS) as Array<keyof typeof LIMITS>) {
    const v = d[k];
    if (typeof v === 'string' && v.trim()) texts[k] = v.trim().slice(0, LIMITS[k]);
    else if (k === 'intro') return null;
    else texts[k] = '';
  }
  const x = (d.extracted && typeof d.extracted === 'object' ? d.extracted : {}) as Record<string, unknown>;
  return {
    ...texts,
    extracted: {
      height_mm: posInt(x.height_mm, 5000), mouth_mm: posInt(x.mouth_mm, 5000), body_mm: posInt(x.body_mm, 5000),
      weight_grams: posInt(x.weight_grams, 200000), glaze: wordStr(x.glaze, 120), technique: wordStr(x.technique, 60),
      other: strList(x.other, 6, 120).filter((o) => /\p{L}{2,}/u.test(o)),
    },
    missing: strList(d.missing, 10, 160),
    conflicts: strList(d.conflicts, 6, 160),
    photo_text: shortStr(d.photo_text, 120),
  };
}

const BANNED: Array<[RegExp, string]> = [
  [/giảm giá|khuyến mãi|\bsale\b|ưu đãi|freeship|miễn phí (vận chuyển|ship|giao)/i, 'Có nhắc khuyến mãi/giảm giá'],
  [/còn hàng|sẵn hàng|hết hàng|số lượng có hạn/i, 'Có nhắc tình trạng hàng'],
  [/giao (hàng )?(trong|nhanh|ngay)|hoàn tiền|bảo hành|đổi trả/i, 'Có cam kết giao hàng/đổi trả'],
  [/\d[\d.,]*\s*(đ|vnđ|vnd|nghìn|triệu)(?![\p{L}])/iu, 'Có nhắc giá'],
];

const FLOWERY = /sở hữu|khoác lên|toát lên|hơi thở|tuyệt tác|mê hoặc|đẳng cấp|nâng tầm/i;
/** The stock sentence the owner saw on every product (2026-12-16): hold for a rewrite. */
const STOCK_PHRASE = /phòng khách,\s*bàn trà(,|\s+hoặc)\s*(góc nhỏ|kệ tủ)/i;

function numberVariants(n: number, into: Set<string>) {
  const r = Math.round(n * 100) / 100;
  into.add(String(r));
  into.add(String(r).replace('.', ','));
}

/** Numbers with a unit the model wrote that neither D1 nor the notes contain → flagged. */
export function draftFlags(d: DraftText, f: ContentFacts): string[] {
  const flags = new Set<string>();
  const all = [d.intro, d.facebook, d.tiktok, d.zalo, ...d.extracted.other].join('\n');
  for (const [re, label] of BANNED) if (re.test(all)) flags.add(label);
  // Owner wants plain web product info: flowery wording in the web text waits for review.
  if (FLOWERY.test(d.intro)) flags.add('Văn phong hoa mỹ, nên viết lại đơn giản');
  if (STOCK_PHRASE.test(d.intro)) flags.add('Câu dùng chung cho mọi sản phẩm, nên viết riêng');
  const known = new Set<string>();
  for (const mm of [f.height_mm, f.mouth_mm, f.body_mm]) {
    if (!mm) continue;
    numberVariants(mm, known);
    numberVariants(mm / 10, known);
  }
  if (f.weight_grams) { numberVariants(f.weight_grams, known); numberVariants(f.weight_grams / 1000, known); }
  const notesNums: number[] = [];
  for (const m of (f.notes ?? '').matchAll(/\d+(?:[.,]\d+)?/g)) {
    const n = Number(m[0].replace(',', '.'));
    notesNums.push(n);
    for (const s of [1, 10, 0.1, 1000, 0.001]) numberVariants(n * s, known);
  }
  for (const m of all.matchAll(/(\d+(?:[.,]\d+)?)\s*(mm|cm|m|kg|g|gam|lít|l)(?![\p{L}])/giu)) {
    const v = Number(m[1].replace(',', '.'));
    const probe = new Set<string>();
    numberVariants(v, probe);
    if (![...probe].some((p) => known.has(p))) flags.add(`Số đo không có trong dữ liệu: "${m[0]}"`);
  }
  // Extracted numbers must come from the notes, not be read off the picture.
  const fromNotes = (val: number | null, scales: number[]) => val == null || notesNums.some((n) => scales.some((s) => Math.abs(n * s - val) < 0.6));
  if (!fromNotes(d.extracted.height_mm, [1, 10]) || !fromNotes(d.extracted.mouth_mm, [1, 10]) || !fromNotes(d.extracted.body_mm, [1, 10]) || !fromNotes(d.extracted.weight_grams, [1, 1000])) {
    flags.add('AI trích số đo không có trong ghi chú');
  }
  const pairs: Array<[number | null | undefined, number | null, string]> = [
    [f.height_mm, d.extracted.height_mm, 'chiều cao'], [f.mouth_mm, d.extracted.mouth_mm, 'miệng'], [f.body_mm, d.extracted.body_mm, 'thân'],
  ];
  for (const [db, x, label] of pairs) if (db && x && Math.abs(db - x) > 5) flags.add(`Ghi chú và hồ sơ khác nhau về ${label}`);
  for (const c of d.conflicts ?? []) flags.add(`AI thấy ảnh mâu thuẫn với dữ liệu: ${c}`);
  for (const c of photoSizeConflicts(d.photo_text ?? null, f)) flags.add(c);
  // Technique words and set sizes in the web text must come from the owner.
  const src = sourceText(f);
  const intro = d.intro.toLowerCase();
  for (const t of TECHNIQUE_TERMS) if (intro.includes(t) && !src.includes(fold(t))) flags.add(`AI tự ghi kỹ thuật "${t}" không có trong dữ liệu`);
  for (const m of intro.matchAll(/bộ\s*\d+|\d+\s*chiếc|(?<![\p{L}])(?:đôi|cặp)(?![\p{L}])/gu)) if (!src.includes(fold(m[0]))) flags.add(`AI tự ghi số lượng "${m[0]}" không có trong dữ liệu`);
  return [...flags];
}

const TECHNIQUE_TERMS = ['vẽ tay', 'đắp nổi', 'vuốt tay', 'khuôn', 'thủ công', 'in decal', 'men rạn'];

/**
 * Shops print sizes on the photo ("C14 - M4.5 - R12": cao, miệng, rộng/phình,
 * in cm; also "H21 - M8"). A printed size that differs from the stored one
 * means one of them is wrong: hold the draft for the owner.
 */
export function photoSizeConflicts(text: string | null, f: ContentFacts): string[] {
  if (!text) return [];
  const out: string[] = [];
  const read = (re: RegExp) => { const m = re.exec(text); return m ? Number(m[1].replace(',', '.')) : null; };
  const checks: Array<[number | null, number | null | undefined, string]> = [
    [read(/(?:^|[^\p{L}])[CH]\s*(\d+(?:[.,]\d+)?)/iu), f.height_mm, 'chiều cao'],
    [read(/(?:^|[^\p{L}])M\s*(\d+(?:[.,]\d+)?)/iu), f.mouth_mm, 'miệng'],
    [read(/(?:^|[^\p{L}])[RP]\s*(\d+(?:[.,]\d+)?)/iu), f.body_mm, 'thân'],
  ];
  for (const [cmOnPhoto, mm, label] of checks) {
    if (cmOnPhoto == null) continue;
    if (!mm) out.push(`Ảnh ghi ${label} ${String(cmOnPhoto).replace('.', ',')} cm nhưng hồ sơ chưa có`);
    else if (Math.abs(cmOnPhoto * 10 - mm) > 5) out.push(`Số đo trên ảnh khác hồ sơ: ${label} ${String(cmOnPhoto).replace('.', ',')} cm trên ảnh, ${cm(mm)} trong hồ sơ`);
  }
  return out;
}

/** Fallback when no AI is reachable: factual, never invented, notes kept as-is for the reviewer. */
export function templateDraft(f: ContentFacts): DraftText {
  const glaze = f.glaze?.trim() ? ` men ${f.glaze.trim()}` : '';
  const size = f.height_mm ? `, cao ${cm(f.height_mm)}` : '';
  return {
    extracted: { ...EMPTY_EXTRACTED, other: [] },
    missing: f.notes?.trim() ? ['AI chưa đọc được ghi chú; hãy sửa tay phần giới thiệu.'] : [],
    intro: f.notes?.trim() ? f.notes.trim().slice(0, 1200) : `${f.name}${glaze}${size}.`,
    facebook: `${f.name}${glaze}${size}.\nMã: ${f.sku}. Nhắn tin để được tư vấn thêm.`,
    tiktok: `${f.name}${glaze} #gomnguyetthu #gomtrangtri`,
    zalo: `Dạ, mẫu ${f.name} (mã ${f.sku})${glaze}${size}. Anh/chị cần thêm ảnh hay thông tin gì cứ nhắn shop ạ.`,
  };
}

/** Fingerprint of the inputs a draft was built from: a later edit marks it stale. */
export function factsKey(f: ContentFacts): string {
  return JSON.stringify([f.sku, f.name, f.category ?? null, f.technique ?? null, f.height_mm ?? null, f.mouth_mm ?? null, f.body_mm ?? null, f.glaze ?? null, f.weight_grams ?? null, (f.notes ?? '').trim()]);
}

// ---------------------------------------------------------------------------
// "AI điền giúp" on the product form: read the owner's free text and propose
// values for the empty form fields. The form itself is the review step: nothing
// is saved until the owner presses Save. Never price, stock or cost.

export const TECHNIQUE_KEYS = ['relief', 'wheel-painted', 'mold-painted', 'rustic'] as const;

export interface FormFill {
  name: string | null;
  category_id: string | null;
  technique: (typeof TECHNIQUE_KEYS)[number] | null;
  height_mm: number | null;
  mouth_mm: number | null;
  body_mm: number | null;
  glaze: string | null;
  weight_grams: number | null;
  /** Things the notes mention that have no form field (kept for the description step). */
  other: string[];
}

export const FILL_SYSTEM = [
  'Bạn đọc ghi chú tự do của chủ cửa hàng gốm trang trí và điền vào các ô của form sản phẩm.',
  'Ghi chú có thể lộn xộn, viết tắt, không dấu, sai chính tả. "phân" hoặc "p" thường là cm.',
  'Chỉ điền điều ghi chú nói rõ. Không đoán, không suy từ kinh nghiệm. Không rõ thì để null.',
  'Không bao giờ điền giá, giá vốn, số lượng hay tồn kho.',
].join('\n');

export function fillPrompt(notes: string, categories: Array<{ id: string; name: string }>): string {
  return [
    'Ghi chú của chủ shop:',
    notes.trim().slice(0, 4000),
    '',
    'Danh mục có sẵn (chỉ chọn một id trong danh sách, hoặc null nếu không chắc):',
    categories.length ? categories.map((c) => `- ${c.id}: ${c.name}`).join('\n') : '(không có)',
    '',
    'Kỹ thuật làm gốm, chọn một mã hoặc null: relief = vuốt đắp nổi, wheel-painted = vuốt vẽ tay, mold-painted = khuôn vẽ tay, rustic = gốm mộc.',
    '',
    'Trả về JSON: name (tên sản phẩm ngắn gọn, viết hoa chữ đầu, có dấu tiếng Việt), category_id, technique,',
    'height_mm, mouth_mm, body_mm (đổi về mm), glaze (màu men, có dấu), weight_grams (cân nặng sản phẩm, đổi về gam),',
    'other (đặc điểm thực tế khác có trong ghi chú, tối đa 6 dòng ngắn).',
  ].join('\n');
}

export const FILL_SCHEMA = {
  type: 'object',
  properties: {
    name: str, category_id: str, technique: str,
    height_mm: num, mouth_mm: num, body_mm: num, glaze: str, weight_grams: num,
    other: { type: 'array', items: { type: 'string' } },
  },
  required: ['name', 'category_id', 'technique', 'height_mm', 'mouth_mm', 'body_mm', 'glaze', 'weight_grams', 'other'],
} as const;

function notesNumbers(notes: string): number[] {
  return [...notes.matchAll(/\d+(?:[.,]\d+)?/g)].map((m) => Number(m[0].replace(',', '.')));
}

/**
 * Validate the model's answer. A number survives only if it can be traced to a
 * number the owner typed (same value, or ×10 for cm→mm, ×1000 for kg→g);
 * otherwise it was guessed (e.g. read off the photo) and is dropped.
 */
export function parseFill(data: unknown, notes: string, categoryIds: string[]): FormFill | null {
  const d = unwrapAnswer(data);
  if (!d) return null;
  const nums = notesNumbers(notes);
  const traced = (v: number | null, scales: number[]) =>
    v != null && nums.some((n) => scales.some((s) => Math.abs(n * s - v) < 0.6)) ? v : null;
  const technique = typeof d.technique === 'string' && (TECHNIQUE_KEYS as readonly string[]).includes(d.technique)
    ? (d.technique as FormFill['technique']) : null;
  const category = typeof d.category_id === 'string' && categoryIds.includes(d.category_id) ? d.category_id : null;
  return {
    name: shortStr(d.name, 120),
    category_id: category,
    technique,
    height_mm: traced(posInt(d.height_mm, 5000), [1, 10]),
    mouth_mm: traced(posInt(d.mouth_mm, 5000), [1, 10]),
    body_mm: traced(posInt(d.body_mm, 5000), [1, 10]),
    glaze: shortStr(d.glaze, 120),
    weight_grams: traced(posInt(d.weight_grams, 200000), [1, 1000]),
    other: strList(d.other, 6, 120),
  };
}
