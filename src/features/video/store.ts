// D1/R2 side of product videos. The builder itself lives in scripts/video
// (GitHub Actions); this file only queues jobs, serves the private result to
// signed-in Admin users and records Hải's decision.
import { env } from 'cloudflare:workers';
import {
  AUDIO_MAX_BYTES, AUDIO_MIME, audioKind, cleanScript, draftScript, MAX_OPEN_JOBS, pickSources,
  VideoError, VOICES, type VideoState,
} from './jobs';

export interface VideoProduct { id: number; public_id: string; sku: string; name: string; images: string[]; clips: string[] }
export interface VideoJobRow {
  id: number; public_id: string; product_id: number; state: VideoState; script: string; voice: string; captions: number;
  sources: string; voice_key: string | null; music_key: string | null; video_key: string | null; poster_key: string | null;
  bytes: number | null; duration_ms: number | null; qc: string | null; message: string | null; attempts: number;
  created_by: string | null; decided_by: string | null; created_at: string; updated_at: string; finished_at: string | null;
  sku?: string; name?: string; product_public?: string;
}

const randomId = () => {
  const b = crypto.getRandomValues(new Uint8Array(12));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

export async function videoProducts(): Promise<Array<{ public_id: string; sku: string; name: string; images: number; clips: number }>> {
  const { results } = await env.DB.prepare(`SELECT p.public_id, s.sku, p.name,
    (SELECT COUNT(*) FROM product_images pi WHERE pi.product_id=p.id) images,
    (SELECT COUNT(*) FROM product_videos pv WHERE pv.product_id=p.id) clips
    FROM nt_skus s JOIN products p ON p.public_id=s.product_id
    WHERE s.kind='product' AND s.sku NOT LIKE 'QA-E2E-%' ORDER BY s.sku LIMIT 500`).all<{ public_id: string; sku: string; name: string; images: number; clips: number }>();
  return results ?? [];
}

export async function videoProduct(publicId: string): Promise<VideoProduct | null> {
  if (!/^[A-Za-z0-9_-]{4,100}$/.test(publicId)) return null;
  const p = await env.DB.prepare(`SELECT p.id, p.public_id, p.name, s.sku FROM products p
    JOIN nt_skus s ON s.product_id=p.public_id AND s.kind='product' WHERE p.public_id=?`).bind(publicId)
    .first<{ id: number; public_id: string; name: string; sku: string }>();
  if (!p) return null;
  const imgs = await env.DB.prepare('SELECT image_key FROM product_images WHERE product_id=? ORDER BY position, id').bind(p.id).all<{ image_key: string }>();
  const clips = await env.DB.prepare('SELECT video_key FROM product_videos WHERE product_id=? ORDER BY id').bind(p.id).all<{ video_key: string }>();
  return { ...p, images: (imgs.results ?? []).map((r) => r.image_key), clips: (clips.results ?? []).map((r) => r.video_key) };
}

export async function scriptDraftFor(product: VideoProduct): Promise<{ script: string; verified: boolean }> {
  const f = await env.DB.prepare(`SELECT p.description, f.glaze, f.technique, f.height_mm, f.mouth_mm, f.body_mm, f.verified
    FROM products p LEFT JOIN nt_profiles f ON f.product_id=p.public_id WHERE p.id=?`).bind(product.id)
    .first<{ description: string | null; glaze: string | null; technique: string | null; height_mm: number | null; mouth_mm: number | null; body_mm: number | null; verified: number | null }>();
  return { script: draftScript({ name: product.name, ...(f ?? {}) }), verified: f?.verified === 1 };
}

async function putAudio(file: File | null, pub: string, kind: 'voice' | 'music'): Promise<string | null> {
  if (!file || !file.size) return null;
  if (file.size > AUDIO_MAX_BYTES) throw new VideoError(413, `File ${kind === 'voice' ? 'lời đọc' : 'nhạc'} quá lớn (tối đa 8 MB).`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const ext = audioKind(file.name, bytes.subarray(0, 16));
  if (!ext) throw new VideoError(415, `File ${kind === 'voice' ? 'lời đọc' : 'nhạc'} phải là MP3, M4A, WAV, AAC hoặc OGG.`);
  const sha = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 12);
  const key = `video-input/${pub}/${kind}-${sha}.${ext}`;
  await env.FILES.put(key, bytes, { httpMetadata: { contentType: AUDIO_MIME[ext] } });
  return key;
}

export async function createJob(form: FormData, by: string): Promise<string> {
  const product = await videoProduct(String(form.get('product') ?? ''));
  if (!product) throw new VideoError(404, 'Không tìm thấy sản phẩm.');
  const script = cleanScript(form.get('script'));
  const voice = String(form.get('voice') ?? VOICES[0].key);
  if (!VOICES.some((v) => v.key === voice)) throw new VideoError(400, 'Giọng đọc không hợp lệ.');
  const sources = pickSources(form.getAll('source').map(String), product.images, product.clips);
  const open = await env.DB.prepare("SELECT COUNT(*) n FROM nt_video_jobs WHERE state IN ('queued','running')").first<{ n: number }>();
  if ((open?.n ?? 0) >= MAX_OPEN_JOBS) throw new VideoError(429, `Đang có ${open?.n} video chờ dựng. Đợi xong bớt rồi tạo tiếp.`);
  const pub = randomId();
  const voiceFile = form.get('voice_file');
  const musicFile = form.get('music_file');
  const voiceKey = await putAudio(voiceFile instanceof File ? voiceFile : null, pub, 'voice');
  const musicKey = await putAudio(musicFile instanceof File ? musicFile : null, pub, 'music');
  // Own recording: its timing is unknown, so no captions (they would drift).
  const captions = voiceKey ? 0 : form.get('captions') ? 1 : 0;
  await env.DB.prepare(`INSERT INTO nt_video_jobs(public_id,product_id,script,voice,captions,sources,voice_key,music_key,created_by)
    VALUES(?,?,?,?,?,?,?,?,?)`).bind(pub, product.id, script, voice, captions, JSON.stringify(sources), voiceKey, musicKey, by || null).run();
  return pub;
}

export async function listJobs(limit = 30): Promise<VideoJobRow[]> {
  const { results } = await env.DB.prepare(`SELECT j.*, s.sku, p.name, p.public_id product_public FROM nt_video_jobs j JOIN products p ON p.id=j.product_id
    LEFT JOIN nt_skus s ON s.product_id=p.public_id AND s.kind='product' ORDER BY j.id DESC LIMIT ?`).bind(limit).all<VideoJobRow>();
  return results ?? [];
}

export async function getJob(pub: string): Promise<VideoJobRow | null> {
  if (!/^[A-Za-z0-9_-]{8,40}$/.test(pub)) return null;
  return env.DB.prepare(`SELECT j.*, s.sku, p.name, p.public_id product_public FROM nt_video_jobs j JOIN products p ON p.id=j.product_id
    LEFT JOIN nt_skus s ON s.product_id=p.public_id AND s.kind='product' WHERE j.public_id=?`).bind(pub).first<VideoJobRow>();
}

/** Only a video that passed every check can be approved. */
export async function decide(pub: string, action: 'approve' | 'discard' | 'retry', by: string): Promise<VideoState> {
  const job = await getJob(pub);
  if (!job) throw new VideoError(404, 'Không tìm thấy video.');
  const rule: Record<typeof action, { from: VideoState[]; to: VideoState }> = {
    approve: { from: ['review'], to: 'approved' },
    discard: { from: ['review', 'qc_failed', 'error'], to: 'discarded' },
    retry: { from: ['qc_failed', 'error', 'discarded'], to: 'queued' },
  };
  const r = rule[action];
  if (!r.from.includes(job.state)) {
    throw new VideoError(409, action === 'approve' ? 'Video này chưa qua cổng kiểm tra nên không duyệt được.' : 'Trạng thái video đã thay đổi. Tải lại trang.');
  }
  const placeholders = r.from.map(() => '?').join(',');
  const res = action === 'retry'
    ? await env.DB.prepare(`UPDATE nt_video_jobs SET state='queued', message=NULL, qc=NULL, video_key=NULL, poster_key=NULL, bytes=NULL, duration_ms=NULL,
        claimed_at=NULL, finished_at=NULL, updated_at=datetime('now') WHERE public_id=? AND state IN (${placeholders})`).bind(pub, ...r.from).run()
    : await env.DB.prepare(`UPDATE nt_video_jobs SET state=?, decided_by=?, decided_at=datetime('now'), updated_at=datetime('now')
        WHERE public_id=? AND state IN (${placeholders})`).bind(r.to, by || null, pub, ...r.from).run();
  if (!res.meta.changes) throw new VideoError(409, 'Trạng thái video đã thay đổi. Tải lại trang.');
  // The rendered file is no longer needed once dropped or rebuilt (FILES is private storage, keep it lean).
  if ((action === 'discard' || action === 'retry') && (job.video_key || job.poster_key)) {
    await env.FILES.delete([job.video_key, job.poster_key].filter((k): k is string => Boolean(k))).catch(() => {});
  }
  return r.to;
}
