// Keeps the owner's Google Drive tidy, one product per folder (Hải 2026-12-13):
//
//   NguyetThuAI - Originals/San_pham/<SKU - Tên SP>/
//     <SKU>-<ten-khong-dau>-goc-01.mov      original, uploaded from Admin first
//     <SKU>-<ten-khong-dau>-web-01.webp     the photo the website shows (also in R2)
//     <SKU>-<ten-khong-dau>-fb-01.jpg       1080×1350 (4:5), white padding, nothing cropped
//     <SKU>-<ten-khong-dau>-tiktok-01.jpg   1080×1920 (9:16), white padding, nothing cropped
//
// Runs a little each cron tick. Never deletes an original: old-layout originals
// are moved and renamed, the old stage folders are put in Drive's trash only
// when empty. Progress is kept in D1 nt_ai_runtime (drive_move:*, drive_copy:*,
// drive_tidy_v1), so each step runs once.
import { env } from 'cloudflare:workers';
import { coreEnvironment } from './nt-media';
import { catalogSkus, db, libraryContext, moveOriginalToLibrary, renameCatalogSku, renameLibrarySku, saveLibraryCopy, trashEmptyStageFolders, type CoreEnvironment } from './nt-media-core.mjs';

interface ImagesPad {
  input(stream: ReadableStream): {
    transform(opts: { width: number; height: number; fit: string; background?: string }): {
      output(opts: { format: string; quality?: number }): Promise<{ response(): Response }>;
    };
  };
}

export const SOCIAL_SIZES = { fb: { width: 1080, height: 1350 }, tiktok: { width: 1080, height: 1920 } } as const;

async function marker(key: string): Promise<string | null> {
  const row = await env.DB.prepare('SELECT value FROM nt_ai_runtime WHERE key=?').bind(key).first<{ value: string }>();
  return row?.value ?? null;
}
async function setMarker(key: string, value: string): Promise<void> {
  await env.DB.prepare("INSERT INTO nt_ai_runtime(key,value,updated_at) VALUES(?,?,datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at")
    .bind(key, value).run();
}
// A failed step waits an hour, then tries again (at most 5 times).
function due(value: string | null, now: number): boolean {
  if (!value) return true;
  try {
    const m = JSON.parse(value) as { state?: string; attempts?: number; at?: number };
    return m.state === 'failed' && (m.attempts ?? 0) < 5 && now - (m.at ?? 0) > 3_600_000;
  } catch { return false; }
}
const attemptsOf = (value: string | null) => { try { return (JSON.parse(value ?? '{}') as { attempts?: number }).attempts ?? 0; } catch { return 0; } };

async function skuName(itemId: string, sku: string): Promise<{ name: string } | null> {
  return env.DB.prepare('SELECT p.name FROM nt_skus s JOIN products p ON p.public_id=s.product_id WHERE s.item_id=? AND s.sku=?').bind(itemId, sku).first<{ name: string }>();
}

async function pad(images: ImagesPad, bytes: Uint8Array<ArrayBuffer>, size: { width: number; height: number }): Promise<Uint8Array<ArrayBuffer>> {
  const out = await images.input(new Blob([bytes]).stream()).transform({ ...size, fit: 'pad', background: '#FFFFFF' }).output({ format: 'image/jpeg', quality: 88 });
  return new Uint8Array(await out.response().arrayBuffer());
}
async function webp(images: ImagesPad, bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const out = await images.input(new Blob([bytes]).stream()).transform({ width: 1600, height: 1600, fit: 'scale-down' }).output({ format: 'image/webp', quality: 82 });
  return new Uint8Array(await out.response().arrayBuffer());
}

export interface LibraryReport { tidy?: { trashed: string[]; kept: string[] }; moved: number; copied: number; failed: number; renamed?: number }

/**
 * 0. A product code changed in Admin (VT-001 style codes, 2026-12-16): Drive file
 * names/tags and the Supabase catalog row still carry the old one, and new uploads
 * would be refused (catalog_identity_conflict). D1 'drive_sku:<item>' remembers the
 * code Drive uses; one product is followed per run. Returns true when it used the run.
 */
