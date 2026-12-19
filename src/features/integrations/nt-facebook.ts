// Facebook Page auto-post (runtime half). One post per product, only for
// products whose AI description is approved (auto-approved clean drafts or
// ones the admin approved), that are live on the web with a photo, and that
// were approved after the Page was connected, so connecting never floods the
// Page with the old catalog. Price, name and SKU in the post come from D1.
import { env } from 'cloudflare:workers';
import { getConfig } from '../../config';
import { loadMediaConfig, saveMediaConfig } from './nt-media';
import { buildCaption, checkPageToken, connectPage, FbError, postPhoto, postUrl, validConnectInput } from './nt-facebook-core';

const SPACING_MINUTES = 20; // at most one post every 20 minutes
const SETTLE_MINUTES = 10;  // give the photo pipeline time after the text is approved

async function runtime(key: string): Promise<string | null> {
  const r = await env.DB.prepare('SELECT value FROM nt_ai_runtime WHERE key=?').bind(key).first<{ value: string }>();
  return r?.value ?? null;
}
async function setRuntime(key: string, value: string | null): Promise<void> {
  if (value === null) await env.DB.prepare('DELETE FROM nt_ai_runtime WHERE key=?').bind(key).run();
  else await env.DB.prepare("INSERT INTO nt_ai_runtime(key,value,updated_at) VALUES(?,?,datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at").bind(key, value).run();
}

export async function connectFacebook(body: Record<string, unknown>, origin: string): Promise<{ page: string }> {
  const input = validConnectInput({ appId: String(body.fbAppId ?? ''), appSecret: String(body.fbAppSecret ?? ''), userToken: String(body.fbUserToken ?? ''), pageId: String(body.fbPageId ?? '') });
  const page = await connectPage(input);
  await checkPageToken(page, input);
  const { config, cipher } = await loadMediaConfig();
  const sameSince = config.fbPageId === page.id && config.fbSince;
  config.fbPageId = page.id; config.fbPageName = page.name; config.fbPageToken = page.token;
  config.fbOrigin = origin;
  // App secret is only needed for the exchange above; it is not kept.
  if (!sameSince) config.fbSince = new Date().toISOString().slice(0, 19).replace('T', ' ');
  await saveMediaConfig(config, cipher);
  await setRuntime('fb_token_dead', null);
  return { page: page.name };
}

export async function disconnectFacebook(): Promise<void> {
  const { config, cipher } = await loadMediaConfig();
  delete config.fbPageId; delete config.fbPageName; delete config.fbPageToken; delete config.fbOrigin; delete config.fbSince;
  await saveMediaConfig(config, cipher);
}

export interface FbStatus { connected: boolean; page?: string; since?: string; tokenDead: boolean; posts: Array<{ product_id: string; name: string; state: string; url: string | null; error: string | null; at: string }> }
export async function facebookStatus(): Promise<FbStatus> {
  const { config } = await loadMediaConfig().catch(() => ({ config: {} as Record<string, string | undefined> }));
  const { results } = await env.DB.prepare('SELECT f.product_id,p.name,f.state,f.fb_post_id,f.error_code,f.updated_at FROM nt_fb_posts f LEFT JOIN products p ON p.public_id=f.product_id ORDER BY f.updated_at DESC LIMIT 10')
    .all<{ product_id: string; name: string | null; state: string; fb_post_id: string | null; error_code: string | null; updated_at: string }>().catch(() => ({ results: [] }));
  return {
    connected: Boolean(config.fbPageToken), page: config.fbPageName, since: config.fbSince,
    tokenDead: Boolean(await runtime('fb_token_dead').catch(() => null)),
    posts: (results ?? []).map((r) => ({ product_id: r.product_id, name: r.name ?? r.product_id, state: r.state, url: r.fb_post_id ? postUrl(r.fb_post_id) : null, error: r.error_code, at: r.updated_at })),
  };
}

/** Lets the admin try a failed product again. Ambiguous 'posting' rows are left alone to avoid double posts. */
export async function retryFacebookPost(productId: string): Promise<void> {
  await env.DB.prepare("DELETE FROM nt_fb_posts WHERE product_id=? AND state='failed'").bind(productId).run();
}

