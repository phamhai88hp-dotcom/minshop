// AI content drafts: owner notes → draft (Gemini, Workers AI fallback) → admin approval.
import { env } from 'cloudflare:workers';
import { purgeCacheTags } from '../cache/purge';
import { CACHE_TAG } from '../cache/tags';
import { loadMediaConfig } from './nt-media';
import { AiUnavailable, generateJson, type AiKeys, type AiResult } from './nt-ai-provider';
import {
  answerShape, FILL_SCHEMA, FILL_SYSTEM, fillPrompt, parseFill, type FormFill,
  CONTENT_SCHEMA, CONTENT_SYSTEM, contentPrompt, draftFlags, factsKey, missingFacts, parseDraft, templateDraft, webDescription,
  type ContentFacts, type DraftText,
} from './nt-content-core';
import {
  buildSuggestion, categoryForGroup, CLASSIFY_SCHEMA, CLASSIFY_SYSTEM, classifyPrompt, nameClashes, parseObservation, type Suggestion,
} from './nt-classify-core';
import { parseGroups, SKU_GROUPS_KEY } from '../products/skuCode';

const ITEM = /^[A-Za-z0-9_-]{8,100}$/;
const MAX_ATTEMPTS = 3;
const MAX_NOTES = 4000;

export interface DraftRow {
  id: number; item_id: string; product_id: string; state: string; facts_key: string | null;
  description: string | null; facebook: string | null; tiktok: string | null; zalo: string | null;
  extracted: string; missing: string; flags: string; provider: string | null; attempts: number; error_code: string | null;
  created_at: string; updated_at: string; approved_at: string | null;
}

export class DraftError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export async function loadFacts(itemId: string): Promise<(ContentFacts & { product_id: string; image_key: string | null }) | null> {
  if (!ITEM.test(itemId)) return null;
  const row = await env.DB.prepare(`SELECT s.item_id,s.sku,s.kind,p.public_id product_id,p.image_key,p.description,
   CASE WHEN s.kind='variant' THEN p.name||' / '||v.label ELSE p.name END name,
   CASE WHEN s.kind='variant' THEN v.price_cents ELSE p.price_cents END price_minor,p.currency,
   COALESCE(v.weight_grams,p.weight_grams) weight_grams,
   (SELECT c.name FROM product_categories pc JOIN categories c ON c.id=pc.category_id WHERE pc.product_id=p.id ORDER BY c.id LIMIT 1) category,
   f.technique,f.height_mm,f.mouth_mm,f.body_mm,f.glaze,f.verified,n.notes
   FROM nt_skus s JOIN products p ON p.public_id=s.product_id
   LEFT JOIN product_variants v ON v.public_id=s.item_id AND v.product_id=p.id
   LEFT JOIN nt_profiles f ON f.product_id=p.public_id
   LEFT JOIN nt_sku_notes n ON n.item_id=s.item_id
   WHERE s.item_id=? AND (s.kind='product' OR v.public_id IS NOT NULL)`).bind(itemId).first<Record<string, unknown>>();
  if (!row) return null;
  const n = (k: string) => (typeof row[k] === 'number' ? (row[k] as number) : null);
  const t = (k: string) => (typeof row[k] === 'string' ? (row[k] as string) : null);
  return {
    product_id: String(row.product_id), image_key: t('image_key'), sku: String(row.sku), name: String(row.name),
    category: t('category'), technique: t('technique'), height_mm: n('height_mm'), mouth_mm: n('mouth_mm'), body_mm: n('body_mm'),
    glaze: t('glaze'), weight_grams: n('weight_grams'), price_minor: n('price_minor'), currency: t('currency'),
    profile_verified: row.verified === 1,
    // No notes typed yet → read whatever is in the product description box.
    notes: t('notes') ?? t('description'),
  };
}

