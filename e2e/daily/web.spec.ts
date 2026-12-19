import { expect, test, type Page } from '@playwright/test';
import { adminApi } from '../lib';
import { PageProblems, origin, record } from './findings';

// Daily check of the live shop, read-only: it opens pages, follows links and
// reads one Admin report. It never submits a form, adds to cart or changes data.

// Tests are independent (no serial mode), so one failing area never hides the others.

let sitemap: string[] = [];
// Checks that are the same on every phone run once, on this one.
const PRIMARY = process.env.QA_PRIMARY_PHONE ?? 'iPhone';

/** Paths from sitemap.xml, rewritten onto the host under test (the sitemap uses the shop's domain). */
async function sitemapPaths(page: Page): Promise<string[]> {
  if (sitemap.length) return sitemap;
  const res = await page.request.get('/sitemap.xml');
  expect(res.status(), 'sitemap.xml không mở được').toBe(200);
  const xml = await res.text();
  sitemap = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => {
    const u = new URL(m[1]);
    return u.pathname + u.search;
  });
  return sitemap;
}

/** Open a page like a shopper on the phone and note anything wrong with it. */
async function checkPage(page: Page, path: string, problems: PageProblems, opts: { title?: boolean } = {}) {
  const errors: string[] = [];
  const onError = (e: Error) => errors.push(e.message);
  page.on('pageerror', onError);
  try {
    const res = await page.goto(path, { waitUntil: 'load' }).catch((e: Error) => {
      problems.add('không mở được trang (' + e.message.split('\n')[0] + ')');
      return null;
    });
    if (!res) return;
    if (res.status() >= 400) {
      problems.add(`trang trả lỗi HTTP ${res.status()}`);
      return;
    }
    // Scroll to the bottom so lazy images load, then give them a moment.
    await page.evaluate(async () => {
      for (let y = 0; y < document.body.scrollHeight; y += window.innerHeight / 2) {
        window.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 120));
      }
      window.scrollTo(0, 0);
    });
    await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined);

    const broken = await page.evaluate(() =>
      [...document.images]
        .filter((img) => img.currentSrc || img.getAttribute('src'))
        .filter((img) => img.complete && img.naturalWidth === 0)
        .map((img) => img.currentSrc || img.getAttribute('src') || ''),
    );
    for (const src of broken.slice(0, 5)) problems.add('ảnh không hiện: ' + src.replace(/^https?:\/\/[^/]+/, ''));
    if (broken.length > 5) problems.add(`và ${broken.length - 5} ảnh khác không hiện`);

    // A page wider than the phone means something overflows sideways.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (overflow > 4) problems.add(`trang bị tràn ngang ${overflow}px trên màn hình điện thoại`);

    if (opts.title) {
      const h1 = (await page.locator('h1').first().textContent().catch(() => null))?.trim();
      if (!h1) problems.add('không có tiêu đề (h1)');
    }
    if (errors.length) problems.add('lỗi JavaScript: ' + errors.slice(0, 3).join(' | '));
  } finally {
    page.off('pageerror', onError);
  }
}

test('Trang chủ mở được, ảnh hiện đủ, không lỗi', async ({ page }, info) => {
  const p = new PageProblems(info);
  await checkPage(page, '/', p);
  if (!(await page.locator('a[href^="/products/"]').count())) p.add('trang chủ không có sản phẩm nào');
  await p.flush(page, 'Trang chủ', 'trang-chu');
  expect(p.all, p.all.join('\n')).toEqual([]);
});

test('Các trang sản phẩm mở được, có tên, giá và ảnh', async ({ page }, info) => {
  const p = new PageProblems(info);
  await checkPage(page, '/products', p);
  await p.flush(page, 'Sản phẩm', 'danh-sach-san-pham');
  const paths = (await sitemapPaths(page)).filter((x) => x.startsWith('/products/'));
  if (!paths.length) record({ area: 'Sản phẩm', level: 'problem', message: 'sitemap.xml không có sản phẩm nào', ...origin(info) });
  for (const path of paths) {
    await checkPage(page, path, p, { title: true });
    if (!/\d[\d.,]*\s*(₫|đ\b|VNĐ|VND)/i.test(await page.locator('body').innerText().catch(() => ''))) p.add('không thấy giá bán');
    if (!(await page.locator('main img, article img, [class*="gallery"] img').count())) p.add('trang sản phẩm không có ảnh');
    await p.flush(page, 'Sản phẩm', path);
  }
  expect(p.all, p.all.join('\n')).toEqual([]);
});

