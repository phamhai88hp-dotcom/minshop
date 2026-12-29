import { describe, expect, it } from 'vitest';
import { buildSlots, GEMINI_LITE_MODEL, GROQ_TEXT_MODEL, GROQ_VISION_MODEL, parseJsonText, WORKERS_AI_TEXT_MODELS, WORKERS_AI_VISION_MODELS } from './nt-ai-chain';

describe('free AI chain', () => {
  it('tries both Gemini models on each key, then Groq, then Workers AI for text', () => {
    const ids = buildSlots({ geminiKey: 'k1', geminiKey2: 'k2', groqKey: 'gsk_x' }, false, true).map((s) => s.id);
    expect(ids).toEqual([
      'gemini1:gemini-flash-latest', 'gemini1:' + GEMINI_LITE_MODEL,
      'gemini2:gemini-flash-latest', 'gemini2:' + GEMINI_LITE_MODEL,
      'groq:' + GROQ_TEXT_MODEL,
      ...WORKERS_AI_TEXT_MODELS.map((m) => 'workers-ai:' + m),
    ]);
  });
  it('never sends a photo to a text-only provider', () => {
    const slots = buildSlots({ geminiKey: 'k1', groqKey: 'gsk_x' }, true, true);
    expect(slots.map((s) => s.model)).not.toContain(GROQ_TEXT_MODEL);
    expect(slots.slice(-2).map((s) => s.id)).toEqual(['groq:' + GROQ_VISION_MODEL, 'workers-ai:' + WORKERS_AI_VISION_MODELS[0]]);
  });
  it('works without any key (Workers AI only) and skips a duplicated key', () => {
    expect(buildSlots({}, false, true).every((s) => s.kind === 'workers-ai')).toBe(true);
    expect(buildSlots({}, true, false)).toEqual([]);
    expect(buildSlots({ geminiKey: 'same', geminiKey2: 'same' }, false, false)).toHaveLength(2);
  });
  it('ignores a malformed model name and does not repeat the lite model', () => {
    expect(buildSlots({ geminiKey: 'k', geminiModel: 'bad model!' }, false, false)[0].id).toBe('gemini1:gemini-flash-latest');
    expect(buildSlots({ geminiKey: 'k', geminiModel: GEMINI_LITE_MODEL }, false, false)).toHaveLength(1);
  });
  it('strips code fences around JSON', () => {
    expect(parseJsonText('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseJsonText({ a: 2 })).toEqual({ a: 2 });
  });
});

describe('failure details for the owner', () => {
  it('reads Gemini RetryInfo for a per-minute limit', async () => {
    const { retryDelaySeconds } = await import('./nt-ai-chain');
    expect(retryDelaySeconds({ error: { details: [{ '@type': 'x' }, { retryDelay: '37.2s' }] } })).toBe(38);
    expect(retryDelaySeconds({ error: { message: 'quota' } })).toBeNull();
    expect(retryDelaySeconds(null)).toBeNull();
  });
  it('names each provider and why it failed, in Vietnamese, without keys', async () => {
    const { describeTried } = await import('./nt-ai-chain');
    expect(describeTried(['gemini1:gemini-flash-latest=quota', 'gemini1:gemini-flash-lite-latest=timeout', 'gemini2:gemini-flash-latest=http_400', 'groq:x=bad_shape']))
      .toBe('Gemini: hết lượt; Gemini bản nhẹ: quá thời gian chờ; Gemini key 2: từ chối yêu cầu (mã 400); Groq: trả kết quả không đọc được');
  });
});