/** Owner's free text for a SKU (kept separately; never shown on the web until approved). */
export async function saveNotes(itemId: string, notes: string): Promise<void> {
  if (!ITEM.test(itemId)) throw new DraftError(400, 'SKU không hợp lệ.');
  if (notes.length > MAX_NOTES) throw new DraftError(400, 'Ghi chú quá dài (tối đa 4.000 ký tự).');
  const r = await env.DB.prepare("INSERT INTO nt_sku_notes(item_id,notes,updated_at) SELECT item_id,?,datetime('now') FROM nt_skus WHERE item_id=? ON CONFLICT(item_id) DO UPDATE SET notes=excluded.notes,updated_at=excluded.updated_at").bind(notes, itemId).run();
  if (!r.meta.changes) throw new DraftError(404, 'Không tìm thấy SKU.');
}

/** Idempotent: one open draft per SKU (partial unique index). Returns the open draft id. */
export async function queueDraft(itemId: string, redo = false): Promise<number | null> {
  const facts = await loadFacts(itemId);
  if (!facts) return null;
  if (redo) await env.DB.prepare("UPDATE nt_content_drafts SET state='rejected',updated_at=datetime('now') WHERE item_id=? AND state IN ('queued','ready')").bind(itemId).run();
  await env.DB.prepare("INSERT OR IGNORE INTO nt_content_drafts(item_id,product_id,state) VALUES(?,?,'queued')").bind(itemId, facts.product_id).run();
  const row = await env.DB.prepare("SELECT id FROM nt_content_drafts WHERE item_id=? AND state IN ('queued','ready')").bind(itemId).first<{ id: number }>();
  return row?.id ?? null;
}

function base64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Small JPEG of the product's main web photo, so the model sees shape and glaze. */
async function productThumb(imageKey: string | null): Promise<{ mime: string; base64: string } | undefined> {
  const images = env.IMAGES as unknown as { input(s: ReadableStream): { transform(o: Record<string, unknown>): { output(o: Record<string, unknown>): Promise<{ response(): Response }> } } } | undefined;
  if (!imageKey || !images) return undefined;
  try {
    const obj = await env.BUCKET.get(imageKey);
    if (!obj) return undefined;
    const out = await images.input(obj.body as unknown as ReadableStream).transform({ width: 512, height: 512, fit: 'scale-down' }).output({ format: 'image/jpeg', quality: 75 });
    return { mime: 'image/jpeg', base64: base64(new Uint8Array(await out.response().arrayBuffer())) };
  } catch {
    return undefined;
  }
}

async function askModel(facts: ContentFacts & { image_key: string | null }, fetcher: typeof fetch): Promise<AiResult> {
  const { config } = await loadMediaConfig().catch(() => ({ config: {} as AiKeys }));
  const image = await productThumb(facts.image_key);
  const base = { system: CONTENT_SYSTEM, schema: CONTENT_SCHEMA as unknown as Record<string, unknown> };
  try {
    return await generateJson({ ...base, prompt: contentPrompt(facts, !!image), image, accept: (d) => parseDraft(d) !== null }, { geminiKey: config.geminiKey, geminiKey2: config.geminiKey2, geminiModel: config.geminiModel, groqKey: config.groqKey }, fetcher);
  } catch (err) {
    // Fewer providers read photos; drafting can still go ahead from the
    // notes alone with every text provider in the chain.
    if (err instanceof AiUnavailable && image) return generateJson({ ...base, prompt: contentPrompt(facts, false), accept: (d) => parseDraft(d) !== null }, { geminiKey: config.geminiKey, geminiKey2: config.geminiKey2, geminiModel: config.geminiModel, groqKey: config.groqKey }, fetcher);
    throw err;
  }
}