test('Các bài viết mở được, có tiêu đề, ảnh hiện đủ', async ({ page }, info) => {
  const p = new PageProblems(info);
  await checkPage(page, '/bai-viet', p);
  await p.flush(page, 'Bài viết', 'bai-viet');
  const listed = await page.locator('a[href^="/pages/"]').evaluateAll((as) => as.map((a) => new URL((a as HTMLAnchorElement).href).pathname));
  const paths = [...new Set([...listed, ...(await sitemapPaths(page)).filter((x) => x.startsWith('/pages/'))])];
  if (!listed.length) p.add('trang Bài viết không có bài nào');
  for (const path of paths) {
    await checkPage(page, path, p, { title: true });
    await p.flush(page, 'Bài viết', path);
  }
  expect(p.all, p.all.join('\n')).toEqual([]);
});

test('Không có link hỏng trên các trang đã xem', async ({ page }, info) => {
  test.skip(info.project.name !== PRIMARY, 'Link giống nhau trên mọi máy: chỉ kiểm tra một lần.');
  // Collect every same-site link from the home page, the lists and every page in the sitemap.
  const pages = [...new Set(['/', '/products', '/bai-viet', ...(await sitemapPaths(page))])];
  const links = new Set<string>();
  for (const path of pages) {
    const res = await page.request.get(path).catch(() => null);
    if (!res?.ok()) continue; // the page checks above report pages that do not open
    for (const m of (await res.text()).matchAll(/<a\b[^>]*\bhref="([^"#]+)"/g)) {
      const u = new URL(m[1].replace(/&amp;/g, '&'), res.url());
      if (u.origin !== new URL(res.url()).origin || /^\/(admin|api|cdn-cgi)(\/|$)/.test(u.pathname)) continue;
      links.add(u.pathname + u.search);
    }
  }
  const broken: string[] = [];
  for (const path of [...links].sort().slice(0, 300)) {
    const res = await page.request.get(path, { maxRedirects: 5 }).catch(() => null);
    const status = res?.status() ?? 0;
    if (!res || status >= 400) {
      broken.push(`${path} (${status || 'không phản hồi'})`);
      record({ area: 'Link hỏng', level: 'problem', message: `link ${path} trả lỗi ${status || 'không phản hồi'}`, ...origin(info), url: path });
    }
  }
  expect(broken, 'Link hỏng:\n' + broken.join('\n')).toEqual([]);
});

test('Admin: đăng nhập được, sản phẩm đủ ảnh, mô tả, tồn kho; ảnh và AI không kẹt', async ({ page, baseURL }, info) => {
  test.skip(info.project.name !== PRIMARY, 'Dữ liệu Admin giống nhau trên mọi máy: chỉ kiểm tra một lần.');
  // Log in with the check account through the API, then open the product list
  // directly: the dashboard (recent orders) is never loaded.
  let api;
  try {
    api = await adminApi(baseURL!);
  } catch (err) {
    record({ area: 'Admin', level: 'problem', message: (err as Error).message, ...origin(info) });
    throw err;
  }
  await page.context().addCookies((await api.storageState()).cookies);
  const res = await page.goto('/admin/products');
  if (res?.status() !== 200 || !/\/admin\/products/.test(page.url())) {
    record({ area: 'Admin', level: 'problem', message: `Không mở được Admin → Sản phẩm (HTTP ${res?.status()})`, ...origin(info) });
  }

  const health = await api.get('/api/admin/qa/health');
  if (!health.ok()) {
    record({ area: 'Admin', level: 'problem', message: `Không đọc được báo cáo Admin (HTTP ${health.status()})`, ...origin(info) });
    throw new Error('Báo cáo Admin lỗi HTTP ' + health.status());
  }
  const report = (await health.json()) as { products: { total: number; onSale: number }; findings: { area: string; level: 'problem' | 'notice'; message: string }[] };
  const areaName: Record<string, string> = { product: 'Sản phẩm', description: 'Mô tả', media: 'Ảnh & Drive', backup: 'Sao lưu' };
  for (const f of report.findings) record({ area: areaName[f.area] ?? f.area, level: f.level, message: f.message, ...origin(info) });
  info.annotations.push({ type: 'Sản phẩm', description: `${report.products.onSale}/${report.products.total} đang bán` });
  await api.dispose();
  // Notices (e.g. sold out) go in the report but do not turn the run red.
  const problems = report.findings.filter((f) => f.level === 'problem').map((f) => f.message);
  expect(problems, problems.join('\n')).toEqual([]);
});
