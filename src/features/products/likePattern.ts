// No imports: also loaded by Node in test/integration (navigation/admin.ts).
/**
 * `%term%` for a LIKE, cut so the whole pattern stays within D1's 50-byte LIKE
 * limit (a longer one fails with "LIKE or GLOB pattern too complex" → HTTP 500;
 * Vietnamese letters are 2–3 bytes each). Cuts on whole characters.
 */
export const D1_LIKE_MAX_BYTES = 50;
export function containsPattern(term: string, escape = true): string {
  const enc = new TextEncoder();
  let out = '';
  for (const ch of term) {
    const next = out + (escape ? ch.replace(/[\\%_]/g, (c) => `\\${c}`) : ch);
    if (enc.encode(next).length + 2 > D1_LIKE_MAX_BYTES) break;
    out = next;
  }
  return `%${out}%`;
}

