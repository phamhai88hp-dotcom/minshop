// Cloudflare-side media processor, driven by the 5-minute cron in worker.ts.
//
// For each verified original in Drive: stream it into the Images binding (no
// buffering, so the Worker's CPU budget is spent on I/O wait, not pixels), make
// a WebP of at most 1600 px / 1 MB, check it technically, ask Gemini whether
// it is a usable product photo, and hand the result to the same lease-guarded
// commit the external agent API uses. Nothing is published here: the admin
// still clicks "Duyệt và đưa lên web".
import { env } from 'cloudflare:workers';
import { readImageDimensions } from '../media/dimensions';
import { coreEnvironment, publishWebImage } from './nt-media';
import { claim, commitReviewBytes, digest, downloadOriginal, failJob, MAX_WEB } from './nt-media-core.mjs';
import { AiUnavailable, generateJson, geminiCoolingDown } from './nt-ai-provider';
import { assessTechnical, parseVision, VISION_SCHEMA, visionPrompt, VISION_SYSTEM, type TechnicalReport } from './nt-processor-core';

const MAX_INPUT = 70 * 1024 * 1024; // Images binding input ceiling
const RAW = /^image\/(x-adobe-dng|x-canon-cr2|x-canon-cr3|x-nikon-nef|x-sony-arw|x-fuji-raf|x-panasonic-rw2)$/;

interface ImagesFull {
  input(stream: ReadableStream): {
    transform(opts: { width?: number; height?: number; fit?: string }): {
      output(opts: { format: string; quality?: number }): Promise<{ response(): Response }>;
    };
  };
}

async function toWebp(images: ImagesFull, stream: ReadableStream, edge: number, quality: number): Promise<Uint8Array<ArrayBuffer>> {
  const out = await images.input(stream).transform({ width: edge, height: edge, fit: 'scale-down' }).output({ format: 'image/webp', quality });
  return new Uint8Array(await out.response().arrayBuffer());
}

function base64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export type ProcessOutcome = 'not_configured' | 'cooldown' | 'idle' | 'committed' | 'failed';

export async function processNextImage(): Promise<ProcessOutcome> {
  const images = env.IMAGES as unknown as ImagesFull | undefined;
  if (!images) return 'not_configured';
  const e = await coreEnvironment();
  if (!e.projectRef || !e.supabaseKey || !e.googleRefreshToken || !e.googleFolderId || !e.geminiKey) return 'not_configured';
  // Vision needs Gemini; while its free quota is out, leave jobs queued
  // instead of spending their three attempts.
  if (await geminiCoolingDown()) return 'cooldown';
  const job = (await claim(e)) as { id: string; lease_token: string; sku: string } | null;
  if (!job) return 'idle';
  const m = { job_id: job.id, lease_token: job.lease_token };
  const fail = async (code: string) => { await failJob(e, { ...m, error_code: code }).catch(() => {}); return 'failed' as const; };
  try {
    const original = await downloadOriginal(e, m);
    const mime = original.headers.get('x-nt-mime') ?? '';
    const size = Number(original.headers.get('x-nt-size'));
    if (RAW.test(mime)) { await original.body?.cancel(); return fail('raw_needs_export_jpeg'); }
    if (!mime.startsWith('image/')) { await original.body?.cancel(); return fail('not_an_image'); }
    if (!(size > 0) || size > MAX_INPUT) { await original.body?.cancel(); return fail('original_too_large_for_cloud'); }
    if (!original.body) return fail('original_empty');

    let web: Uint8Array<ArrayBuffer>;
    try {
      web = await toWebp(images, original.body, 1600, 82);
      if (web.length > MAX_WEB) web = await toWebp(images, new Blob([web]).stream(), 1400, 70);
    } catch {
      return fail('image_decode_failed');
    }
    const dims = readImageDimensions(web);
    const technical: TechnicalReport = assessTechnical(dims, web.length, MAX_WEB);
    if (web.length > MAX_WEB || !dims) return fail('web_image_invalid');

    // Small JPEG for the vision check keeps the prompt cheap and the CPU low.
    const thumbOut = await images.input(new Blob([web]).stream()).transform({ width: 512, height: 512, fit: 'scale-down' }).output({ format: 'image/jpeg', quality: 75 });
    const thumb = new Uint8Array(await thumbOut.response().arrayBuffer());
    const facts = await env.DB.prepare("SELECT p.name,f.glaze,f.technique FROM nt_skus s JOIN products p ON p.public_id=s.product_id LEFT JOIN nt_profiles f ON f.product_id=p.public_id WHERE s.sku=?").bind(job.sku).first<{ name: string; glaze: string | null; technique: string | null }>();
    let vision;
    try {
      const out = await generateJson(
        { system: VISION_SYSTEM, prompt: visionPrompt(job.sku, facts), schema: VISION_SCHEMA as unknown as Record<string, unknown>, image: { mime: 'image/jpeg', base64: base64(thumb) } },
        { geminiKey: e.geminiKey, geminiModel: e.geminiModel },
      );
      vision = parseVision(out.data, out.provider);
    } catch (err) {
      return fail(err instanceof AiUnavailable ? err.code : 'vision_error');
    }
    if (!vision) return fail('vision_bad_shape');

    const report = {
      rubric: 'nt-image-v1',
      technical_pass: technical.pass,
      technical,
      vision_status: technical.pass && vision.pass ? 'passed' : 'flagged',
      vision,
      web_sha256: await digest(web),
      processor: 'cloudflare-cron',
    };
    const committed = await commitReviewBytes(e, m, web, report) as { id?: string | number };
    // Owner's rule (2026-12-12): a photo that passes both the technical check
    // and the AI check goes on the web by itself; flagged ones wait for review.
    if (report.vision_status === 'passed' && report.technical_pass && committed?.id != null) {
      await publishWebImage(String(committed.id)).catch((err) => {
        console.error(JSON.stringify({ event: 'nt_image_autopublish_failed', message: err instanceof Error ? err.message : String(err) }));
      });
    }
    return 'committed';
  } catch (err) {
    console.error(JSON.stringify({ event: 'nt_processor_failed', message: err instanceof Error ? err.message : String(err) }));
    return fail('processor_error');
  }
}