async function photoFor(imageKey: string): Promise<Blob | null> {
  const obj = await env.BUCKET.get(imageKey);
  if (!obj) return null;
  const images = env.IMAGES as unknown as { input(s: ReadableStream): { transform(o: Record<string, unknown>): { output(o: Record<string, unknown>): Promise<{ response(): Response }> } } } | undefined;
  if (images) {
    try {
      const out = await images.input(obj.body as unknown as ReadableStream).transform({ width: 2048, height: 2048, fit: 'scale-down' }).output({ format: 'image/jpeg', quality: 88 });
      return new Blob([await out.response().arrayBuffer()], { type: 'image/jpeg' });
    } catch { /* fall through to the original bytes */ }
    const again = await env.BUCKET.get(imageKey);
    if (!again) return null;
    return new Blob([await again.arrayBuffer()], { type: again.httpMetadata?.contentType ?? 'image/webp' });
  }
  return new Blob([await obj.arrayBuffer()], { type: obj.httpMetadata?.contentType ?? 'image/webp' });
}

interface Candidate { draft_id: number; item_id: string; product_id: string; facebook: string; name: string; sku: string; price_cents: number; slug: string | null; image_key: string }

/** One post per call at most. Returns what happened, for logs and tests. */
export async function processNextFacebookPost(fetcher: typeof fetch = fetch): Promise<string> {
  const { config } = await loadMediaConfig();
  if (!config.fbPageToken || !config.fbPageId || !config.fbOrigin || !config.fbSince) return 'not_configured';
  if (await runtime('fb_token_dead')) return 'token_dead';
  const pause = await runtime('fb_pause_until');
  if (pause && Date.parse(pause) > Date.now()) return 'paused';
  const recent = await env.DB.prepare(`SELECT 1 FROM nt_fb_posts WHERE created_at>datetime('now',?) LIMIT 1`).bind(`-${SPACING_MINUTES} minutes`).first();
  if (recent) return 'spacing';
  const c = await env.DB.prepare(`SELECT d.id draft_id,d.item_id,d.product_id,d.facebook,p.name,s.sku,p.price_cents,p.slug,p.image_key
    FROM nt_content_drafts d JOIN products p ON p.public_id=d.product_id JOIN nt_skus s ON s.item_id=d.item_id
    WHERE d.state='approved' AND d.approved_at>=? AND d.approved_at<=datetime('now',?)
      AND COALESCE(TRIM(d.facebook),'')<>'' AND p.active=1 AND p.image_key IS NOT NULL AND p.slug IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM nt_fb_posts f WHERE f.product_id=d.product_id)
    ORDER BY d.approved_at,d.id LIMIT 1`).bind(config.fbSince, `-${SETTLE_MINUTES} minutes`).first<Candidate>();
  if (!c) return 'idle';
  // The INSERT is the claim: product_id is the primary key, so a product is posted once.
  const claim = await env.DB.prepare("INSERT OR IGNORE INTO nt_fb_posts(product_id,item_id,draft_id,page_id,state) VALUES(?,?,?,?,'posting')").bind(c.product_id, c.item_id, c.draft_id, config.fbPageId).run();
  if (!claim.meta.changes) return 'raced';
  const photo = await photoFor(c.image_key);
  if (!photo) {
    await env.DB.prepare("UPDATE nt_fb_posts SET state='failed',error_code='photo_missing',updated_at=datetime('now') WHERE product_id=?").bind(c.product_id).run();
    return 'failed';
  }
  const caption = buildCaption({ facebook: c.facebook, name: c.name, sku: c.sku, price_cents: c.price_cents, currency: getConfig().currency, url: config.fbOrigin + '/products/' + encodeURIComponent(c.slug!) });
  try {
    const id = await postPhoto({ id: config.fbPageId, token: config.fbPageToken }, photo, caption, fetcher);
    await env.DB.prepare("UPDATE nt_fb_posts SET state='posted',fb_post_id=?,error_code=NULL,updated_at=datetime('now') WHERE product_id=?").bind(id, c.product_id).run();
    return 'posted';
  } catch (err) {
    const code = err instanceof FbError ? err.code : 'network';
    if (code === 'token_dead' || code === 'rate_limited' || code === 'network') {
      // Nothing was published: release the claim so it goes out later.
      await env.DB.prepare('DELETE FROM nt_fb_posts WHERE product_id=?').bind(c.product_id).run();
      if (code === 'token_dead') await setRuntime('fb_token_dead', new Date().toISOString());
      else await setRuntime('fb_pause_until', new Date(Date.now() + 3600_000).toISOString());
      return code;
    }
    await env.DB.prepare("UPDATE nt_fb_posts SET state='failed',error_code=?,updated_at=datetime('now') WHERE product_id=?").bind(code.slice(0, 60), c.product_id).run();
    console.warn(JSON.stringify({ event: 'nt_fb_post_failed', product: c.product_id, code }));
    return 'failed';
  }
}
