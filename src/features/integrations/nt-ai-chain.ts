// Pure part of the free-AI chain (no bindings: unit-tested).
//
// Owner's rule (2026-12-13): when one free AI runs out, use the next one, cost
// stays ~0. The chain tries, in order:
//   1. Gemini key 1 — main model, then the lite model (each model has its own
//      free daily quota on the same key)
//   2. Gemini key 2 (optional, a second free AI Studio key) — same two models
//   3. Groq (optional free key) — text and vision models
//   4. Cloudflare Workers AI (free daily Neurons) — two text models, one of
//      which also reads photos
// A slot that answers 429 is parked for an hour; any other failure, or an
// answer the caller can't use, just moves on to the next slot.

export const DEFAULT_GEMINI_MODEL = 'gemini-flash-latest';
export const GEMINI_LITE_MODEL = 'gemini-flash-lite-latest';
export const GROQ_TEXT_MODEL = 'llama-3.3-70b-versatile';
export const GROQ_VISION_MODEL = 'qwen/qwen3.8-27b';
// JSON mode is documented for the Llama model; Gemma is the second try.
export const WORKERS_AI_TEXT_MODELS = ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/google/gemma-4-26b-a4b-it'] as const;
export const WORKERS_AI_VISION_MODELS = ['@cf/google/gemma-4-26b-a4b-it'] as const;

export interface AiKeys { geminiKey?: string; geminiKey2?: string; geminiModel?: string; groqKey?: string }

export type Slot =
  | { id: string; kind: 'gemini'; key: string; model: string }
  | { id: string; kind: 'groq'; key: string; model: string }
  | { id: string; kind: 'workers-ai'; model: string };

const MODEL_RE = /^[a-z0-9.-]{3,60}$/;

/** Every slot that can answer this request, in the order they are tried. */
export function buildSlots(keys: AiKeys, vision: boolean, workersAi: boolean): Slot[] {
  const main = MODEL_RE.test(keys.geminiModel ?? '') ? keys.geminiModel! : DEFAULT_GEMINI_MODEL;
  const models = main === GEMINI_LITE_MODEL ? [main] : [main, GEMINI_LITE_MODEL];
  const slots: Slot[] = [];
  const geminiKeys = [keys.geminiKey, keys.geminiKey2].filter((k, i, all): k is string => !!k && all.indexOf(k) === i);
  geminiKeys.forEach((key, i) => {
    for (const model of models) slots.push({ id: `gemini${i + 1}:${model}`, kind: 'gemini', key, model });
  });
  if (keys.groqKey) {
    const model = vision ? GROQ_VISION_MODEL : GROQ_TEXT_MODEL;
    slots.push({ id: 'groq:' + model, kind: 'groq', key: keys.groqKey, model });
  }
  if (workersAi) for (const model of vision ? WORKERS_AI_VISION_MODELS : WORKERS_AI_TEXT_MODELS) slots.push({ id: 'workers-ai:' + model, kind: 'workers-ai', model });
  return slots;
}

export const cooldownKey = (slotId: string) => 'ai_cooldown:' + slotId;

/** Models often wrap JSON in ```json fences; strip them before parsing. */
export function parseJsonText(text: unknown): unknown {
  if (typeof text !== 'string') return text;
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim();
  return JSON.parse(trimmed);
}

/** OpenAI-style chat models (Groq) take the schema in the prompt plus JSON mode. */
export function schemaInstruction(schema: Record<string, unknown>): string {
  return 'Chỉ trả lời bằng một đối tượng JSON hợp lệ (json) theo đúng schema sau, không thêm chữ nào khác:\n' + JSON.stringify(schema);
}

/** Gemini's 429 body carries RetryInfo "retryDelay": "37s" for a per-minute limit. */
export function retryDelaySeconds(body: unknown): number | null {
  const details = (body as { error?: { details?: Array<{ retryDelay?: unknown }> } } | null)?.error?.details;
  for (const d of Array.isArray(details) ? details : []) {
    const m = typeof d?.retryDelay === 'string' ? /^(\d+(?:\.\d+)?)s$/.exec(d.retryDelay) : null;
    if (m) return Math.ceil(Number(m[1]));
  }
  return null;
}

/** "gemini1:gemini-flash-latest=quota" → "Gemini: hết lượt", for the owner (no keys in it). */
export function describeTried(tried: string[]): string {
  const name = (id: string) => {
    const [slot, model = ''] = id.split(':');
    if (slot.startsWith('gemini')) return (slot === 'gemini2' ? 'Gemini key 2' : 'Gemini') + (model.includes('lite') ? ' bản nhẹ' : '');
    if (slot === 'groq') return 'Groq';
    return 'AI Cloudflare';
  };
  const why = (code: string) => {
    if (code === 'cooldown' || code === 'quota') return 'hết lượt';
    if (code === 'timeout') return 'quá thời gian chờ';
    if (code === 'bad_shape' || code === 'bad_json') return 'trả kết quả không đọc được';
    const m = /^http_(\d{3})$/.exec(code);
    if (m) return (m[1].startsWith('5') ? 'lỗi máy chủ' : 'từ chối yêu cầu') + ' (mã ' + m[1] + ')';
    return 'lỗi kết nối';
  };
  return tried.map((t) => { const i = t.lastIndexOf('='); return name(t.slice(0, i)) + ': ' + why(t.slice(i + 1)); }).join('; ');
}
