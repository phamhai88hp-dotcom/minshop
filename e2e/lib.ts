import { expect, request as pwRequest, type APIRequestContext, type Page } from '@playwright/test';

export const QA_SKU_PREFIX = 'QA-E2E-';
export const QA_NAME_PREFIX = '[QA tự động]';
export const fixture = (name: string) => new URL('./fixtures/' + name, import.meta.url).pathname;

export function credentials() {
  const user = process.env.QA_ADMIN_USER ?? '';
  const password = process.env.QA_ADMIN_PASSWORD ?? '';
  if (!user || !password) throw new Error('QA_ADMIN_USER / QA_ADMIN_PASSWORD chưa được đặt (GitHub secrets).');
  return { user, password };
}

/** Log in through the real form, the way a person does on the phone. */
export async function login(page: Page) {
  const { user, password } = credentials();
  await page.goto('/admin/login');
  await expect(page.locator('.cf-turnstile, [data-sitekey]'), 'Trang đăng nhập đang bật Turnstile: bot kiểm tra không đăng nhập được').toHaveCount(0);
  await page.getByLabel('Tên đăng nhập').fill(user);
  await page.getByLabel('Mật khẩu').fill(password);
  await page.getByRole('button', { name: 'Đăng nhập' }).click();
  await expect(page, 'Đăng nhập không vào được Admin').toHaveURL(/\/admin\/?$/);
  // Leave the dashboard at once: it can show recent orders and customers.
  await page.goto('/admin/products');
}

/** Fail the test on any uncaught script error in the page. */
export function watchPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  return errors;
}

/** A logged-in API client (cookie from the real login form). */
export async function adminApi(baseURL: string): Promise<APIRequestContext> {
  const { user, password } = credentials();
  const api = await pwRequest.newContext({ baseURL, extraHTTPHeaders: { origin: new URL(baseURL).origin } });
  const res = await api.post('/admin/login', { form: { username: user, password }, maxRedirects: 0 });
  if (res.status() !== 303 || !(res.headers()['set-cookie'] ?? '').includes('admin_session=')) {
    throw new Error('Không đăng nhập được để dọn dữ liệu kiểm tra (HTTP ' + res.status() + ').');
  }
  return api;
}

/** The bar's own state; 'idle' when nothing waits, '' while the queue script is still loading. */
export const uploadState = (page: Page) => page.evaluate(() => {
  const state = document.getElementById('nt-upload-bar')?.dataset.state;
  return state ?? (localStorage.getItem('nt-uploads') ? '' : 'idle');
});

/** Wait until every file handed to the background queue is on Drive; throws if one was refused. */
export async function uploadsFinished(page: Page, timeout = 120_000) {
  const bar = page.locator('#nt-upload-bar');
  await expect.poll(() => uploadState(page), { message: 'Tải ngầm chưa xong', timeout }).toMatch(/^(done|idle|failed)$/);
  expect(await uploadState(page), 'File tải ngầm bị lỗi: ' + (await bar.textContent())).not.toBe('failed');
}

export interface QaItem { public_id: string; slug: string; name: string; sku: string; active: number }

export async function qaItems(api: APIRequestContext): Promise<QaItem[]> {
  const res = await api.get('/api/admin/qa/items');
  if (!res.ok()) throw new Error('Không đọc được danh sách sản phẩm kiểm tra (HTTP ' + res.status() + ').');
  return (await res.json()).items;
}

export interface CleanupReport { products: number; media: number; driveFiles: number; driveRemaining: number; supabase: string; more: boolean; warnings: string[]; calls: number }

/**
 * The server cleans a bounded slice per call (Cloudflare caps outgoing requests
 * per call), so call it again while it says there is more, within a time limit.
 * Never throws: leftover test data is hidden and the next run continues it.
 */
export async function cleanup(api: APIRequestContext, maxMs = 120_000): Promise<CleanupReport> {
  const total: CleanupReport = { products: 0, media: 0, driveFiles: 0, driveRemaining: 0, supabase: 'nothing', more: false, warnings: [], calls: 0 };
  const until = Date.now() + maxMs;
  let failures = 0;
  while (Date.now() < until && total.calls < 20) {
    total.calls++;
    try {
      const res = await api.post('/api/admin/qa/cleanup', { data: {}, timeout: 45_000 });
      const body = await res.json().catch(() => ({}));
      if (!res.ok()) throw new Error('HTTP ' + res.status() + ' ' + (body.error ?? ''));
      total.products += body.products ?? 0;
      total.media += body.media ?? 0;
      total.driveFiles += body.driveFiles ?? 0;
      total.driveRemaining = body.driveRemaining ?? 0;
      total.supabase = body.supabase ?? total.supabase;
      total.more = Boolean(body.more);
      for (const w of body.warnings ?? []) if (!total.warnings.includes(w)) total.warnings.push(w);
      if (!total.more) break;
    } catch (err) {
      total.more = true;
      total.warnings.push('Lượt dọn ' + total.calls + ' lỗi: ' + (err as Error).message);
      if (++failures >= 3) break;
    }
  }
  return total;
}
