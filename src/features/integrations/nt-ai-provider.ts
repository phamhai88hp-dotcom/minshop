// Free-tier AI for Nguyet Thu: a chain of free providers (see nt-ai-chain.ts
// for the order). The first one that answers with something the caller can
// use wins.
//
// Rules this module enforces for every caller:
//  - JSON in, JSON out, validated by the caller. Nothing here writes data.
//  - No customer data ever reaches a prompt: callers pass catalog facts only.
//  - A 429 parks only that provider/model for an hour, so the others keep
//    working while one free quota is exhausted.
import { env } from 'cloudflare:workers';
import { buildSlots, cooldownKey, parseJsonText, retryDelaySeconds, schemaInstruction, type AiKeys, type Slot } from './nt-ai-chain';

export { DEFAULT_GEMINI_MODEL, type AiKeys } from './nt-ai-chain';

const COOLDOWN_MS = 60 * 60 * 1000;
const CALL_TIMEOUT_MS = 25_000;

export interface AiRequest {
  system: string;
  prompt: string;
  /** JSON schema (OpenAPI subset accepted by the providers). */
  schema: Record<string, unknown>;
  /** Optional small JPEG/WebP for vision tasks, base64 without a data: prefix. */
  image?: { mime: string; base64: string };
  /** Several photos of the same item (checklist classification); used instead of `image` when set. */
  images?: Array<{ mime: string; base64: string }>;
  /** Caller's check of the answer; a rejected answer moves on to the next provider. */
  accept?: (data: unknown) => boolean;
  /** Per-call wait; long answers (the classification rule book) need more than the default. */
  timeoutMs?: number;
  /** Wait for the whole chain, so a phone is never kept waiting past it (each call gets what is left). */
  totalMs?: number;
}
export interface AiResult { provider: string; data: unknown }
type Fetcher = typeof fetch;
const photosOf = (req: AiRequest) => req.images?.length ? req.images : req.image ? [req.image] : [];

export class AiUnavailable extends Error {
  /** Every provider tried, as "slot=code" (no keys, no content): shown to the owner on failure. */
  tried: string[] = [];
  /** Seconds the provider asked us to wait (429 RetryInfo), when it said. */
  retryAfterS: number | null = null;
  constructor(readonly code: string) { super(code); }
}


async function runtimeGet(key: string): Promise<string | null> {
  const row = await env.DB.prepare('SELECT value FROM nt_ai_runtime WHERE key=?').bind(key).first<{ value: string }>();
  return row?.value ?? null;
}
async function runtimeSet(key: string, value: string): Promise<void> {
  await env.DB.prepare("INSERT INTO nt_ai_runtime(key,value,updated_at) VALUES(?,?,datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at").bind(key, value).run();
}
async function slotCooling(slot: Slot, now = Date.now()): Promise<boolean> {
  const until = Number(await runtimeGet(cooldownKey(slot.id)).catch(() => null));
  return Number.isFinite(until) && until > now;
}

/** True when a request of this kind has no provider left to try right now
 * (none configured, or all parked after a 429). The cron then waits instead
 * of spending job attempts. */
export async function aiCoolingDown(keys: AiKeys, vision: boolean, now = Date.now()): Promise<boolean> {
  const slots = buildSlots(keys, vision, Boolean(env.AI));
  for (const slot of slots) if (!(await slotCooling(slot, now))) return false;
  return true;
}

/** At least one provider that can judge photos is configured. */
export function hasVisionProvider(keys: AiKeys): boolean {
  return buildSlots(keys, true, Boolean(env.AI)).length > 0;
}

async function callGemini(slot: Extract<Slot, { kind: 'gemini' }>, req: AiRequest, fetcher: Fetcher): Promise<unknown> {
  const parts: unknown[] = [];
  for (const img of photosOf(req)) parts.push({ inlineData: { mimeType: img.mime, data: img.base64 } });
  parts.push({ text: req.prompt });
  const r = await fetcher(`https://generativelanguage.googleapis.com/v1beta/models/${slot.model}:generateContent`, {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(req.timeoutMs ?? CALL_TIMEOUT_MS),
    headers: { 'content-type': 'application/json', 'x-goog-api-key': slot.key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: req.system }] },
      contents: [{ role: 'user', parts }],
      generationConfig: { temperature: 0.2, responseMimeType: 'application/json', responseSchema: req.schema },
    }),
  });
  if (r.status === 429) {
    const e = new AiUnavailable('quota');
    e.retryAfterS = retryDelaySeconds(await r.json().catch(() => null));
    throw e;
  }
  if (!r.ok) throw new AiUnavailable('http_' + r.status);
  const body = (await r.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
  return parseJsonText(body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '');
}

