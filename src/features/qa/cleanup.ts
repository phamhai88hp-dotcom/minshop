import { env } from 'cloudflare:workers';
import { deleteProduct } from '../products/db';
import { deleteMediaRecord, getMediaByKey } from '../media/db';
import { getStorage } from '../storage';
import { unindexProduct } from '../search';
import { purgeCacheTags } from '../cache/purge';
import { CACHE_TAG } from '../cache/tags';
import { coreEnvironment } from '../integrations/nt-media';
import { db as supabase, rpc, deleteQaOriginal } from '../integrations/nt-media-core.mjs';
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
  supabase: 'purged' | 'not-configured' | 'purge-function-missing' | 'nothing';
  warnings: string[];
}

/**
 * Remove everything the end-to-end check created: Drive originals and staging
 * previews first (their ids are only known from the Supabase rows), then the
 * Supabase rows, then the D1 product, its SKU/profile/notes/drafts, and the
 * library images that only it used. Never touches anything without the QA marks.
 */
export async function cleanupQaData(): Promise<CleanupReport> {
  const report: CleanupReport = { products: 0, media: 0, driveFiles: 0, supabase: 'nothing', warnings: [] };

  // --- Google Drive + Supabase (only when the Drive intake is set up) ---
  let e: Awaited<ReturnType<typeof coreEnvironment>> | null = null;
  try {
    e = await coreEnvironment();
  } catch {
    e = null;
  }
  if (!e?.projectRef || !e.supabaseKey) {
    report.supabase = 'not-configured';
  } else {
    try {
      const products = ((await supabase(e, 'nt_products', '?sku=like.' + encodeURIComponent(QA_SKU_PREFIX + '*') + '&select=id,sku')) ?? []) as Array<{ id: string; sku: string }>;
      const ids = products.filter((p) => isQaSku(p.sku)).map((p) => p.id);
      if (ids.length) {
        const assets = ((await supabase(e, 'nt_assets', '?product_id=in.(' + ids.join(',') + ')&select=id,drive_file_id')) ?? []) as Array<{ id: string; drive_file_id: string | null }>;
        if (assets.length) {
          const derivs = ((await supabase(e, 'nt_web_derivatives', '?asset_id=in.(' + assets.map((a) => a.id).join(',') + ')&select=preview_key')) ?? []) as Array<{ preview_key: string }>;
          for (const d of derivs) {
            if (/^nt-staging\//.test(d.preview_key)) await env.FILES.delete(d.preview_key).catch(() => {});
          }
        }
        if (e.googleRefreshToken) {
          for (const a of assets) {
            if (!a.drive_file_id) continue;
            try {
              if ((await deleteQaOriginal(e, a.drive_file_id)) === 'deleted') report.driveFiles++;
            } catch (err) {
              report.warnings.push('Drive: ' + (err as Error).message);
            }
          }
        }
        try {
          await rpc(e, 'nt_qa_purge', {});
          report.supabase = 'purged';
        } catch {
          // The service key cannot DELETE these tables directly; the purge function
          // (supabase/qa/nt_qa_purge.sql) has to be installed once.
          report.supabase = 'purge-function-missing';
        }
      }
    } catch (err) {
      report.warnings.push('Supabase: ' + (err as Error).message);
    }
  }

  // --- D1 ---
  const items = await listQaItems();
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
    await purgeCacheTags([CACHE_TAG.catalog, CACHE_TAG.product(item.public_id)]).catch(() => {});
  }
  return report;
}