async function followSkuRenames(e: CoreEnvironment, now: number, report: LibraryReport): Promise<boolean> {
  const rows = (await env.DB.prepare(`SELECT s.item_id, s.sku, p.name, r.value AS drive_sku FROM nt_skus s
    JOIN products p ON p.public_id=s.product_id
    LEFT JOIN nt_ai_runtime r ON r.key='drive_sku:'||s.item_id
    WHERE s.kind='product' AND s.sku NOT LIKE 'QA-E2E-%' AND (r.value IS NULL OR r.value<>s.sku)`).all<{ item_id: string; sku: string; name: string; drive_sku: string | null }>()).results ?? [];
  if (!rows.length) return false;
  if (rows.some((r) => !r.drive_sku)) {
    // First sight of a product: Drive uses whatever Supabase registered, else the current code.
    const known = new Map((await catalogSkus(e)).map((r) => [r.catalog_ref, r.sku]));
    for (const r of rows) {
      if (r.drive_sku) continue;
      const old = known.get(r.item_id) ?? r.sku;
      if (old === r.sku) await setMarker('drive_sku:' + r.item_id, r.sku);
      else r.drive_sku = old;
    }
  }
  for (const r of rows) {
    if (!r.drive_sku || r.drive_sku === r.sku) continue;
    if (r.drive_sku.startsWith('QA-E2E-')) { await setMarker('drive_sku:' + r.item_id, r.sku); continue; }
    const tryKey = 'drive_sku_try:' + r.item_id;
    const m = await marker(tryKey);
    if (m && !due(m, now)) continue;
    try {
      const res = await renameLibrarySku(e, r.drive_sku, r.sku, r.name);
      if (res.done) {
        await renameCatalogSku(e, r.item_id, r.drive_sku, r.sku, r.name);
        await setMarker('drive_sku:' + r.item_id, r.sku);
      }
      report.renamed = (report.renamed ?? 0) + res.changed;
    } catch (err) {
      report.failed++;
      await setMarker(tryKey, JSON.stringify({ state: 'failed', attempts: attemptsOf(m) + 1, at: now, code: err instanceof Error ? err.message.slice(0, 60) : 'error' }));
    }
    return true;
  }
  return false;
}