async function callGroq(slot: Extract<Slot, { kind: 'groq' }>, req: AiRequest, fetcher: Fetcher): Promise<unknown> {
  const photos = photosOf(req);
  const user: unknown = photos.length
    ? [{ type: 'text', text: req.prompt }, ...photos.map((img) => ({ type: 'image_url', image_url: { url: `data:${img.mime};base64,${img.base64}` } }))]
    : req.prompt;
  const r = await fetcher('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(req.timeoutMs ?? CALL_TIMEOUT_MS),
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + slot.key },
    body: JSON.stringify({
      model: slot.model,
      temperature: 0.2,
      response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: req.system + '\n\n' + schemaInstruction(req.schema) }, { role: 'user', content: user }],
    }),
  });
  if (r.status === 429) throw new AiUnavailable('quota');
  if (!r.ok) throw new AiUnavailable('http_' + r.status);
  const body = (await r.json()) as { choices?: Array<{ message?: { content?: string } }> };
  return parseJsonText(body.choices?.[0]?.message?.content ?? '');
}

async function callWorkersAi(slot: Extract<Slot, { kind: 'workers-ai' }>, req: AiRequest): Promise<unknown> {
  const ai = env.AI as unknown as { run(model: string, input: unknown): Promise<{ response?: unknown; choices?: Array<{ message?: { content?: string } }> }> } | undefined;
  if (!ai) throw new AiUnavailable('not_bound');
  const photos = photosOf(req);
  const user: unknown = photos.length
    ? [{ type: 'text', text: req.prompt }, ...photos.map((img) => ({ type: 'image_url', image_url: { url: `data:${img.mime};base64,${img.base64}` } }))]
    : req.prompt;
  // Gemma may ignore response_format, so it also gets the schema in words, and no "thinking" text.
  const gemma = slot.model.includes('gemma');
  const run = ai.run(slot.model, {
    messages: [{ role: 'system', content: gemma ? req.system + '\n\n' + schemaInstruction(req.schema) : req.system }, { role: 'user', content: user }],
    response_format: { type: 'json_schema', json_schema: req.schema },
    ...(gemma ? { chat_template_kwargs: { enable_thinking: false } } : {}),
    temperature: 0.2,
    max_tokens: 4000,
  }).catch((err: unknown) => {
    // 3036 = today's free Neurons are used up.
    if (/3036|daily free allocation/i.test(String(err))) throw new AiUnavailable('quota');
    throw err;
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new AiUnavailable('timeout')), req.timeoutMs ?? 60_000); });
  const out = await Promise.race([run, late]).finally(() => clearTimeout(timer));
  // Older models answer in "response", newer ones in the OpenAI "choices" shape.
  return parseJsonText(out.response ?? out.choices?.[0]?.message?.content ?? '');
}

/** Try each free provider in turn. Throws AiUnavailable('ai_all_failed') (or
 * 'ai_all_cooldown') when none gave a usable answer; the log lists each try. */
export async function generateJson(req: AiRequest, keys: AiKeys, fetcher: Fetcher = fetch): Promise<AiResult> {
  const vision = photosOf(req).length > 0;
  const slots = buildSlots(keys, vision, Boolean(env.AI));
  if (!slots.length) throw new AiUnavailable(vision ? 'ai_no_vision_provider' : 'ai_not_configured');
  const tried: string[] = [];
  const until = req.totalMs ? Date.now() + req.totalMs : Infinity;
  for (const slot of slots) {
    if (await slotCooling(slot)) { tried.push(slot.id + '=cooldown'); continue; }
    const left = until - Date.now();
    if (left < 8000) { tried.push(slot.id + '=timeout'); continue; }
    const call = Number.isFinite(left) ? { ...req, timeoutMs: Math.min(req.timeoutMs ?? CALL_TIMEOUT_MS, left) } : req;
    try {
      const data = slot.kind === 'gemini' ? await callGemini(slot, call, fetcher)
        : slot.kind === 'groq' ? await callGroq(slot, call, fetcher)
        : await callWorkersAi(slot, call);
      if (req.accept && !req.accept(data)) { tried.push(slot.id + '=bad_shape'); continue; }
      return { provider: slot.id, data };
    } catch (err) {
      const code = err instanceof AiUnavailable ? err.code : err instanceof Error && err.name === 'TimeoutError' ? 'timeout' : err instanceof SyntaxError ? 'bad_json' : 'error';
      // A per-minute limit says how long to wait; park the slot that long (at
      // least a minute), not the full hour kept for an exhausted daily quota.
      if (code === 'quota') {
        const wait = err instanceof AiUnavailable && err.retryAfterS != null && err.retryAfterS < 600 ? Math.max(60, err.retryAfterS) * 1000 : COOLDOWN_MS;
        await runtimeSet(cooldownKey(slot.id), String(Date.now() + wait)).catch(() => {});
      }
      tried.push(slot.id + '=' + code);
    }
  }
  console.error(JSON.stringify({ event: 'nt_ai_all_failed', tried }));
  const out = new AiUnavailable(tried.every((t) => t.endsWith('=cooldown') || t.endsWith('=quota')) ? 'ai_all_cooldown' : 'ai_all_failed');
  out.tried = tried;
  throw out;
}
