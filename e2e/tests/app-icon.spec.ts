import { expect, test, type Page } from '@playwright/test';

// Home-screen icons: the Admin (from its login page) and the shop each install
// as their own app with the Nguyệt Thư logo. Read-only: no login, no data.

async function headTags(page: Page) {
  return page.evaluate(() => ({
    manifest: document.querySelector('link[rel=manifest]')?.getAttribute('href') ?? null,
    appleIcon: document.querySelector('link[rel=apple-touch-icon]')?.getAttribute('href') ?? null,
    appleTitle: document.querySelector('meta[name=apple-mobile-web-app-title]')?.getAttribute('content') ?? null,
  }));
}

const apps = [
  { name: 'Admin', url: '/admin/login', manifest: '/admin.webmanifest', title: 'NT Quản trị', display: 'standalone', start: '/admin' },
  { name: 'web khách', url: '/', manifest: '/manifest.webmanifest', title: 'Nguyệt Thư', display: 'minimal-ui', start: '/' },
];

for (const app of apps) {
  test(`Icon màn hình chính: ${app.name} có logo Nguyệt Thư và cài được như app`, async ({ page, request, browserName }) => {
    await page.goto(app.url);
    const tags = await headTags(page);
    expect(tags.manifest).toBe(app.manifest);
    expect(tags.appleTitle).toBe(app.title);
    expect(tags.appleIcon).toBeTruthy();

    const res = await request.get(app.manifest);
    expect(res.status()).toBe(200);
    const m = await res.json();
    expect(m.short_name).toBe(app.title);
    expect(m.display).toBe(app.display);
    expect(m.start_url).toBe(app.start);
    for (const src of [tags.appleIcon!, ...m.icons.map((i: { src: string }) => i.src)]) {
      const icon = await request.get(src);
      expect(icon.status(), src).toBe(200);
      expect(icon.headers()['content-type'], src).toContain('image/png');
    }

    // Chrome on Android: ask the browser itself whether it would install the page.
    if (browserName === 'chromium') {
      const cdp = await page.context().newCDPSession(page);
      const parsed = await cdp.send('Page.getAppManifest');
      expect(parsed.errors).toEqual([]);
      const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
      expect(installabilityErrors).toEqual([]);
    }
  });
}
