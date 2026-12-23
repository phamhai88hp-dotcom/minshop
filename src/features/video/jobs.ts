// Product videos (Hải 2026-12-23): Admin queues a job, scripts/video builds it on
// GitHub Actions from the product's own approved photos/clips + narration, the
// measurement gate decides whether Hải may approve it. Nothing is posted.
//
// Pure helpers only (no cloudflare:workers import), so they are unit-tested.

export const VIDEO_STATES = ['queued', 'running', 'review', 'qc_failed', 'error', 'approved', 'discarded'] as const;
export type VideoState = (typeof VIDEO_STATES)[number];

export const STATE_LABEL: Record<VideoState, string> = {
  queued: 'Đang chờ dựng',
  running: 'Đang dựng',
  review: 'Chờ anh duyệt',
  qc_failed: 'Không đạt kiểm tra',
  error: 'Lỗi máy dựng',
  approved: 'Đã duyệt',
  discarded: 'Đã bỏ',
};

export const VOICES = [
  { key: 'vi-VN-HoaiMyNeural', label: 'Giọng nữ (Hoài My)' },
  { key: 'vi-VN-NamMinhNeural', label: 'Giọng nam (Nam Minh)' },
] as const;

export const MAX_SOURCES = 10;
export const SCRIPT_MIN = 20;
export const SCRIPT_MAX = 700;
export const AUDIO_MAX_BYTES = 8 * 1024 * 1024;
/** Jobs waiting or building at once; more would only queue behind GitHub's one-at-a-time run. */
export const MAX_OPEN_JOBS = 5;

export interface VideoSource { kind: 'image' | 'clip'; key: string; label: string }

export interface ScriptFacts {
  name: string;
  glaze?: string | null;
  technique?: string | null;
  height_mm?: number | null;
  mouth_mm?: number | null;
  body_mm?: number | null;
  description?: string | null;
}

const cm = (mm: number) => {
  const v = Math.round(mm / 10 * 10) / 10;
  return (Number.isInteger(v) ? String(v) : String(v).replace('.', ',')) + ' cm';
};

function plain(md: string): string {
  return md
    .replace(/^#{1,6}\s.*$/gm, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#*_`>|~]+/g, ' ')
    .replace(/^\s*[-+]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,!?…;:])/g, '$1')
    .trim();
}

/** First whole sentences of `text` that fit in `limit` characters. */
function sentences(text: string, limit: number): string {
  const parts = text.match(/[^.!?…]+[.!?…]*/g) ?? [];
  let out = '';
  for (const p of parts) {
    const s = p.trim();
    if (!s) continue;
    if ((out + ' ' + s).trim().length > limit) break;
    out = (out + ' ' + s).trim();
  }
  return out;
}

/**
 * A first narration built only from what the shop already holds about the
 * product (name, measured profile, the description Hải approved). Nothing is
 * invented; Hải edits it before the video is made.
 */
export function draftScript(f: ScriptFacts): string {
  const out: string[] = [];
  out.push(`Đây là ${f.name.trim()}.`);
  const looks: string[] = [];
  if (f.glaze?.trim()) looks.push(`men ${f.glaze.trim().replace(/^men\s+/i, '')}`);
  if (f.technique?.trim()) looks.push(f.technique.trim().toLowerCase());
  if (looks.length) out.push(looks.join(', ').replace(/^./, (c) => c.toUpperCase()) + '.');
  const size: string[] = [];
  if (f.height_mm && f.height_mm > 0) size.push(`cao khoảng ${cm(f.height_mm)}`);
  if (f.mouth_mm && f.mouth_mm > 0) size.push(`miệng ${cm(f.mouth_mm)}`);
  if (f.body_mm && f.body_mm > 0) size.push(`thân ${cm(f.body_mm)}`);
  if (size.length) out.push(size.join(', ').replace(/^./, (c) => c.toUpperCase()) + '.');
  const desc = sentences(plain(f.description ?? ''), 320);
  if (desc) out.push(/[.!?…]$/.test(desc) ? desc : desc + '.');
  out.push('Gốm Nguyệt Thư.');
  return out.join(' ').slice(0, SCRIPT_MAX);
}

export function cleanScript(raw: unknown): string {
  const t = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (t.length < SCRIPT_MIN) throw new VideoError(400, `Lời đọc quá ngắn (cần ít nhất ${SCRIPT_MIN} ký tự).`);
  if (t.length > SCRIPT_MAX) throw new VideoError(400, `Lời đọc quá dài (tối đa ${SCRIPT_MAX} ký tự, khoảng 45 giây).`);
  return t;
}

export class VideoError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/**
 * The picked keys, in the order shown, restricted to what this product really
 * has (photos on the web + its short clips). Labels follow that order.
 */
export function pickSources(picked: string[], images: string[], clips: string[]): VideoSource[] {
  const allowed = new Map<string, 'image' | 'clip'>();
  for (const k of images) allowed.set(k, 'image');
  for (const k of clips) allowed.set(k, 'clip');
  const seen = new Set<string>();
  const out: VideoSource[] = [];
  let ni = 0, nc = 0;
  for (const key of picked) {
    const kind = allowed.get(key);
    if (!kind || seen.has(key)) continue;
    seen.add(key);
    out.push({ kind, key, label: kind === 'image' ? `Ảnh ${++ni}` : `Clip ${++nc}` });
  }
  if (!out.length) throw new VideoError(400, 'Chọn ít nhất 1 ảnh hoặc clip của sản phẩm.');
  if (out.length > MAX_SOURCES) throw new VideoError(400, `Chọn tối đa ${MAX_SOURCES} ảnh/clip cho một video.`);
  return out;
}

/** Audio upload: extension and the file's own first bytes must agree. */
export function audioKind(name: string, head: Uint8Array): 'mp3' | 'm4a' | 'wav' | 'aac' | 'ogg' | null {
  const ext = (/\.([a-z0-9]{2,4})$/i.exec(name)?.[1] ?? '').toLowerCase();
  const s = (a: number, b: number) => String.fromCharCode(...head.subarray(a, b));
  const id3 = s(0, 3) === 'ID3';
  const sync = head[0] === 0xff && (head[1] & 0xe0) === 0xe0;
  if (ext === 'mp3' && (id3 || (sync && (head[1] & 0x06) !== 0))) return 'mp3';
  if (ext === 'aac' && (id3 || (sync && (head[1] & 0x06) === 0))) return 'aac';
  if (ext === 'wav' && s(0, 4) === 'RIFF' && s(8, 12) === 'WAVE') return 'wav';
  if (ext === 'm4a' && s(4, 8) === 'ftyp') return 'm4a';
  if (ext === 'ogg' && s(0, 4) === 'OggS') return 'ogg';
  return null;
}

export const AUDIO_MIME: Record<string, string> = {
  mp3: 'audio/mpeg', aac: 'audio/aac', wav: 'audio/wav', m4a: 'audio/mp4', ogg: 'audio/ogg',
};

export interface QcCheck { key: string; ok: boolean; label: string; value: string; limit: string; fix: string }
export interface QcReport { passed: boolean; duration: number; checks: QcCheck[]; shots: Array<{ label: string; kind: string; seconds: number }>; dropped?: string[] }

export function parseQc(raw: string | null | undefined): QcReport | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as QcReport;
    if (!v || !Array.isArray(v.checks)) return null;
    return v;
  } catch { return null; }
}
