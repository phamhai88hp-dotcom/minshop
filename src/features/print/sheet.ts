// @ts-nocheck — browser script for /admin/in/xem (workers-types clash with DOM types).
// 1. Each photo frame gets the product photo whose shape is closest to the frame
//    (photos are only scaled, never cropped or edited: object-fit: contain).
// 2. On a phone the A4 sheets are zoomed to fit the screen; printing uses 100%.
for (const frame of document.querySelectorAll('.ph[data-photos]')) {
  const urls = JSON.parse(frame.dataset.photos || '[]');
  if (urls.length < 2) continue;
  const box = frame.getBoundingClientRect();
  const want = box.width && box.height ? box.width / box.height : Number(frame.dataset.ratio) || 1;
  Promise.all(urls.map((u) => new Promise((ok) => { const i = new Image(); i.onload = () => ok({ u, r: i.naturalWidth / i.naturalHeight }); i.onerror = () => ok(null); i.src = u; })))
    .then((found) => {
      // The first photo is the one the shop chose as main: keep it unless another fits clearly better.
      const score = (r) => Math.abs(Math.log(r / want));
      let best = found[0];
      for (const f of found) if (f && (!best || score(f.r) < score(best.r) - 0.1)) best = f;
      if (best) frame.querySelector('img').src = best.u;
    });
}
const fit = () => {
  const sheet = document.querySelector('.sheet');
  if (!sheet) return;
  const z = Math.min(1, (window.innerWidth - 16) / sheet.offsetWidth);
  for (const s of document.querySelectorAll('.sheet')) s.style.zoom = String(z);
};
fit();
window.addEventListener('resize', fit);
document.getElementById('nt-print')?.addEventListener('click', () => window.print());