export async function organizeDriveLibrary(now = Date.now()): Promise<LibraryReport | 'not_configured'> {
  const images = env.IMAGES as unknown as ImagesPad | undefined;
  const e = await coreEnvironment();
  if (!e.projectRef || !e.supabaseKey || !e.googleRefreshToken || !e.googleFolderId || !images) return 'not_configured';
  const report: LibraryReport = { moved: 0, copied: 0, failed: 0 };
  if (await followSkuRenames(e, now, report)) {
    console.log(JSON.stringify({ event: 'nt_drive_library', ...report }));
    return report;
  }

  // Free Workers plan: 50 outgoing requests per cron run, shared with the other
  // sweeps. So one move OR one photo's copies per run, never both.
  // 1. Originals still in the old flat layout → their product folder (1 per run).
  const assets = (await db(e, 'nt_assets', '?state=eq.verified&select=id,product_id,drive_file_id,original_name,mime_type,created_at&order=created_at.asc&limit=200') ?? []) as Array<{ id: string; product_id: string; drive_file_id: string; original_name: string; mime_type: string }>;
  let moves = 0;
  for (const a of assets) {
    if (moves >= 1) break;
    const key = 'drive_move:' + a.id;
    const m = await marker(key);
    if (!due(m, now)) continue;
    moves++;
    try {
      const [p] = (await db(e, 'nt_products', '?id=eq.' + a.product_id + '&select=catalog_ref,sku') ?? []) as Array<{ catalog_ref: string; sku: string }>;
      const item = p?.catalog_ref ? await skuName(p.catalog_ref, p.sku) : null;
      if (!p || !item) { await setMarker(key, JSON.stringify({ state: 'done', code: 'product_missing', at: now })); continue; }
      const code = await moveOriginalToLibrary(e, a, p.sku, item.name);
      if (code === 'moved') report.moved++;
      await setMarker(key, JSON.stringify({ state: 'done', code, at: now }));
    } catch (err) {
      report.failed++;
      await setMarker(key, JSON.stringify({ state: 'failed', attempts: attemptsOf(m) + 1, at: now, code: err instanceof Error ? err.message.slice(0, 60) : 'error' }));
    }
  }

  // 2. Each photo on the website → web + fb + tiktok copies in Drive (1 photo per tick).
  //    Photos that came straight from the old R2 upload field had no Drive original,
  //    so the uploaded file is saved as the "goc" copy first.
  const rows = (await env.DB.prepare(`SELECT pi.image_key, s.item_id, s.sku, p.name FROM product_images pi
    JOIN products p ON p.id=pi.product_id
    JOIN nt_skus s ON s.product_id=p.public_id AND s.kind='product'
    LEFT JOIN nt_ai_runtime r ON r.key='drive_copy:'||pi.image_key
    WHERE ? = 0 AND (r.key IS NULL OR r.value LIKE '%"failed"%') AND s.sku NOT LIKE 'QA-E2E-%'
    ORDER BY pi.product_id, pi.position, pi.id LIMIT 20`).bind(report.moved).all<{ image_key: string; item_id: string; sku: string; name: string }>()).results ?? [];
  for (const row of rows) {
    const key = 'drive_copy:' + row.image_key;
    const m = await marker(key);
    if (!due(m, now)) continue;
    try {
      const obj = await env.BUCKET.get(row.image_key);
      if (!obj) { await setMarker(key, JSON.stringify({ state: 'done', code: 'image_missing', at: now })); break; }
      const bytes = new Uint8Array(await obj.arrayBuffer());
      const ctx = await libraryContext(e, row.sku, row.name);
      const base = { name: row.name, source: row.image_key };
      const fromDrive = row.image_key.startsWith('media/nt-');
      if (!fromDrive) {
        const mime = obj.httpMetadata?.contentType || 'image/jpeg';
        const ext = (/\.([a-z0-9]{2,5})$/i.exec(row.image_key)?.[1] ?? 'jpg').toLowerCase();
        await saveLibraryCopy(e, ctx, { ...base, kind: 'goc', bytes, mime, ext });
      }
      const web = fromDrive ? bytes : await webp(images, bytes);
      await saveLibraryCopy(e, ctx, { ...base, kind: 'web', bytes: web, mime: 'image/webp', ext: 'webp' });
      await saveLibraryCopy(e, ctx, { ...base, kind: 'fb', bytes: await pad(images, web, SOCIAL_SIZES.fb), mime: 'image/jpeg', ext: 'jpg' });
      await saveLibraryCopy(e, ctx, { ...base, kind: 'tiktok', bytes: await pad(images, web, SOCIAL_SIZES.tiktok), mime: 'image/jpeg', ext: 'jpg' });
      await setMarker(key, JSON.stringify({ state: 'done', at: now }));
      report.copied++;
    } catch (err) {
      report.failed++;
      await setMarker(key, JSON.stringify({ state: 'failed', attempts: attemptsOf(m) + 1, at: now, code: err instanceof Error ? err.message.slice(0, 60) : 'error' }));
    }
    break;
  }

  // 3. Once: put the old, empty stage folders (01_… 99_…) in Drive's trash.
  if (!(await marker('drive_tidy_v1'))) {
    try {
      report.tidy = await trashEmptyStageFolders(e);
      await setMarker('drive_tidy_v1', JSON.stringify({ state: 'done', at: now, ...report.tidy }));
    } catch (err) {
      report.failed++;
      console.warn(JSON.stringify({ event: 'nt_drive_tidy_failed', code: err instanceof Error ? err.message.slice(0, 60) : 'error' }));
    }
  }
  if (report.moved || report.copied || report.failed || report.tidy) console.log(JSON.stringify({ event: 'nt_drive_library', ...report }));
  return report;
}