/** Generate one queued draft. Shared by the cron and the admin "Soạn" button. */
export async function generateDraft(id: number, fetcher: typeof fetch = fetch): Promise<'ready' | 'retry' | 'skipped'> {
  const row = await env.DB.prepare("SELECT * FROM nt_content_drafts WHERE id=? AND state='queued'").bind(id).first<DraftRow>();
  if (!row) return 'skipped';
  const claimed = await env.DB.prepare("UPDATE nt_content_drafts SET attempts=attempts+1,updated_at=datetime('now') WHERE id=? AND state='queued' AND attempts=?").bind(row.id, row.attempts).run();
  if (!claimed.meta.changes) return 'skipped';
  const attempt = row.attempts + 1;
  const facts = await loadFacts(row.item_id);
  if (!facts) {
    await env.DB.prepare("UPDATE nt_content_drafts SET state='failed',error_code='product_missing',updated_at=datetime('now') WHERE id=?").bind(row.id).run();
    return 'skipped';
  }
  let text: DraftText | null = null;
  let provider = 'template';
  let errorCode: string | null = null;
  try {
    const out = await askModel(facts, fetcher);
    text = parseDraft(out.data);
    provider = out.provider;
    // Keys only (never content), so a bad answer can be diagnosed from D1.
    if (!text) errorCode = ('ai_bad_shape:' + out.provider + ':' + answerShape(out.data)).slice(0, 160);
  } catch (err) {
    errorCode = err instanceof AiUnavailable ? err.code : 'ai_error';
  }
  if (!text) {
    // Quota or outage: wait for a later tick; after the last attempt fall back
    // to the factual template so a SKU never sits without a draft.
    if (attempt < MAX_ATTEMPTS) {
      await env.DB.prepare("UPDATE nt_content_drafts SET error_code=?,updated_at=datetime('now') WHERE id=?").bind(errorCode, row.id).run();
      return 'retry';
    }
    text = templateDraft(facts);
    provider = 'template';
  }
  if (!text.facebook || !text.tiktok || !text.zalo) {
    const t = templateDraft(facts);
    text = { ...text, facebook: text.facebook || t.facebook, tiktok: text.tiktok || t.tiktok, zalo: text.zalo || t.zalo };
  }
  const flags = provider === 'template' ? [] : draftFlags(text, facts);
  // The model often restates a gap we already list ("Chưa rõ dòng men" next to "Màu men"): keep ours.
  const ours = missingFacts(facts, text.extracted);
  const SAME: Record<string, RegExp> = { 'Màu men': /men/i, 'Cân nặng': /cân nặng|trọng lượng|khối lượng/i, 'Chiều cao': /chiều cao/i, 'Đường kính miệng': /miệng/i, 'Đường kính thân': /thân|phình/i, 'Kỹ thuật': /kỹ thuật/i };
  const missing = [...new Set([...ours, ...text.missing.filter((m) => !ours.some((o) => SAME[o]?.test(m)))])];
  await env.DB.prepare(`UPDATE nt_content_drafts SET state='ready',facts_key=?,description=?,facebook=?,tiktok=?,zalo=?,extracted=?,missing=?,flags=?,provider=?,error_code=?,updated_at=datetime('now') WHERE id=? AND state='queued'`)
    .bind(factsKey(facts), webDescription(text, facts), text.facebook, text.tiktok, text.zalo,
      JSON.stringify(text.extracted), JSON.stringify(missing), JSON.stringify(flags), provider, errorCode, row.id).run();
  // Owner's rule (2026-12-12): no click needed. A clean AI draft goes straight to
  // the web; anything flagged (invented numbers, prices, promises) or the
  // no-AI template waits in "Mô tả & bài đăng" for a person.
  if (provider !== 'template' && flags.length === 0) {
    await approveDraft(row.id, {}).catch((err) => {
      console.error(JSON.stringify({ event: 'nt_content_autopublish_failed', message: err instanceof Error ? err.message : String(err) }));
    });
  }
  return 'ready';
}

/** Cron: work the oldest queued draft. Returns false when there was nothing to do. */
export async function processNextDraft(fetcher: typeof fetch = fetch): Promise<boolean> {
  const row = await env.DB.prepare("SELECT id FROM nt_content_drafts WHERE state='queued' AND attempts<? ORDER BY updated_at,id LIMIT 1").bind(MAX_ATTEMPTS).first<{ id: number }>();
  if (!row) {
    // Catch-up for the no-click rule: a clean AI draft still waiting (written
    // before the rule, or whose publish step was interrupted) goes live now.
    // Stale drafts are refused by approveDraft and stay for review.
    const ready = await env.DB.prepare("SELECT id FROM nt_content_drafts WHERE state='ready' AND flags='[]' AND provider IS NOT NULL AND provider<>'template' ORDER BY updated_at,id LIMIT 1").first<{ id: number }>();
    if (!ready) return false;
    await approveDraft(ready.id, {}).catch(async () => {
      // Leave it for a person; mark it so the cron does not retry forever.
      await env.DB.prepare("UPDATE nt_content_drafts SET flags=? WHERE id=? AND state='ready'").bind(JSON.stringify(['Chưa tự đăng được: thông tin đã đổi sau khi soạn, hãy soạn lại hoặc duyệt tay.']), ready.id).run();
    });
    return true;
  }
  await generateDraft(row.id, fetcher);
  return true;
}

