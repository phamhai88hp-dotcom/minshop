// Free-tier AI for Nguyet Thu: Gemini API (free key from Google AI Studio) first,
// Cloudflare Workers AI (free daily Neurons) as the text-only fallback.
//
// Rules this module enforces for every caller:
//  - JSON in, JSON out, validated by the caller. Nothing here writes data.
//  - No customer data ever reaches a prompt: callers pass catalog facts only.
//  - A 429 from Gemini puts it on cooldown so the cron stops burning job
//    attempts while the free quota is exhausted.
import { env } from 'cloudflare:workers';

export const DEFAULT_GEMINI_MODEL = 'gemini-flash-latest';
export const WORKERS_AI_TEXT_MODEL = '@cf/google/gemma-4-26b-a4b-it';
const COOLDOWN_KEY = 'gemini_cooldown_until';
const COOLDOWN_MS = 60 * 60 * 1000;

export interface AiRequest {
  system: string;
  prompt: string;
  /** JSON schema (OpenAPI subset accepted by both providers). */
  schema: Record<string, unknown>;
  /** Optional small JPEG/WebP for vision tasks, base64 without a data: prefix. */
  image?: { mime: string; base64: string };
}
export interface AiResult { provider: string; data: unknown }
export interface AiKeys { geminiKey?: string; geminiModel?: string }
type Fetcher = typeof fetch;

export class AiUnavailable extends Error {
  constructor(readonly code: string) { super(code); }
}

async function runtimeGet(key: string): Promise<string | null> {
  const row = await env.DB.prepare('SELECT value FROM nt_ai_runtime WHERE key=?').bind(key).first<{ value: string }>();
  return row?.value ?? null;
}
async function runtimeSet(key: string, value: string): Promise<void> {
  await env.DB.prepare("INSERT INTO nt_ai_runtime(key,value,updated_at) VALUES(?,?,datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at").bind(key, value).run();
}

export async function geminiCoolingDown(now = Date.now()): Promise<boolean> {
  const until = Number(await runtimeGet(COOLDOWN_KEY).catch(() => null));
  return Number.isFinite(until) && until > now;
}

function parseJson(text: unknown): unknown {
  if (typeof text !== 'string') return text;
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim();
  return JSON.parse(trimmed);
}

export async function callGemini(req: AiRequest, keys: AiKeys, fetcher: Fetcher = fetch): Promise<AiResult> {
  if (!keys.geminiKey) throw new AiUnavailable('gemini_not_configured');
  if (await geminiCoolingDown()) throw new AiUnavailable('gemini_cooldown');
  const model = /^[a-z0-9.-]{3,60}$/.test(keys.geminiModel ?? '') ? keys.geminiModel! : DEFAULT_GEMINI_MODEL;
  const parts: unknown[] = [];
  if (req.image) parts.push({ inlineData: { mimeType: req.image.mime, data: req.image.base64 } });
  parts.push({ text: req.prompt });
  const r = await fetcher(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': keys.geminiKey },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: req.system }] },
      contents: [{ role: 'user', parts }],
      generationConfig: { temperature: 0.2, responseMimeType: 'application/json', responseSchema: req.schema },
    }),
  });
  if (r.status === 429) {
    await runtimeSet(COOLDOWN_KEY, String(Date.now() + COOLDOWN_MS)).catch(() => {});
    throw new AiUnavailable('gemini_quota');
  }
  if (!r.ok) throw new AiUnavailable('gemini_http_' + r.status);
  const body = (await r.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
  const text = body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
  try {
    return { provider: 'gemini:' + model, data: parseJson(text) };
  } catch {
    throw new AiUnavailable('gemini_bad_json');
  }
}

export async function callWorkersAi(req: AiRequest): Promise<AiResult> {
  // Text only: the fallback never judges photos, so a vision check without
  // Gemini stays "unavailable" instead of being guessed.
  if (req.image) throw new AiUnavailable('workers_ai_no_vision');
  const ai = env.AI as unknown as { run(model: string, input: unknown): Promise<{ response?: unknown }> } | undefined;
  if (!ai) throw new AiUnavailable('workers_ai_not_bound');
  try {
    const out = await ai.run(WORKERS_AI_TEXT_MODEL, {
      messages: [{ role: 'system', content: req.system }, { role: 'user', content: req.prompt }],
      response_format: { type: 'json_schema', json_schema: req.schema },
      temperature: 0.2,
      max_tokens: 1500,
    });
    return { provider: 'workers-ai:' + WORKERS_AI_TEXT_MODEL, data: parseJson(out.response) };
  } catch (err) {
    if (err instanceof AiUnavailable) throw err;
    throw new AiUnavailable('workers_ai_failed');
  }
}

/** Gemini first, Workers AI second (text only). Throws AiUnavailable when both fail. */
export async function generateJson(req: AiRequest, keys: AiKeys, fetcher: Fetcher = fetch): Promise<AiResult> {
  try {
    return await callGemini(req, keys, fetcher);
  } catch (err) {
    if (!(err instanceof AiUnavailable)) throw err;
    if (req.image) throw err;
    return callWorkersAi(req);
  }
}
