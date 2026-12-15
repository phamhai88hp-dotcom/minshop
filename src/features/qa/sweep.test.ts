import { describe, expect, it } from 'vitest';
import { sweepQaDrive } from '../integrations/nt-media-core.mjs';

const ROOT = 'rootFolder0001';
const FOLDER = 'application/vnd.google-apps.folder';

function fakeDrive(files: Array<Record<string, unknown>>) {
  const deleted: string[] = [];
  const calls: string[] = [];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push((init?.method ?? 'GET') + ' ' + url.pathname);
    if (url.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'tok', scope: 'https://www.googleapis.com/auth/drive.file' });
    if (init?.method === 'DELETE') {
      const id = decodeURIComponent(url.pathname.split('/').pop()!);
      deleted.push(id);
      return new Response(null, { status: 204 });
    }
    const q = url.searchParams.get('q') ?? '';
    const parent = /'([^']+)' in parents/.exec(q)?.[1];
    if (parent) return Response.json({ files: files.filter((f) => !deleted.includes(f.id as string) && (f.parents as string[]).includes(parent)) });
    return Response.json({ files: files.filter((f) => !deleted.includes(f.id as string)) });
  }) as typeof fetch;
  const e = { googleClientId: 'c', googleClientSecret: 's', googleRefreshToken: 'r', googleFolderId: ROOT, fetcher, readDimensions: () => null };
  return { e, deleted, calls };
}

const sku = 'QA-E2E-ABC123';
const folder = { id: 'qaFolder00001', mimeType: FOLDER, parents: [ROOT], appProperties: { nt_sku: sku } };
const inFolder = (n: number) => ({ id: 'qaFile0000' + n, mimeType: 'image/jpeg', parents: [folder.id], appProperties: { sku } });

describe('sweepQaDrive', () => {
  it('deletes QA files, then the empty QA folder', async () => {
    const { e, deleted } = fakeDrive([folder, inFolder(1), inFolder(2), { id: 'qaRootFile01', mimeType: 'video/mp4', parents: [ROOT], appProperties: { sku } }]);
    const r = await sweepQaDrive(e, [sku], 30);
    expect(r).toMatchObject({ deleted: 3, folders: 1, remaining: 0, skipped: 0 });
    expect(deleted).toEqual(['qaFile00001', 'qaFile00002', 'qaRootFile01', folder.id]);
  });

  it('stops at the request budget and reports what is left', async () => {
    const files = [folder, ...Array.from({ length: 9 }, (_, i) => inFolder(i))];
    const { e, calls } = fakeDrive(files);
    const r = await sweepQaDrive(e, [sku], 6);
    expect(calls.length).toBeLessThanOrEqual(6);
    expect(r.deleted).toBe(4);
    expect(r.remaining).toBe(9 - 4 + 1);
    const again = await sweepQaDrive(e, [sku], 30);
    expect(again).toMatchObject({ deleted: 5, folders: 1, remaining: 0 });
  });

  it('never deletes a QA-tagged file outside the root or its own QA folder', async () => {
    const { e, deleted } = fakeDrive([{ id: 'realFolder001', mimeType: FOLDER, parents: [ROOT], appProperties: { nt_sku: 'KVT-50305' } }, { id: 'strayFile0001', mimeType: 'image/jpeg', parents: ['realFolder001'], appProperties: { sku } }]);
    const r = await sweepQaDrive(e, [sku], 30);
    expect(deleted).toEqual([]);
    expect(r.skipped).toBe(1);
  });

  it('ignores SKUs that are not QA SKUs', async () => {
    const { e, calls } = fakeDrive([]);
    const r = await sweepQaDrive(e, ['KVT-50305', "QA-E2E-x' or name contains '"], 30);
    expect(r.deleted).toBe(0);
    expect(calls).toEqual([]);
  });
});