export type DraftListRow = DraftRow & { sku: string; name: string; stale: boolean };

export async function listDrafts(limit = 100): Promise<DraftListRow[]> {
  const { results } = await env.DB.prepare(`SELECT d.*,s.sku,p.name FROM nt_content_drafts d
   JOIN nt_skus s ON s.item_id=d.item_id JOIN products p ON p.public_id=d.product_id
   WHERE d.state IN ('queued','ready') OR d.updated_at>datetime('now','-7 days')
   ORDER BY CASE d.state WHEN 'ready' THEN 0 WHEN 'queued' THEN 1 ELSE 2 END,d.id DESC LIMIT ?`).bind(limit).all();
  const rows = results as unknown as Array<DraftRow & { sku: string; name: string }>;
  return Promise.all(rows.map(async (r) => {
    if (r.state !== 'ready') return { ...r, stale: false };
    const f = await loadFacts(r.item_id);
    return { ...r, stale: !f || factsKey(f) !== r.facts_key };
  }));
}

/**
 * Approve: writes the (possibly edited) description to the product. Captions
 * stay on the draft for copy-paste posting. The click is the human check the
 * handoff requires; refused when the inputs changed since drafting.
 */
export async function approveDraft(id: number, edits: Record<string, unknown>): Promise<void> {
  const d = await env.DB.prepare("SELECT * FROM nt_content_drafts WHERE id=?").bind(id).first<DraftRow>();
  if (!d || d.state !== 'ready') throw new DraftError(409, 'Bản nháp không còn ở trạng thái chờ duyệt.');
  const facts = await loadFacts(d.item_id);
  if (!facts) throw new DraftError(409, 'Sản phẩm không còn tồn tại.');
  if (d.facts_key !== factsKey(facts) && edits.force_stale !== true) throw new DraftError(409, 'Thông số hoặc ghi chú đã thay đổi sau khi soạn. Bấm "Soạn lại" hoặc duyệt lại có xác nhận.');
  const pick = (v: unknown, fallback: string | null, max: number) => {
    if (typeof v !== 'string') return fallback ?? '';
    const t = v.trim();
    if (t.length > max) throw new DraftError(400, 'Nội dung quá dài.');
    return t;
  };
  const description = pick(edits.description, d.description, 8000);
  if (!description) throw new DraftError(400, 'Mô tả không được để trống.');
  const facebook = pick(edits.facebook, d.facebook, 2000), tiktok = pick(edits.tiktok, d.tiktok, 600), zalo = pick(edits.zalo, d.zalo, 800);
  // Keep the owner's raw text: if the notes still live only in the description
  // box, copy them aside before the description is replaced.
  await env.DB.prepare("INSERT OR IGNORE INTO nt_sku_notes(item_id,notes) SELECT ?,COALESCE(description,'') FROM products WHERE public_id=?").bind(d.item_id, d.product_id).run();
  const marked = await env.DB.prepare("UPDATE nt_content_drafts SET state='approved',description=?,facebook=?,tiktok=?,zalo=?,approved_at=datetime('now'),updated_at=datetime('now') WHERE id=? AND state='ready'")
    .bind(description, facebook, tiktok, zalo, id).run();
  if (!marked.meta.changes) throw new DraftError(409, 'Bản nháp vừa được xử lý ở nơi khác.');
  // Description only. Name, price, stock and status stay exactly as the admin set them.
  await env.DB.prepare('UPDATE products SET description=? WHERE public_id=?').bind(description, d.product_id).run();
  await purgeCacheTags([CACHE_TAG.catalog, CACHE_TAG.product(d.product_id)]);
}

