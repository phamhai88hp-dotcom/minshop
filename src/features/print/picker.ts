// @ts-nocheck — browser script for /admin/in (workers-types clash with DOM types).
const form = document.getElementById('nt-print-form');
const list = document.getElementById('nt-print-list');
const count = document.getElementById('nt-print-count');
const msg = document.getElementById('nt-print-msg');
const ticked = () => list.querySelectorAll('input[name="sp"]:checked').length;
const update = () => { count.textContent = String(ticked()); msg.textContent = ''; };
list?.addEventListener('change', update);
document.getElementById('nt-print-filter')?.addEventListener('input', (e) => {
  const q = e.target.value.trim().toLowerCase();
  for (const li of list.children) li.hidden = !!q && !li.dataset.q.includes(q);
});
form?.addEventListener('submit', (e) => {
  const n = ticked();
  if (n === 0 || n > 60) { e.preventDefault(); msg.textContent = n === 0 ? 'Chọn ít nhất 1 sản phẩm.' : 'Chọn tối đa 60 sản phẩm.'; return; }
  // Quantities of unticked items would only make the link long.
  for (const box of list.querySelectorAll('input[name="sp"]:not(:checked)')) {
    const qty = form.querySelector(`input[name="sl_${box.value}"]`);
    if (qty) qty.disabled = true;
  }
});
// Coming back from the print view: re-enable the quantities.
window.addEventListener('pageshow', () => { for (const q of form.querySelectorAll('input[name^="sl_"]')) q.disabled = false; update(); });
