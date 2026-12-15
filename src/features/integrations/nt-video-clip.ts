// Short product clips from the owner's original video in Drive (Hải 2026-12-14):
// MP4, ≤720 px wide, muted, first 10 s. Shown on the product page like a moving
// photo (much lighter than a GIF) and saved beside the original in Drive as
// <SKU>-<ten>-video-NN.mp4 for Facebook/TikTok.
//
// One video per cron run. Progress per video in D1 nt_ai_runtime video_clip:<asset>.
import { env } from 'cloudflare:workers';
import { purgeCacheTags } from '../cache/purge';
import { CACHE_TAG } from '../cache/tags';
import { coreEnvironment } from './nt-media';
import { digest, downloadVideo, libraryContext, saveLibraryCopy, verifiedVideos, videoProduct } from './nt-media-core.mjs';
import { VIDEO_MAX_BYTES } from './nt-processor-core';

interface MediaVideo {
  input(stream: ReadableStream): {
    transform(o: { width?: number; height?: number; fit?: string }): {
      output(o: { mode: 'video'; time: string; duration: string; audio: boolean }): { response(): Promise<Response> | Response } | Promise<{ response(): Promise<Response> | Response }>;
    };
  };
}

export const CLIP = { width: 720, height: 1280, duration: '10s', maxBytes: 15 * 1024 * 1024 } as const;
const markerKey = (id: string) => 'video_clip:' + id;

export function clipDue(value: string | null | undefined, now: number): boolean {
  if (!value) return true;
  try {
    const m = JSON.parse(value) as { state?: string; attempts?: number; at?: number };
    return m.state === 'failed' && (m.attempts ?? 0) < 3 && now - (m.at ?? 0) > 3_600_000;
  } catch { return false; }
}

/** Returns true when it did Drive/Media work this run (callers then go easy on requests). */
export async function processNextClip(now = Date.now()): Promise<boolean> {
  const media = (env as unknown as { MEDIA?: MediaVideo }).MEDIA;
  if (!media) return false;
  const e = await coreEnvironment();
  if (!e.projectRef || !e.supabaseKey || !e.googleRefreshToken || !e.googleFolderId) return false;

  let video: Awaited<ReturnType<typeof verifiedVideos>>[number] | undefined;
  let attempts = 0;
  for (const v of await verifiedVideos(e, 50)) {
    if (now - Date.parse(v.created_at) < 10 * 60_000) continue;
    const row = await env.DB.prepare('SELECT value FROM nt_ai_runtime WHERE key=?').bind(markerKey(v.id)).first<{ value: string }>();
    if (clipDue(row?.value, now)) {
      video = v;
      try { attempts = (JSON.parse(row?.value ?? '{}') as { attempts?: number }).attempts ?? 0; } catch { attempts = 0; }
      break;
    }
  }
  if (!video) return false;
  const v = video;
  const mark = (state: 'done' | 'failed', code: string, extra: Record<string, unknown> = {}) =>
    env.DB.prepare("INSERT INTO nt_ai_runtime(key,value,updated_at) VALUES(?,?,datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at")
      .bind(markerKey(v.id), JSON.stringify({ state, code, attempts: attempts + (state === 'failed' ? 1 : 0), at: now, ...extra })).run();

  try {
    if (!(Number(v.bytes) > 0) || Number(v.bytes) > VIDEO_MAX_BYTES) { await mark('done', 'video_too_large'); return false; }
    const link = await videoProduct(e, v.product_id);
    if (!link?.catalog_ref) { await mark('done', 'catalog_identity_missing'); return false; }
    if (link.sku.startsWith('QA-E2E-')) { await mark('done', 'qa_skipped'); return false; }
    const product = await env.DB.prepare('SELECT p.id,p.public_id,p.name FROM nt_skus s JOIN products p ON p.public_id=s.product_id WHERE s.item_id=? AND s.sku=?')
      .bind(link.catalog_ref, link.sku).first<{ id: number; public_id: string; name: string }>();
    if (!product) { await mark('done', 'product_missing'); return false; }

    const res = await downloadVideo(e, v.id);
    const bytes = new Uint8Array(await res.arrayBuffer());
    const chain = await media.input(new Blob([bytes]).stream())
      .transform({ width: CLIP.width, height: CLIP.height, fit: 'contain' })
      .output({ mode: 'video', time: '0s', duration: CLIP.duration, audio: false });
    const out = await chain.response();
    if (!out.ok) { await mark('failed', 'media_' + out.status); return true; }
    const clip = new Uint8Array(await out.arrayBuffer());
    if (clip.length < 1000) { await mark('failed', 'clip_empty'); return true; }
    if (clip.length > CLIP.maxBytes) { await mark('done', 'clip_too_large', { bytes: clip.length }); return true; }

    const sha = await digest(clip);
    const key = 'media/nt-clip-' + v.id.slice(0, 8) + '-' + sha.slice(0, 12) + '.mp4';
    await env.BUCKET.put(key, clip, { httpMetadata: { contentType: 'video/mp4' } });
    await env.DB.prepare('INSERT OR IGNORE INTO product_videos(product_id,video_key,source_asset,bytes) VALUES(?,?,?,?)')
      .bind(product.id, key, v.id, clip.length).run();
    await purgeCacheTags([CACHE_TAG.product(product.public_id)]);

    const ctx = await libraryContext(e, link.sku, product.name);
    await saveLibraryCopy(e, ctx, { name: product.name, kind: 'video', source: key, bytes: clip, mime: 'video/mp4', ext: 'mp4' });
    await mark('done', 'published', { key, bytes: clip.length });
    console.log(JSON.stringify({ event: 'nt_video_clip', asset: v.id, bytes: clip.length }));
    return true;
  } catch (err) {
    await mark('failed', err instanceof Error ? err.message.slice(0, 60) : 'error');
    console.error(JSON.stringify({ event: 'nt_video_clip_failed', asset: v.id, message: err instanceof Error ? err.message : String(err) }));
    return true;
  }
}