export async function rejectDraft(id: number): Promise<void> {
  await env.DB.prepare("UPDATE nt_content_drafts SET state='rejected',updated_at=datetime('now') WHERE id=? AND state IN ('queued','ready')").bind(id).run();
}

/**
 * "AI điền giúp": propose values for the product form from the owner's free
 * text. Text only, nothing is written: the owner checks the form and saves.
 */
export async function fillFromNotes(notes: string, fetcher: typeof fetch = fetch): Promise<{ provider: string; fill: FormFill }> {
  const text = notes.trim();
  if (!text) throw new DraftError(400, 'Hãy gõ vài dòng mô tả trước.');
  if (text.length > MAX_NOTES) throw new DraftError(400, 'Mô tả quá dài (tối đa 4.000 ký tự).');
  const { results } = await env.DB.prepare('SELECT public_id id,name FROM categories WHERE public_id IS NOT NULL ORDER BY name LIMIT 200').all<{ id: string; name: string }>();
  const { config } = await loadMediaConfig().catch(() => ({ config: {} as AiKeys }));
  const categoryIds = results.map((c) => c.id);
  let out: AiResult;
  try {
    out = await generateJson({ system: FILL_SYSTEM, prompt: fillPrompt(text, results), schema: FILL_SCHEMA as unknown as Record<string, unknown>, accept: (d) => parseFill(d, text, categoryIds) !== null },
      { geminiKey: config.geminiKey, geminiKey2: config.geminiKey2, geminiModel: config.geminiModel, groqKey: config.groqKey }, fetcher);
  } catch (err) {
    if (err instanceof AiUnavailable) throw new DraftError(503, 'AI tạm hết lượt miễn phí (đã thử mọi AI dự phòng). Điền tay hoặc thử lại sau ít phút.');
    throw err;
  }
  const fill = parseFill(out.data, text, categoryIds);
  if (!fill) throw new DraftError(502, 'AI trả kết quả không đọc được. Thử lại một lần nữa.');
  return { provider: out.provider, fill };
}

/** Polled by the drafts page while a draft is being written in the background. */
export async function draftStatus(id: number): Promise<{ state: string; attempts: number; error: string | null }> {
  const row = await env.DB.prepare('SELECT state,attempts,error_code FROM nt_content_drafts WHERE id=?').bind(id).first<{ state: string; attempts: number; error_code: string | null }>();
  if (!row) throw new DraftError(404, 'Không tìm thấy bản nháp.');
  return { state: row.state, attempts: row.attempts, error: row.error_code };
}

// ---------------------------------------------------------------------------
// Checklist phân loại bình + tên gợi ý từ ảnh (Hải 2026-12-25). Suggestions
// only: nothing is written; the product form is the review step.

export interface ClassifyResult extends Suggestion {
  provider: string;
  category_id: string | null;
  /** Products already in the shop with exactly this name. */
  same_name: number;
}

const IMG_MIME = /^image\/(jpeg|png|webp)$/;
const MAX_PHOTOS = 3;
const MAX_PHOTO_B64 = 400_000; // ~300 KB each; the browser sends ≤1024 px JPEGs

/** Validate photos sent by the product form (base64, no data: prefix). */
export function checkPhotos(raw: unknown): Array<{ mime: string; base64: string }> {
  if (!Array.isArray(raw) || !raw.length) throw new DraftError(400, 'Chưa có ảnh để AI xem. Chọn ảnh hoặc video trước.');
  const out: Array<{ mime: string; base64: string }> = [];
  for (const p of raw.slice(0, MAX_PHOTOS)) {
    const mime = String((p as { mime?: unknown })?.mime ?? '');
    const b64 = String((p as { base64?: unknown })?.base64 ?? '');
    if (!IMG_MIME.test(mime) || !b64 || b64.length > MAX_PHOTO_B64 || !/^[A-Za-z0-9+/]+=*$/.test(b64)) throw new DraftError(400, 'Ảnh gửi lên không hợp lệ hoặc quá lớn. Chọn lại ảnh.');
    out.push({ mime, base64: b64 });
  }
  return out;
}

