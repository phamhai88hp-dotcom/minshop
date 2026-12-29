import { expect, test, request as pwRequest, type Page } from '@playwright/test';
import { QA_NAME_PREFIX, QA_SKU_PREFIX, credentials, fixture, login, qaItems, uploadsFinished, watchPageErrors, type QaItem } from '../lib';

// The flows Hải uses on the phone, checked on the live shop after each deploy.
// Every product made here is hidden (not for sale), carries a QA-E2E- SKU and a
// "[QA tự động]" name, and is removed by global-teardown.ts, pass or fail.

test.describe.configure({ mode: 'serial' });

let page: Page;
let pageErrors: string[] = [];
let created: QaItem | null = null;
let driveReady = false;

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  pageErrors = watchPageErrors(page);
});
test.afterAll(async () => {
  await page?.close();
});
test.afterEach(async ({}, info) => {
  if (pageErrors.length) {
    const errs = pageErrors.splice(0);
    if (info.status === 'passed') throw new Error('Trang báo lỗi JavaScript: ' + errs.join(' | '));
  }
  // Failure screenshots come from the shared page, not the per-test one.
  // Never photograph pages that can list customers or orders (the repo and its artifacts are public).
  const customerPage = page && !page.isClosed() && /^\/admin(\/?$|\/?\?|\/(orders|customers|audit|bao-cao)(\/|\?|$))/.test(new URL(page.url()).pathname + new URL(page.url()).search);
  if (info.status !== info.expectedStatus && page && !page.isClosed() && !customerPage) {
    await info.attach('man-hinh-luc-loi', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
  }
});

test('Đăng nhập: sai mật khẩu báo lỗi rõ ràng, đúng mật khẩu vào được Admin', async () => {
  const { user } = credentials();
  await page.goto('/admin/login');
  await page.getByLabel('Tên đăng nhập').fill(user);
  await page.getByLabel('Mật khẩu').fill('sai-mat-khau-' + Date.now());
  await page.getByRole('button', { name: 'Đăng nhập' }).click();
  await expect(page.getByText('Tên đăng nhập hoặc mật khẩu không đúng.')).toBeVisible();
  await login(page);
});

test('Thêm sản phẩm mới: AI điền form, có ảnh và video, bấm Thêm thì lưu được', async ({}, info) => {
  await page.goto('/admin/products/new');
  await expect(page.getByRole('heading', { name: 'Thêm sản phẩm mới' })).toBeVisible();
  const form = page.locator('form[action="/api/admin/products"]');

  // 1. AI đọc mô tả và điền các ô. (QA_LOCAL_NO_AI=1 only for a local dev server without AI keys.)
  // The button may be retired in favour of fully automatic AI after Save; then this step is noted, not failed.
  const aiButton = form.getByRole('button', { name: 'AI đọc mô tả và điền các ô bên dưới' });
  const hasAiButton = (await aiButton.count()) > 0;
  if (!hasAiButton) info.annotations.push({ type: 'AI điền form', description: 'Không còn nút AI trên form (AI chạy tự động sau khi lưu)' });
  if (!process.env.QA_LOCAL_NO_AI && hasAiButton) {
    await form.locator('#description').fill('binh hut loc men lam cao 30 phan, mieng 12, than 20, vuot tay, nang 1.2kg');
    await aiButton.click();
    const fill = form.locator('#nt-fill-result');
    await expect
      .poll(async () => ((await fill.innerText()).trim() && !(await fill.innerText()).includes('AI đang đọc') ? 'xong' : 'chờ'), {
        message: 'AI điền form không trả lời trong 90 giây',
        timeout: 90_000,
      })
      .toBe('xong');
    const aiError = await fill.locator('.text-red-700').allInnerTexts();
    // Every free AI out of quota is a provider limit, not a broken website:
    // note it on the report and go on (Hải still fills the form by hand).
    const quotaOut = aiError.some((t) => t.includes('AI tạm hết lượt miễn phí'));
    if (quotaOut) info.annotations.push({ type: 'AI điền form', description: 'Cảnh báo: mọi AI miễn phí đang hết lượt, bỏ qua bước này' });
    else {
      expect(aiError, 'AI điền form báo lỗi: ' + aiError.join(' ')).toEqual([]);
      await expect(fill).toContainText('AI đã điền');
      await expect(form.locator('[name="height_mm"]'), 'AI không điền chiều cao (30 phân = 300 mm)').toHaveValue('300');
    }
  }

  // 2. The fields a person always fills, with the QA marks.
  const sku = (QA_SKU_PREFIX + info.project.name.slice(0, 1) + Date.now().toString(36)).toUpperCase();
  const name = `${QA_NAME_PREFIX} Bình thử ${info.project.name} ${new Date().toISOString().slice(0, 16)}`;
  const category = form.locator('#sku-category');
  if (!(await category.inputValue())) await category.selectOption({ index: 1 });
  await form.locator('#sku').fill(sku);
  await form.locator('#name').fill(name);
  await form.locator('#price').fill('1000');
  await form.locator('#stock').fill('0');
  if (!(await form.locator('#weight').inputValue())) await form.locator('#weight').fill('1');
  // Hidden from customers: never "Đăng bán".
  await form.getByLabel('Đăng bán sản phẩm').uncheck();

  // 3. Photo + phone video. With Drive connected there is one field for both.
  const driveField = form.locator('#nt-originals');
  driveReady = (await driveField.count()) > 0;
  info.annotations.push({ type: 'Ô tải ảnh', description: driveReady ? 'Google Drive (ảnh + video)' : 'Ảnh lên R2 (Drive chưa kết nối, video không tải được)' });
  if (driveReady) {
    await driveField.setInputFiles([fixture('qa-photo.jpg'), fixture('qa-video.mov')]);
    // Stills from the video: wait until the browser finished (or gave up, which is allowed).
    await expect(form.locator('#nt-frames')).not.toContainText('đang lấy ảnh', { timeout: 60_000 });
  } else {
    await form.locator('#image').setInputFiles(fixture('qa-photo.jpg'));
  }

  // 4. Bấm "Thêm sản phẩm mới": must leave the form (saved) or show an error, never sit silent.
  await form.getByRole('button', { name: 'Thêm sản phẩm mới' }).click();
  // Saved = the description step, or the product list (the server answers
  // /admin/products?created=<id> when the form hands its files to the background queue).
  const target = /\/admin\/(content-drafts\?item=.+created=1|products\/?(\?created=[^&#]+)?$)/;
  try {
    // Either the page moves on, or it says "Đã lưu" in place.
    await Promise.race([
      page.waitForURL(target, { timeout: 150_000 }),
      page.getByText(/^Đã lưu/).first().waitFor({ state: 'visible', timeout: 150_000 }),
    ]);
  } catch {
    const status = (await page.locator('#nt-originals-status, #nt-originals-log, .bg-red-50').allInnerTexts().catch(() => [])).join(' / ');
    throw new Error('Bấm "Thêm sản phẩm mới" nhưng không lưu được. Trên màn hình: ' + (status || '(không có thông báo nào)') + ' · URL: ' + page.url());
  }

  // Files that this browser could not queue were sent while the form waited: any
  // line other than "<tên>: đã lên Drive…" is a failed file.
  const bad = page.url().includes('/new') ? (await page.locator('#nt-originals-log').innerText()).split('\n').filter((l) => l.trim() && !l.includes('đã lên Drive')) : [];
  expect(bad, 'Lưu được sản phẩm nhưng ảnh/video không lên hết').toEqual([]);

  // 5. Saved, hidden, with the photo attached.
  const items = await qaItems(page.request);
  created = items.find((i) => i.sku.toUpperCase() === sku) ?? null;
  expect(created, 'Không tìm thấy sản phẩm vừa thêm').not.toBeNull();
  expect(created!.active, 'Sản phẩm kiểm tra phải ở trạng thái ẩn').toBe(0);

  // 6. The files go up in the background: walk to other pages meanwhile, then
  // ask the server (not the screen) that photo and video both reached Drive.
  if (driveReady) {
    await page.waitForURL(target);
    for (const path of ['/admin/categories', '/admin/products']) await page.goto(path);
    await uploadsFinished(page);
    const files = await (await page.request.get('/api/admin/nt-media/status?item=' + created!.public_id)).json();
    for (const name of ['qa-photo.jpg', 'qa-video.mov']) {
      expect(files.find((f: { original_name: string }) => f.original_name === name)?.state, name + ' chưa lên Drive').toBe('verified');
    }
  }
});

test('Sản phẩm thử không hiện cho khách', async ({ baseURL }) => {
  test.skip(!created, 'Chưa thêm được sản phẩm thử ở bước trước');
  const guest = await pwRequest.newContext({ baseURL });
  try {
    expect((await guest.get('/products/' + created!.slug, { maxRedirects: 0 })).status(), 'Khách mở được trang sản phẩm thử').toBe(404);
    expect((await guest.get('/api/products/' + created!.slug)).status(), 'API công khai trả về sản phẩm thử').toBe(404);
    for (const path of ['/products', '/search?q=' + encodeURIComponent(created!.sku), '/sitemap.xml']) {
      const html = await (await guest.get(path)).text();
      expect(html.includes(QA_NAME_PREFIX) || html.includes(created!.slug), path + ' đang hiện sản phẩm thử').toBe(false);
    }
  } finally {
    await guest.dispose();
  }
});

test('Thanh tải ngầm không che nút Ghi phiếu ở trang Kho (chỉ xem, không ghi)', async () => {
  // 2026-12-24: the bar covered the button and the tap waited until the bar hid.
  // A refused file keeps the bar up without sending anything; nothing is tapped, no slip is written.
  await page.goto('/admin/inventory');
  test.skip((await page.locator('#nt-upload-bar').count()) === 0, 'Tài khoản không có quyền Ảnh');
  const id = await page.evaluate(async () => {
    const store = await import('/nt-media/upload-store.mjs' as string);
    const job = await store.addDraft(new File(['x'], 'qa.jpg', { type: 'image/jpeg' }));
    await store.updateJobs([job], { state: 'failed', why: 'Kiểm tra tự động' });
    localStorage.setItem('nt-uploads', '1');
    return job;
  });
  try {
    await page.reload();
    await expect(page.locator('#nt-upload-bar')).toBeVisible();
    // Scroll the button to the bottom edge, as the browser does before a tap, then see what a finger would hit.
    const hit = await page.locator('form[action="/api/admin/inventory"] button[type=submit]').first().evaluate((el) => {
      el.closest('form')!.style.marginTop = innerHeight + 'px'; // below the fold on every phone size
      scrollTo({ top: 0, behavior: 'instant' });
      el.scrollIntoView({ block: 'end', behavior: 'instant' });
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return el === top || el.contains(top) ? 'nút' : top?.closest('[id]')?.id || top?.tagName || 'ngoài màn hình';
    });
    expect(hit, 'Nút Ghi phiếu bị che bởi').toBe('nút');
  } finally {
    await page.evaluate(async (job) => (await import('/nt-media/upload-store.mjs' as string)).removeJob(job), id);
  }
});

test('Nạp ảnh gốc: tải ảnh lên Google Drive cho một SKU', async ({}, info) => {
  test.skip(!created, 'Chưa thêm được sản phẩm thử ở bước trước');
  await page.goto('/admin/media-intake');
  const summary = await page.locator('details summary').first().innerText();
  const ready = summary.includes('Drive đã kết nối') && summary.includes('Supabase đã cấu hình');
  info.annotations.push({ type: 'Kết nối', description: summary.replace(/\s+/g, ' ') });
  test.skip(!ready, 'Drive hoặc Supabase chưa kết nối: ' + summary);
  await page.locator('#nt-item').selectOption(created!.public_id);
  await page.locator('#nt-files').setInputFiles(fixture('qa-photo-2.jpg'));
  await page.getByRole('button', { name: 'Tải trực tiếp lên Drive' }).click();
  await expect(page.locator('#nt-log'), 'Ảnh không lên được Drive').toContainText('qa-photo-2.jpg: đã lên Drive', { timeout: 120_000 });
  await expect(page.locator('#nt-results')).toContainText('qa-photo-2.jpg');
});

test('Lưu cấu hình (Nạp ảnh gốc → Thiết lập kết nối): báo lỗi key sai, lưu không đổi gì thì thành công', async () => {
  await page.goto('/admin/media-intake');
  const setup = page.locator('details').first();
  if (!(await setup.evaluate((d) => (d as HTMLDetailsElement).open))) await setup.locator('summary').click();
  const config = page.locator('#nt-config');
  // A key with a space is refused before anything is saved or sent to Google.
  await config.locator('[name="geminiKey"]').fill('khong hop le co dau cach 1234567890');
  await config.getByRole('button', { name: 'Lưu cấu hình' }).click();
  await expect(page.locator('#nt-log')).toContainText('Gemini API key không hợp lệ');
  // All fields blank = keep everything; the page reloads on success.
  await page.reload();
  if (!(await setup.evaluate((d) => (d as HTMLDetailsElement).open))) await setup.locator('summary').click();
  const reloaded = page.waitForEvent('load', { timeout: 30_000 });
  await config.getByRole('button', { name: 'Lưu cấu hình' }).click();
  await reloaded.catch(async () => {
    throw new Error('Lưu cấu hình không thành công: ' + (await page.locator('#nt-log').innerText()));
  });
  await expect(page.locator('#nt-log')).toHaveText('');
});

test('Đơn ngoài web: AI đọc tin nhắn và đọc file CSV, không lưu đơn nào', async ({}, info) => {
  // Reads only: nothing is saved, so no order, stock or Sheet row is created on the live shop.
  // The message is made up (no real customer). Failure screenshots of this page are skipped (orders path).
  await page.goto('/admin/orders/nhap-ngoai');
  await expect(page.getByRole('heading', { name: 'Đơn ngoài web' })).toBeVisible();
  await page.locator('#nt-text').fill('Chị Thử Nghiệm 0900 000 001, số 1 đường Kiểm Tra, Huế. Lấy 2 bình gốm giá 150k, ship 25k, chưa thanh toán.');
  await page.getByRole('button', { name: 'AI đọc tin nhắn' }).click();
  const status = page.locator('#nt-status');
  await expect.poll(async () => ((await status.innerText()).includes('đang đọc') ? 'chờ' : 'xong'), { timeout: 90_000 }).toBe('xong');
  const msg = await status.innerText();
  // Printed so the deploy log shows whether the AI really read the message.
  console.log('[Đơn ngoài web] ' + info.project.name + ': ' + msg);
  if (/chưa đọc được|chưa được bật/.test(msg)) {
    info.annotations.push({ type: 'AI đọc đơn', description: msg });
  } else {
    const card = page.locator('.nt-order').first();
    await expect(card.locator('[data-k=phone]')).toHaveValue('0900000001');
    await expect(card.locator('[data-k=price]').first()).toHaveValue('150000');
    await expect(card.locator('[data-k=shipping]')).toHaveValue('25000');
    info.annotations.push({ type: 'AI đọc đơn', description: `Tên: ${await card.locator('[data-k=name]').inputValue()} · Địa chỉ: ${await card.locator('[data-k=address]').inputValue()}` });
  }
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'File Excel / CSV' }).click();
  await page.locator('#nt-sheet').setInputFiles({
    name: 'don-thu.csv', mimeType: 'text/csv',
    buffer: Buffer.from('Mã đơn,Kênh,Tên khách,SĐT,Địa chỉ,Mã SP,Số lượng,Giá\nT1,Zalo,Khách Thử,0900000002,Huế,,1,100000\nT2,Facebook,Khách Thử Hai,0900000003,Huế,,2,50000\n'),
  });
  await expect(status).toHaveText('Đọc được 2 đơn.');
  await expect(page.locator('.nt-order')).toHaveCount(2);
  await expect(page.locator('.nt-order').nth(1).locator('[data-k=channel]')).toHaveValue('facebook');
});

test('Bán hàng: link đặt hàng, yêu cầu đặt hàng, mẫu trả lời (chỉ xem, không gửi)', async () => {
  // Read-only: the public form is opened but never sent, so no request is stored on the live shop.
  await page.goto('/dat-hang');
  await expect(page.getByRole('heading', { name: 'Đặt hàng' })).toBeVisible();
  await expect(page.locator('select[name=province] option')).toHaveCount(35); // "— Chọn —" + 34 tỉnh/thành
  await expect(page.getByRole('button', { name: 'Gửi yêu cầu đặt hàng' })).toBeVisible();
  await page.goto('/admin/orders/yeu-cau');
  await expect(page.getByRole('heading', { name: 'Yêu cầu đặt hàng', level: 1 })).toBeVisible();
  await page.goto('/admin/orders/mau-tra-loi');
  await expect(page.getByRole('heading', { name: 'Mẫu trả lời khách' })).toBeVisible();
  await page.locator('.rt-grp[data-grp="Chốt đơn"]').click();
  await expect(page.locator('#rt-list textarea').first()).toHaveValue(/\/dat-hang/);
});

test('Báo cáo: bán hàng, tồn kho và vốn, việc chờ xử lý (chỉ xem)', async () => {
  await page.goto('/admin/bao-cao?ky=30d');
  await expect(page.getByRole('heading', { name: 'Báo cáo', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Bán hàng · 30 ngày' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Tồn kho và vốn' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Chờ anh/chị xử lý' })).toBeVisible();
});
