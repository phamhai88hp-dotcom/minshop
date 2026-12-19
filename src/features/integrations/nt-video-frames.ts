// Still frames from product videos already in Drive, driven by the 5-minute
// cron in worker.ts.
//
// Frames used to be taken only in the browser at upload time, so a video whose
// frames failed there (iPhone Safari before PR 13) never gave the product a
// photo. Here the Worker downloads the verified video from Drive once, asks
// the Media Transformations binding for a few stills, turns each into a WebP
// with the Images binding, runs the same technical + Gemini checks as photos,
// and puts at most two passing frames on the web (owner's no-click rule).
// A product that already has photos (on the web or in the photo pipeline) is
// left alone. Progress per video is kept in D1 nt_ai_runtime.
import { env } from 'cloudflare:workers';
import { readImageDimensions } from '../media/dimensions';
import { createMediaRecord, getMediaByKey, attachMediaToProduct } from '../media/db';
import { syncPrimaryImage } from '../products/db';
import { purgeCacheTags } from '../cache/purge';
import { CACHE_TAG } from '../cache/tags';
import { coreEnvironment } from './nt-media';
import { db, digest, downloadVideo, MAX_WEB, verifiedVideos, videoProduct } from './nt-media-core.mjs';
import { aiCoolingDown, AiUnavailable, generateJson, hasVisionProvider } from './nt-ai-provider';
import {
  assessTechnical, parseVideoMarker, parseVision, pickFrames, videoNeedsWork,
  VIDEO_FRAME_TIMES, VIDEO_MAX_BYTES, VISION_SCHEMA, visionPrompt, VISION_SYSTEM,
  type FrameCandidate, type VideoMarker,
} from './nt-processor-core';

interface Chain { response(): Promise<Response> | Response }
interface MediaBinding {
  input(stream: ReadableStream): {
    transform(o: { width?: number; height?: number; fit?: string }): { output(o: { mode: 'frame'; time: string; format: 'jpg' | 'png' }): Chain | Promise<Chain> };
  };
}
interface ImagesFull {
  input(stream: ReadableStream): {
    transform(opts: { width?: number; height?: number; fit?: string }): {
      output(opts: { format: string; quality?: number }): Promise<{ response(): Response }>;
    };
  };
}

async function toFormat(images: ImagesFull, bytes: Uint8Array<ArrayBuffer>, edge: number, format: string, quality: number): Promise<Uint8Array<ArrayBuffer>> {
  const out = await images.input(new Blob([bytes]).stream()).transform({ width: edge, height: edge, fit: 'scale-down' }).output({ format, quality });
  return new Uint8Array(await out.response().arrayBuffer());
}

function base64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const markerKey = (assetId: string) => 'video_frames:' + assetId;
async function readMarker(assetId: string): Promise<VideoMarker | null> {
  const row = await env.DB.prepare('SELECT value FROM nt_ai_runtime WHERE key=?').bind(markerKey(assetId)).first<{ value: string }>();
  return parseVideoMarker(row?.value);
}
async function writeMarker(assetId: string, m: VideoMarker): Promise<void> {
  await env.DB.prepare("INSERT INTO nt_ai_runtime(key,value,updated_at) VALUES(?,?,datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at")
    .bind(markerKey(assetId), JSON.stringify(m)).run();
}

export type VideoOutcome = 'not_configured' | 'cooldown' | 'idle' | 'published' | 'skipped' | 'failed';