async function classifyContext(): Promise<{ groups: Record<string, string>; names: string[] }> {
  const [g, n] = await Promise.all([
    env.DB.prepare('SELECT value FROM nt_ai_runtime WHERE key=?').bind(SKU_GROUPS_KEY).first<{ value: string }>(),
    env.DB.prepare('SELECT name FROM products LIMIT 2000').all<{ name: string }>(),
  ]);
  return { groups: parseGroups(g?.value), names: (n.results ?? []).map((r) => r.name) };
}

/** Run the checklist on 1–3 photos of one item. `skipName` leaves the item's own row out of the same-name count. */
export async function classifyPhotos(photos: Array<{ mime: string; base64: string }>, fetcher: typeof fetch = fetch, skipName?: string): Promise<ClassifyResult> {
  const { config } = await loadMediaConfig().catch(() => ({ config: {} as AiKeys }));
  let out: AiResult;
  try {
    out = await generateJson({ system: CLASSIFY_SYSTEM, prompt: classifyPrompt(photos.length), images: photos, schema: CLASSIFY_SCHEMA as unknown as Record<string, unknown>, accept: (d) => parseObservation(d) !== null },
      { geminiKey: config.geminiKey, geminiKey2: config.geminiKey2, geminiModel: config.geminiModel, groqKey: config.groqKey }, fetcher);
  } catch (err) {
    if (err instanceof AiUnavailable) {
      throw new DraftError(503, err.code === 'ai_no_vision_provider'
        ? 'Chưa có AI xem được ảnh. Vào Nạp ảnh gốc → Thiết lập kết nối để thêm Gemini key.'
        : 'AI xem ảnh tạm hết lượt miễn phí. Chọn nhóm và gõ tên tay, hoặc thử lại sau ít phút.');
    }
    throw err;
  }
  const obs = parseObservation(out.data);
  if (!obs) throw new DraftError(502, 'AI trả kết quả không đọc được. Bấm thử lại một lần nữa.');
  const s = buildSuggestion(obs);
  const { groups, names } = await classifyContext();
  const others = skipName == null ? names : names.filter((n, i) => i !== names.indexOf(skipName));
  return { ...s, provider: out.provider, category_id: categoryForGroup(s.group, groups), same_name: s.name ? nameClashes(s.name, others) : 0 };
}

/**
 * Admin → Sản phẩm → Kiểm AI phân loại: run the checklist on a product that is
 * already in the shop (its first web photos) so the owner can compare the AI's
 * group with the group he chose. Reads only.
 */
export async function classifyProduct(publicId: string, fetcher: typeof fetch = fetch): Promise<ClassifyResult & { current_category: string | null }> {
  if (!/^prod_[A-Za-z0-9]{6,40}$/.test(publicId)) throw new DraftError(400, 'Sản phẩm không hợp lệ.');
  const p = await env.DB.prepare('SELECT id,name,image_key FROM products WHERE public_id=?').bind(publicId).first<{ id: number; name: string; image_key: string | null }>();
  if (!p) throw new DraftError(404, 'Không tìm thấy sản phẩm.');
  const { results } = await env.DB.prepare('SELECT image_key FROM product_images WHERE product_id=? ORDER BY position, id LIMIT 3').bind(p.id).all<{ image_key: string }>();
  const keys = [...new Set([p.image_key, ...results.map((r) => r.image_key)].filter((k): k is string => !!k))].slice(0, 2);
  const photos = (await Promise.all(keys.map((k) => productThumb(k)))).filter((x): x is { mime: string; base64: string } => !!x);
  if (!photos.length) throw new DraftError(409, 'Sản phẩm chưa có ảnh web để AI xem.');
  const cat = await env.DB.prepare('SELECT c.public_id FROM product_categories pc JOIN categories c ON c.id=pc.category_id WHERE pc.product_id=? ORDER BY c.id LIMIT 1').bind(p.id).first<{ public_id: string }>();
  return { ...(await classifyPhotos(photos, fetcher, p.name)), current_category: cat?.public_id ?? null };
}
