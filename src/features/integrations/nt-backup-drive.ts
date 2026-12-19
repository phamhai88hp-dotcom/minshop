import { env } from 'cloudflare:workers';
import { loadMediaConfig } from './nt-media';
import { checkScope } from './nt-media-core.mjs';

/**
 * Mirror the newest backup set from the private R2 bucket `minshop-backups`
 * (written by .github/workflows/cloudflare-backup.yml) into the owner's Google
 * Drive, reusing the drive.file grant the owner already gave in Admin → Kho ảnh.
 *
 * Runs from the 5-minute cron. It is cheap when there is nothing new (one R2
 * list + one D1 read) and never touches business data: it only reads backup
 * objects and writes into a Drive folder this app created itself. A D1 claim row
 * keeps overlapping cron runs from uploading the same set twice.
 */
const ROOT_MARKER = 'root';
const ROOT_NAME = 'NguyetThu - Sao luu';
const CLAIM_PREFIX = 'nt_backup_drive:';
const STAMP = /^\d{8}T\d{6}Z$/;

interface Manifest {
  stamp: string;
  steps: Record<string, unknown>;
}

type Bucket = import('@cloudflare/workers-types').R2Bucket;

async function latestManifestKey(bucket: Bucket): Promise<string | null> {
  let cursor: string | undefined;
  let latest: string | null = null;
  do {
    const page = await bucket.list({ prefix: 'manifests/', cursor });
    for (const o of page.objects) if (!latest || o.key > latest) latest = o.key;
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return latest;
}

async function googleToken(cfg: { googleClientId?: string; googleClientSecret?: string; googleRefreshToken?: string }): Promise<string> {
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: cfg.googleClientId ?? '',
      client_secret: cfg.googleClientSecret ?? '',
      refresh_token: cfg.googleRefreshToken ?? '',
      grant_type: 'refresh_token',
    }),
  });
  if (!r.ok) throw new Error('drive_token_' + r.status);
  const t = (await r.json()) as { access_token?: string; scope?: string };
  if (!t.access_token || (t.scope && !checkScope(t.scope))) throw new Error('drive_scope');
  return t.access_token;
}

export async function mirrorLatestBackupToDrive(): Promise<void> {
  const bucket = (env as unknown as { BACKUPS?: Bucket }).BACKUPS;
  if (!bucket) return;
  const key = await latestManifestKey(bucket);
  if (!key) return;
  const stamp = key.slice('manifests/'.length, -'.json'.length);
  if (!STAMP.test(stamp)) return;

  // Claim this set. An existing row means done or in progress, unless it is a
  // failed attempt whose hourly back-off has passed.
  const claim = await env.DB.prepare(
    "INSERT INTO settings(key,value) VALUES(?,'started') ON CONFLICT(key) DO UPDATE SET value='started',updated_at=datetime('now') " +
    "WHERE settings.value LIKE 'retry:%' AND substr(settings.value,7) <= datetime('now')",
  ).bind(CLAIM_PREFIX + stamp).run();
  if (!claim.meta.changes) return;

  try {
    const { config } = await loadMediaConfig();
    if (!config.googleClientId || !config.googleClientSecret || !config.googleRefreshToken) {
      throw new Error('drive_not_connected');
    }
    const manifestObj = await bucket.get(key);
    if (!manifestObj) throw new Error('manifest_missing');
    const manifestBytes = await manifestObj.arrayBuffer();
    const manifest = JSON.parse(new TextDecoder().decode(manifestBytes)) as Manifest;
    const d1Prefix = String(manifest.steps?.d1_backup_stored ?? '');
    if (!d1Prefix.startsWith('d1/') || !d1Prefix.includes(stamp)) throw new Error('manifest_invalid');
    const day = stamp.slice(0, 8);
    const files: Array<[string, string]> = [
      ['minshop-db.sqlite3cli.sql.gz', d1Prefix + 'minshop-db.sqlite3cli.sql.gz'],
      ['minshop-db.sqlite.gz', d1Prefix + 'minshop-db.sqlite.gz'],
      ['r2-minshop-images.tar.gz', `archives/${day}/${stamp}/r2-minshop-images.tar.gz`],
    ];

    const access = await googleToken(config);
    const auth = { authorization: 'Bearer ' + access };
    const api = 'https://www.googleapis.com/drive/v3/files';

    const folder = async (name: string, parent?: string, marker?: string): Promise<string> => {
      const q = ["trashed = false", "mimeType = 'application/vnd.google-apps.folder'"];
      q.push(marker ? `appProperties has { key='nt_backup' and value='${marker}' }` : `name = '${name}'`);
      if (parent) q.push(`'${parent}' in parents`);
      const r = await fetch(api + '?' + new URLSearchParams({ q: q.join(' and '), fields: 'files(id)', pageSize: '10' }), { headers: auth, redirect: 'manual' });
      if (!r.ok) throw new Error('drive_list_' + r.status);
      const found = ((await r.json()) as { files?: Array<{ id: string }> }).files ?? [];
      if (found.length > 1) throw new Error('drive_duplicate_folder');
      if (found.length === 1) return found[0].id;
      const meta: Record<string, unknown> = { name, mimeType: 'application/vnd.google-apps.folder' };
      if (parent) meta.parents = [parent];
      if (marker) meta.appProperties = { nt_backup: marker };
      const c = await fetch(api + '?fields=id', { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(meta), redirect: 'manual' });
      if (!c.ok) throw new Error('drive_folder_' + c.status);
      return ((await c.json()) as { id: string }).id;
    };

    const upload = async (name: string, parent: string, data: ArrayBuffer, type: string) => {
      const boundary = 'nt' + crypto.randomUUID().replace(/-/g, '');
      const head = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [parent] })}\r\n--${boundary}\r\nContent-Type: ${type}\r\n\r\n`;
      const body = new Blob([head, data, `\r\n--${boundary}--`]);
      const r = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,size', {
        method: 'POST', headers: { ...auth, 'content-type': `multipart/related; boundary=${boundary}` }, body, redirect: 'manual',
      });
      if (!r.ok) throw new Error('drive_upload_' + r.status);
      const res = (await r.json()) as { size?: string };
      if (Number(res.size) !== data.byteLength) throw new Error('drive_size_mismatch');
    };

    const root = await folder(ROOT_NAME, undefined, ROOT_MARKER);
    const target = await folder(stamp, await folder(day, root));
    let bytes = 0;
    for (const [name, objectKey] of files) {
      const obj = await bucket.get(objectKey);
      if (!obj) throw new Error('backup_object_missing');
      const data = await obj.arrayBuffer();
      await upload(name, target, data, 'application/gzip');
      bytes += data.byteLength;
    }
    await upload('manifest.json', target, manifestBytes, 'application/json');
    await env.DB.prepare("UPDATE settings SET value='done',updated_at=datetime('now') WHERE key=?").bind(CLAIM_PREFIX + stamp).run();
    console.log(JSON.stringify({ event: 'nt_backup_drive_done', stamp, files: files.length + 1, bytes }));
  } catch (err) {
    // Retry in an hour rather than every cron tick; log only a short code.
    await env.DB.prepare("UPDATE settings SET value='retry:'||datetime('now','+1 hour'),updated_at=datetime('now') WHERE key=?").bind(CLAIM_PREFIX + stamp).run();
    console.warn(JSON.stringify({ event: 'nt_backup_drive_failed', stamp, code: err instanceof Error ? err.message.slice(0, 60) : 'unknown' }));
  }
}
