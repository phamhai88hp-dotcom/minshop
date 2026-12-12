import { describe, expect, it } from 'vitest';
import { buildCaption, connectPage, FbError, postPhoto, validConnectInput } from './nt-facebook-core';

const res = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const input = { appId: '123456789', appSecret: 'a'.repeat(32), userToken: 'EAA' + 'x'.repeat(60) };

describe('facebook connect', () => {
  it('validates pasted values', () => {
    expect(() => validConnectInput({ ...input, appId: 'abc' })).toThrow(FbError);
    expect(() => validConnectInput({ ...input, userToken: 'EAA x' })).toThrow(/token/);
    expect(validConnectInput({ ...input, userToken: '  ' + input.userToken + '\n' }).userToken).toBe(input.userToken);
  });
  it('trades the user token and picks the only Page', async () => {
    const calls: string[] = [];
    const f = (async (url: string) => {
      calls.push(url);
      if (url.includes('/oauth/access_token')) return res({ access_token: 'LONG' });
      return res({ data: [{ id: '999', name: 'Nguyệt Thư', access_token: 'PAGE', tasks: ['CREATE_CONTENT', 'MANAGE'] }] });
    }) as unknown as typeof fetch;
    expect(await connectPage(input, f)).toEqual({ id: '999', name: 'Nguyệt Thư', token: 'PAGE' });
    expect(calls[1]).toContain('access_token=LONG');
  });
  it('asks for a Page ID when several Pages are managed', async () => {
    const f = (async (url: string) => url.includes('oauth') ? res({ access_token: 'L' }) : res({ data: [{ id: '1', name: 'A', access_token: 't' }, { id: '2', name: 'B', access_token: 'u' }] })) as unknown as typeof fetch;
    await expect(connectPage(input, f)).rejects.toThrow(/A = 1; B = 2/);
    expect((await connectPage({ ...input, pageId: '2' }, f)).token).toBe('u');
  });
  it('explains an expired token', async () => {
    const f = (async () => res({ error: { code: 190, message: 'expired' } }, 400)) as unknown as typeof fetch;
    await expect(connectPage(input, f)).rejects.toMatchObject({ code: 'token_expired' });
  });
});

describe('facebook post', () => {
  it('builds the caption from D1 facts', () => {
    const c = buildCaption({ facebook: 'Bình men lam 🏺', name: 'Bình men lam', sku: 'KVT-1', price_cents: 1250000, currency: 'VND', url: 'https://x.vn/products/binh' });
    expect(c).toContain('Bình men lam 🏺');
    expect(c).toContain('Mã KVT-1');
    expect(c).toMatch(/1\.250\.000/);
    expect(c).toContain('https://x.vn/products/binh');
    expect(buildCaption({ facebook: 'x', name: 'n', sku: 's', price_cents: 0, currency: 'VND', url: 'u' })).not.toContain('Giá');
  });
  it('returns the post id and maps errors', async () => {
    const ok = (async () => res({ id: 'photo1', post_id: '999_42' })) as unknown as typeof fetch;
    expect(await postPhoto({ id: '999', token: 't' }, new Blob(['x']), 'c', ok)).toBe('999_42');
    const dead = (async () => res({ error: { code: 190 } }, 400)) as unknown as typeof fetch;
    await expect(postPhoto({ id: '999', token: 't' }, new Blob(['x']), 'c', dead)).rejects.toMatchObject({ code: 'token_dead' });
    const perm = (async () => res({ error: { code: 200, message: 'perm' } }, 403)) as unknown as typeof fetch;
    await expect(postPhoto({ id: '999', token: 't' }, new Blob(['x']), 'c', perm)).rejects.toMatchObject({ code: 'fb_200' });
  });
});
