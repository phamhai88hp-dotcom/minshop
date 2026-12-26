import { env } from 'cloudflare:workers';
import { deleteProduct } from '../products/db';
import { deleteMediaRecord, getMediaByKey } from '../media/db';
import { getStorage } from '../storage';
import { unindexProduct } from '../search';
import { purgeCacheTags } from '../cache/purge';
import { CACHE_TAG } from '../cache/tags';
import { coreEnvironment } from '../integrations/nt-media';
import { db as supabase, rpc, sweepQaDrive } from '../integrations/nt-media-core.mjs';
import { QA_NAME_PREFIX, QA_SKU_PREFIX, isQaProduct, isQaSku } from './core';

export interface QaItem {
  id: number;
  public_id: string;
  slug: string;
  name: string;
  sku: string;
  active: number;
}

/** Products made by the end-to-end check that are still in D1. */
export async function listQaItems(): Promise<QaItem[]> {
  const { results } = await env.DB.prepare(
    `SELECT p.id, p.public_id, p.slug, p.name, s.sku, p.active
       FROM products p JOIN nt_skus s ON s.item_id = p.public_id AND s.kind = 'product'
      WHERE s.sku LIKE ?1 AND p.name LIKE ?2 ORDER BY p.id LIMIT 200`,
  )
    .bind(QA_SKU_PREFIX + '%', QA_NAME_PREFIX + '%')
    .all<QaItem>();
  // SQL LIKE is a first filter; the guard below is the one that decides.
  return results.filter(isQaProduct);
}

export interface CleanupReport {
  products: number;
  media: number;
  driveFiles: number;
  /** QA files/folders still on Drive: call again while this is above 0. */
  driveRemaining: number;
  supabase: 'purged' | 'pending' | 'not-configured' | 'nothing';
  /** True while another call has work left (Drive files, then the Supabase rows). */
  more: boolean;
  warnings: string[];
}

// Cloudflare allows 50 outgoing requests per Worker call on this plan; Drive
// gets 30 of them, Supabase at most 4, which leaves room for the cache purge.
const DRIVE_BUDGET = 30;

/**
 * Remove what the end-to-end check created, a bounded slice per call:
 *   1. D1: the hidden QA products, their SKU/profile/notes/drafts and the library
 *      images only they used (no outgoing requests, always finishes).
 *   2. Drive: QA files and folders, found by their QA tags, up to DRIVE_BUDGET
 *      requests; `more` tells the caller to call again.
 *   3. Supabase: only after Drive is empty (the rows are how we know the SKUs),
 *      the staging previews and rows go via nt_qa_purge().
 * Never touches anything without the QA marks.
 */
export async function cleanupQaData(): Promise<CleanupReport> {
  const report: CleanupReport = { products: 0, media: 0, driveFiles: 0, driveRemaining: 0, supabase: 'nothing', more: false, warnings: [] };

  // --- D1 ---
  const items = await listQaItems();
  const tags: string[] = [CACHE_TAG.catalog];
  for (const item of items) {
    const { results: imgs } = await env.DB.prepare(
      'SELECT image_key FROM product_images WHERE product_id = ?1 UNION SELECT image_key FROM products WHERE id = ?1 AND image_key IS NOT NULL',
    )
      .bind(item.id)
      .all<{ image_key: string }>();
    await deleteProduct(env.DB, item.id);
    await env.DB.batch([
      env.DB.prepare('DELETE FROM nt_profiles WHERE product_id = ?').bind(item.public_id),
      env.DB.prepare('DELETE FROM nt_sku_notes WHERE item_id = ?').bind(item.public_id),
      env.DB.prepare('DELETE FROM nt_content_drafts WHERE item_id = ? OR product_id = ?').bind(item.public_id, item.public_id),
      env.DB.prepare('DELETE FROM nt_stock_events WHERE item_id = ?').bind(item.public_id),
      env.DB.prepare('DELETE FROM nt_skus WHERE item_id = ? AND sku LIKE ?').bind(item.public_id, QA_SKU_PREFIX + '%'),
    ]);
    report.products++;
    // Same guarded delete the media library uses: refuses while anything else
    // still references the image.
    for (const { image_key } of imgs) {
      const media = await getMediaByKey(env.DB, image_key);
      if (!media) continue;
      const deleted = await deleteMediaRecord(env.DB, media.id);
      if (deleted) {
        await getStorage().delete(deleted).catch(() => {});
        report.media++;
      }
    }
    try {
      await unindexProduct(item.id);
    } catch {
      /* search index is optional */
    }
    tags.push(CACHE_TAG.product(item.public_id));
  }
  // One purge for all products (each purge is an outgoing request).
  if (items.length) await purgeCacheTags(tags).catch(() => {});

  // --- Google Drive, then Supabase (only when the Drive intake is set up) ---
  let e: Awaited<ReturnType<typeof coreEnvironment>> | null = null;
  try {
    e = await coreEnvironment();
  } catch {
    e = null;
  }
  if (!e?.projectRef || !e.supabaseKey) {
    report.supabase = 'not-configured';
    return report;
  }
  try {
    const products = ((await supabase(e, 'nt_products', '?sku=like.' + encodeURIComponent(QA_SKU_PREFIX + '*') + '&select=id,sku')) ?? []) as Array<{ id: string; sku: string }>;
    const qa = products.filter((p) => isQaSku(p.sku));
    if (!qa.length) return report;

    if (e.googleRefreshToken) {
      const sweep = await sweepQaDrive(e, qa.map((p) => p.sku), DRIVE_BUDGET);
      report.driveFiles = sweep.deleted + sweep.folders;
      report.driveRemaining = sweep.remaining;
      report.warnings.push(...sweep.warnings);
      if (sweep.remaining > 0) {
        // Keep the Supabase rows until Drive is clear: they hold the QA SKUs.
        report.supabase = 'pending';
        report.more = true;
        return report;
      }
    }

    const ids = qa.map((p) => p.id);
    const assets = ((await supabase(e, 'nt_assets', '?product_id=in.(' + ids.join(',') + ')&select=id')) ?? []) as Array<{ id: string }>;
    if (assets.length) {
      const derivs = ((await supabase(e, 'nt_web_derivatives', '?asset_id=in.(' + assets.map((a) => a.id).join(',') + ')&select=preview_key')) ?? []) as Array<{ preview_key: string }>;
      for (const d of derivs) {
        if (/^nt-staging\//.test(d.preview_key)) await env.FILES.delete(d.preview_key).catch(() => {});
      }
    }
    try {
      await rpc(e, 'nt_qa_purge', {});
      report.supabase = 'purged';
    } catch (err) {
      // The service key cannot DELETE these tables directly; the purge function
      // (supabase/qa/nt_qa_purge.sql) has to be installed once.
      report.supabase = 'pending';
      report.warnings.push('Supabase nt_qa_purge: ' + (err as Error).message);
    }
  } catch (err) {
    report.warnings.push('Supabase/Drive: ' + (err as Error).message);
  }
  return report;
}
