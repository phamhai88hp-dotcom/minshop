import type { D1Database } from '@cloudflare/workers-types';

/** The product's first short clip (product_videos), or null. Never breaks the page. */
export async function firstProductVideo(db: D1Database, productId: number): Promise<string | null> {
  try {
    const row = await db.prepare('SELECT video_key FROM product_videos WHERE product_id = ? ORDER BY id LIMIT 1')
      .bind(productId).first<{ video_key: string }>();
    return row?.video_key ?? null;
  } catch {
    return null;
  }
}
