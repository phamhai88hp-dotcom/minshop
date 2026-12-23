// Đo game/ứng dụng vẽ canvas chạy trong trình duyệt: độ mượt, giật, bộ nhớ, lệnh vẽ, dung lượng.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch, loadPlaywright, penalty, quantile } from './lib.mjs';

/** Chạy trong trang, trước mã của game. */
function probe() {
  const kt = (window.__game = { frames: [], work: [], draws: 0, perFrame: [], on: false });
  const raf = window.requestAnimationFrame.bind(window);
  // Nhiều hàm có thể cùng xin một khung hình (cùng mốc thời gian t): gộp lại thành một khung.
  let cur = null, cost = 0;
  window.requestAnimationFrame = (fn) => raf((t) => {
    if (t !== cur) {
      if (cur !== null && kt.on) { kt.frames.push(t - cur); kt.work.push(cost); kt.perFrame.push(kt.draws); }
      cur = t; cost = 0; kt.draws = 0;
    }
    const s = performance.now();
    try { fn(t); } finally { cost += performance.now() - s; }
  });
  for (const C of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
    if (!C) continue;
    for (const n of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) {
      const f = C.prototype[n]; if (!f) continue;
      C.prototype[n] = function (...a) { kt.draws++; return f.apply(this, a); };
    }
  }
}

export function scoreGame(m) {
  const p = penalty();
  // Game chỉ có 16,7 ms mỗi khung để đạt 60 hình/giây; chừa 1/3 cho phần vẽ của máy.
  p.hit(m.cpuP95 > 33 ? 30 : m.cpuP95 > 16.7 ? 20 : m.cpuP95 > 11 ? 8 : 0, `Tính toán mỗi khung hình mất ${m.cpuP95.toFixed(1)} ms ở lúc nặng (nên ≤ 11)`);
  p.hit(m.giatCPU > 5 ? 20 : m.giatCPU > 1 ? 10 : 0, `${m.giatCPU.toFixed(1)}% khung hình bị khựng trên 50 ms do mã game (nên ≤ 1%)`);
  if (m.coGPU) p.hit(m.fps < 30 ? 20 : m.fps < 50 ? 10 : 0, `Chỉ đạt ${Math.round(m.fps)} hình/giây (nên ≥ 50)`);
  p.hit(m.tangMB > 20 ? 20 : m.tangMB > 5 ? 10 : 0, `Bộ nhớ tăng ${m.tangMB.toFixed(1)} MB trong ${m.giay} giây chơi (nghi rò rỉ)`);
  p.hit(m.lenhVe > 500 ? 15 : m.lenhVe > 200 ? 8 : 0, `${m.lenhVe} lệnh vẽ mỗi khung hình (nên ≤ 200 trên điện thoại)`);
  p.hit(m.taiMB > 30 ? 20 : m.taiMB > 10 ? 10 : m.taiMB > 5 ? 4 : 0, `Phải tải ${m.taiMB.toFixed(1)} MB mới chơi được (nên ≤ 5)`);
  p.hit(Math.min(20, 10 * m.loi.length), `Lỗi JS khi chơi: ${m.loi.slice(0, 3).join(' | ')}`);
  return p.done();
}

export async function auditGame({ url, out, cfg = {}, seconds = 20 }) {
  mkdirSync(join(out, 'anh'), { recursive: true });
  const { devices } = loadPlaywright();
  const { defaultBrowserType, ...pixel } = devices['Pixel 7'];
  const browser = await launch({ args: ['--enable-precise-memory-info'] });
  const unmeasured = [];
  let m;
  try {
    const ctx = await browser.newContext(pixel);
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    let bytes = 0; const loi = new Set();
    await cdp.send('Network.enable');
    cdp.on('Network.loadingFinished', (e) => { bytes += e.encodedDataLength; });
    page.on('pageerror', (e) => loi.add(e.message.slice(0, 120)));
    await page.addInitScript(probe);
    await page.goto(new URL(cfg.trang ?? '', url).href, { waitUntil: 'load', timeout: 60000 });
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    const canvas = page.locator('canvas').first();
    await canvas.waitFor({ timeout: 10000 }).catch(() => {});
    for (const s of cfg.batDau ?? []) await (s.startsWith('css=') ? page.locator(s.slice(4)) : page.getByText(s)).first().click({ timeout: 5000 });
    const box = (await canvas.boundingBox().catch(() => null)) ?? { x: 0, y: 0, ...page.viewportSize() };
    if (!cfg.batDau) await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    const gpu = await page.evaluate(() => {
      const g = document.createElement('canvas').getContext('webgl'); if (!g) return 'không có WebGL';
      const x = g.getExtension('WEBGL_debug_renderer_info'); return x ? g.getParameter(x.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER);
    });
    const coGPU = !/swiftshader|llvmpipe|software|không có/i.test(gpu);
    // CPU chậm đi 4 lần: gần với điện thoại tầm trung.
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const heap = async () => { await cdp.send('HeapProfiler.collectGarbage'); await cdp.send('HeapProfiler.collectGarbage'); return (await cdp.send('Runtime.getHeapUsage')).usedSize / 1048576; };
    // Thao tác giả lập cố định (không ngẫu nhiên) để lần trước và lần sau so được với nhau.
    const keys = cfg.phim ?? ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'Space', 'ArrowDown'];
    const play = async (ms) => {
      const end = Date.now() + ms;
      for (let i = 0; Date.now() < end; i++) {
        const k = keys[i % keys.length];
        await page.keyboard.down(k); await page.waitForTimeout(120); await page.keyboard.up(k);
        if (cfg.cham !== false) await page.touchscreen.tap(box.x + box.width * (0.2 + 0.6 * ((i * 7) % 10) / 10), box.y + box.height * (0.3 + 0.5 * ((i * 3) % 10) / 10));
        await page.waitForTimeout(80);
      }
    };
    await play(4000); // cho game nạp xong trước khi lấy mốc
    const h0 = await heap();
    await page.evaluate(() => { window.__game.on = true; });
    await play(seconds * 1000);
    const g = await page.evaluate(() => { window.__game.on = false; return { frames: window.__game.frames, work: window.__game.work, perFrame: window.__game.perFrame }; });
    const h1 = await heap();
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await page.screenshot({ path: join(out, 'anh/game.png') }).catch(() => {});
    // Chưa vào được game thì là chưa đo được, không phải game 0 điểm.
    if (g.frames.length < 30) throw new Error(`Game gần như không vẽ (${g.frames.length} khung hình trong ${seconds} giây); có thể chưa bắt đầu: khai "game.batDau" trong kiem-thu.json`);
    const sum = g.frames.reduce((a, b) => a + b, 0);
    m = {
      fps: 1000 * g.frames.length / sum, cpuP50: quantile(g.work, 0.5), cpuP95: quantile(g.work, 0.95),
      giatCPU: 100 * g.work.filter((x) => x > 50).length / g.work.length, tangMB: h1 - h0, boNhoMB: h1,
      lenhVe: quantile(g.perFrame, 0.95), taiMB: bytes / 1048576, loi: [...loi], giay: seconds, gpu, coGPU,
    };
    if (!coGPU) unmeasured.push(`Số hình/giây thật và sức nặng phần vẽ: máy này không có card đồ hoạ (đo được ${Math.round(m.fps)} hình/giây nhưng không tính điểm)`);
  } finally { await browser.close(); }
  unmeasured.push('Pin, độ nóng, cảm giác chơi trên điện thoại thật');
  return { ...m, ...scoreGame(m), unmeasured };
}
