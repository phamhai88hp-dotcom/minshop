// Pure checks for the media processor (no bindings: unit-tested).
import { TECHNIQUE_LABELS } from './nt-content-core';

export interface TechnicalReport { pass: boolean; width: number | null; height: number | null; bytes: number; problems: string[] }

/** Web image must be decodable, within 1 MB, and big enough to show a product well. */
export function assessTechnical(dims: { width: number; height: number } | null, bytes: number, maxBytes: number): TechnicalReport {
  const problems: string[] = [];
  if (!dims) problems.push('Không đọc được kích thước ảnh');
  else {
    if (Math.min(dims.width, dims.height) < 600) problems.push('Ảnh nhỏ (cạnh ngắn dưới 600 px)');
    const ratio = Math.max(dims.width, dims.height) / Math.min(dims.width, dims.height);
    if (ratio > 2.5) problems.push('Ảnh quá dài/hẹp');
  }
  if (bytes > maxBytes) problems.push('Ảnh web vượt 1 MB');
  return { pass: problems.length === 0, width: dims?.width ?? null, height: dims?.height ?? null, bytes, problems };
}

export const VISION_SYSTEM = [
  'Bạn kiểm tra chất lượng ảnh sản phẩm cho cửa hàng gốm trang trí.',
  'Chỉ đánh giá những gì nhìn thấy. Nếu không chắc, trả false và ghi lý do.',
  'Trả lời bằng tiếng Việt, ngắn gọn.',
].join('\n');

export function visionPrompt(sku: string, facts: { name?: string | null; glaze?: string | null; technique?: string | null } | null): string {
  const lines = [`Mã sản phẩm: ${sku}`];
  if (facts?.name) lines.push(`Tên: ${facts.name}`);
  if (facts?.glaze) lines.push(`Men khai báo: ${facts.glaze}`);
  if (facts?.technique && TECHNIQUE_LABELS[facts.technique]) lines.push(`Kỹ thuật khai báo: ${TECHNIQUE_LABELS[facts.technique]}`);
  return [
    ...lines,
    '',
    'Kiểm tra ảnh và trả JSON:',
    '- is_product_photo: ảnh chụp một món gốm/đồ trang trí làm chủ thể chính',
    '- sharp: ảnh nét, không mờ rung',
    '- well_lit: đủ sáng, không cháy sáng hay quá tối',
    '- clean_background: nền gọn, không có vật lạ lấn át sản phẩm',
    '- matches_declared: màu men/kiểu dáng thấy được không mâu thuẫn với thông tin khai báo (không có thông tin thì true)',
    '- defects_visible: thấy rõ sứt mẻ, nứt, vết bẩn',
    '- notes: tối đa 2 câu nhận xét cho người duyệt',
  ].join('\n');
}

export const VISION_SCHEMA = {
  type: 'object',
  properties: {
    is_product_photo: { type: 'boolean' },
    sharp: { type: 'boolean' },
    well_lit: { type: 'boolean' },
    clean_background: { type: 'boolean' },
    matches_declared: { type: 'boolean' },
    defects_visible: { type: 'boolean' },
    notes: { type: 'string' },
  },
  required: ['is_product_photo', 'sharp', 'well_lit', 'clean_background', 'matches_declared', 'defects_visible', 'notes'],
} as const;

export interface VisionReport {
  pass: boolean; provider: string; is_product_photo: boolean; sharp: boolean; well_lit: boolean;
  clean_background: boolean; matches_declared: boolean; defects_visible: boolean; notes: string;
}

/** Strict: any missing/mistyped field means "no verdict", never a pass. */
export function parseVision(data: unknown, provider: string): VisionReport | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  const keys = ['is_product_photo', 'sharp', 'well_lit', 'clean_background', 'matches_declared', 'defects_visible'] as const;
  if (keys.some((k) => typeof d[k] !== 'boolean')) return null;
  const v = Object.fromEntries(keys.map((k) => [k, d[k] as boolean])) as Record<(typeof keys)[number], boolean>;
  const notes = typeof d.notes === 'string' ? d.notes.slice(0, 400) : '';
  // Background is advisory: a busy but otherwise good photo still passes.
  const pass = v.is_product_photo && v.sharp && v.well_lit && v.matches_declared && !v.defects_visible;
  return { pass, provider, ...v, notes };
}

// ---- Still frames from product videos (cron, Media Transformations) ----

/** Seconds into the video to try. Short phone clips are a few seconds long;
 * a time past the end fails for that frame only. */
export const VIDEO_FRAME_TIMES = ['1s', '2.5s', '4s', '6s', '0s'] as const;
export const VIDEO_MAX_BYTES = 100 * 1024 * 1024; // Media Transformations input limit
export const VIDEO_MAX_ATTEMPTS = 3;
export const VIDEO_PUBLISH_MAX = 2;

export interface VideoMarker { state: 'running' | 'done' | 'failed'; attempts: number; at: number; code?: string; published?: string[] }

export function parseVideoMarker(raw: string | null | undefined): VideoMarker | null {
  if (!raw) return null;
  try {
    const m = JSON.parse(raw) as VideoMarker;
    return m && typeof m === 'object' && typeof m.state === 'string' ? { ...m, attempts: Number(m.attempts) || 0, at: Number(m.at) || 0 } : null;
  } catch { return null; }
}

/** Should the cron (re)try this video now? Done = never; running = only once
 * the previous run is clearly dead; failed = until attempts are used up. */
export function videoNeedsWork(m: VideoMarker | null, now = Date.now()): boolean {
  if (!m) return true;
  if (m.state === 'done') return false;
  if (m.state === 'running') return now - m.at > 15 * 60_000 && m.attempts < VIDEO_MAX_ATTEMPTS;
  return m.attempts < VIDEO_MAX_ATTEMPTS && now - m.at > 10 * 60_000;
}

export interface FrameCandidate { time: string; bytes: number; technicalPass: boolean; visionPass: boolean }

/** Frames that passed both checks, best (largest file = most detail) first,
 * at most `max`. */
export function pickFrames<T extends FrameCandidate>(frames: T[], max = VIDEO_PUBLISH_MAX): T[] {
  return frames.filter((f) => f.technicalPass && f.visionPass).sort((a, b) => b.bytes - a.bytes).slice(0, max);
}
