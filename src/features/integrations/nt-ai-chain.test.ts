import { describe, expect, it } from 'vitest';
import { buildSlots, GEMINI_LITE_MODEL, GROQ_TEXT_MODEL, GROQ_VISION_MODEL, parseJsonText, WORKERS_AI_TEXT_MODELS } from './nt-ai-chain';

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
    expect(slots.some((s) => s.kind === 'workers-ai')).toBe(false);
    expect(slots.at(-1)?.id).toBe('groq:' + GROQ_VISION_MODEL);
  });
  it('works without any key (Workers AI only) and skips a duplicated key', () => {
    expect(buildSlots({}, false, true).every((s) => s.kind === 'workers-ai')).toBe(true);
    expect(buildSlots({}, true, true)).toEqual([]);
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