export async function processNextVideo(now = Date.now()): Promise<VideoOutcome> {
  const media = (env as unknown as { MEDIA?: MediaBinding }).MEDIA;
  const images = env.IMAGES as unknown as ImagesFull | undefined;
  if (!media || !images) return 'not_configured';
  const e = await coreEnvironment();
  if (!e.projectRef || !e.supabaseKey || !e.googleRefreshToken || !e.googleFolderId || !hasVisionProvider(e)) return 'not_configured';
  if (await aiCoolingDown(e, true)) return 'cooldown';

  // Oldest verified video that still needs work. Give a fresh upload 10
  // minutes so the photo pipeline (and browser-made frames) go first.
  let video: Awaited<ReturnType<typeof verifiedVideos>>[number] | undefined;
  let marker: VideoMarker | null = null;
  for (const v of await verifiedVideos(e, 50)) {
    if (now - Date.parse(v.created_at) < 10 * 60_000) continue;
    const m = await readMarker(v.id);
    if (videoNeedsWork(m, now)) { video = v; marker = m; break; }
  }
  if (!video) return 'idle';
  let attempts = (marker?.attempts ?? 0) + 1;
  await writeMarker(video.id, { state: 'running', attempts, at: now });
  const finish = async (state: 'done' | 'failed', code: string, published?: string[]) => {
    await writeMarker(video!.id, { state, attempts, at: Date.now(), code, ...(published ? { published } : {}) });
    console.log(JSON.stringify({ event: 'nt_video_frames', asset: video!.id, state, code, published: published?.length ?? 0 }));
    return state === 'done' ? (published?.length ? 'published' as const : 'skipped' as const) : 'failed' as const;
  };

  try {
    if (!(Number(video.bytes) > 0) || Number(video.bytes) > VIDEO_MAX_BYTES) return finish('done', 'video_too_large');
    const link = await videoProduct(e, video.product_id);
    if (!link?.catalog_ref) return finish('done', 'catalog_identity_missing');
    const product = await env.DB.prepare('SELECT p.id,p.public_id,p.name,f.glaze,f.technique FROM nt_skus s JOIN products p ON p.public_id=s.product_id LEFT JOIN nt_profiles f ON f.product_id=p.public_id WHERE s.item_id=? AND s.sku=?')
      .bind(link.catalog_ref, link.sku).first<{ id: number; public_id: string; name: string; glaze: string | null; technique: string | null }>();
    if (!product) return finish('done', 'product_missing');
    // Photos already on the web, or photos/browser frames in the pipeline: those win.
    const hasWebImage = await env.DB.prepare('SELECT 1 FROM product_images WHERE product_id=? LIMIT 1').bind(product.id).first();
    if (hasWebImage) return finish('done', 'product_has_images');
    const photos = await db(e, 'nt_assets', '?product_id=eq.' + video.product_id + '&mime_type=like.image%2F*&state=neq.failed&select=id&limit=1') as unknown[];
    if (photos.length) return finish('done', 'photos_in_pipeline');

    const res = await downloadVideo(e, video.id);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (!bytes.length || bytes.length > VIDEO_MAX_BYTES) return finish('done', 'video_too_large');

    type Frame = FrameCandidate & { web: Uint8Array<ArrayBuffer>; width: number; height: number };
    const frames: Frame[] = [];
    const errors: string[] = [];
    for (const time of VIDEO_FRAME_TIMES) {
      if (frames.filter((f) => f.technicalPass && f.visionPass).length >= 2) break;
      let still: Uint8Array<ArrayBuffer>;
      try {
        // The input of a Media chain can't be reused, so each frame reads a fresh stream.
        const chain = await media.input(new Blob([bytes]).stream()).transform({ width: 1600, height: 1600, fit: 'scale-down' }).output({ mode: 'frame', time, format: 'jpg' });
        const r = await chain.response();
        if (!r.ok) { errors.push(time + ':' + r.status); continue; }
        still = new Uint8Array(await r.arrayBuffer());
        if (still.length < 1000) { errors.push(time + ':empty'); continue; }
      } catch (err) {
        errors.push(time + ':' + (err instanceof Error ? err.message.slice(0, 60) : 'error'));
        continue;
      }
      let web = await toFormat(images, still, 1600, 'image/webp', 82);
      if (web.length > MAX_WEB) web = await toFormat(images, web, 1400, 'image/webp', 70);
      const dims = readImageDimensions(web);
      const technical = assessTechnical(dims, web.length, MAX_WEB);
      if (!technical.pass || !dims) { frames.push({ time, bytes: web.length, technicalPass: false, visionPass: false, web, width: 0, height: 0 }); continue; }
      const thumb = await toFormat(images, web, 512, 'image/jpeg', 75);
      let visionPass = false;
      try {
        const out = await generateJson(
          { system: VISION_SYSTEM, prompt: visionPrompt(link.sku, product), schema: VISION_SCHEMA as unknown as Record<string, unknown>, image: { mime: 'image/jpeg', base64: base64(thumb) } },
          e,
        );
        visionPass = parseVision(out.data, out.provider)?.pass === true;
      } catch (err) {
        // Every free AI busy or out of quota: not this video's fault, so the
        // try is handed back and the video waits for the next round.
        if (err instanceof AiUnavailable) { attempts -= 1; return finish('failed', 'vision_' + err.code); }
        errors.push(time + ':vision');
      }
      frames.push({ time, bytes: web.length, technicalPass: true, visionPass, web, width: dims.width, height: dims.height });
    }
    if (!frames.length) {
      console.error(JSON.stringify({ event: 'nt_video_frames_decode', asset: video.id, mime: video.mime_type, errors }));
      return finish('failed', 'video_decode_failed');
    }
    const chosen = pickFrames(frames);
    if (!chosen.length) return finish('done', 'no_frame_passed_checks');

    const published: string[] = [];
    for (const [i, f] of chosen.entries()) {
      const sha = await digest(f.web);
      const key = 'media/nt-v-' + video.id.slice(0, 8) + '-' + (i + 1) + '-' + sha.slice(0, 12) + '.webp';
      await env.BUCKET.put(key, f.web, { httpMetadata: { contentType: 'image/webp' } });
      let rec = await getMediaByKey(env.DB, key);
      if (!rec) rec = await createMediaRecord(env.DB, { image_key: key, original_name: link.sku + '-video-' + (i + 1) + '.webp', mime_type: 'image/webp', size_bytes: f.web.length, width: f.width, height: f.height });
      await attachMediaToProduct(env.DB, product.id, rec.id);
      published.push(key);
    }
    await syncPrimaryImage(env.DB, product.id);
    await purgeCacheTags([CACHE_TAG.catalog, CACHE_TAG.product(product.public_id)]);
    return finish('done', 'published', published);
  } catch (err) {
    console.error(JSON.stringify({ event: 'nt_video_frames_failed', asset: video.id, message: err instanceof Error ? err.message : String(err) }));
    return finish('failed', 'processor_error');
  }
}
