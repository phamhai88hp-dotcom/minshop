// @ts-nocheck -- browser-only. The project compiles against Cloudflare
// workers-types, whose Element/DOMParser declarations clash with the DOM ones
// this page script uses (append, Option, DOMParser…); the pure logic it relies
// on lives in external-core.ts, which is type-checked and unit-tested.
//
// Admin → Đơn hàng → Nhập đơn ngoài: read a message / photo / Excel into
// order drafts, let the person fix them, then save with the evidence.
import {
  CHANNEL_LABELS, emptyDraft, findSku, mapSheet, parseCsv, sheetToDrafts,
  type CatalogEntry, type OrderDraft,
} from './external-core';
import { readXlsx } from './xlsx-read';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const catalog: CatalogEntry[] = JSON.parse($('nt-catalog').textContent || '[]');
const today = ($('nt-today') as HTMLTemplateElement).innerHTML.trim();
const fmt = (n: number) => n.toLocaleString('vi-VN');
const status = (msg: string, bad = false) => { const s = $('nt-status'); s.textContent = msg; s.className = 'mt-3 text-sm ' + (bad ? 'text-red-700' : 'text-muted'); };

// Current batch: drafts + the evidence that goes with them.
let kind: 'text' | 'image' | 'sheet' | 'manual' = 'manual';
let evidenceFile: File | null = null;
let evidenceText = '';
let aiProvider: string | null = null;
let fromPhoto = false;
// Opened from "Yêu cầu đặt hàng" → Tạo đơn: the request becomes the first draft.
const prefill = document.getElementById('nt-prefill');
let requestId: number | null = prefill ? Number(prefill.dataset.request) || null : null;

// ---------------------------------------------------------------- tabs
for (const b of document.querySelectorAll<HTMLButtonElement>('.nt-tab')) {
  b.addEventListener('click', () => {
    for (const x of document.querySelectorAll<HTMLButtonElement>('.nt-tab')) x.setAttribute('aria-selected', String(x === b));
    for (const p of document.querySelectorAll<HTMLElement>('[data-pane]')) p.hidden = p.dataset.pane !== b.dataset.tab;
    status('');
  });
}

// ----------------------------------------------------------- AI calls
async function post(path: string, body: unknown) {
  const r = await fetch('/api/admin/orders/external/' + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({ error: 'Máy chủ trả lời không đọc được.' }));
  if (!r.ok) throw new Error(d.error || 'Có lỗi, thử lại.');
  return d;
}

$('nt-read-text').addEventListener('click', async (ev) => {
  const btn = ev.currentTarget as HTMLButtonElement;
  const text = ($('nt-text') as HTMLTextAreaElement).value.trim();
  if (!text) return status('Hãy dán nội dung tin nhắn trước.', true);
  if (!confirmReplace()) return;
  btn.disabled = true; status('AI đang đọc tin nhắn… (khoảng 5–20 giây)');
  try {
    const d = await post('extract-text', { text });
    kind = 'text'; evidenceText = text; evidenceFile = null; aiProvider = d.provider; fromPhoto = false;
    show([d.draft]);
    status('AI đã điền xong. Kiểm tra từng ô rồi bấm Lưu.');
  } catch (e) { status((e as Error).message, true); }
  finally { btn.disabled = false; }
});

async function shrink(file: File): Promise<{ mime: string; base64: string }> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  const url = c.toDataURL('image/jpeg', 0.85);
  return { mime: 'image/jpeg', base64: url.slice(url.indexOf(',') + 1) };
}

$('nt-read-image').addEventListener('click', async (ev) => {
  const btn = ev.currentTarget as HTMLButtonElement;
  const file = ($('nt-image') as HTMLInputElement).files?.[0];
  if (!file) return status('Chọn hoặc chụp một ảnh trước.', true);
  if (!confirmReplace()) return;
  btn.disabled = true; status('AI đang đọc ảnh… (khoảng 10–30 giây)');
  try {
    const img = await shrink(file);
    const d = await post('extract-image', img);
    kind = 'image'; evidenceText = ''; aiProvider = d.provider; fromPhoto = true;
    // Keep the original as evidence; a very large photo is kept as the reduced copy.
    evidenceFile = file.size <= 10 * 1024 * 1024 ? file
      : new File([Uint8Array.from(atob(img.base64), (ch) => ch.charCodeAt(0))], (file.name || 'anh-don').replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' });
    show([d.draft]);
    status('AI đã điền từ ảnh. So từng ô với ảnh bên dưới rồi bấm Lưu.');
  } catch (e) { status((e as Error).message, true); }
  finally { btn.disabled = false; }
});

$('nt-sheet').addEventListener('change', async (ev) => {
  const input = ev.currentTarget as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  if (!confirmReplace()) { input.value = ''; return; }
  status('Đang đọc file…');
  try {
    const buf = await file.arrayBuffer();
    const rows = /\.csv$/i.test(file.name) || file.type === 'text/csv' ? parseCsv(new TextDecoder().decode(buf)) : await readXlsx(buf);
    const mapping = mapSheet(rows);
    if (!mapping) throw new Error('Không nhận ra cột nào. Dòng đầu cần có tên cột như Tên khách, SĐT, Mã SP, Số lượng, Giá.');
    const drafts = sheetToDrafts(rows, mapping, catalog);
    if (!drafts.length) throw new Error('File không có dòng đơn nào.');
    kind = 'sheet'; evidenceFile = file; evidenceText = ''; aiProvider = null; fromPhoto = false;
    show(drafts);
    const names: Record<string, string> = { phone: 'SĐT', qty: 'Số lượng', price: 'Giá', shipping: 'Phí ship', date: 'Ngày' };
    status(`Đọc được ${drafts.length} đơn.` + (mapping.dropped.length ? ` Bỏ qua cột ${mapping.dropped.map((d) => names[d] ?? d).join(', ')} vì giá trị không đúng dạng.` : ''));
  } catch (e) { status((e as Error).message, true); }
  finally { input.value = ''; } // the same file can be picked again
});

$('nt-blank').addEventListener('click', () => {
  if (kind !== 'manual') { if (!confirmReplace()) return; $('nt-orders').innerHTML = ''; }
  kind = 'manual'; evidenceFile = null; evidenceText = ''; aiProvider = null; fromPhoto = false;
  const d = emptyDraft(); d.lines.push({ sku: '', text: '', qty: 1, price: null });
  append(d); renderEvidence(); $('nt-review').hidden = false; $('nt-save').hidden = false;
});

function confirmReplace(): boolean {
  const n = $('nt-orders').querySelectorAll('.nt-order').length;
  return n === 0 || window.confirm(`Bỏ ${n} đơn đang xem lại (chưa lưu) để đọc nguồn mới?`);
}

// --------------------------------------------------------- review form
const input = (cls: string, attrs: Record<string, string>) => {
  const el = document.createElement('input');
  el.className = cls;
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
};
const field = 'mt-1 block w-full rounded border border-line p-2';

function lineRow(l: OrderDraft['lines'][number]): HTMLElement {
  const row = document.createElement('div');
  row.className = 'nt-line grid grid-cols-12 items-end gap-2 border-t border-line pt-2';
  const sku = input(field, { list: 'nt-skus', placeholder: 'Mã SP', 'aria-label': 'Mã sản phẩm', autocomplete: 'off' });
  sku.value = l.sku; sku.dataset.k = 'sku';
  const text = input(field, { placeholder: 'Tên món (như khách viết)', 'aria-label': 'Tên món' });
  text.value = l.text; text.dataset.k = 'text';
  const qty = input(field + ' tabular-nums', { type: 'number', min: '1', max: '1000', inputmode: 'numeric', 'aria-label': 'Số lượng', placeholder: 'SL' });
  qty.value = l.qty == null ? '' : String(l.qty); qty.dataset.k = 'qty';
  const price = input(field + ' tabular-nums', { type: 'number', min: '0', step: '1000', inputmode: 'numeric', 'aria-label': 'Đơn giá (đồng)', placeholder: 'Đơn giá' });
  price.value = l.price == null ? '' : String(l.price); price.dataset.k = 'price';
  const hint = document.createElement('p'); hint.className = 'nt-hint col-span-12 text-xs text-muted';
  const skip = input('', { type: 'checkbox' }); skip.dataset.k = 'skip_stock';
  const skipLabel = document.createElement('label'); skipLabel.className = 'col-span-8 text-xs sm:col-span-3'; skipLabel.append(skip, ' Không trừ kho');
  const del = document.createElement('button'); del.type = 'button'; del.textContent = 'Xoá dòng'; del.className = 'col-span-4 rounded border border-line px-2 py-2 text-xs sm:col-span-1';
  del.addEventListener('click', () => { const card = row.closest('.nt-order') as HTMLElement; row.remove(); refresh(card); });
  const wrap = (el: HTMLElement, cls: string) => { const d = document.createElement('div'); d.className = cls; d.append(el); return d; };
  row.append(wrap(sku, 'col-span-5 sm:col-span-2'), wrap(text, 'col-span-7 sm:col-span-3'), wrap(qty, 'col-span-4 sm:col-span-1'), wrap(price, 'col-span-8 sm:col-span-2'), skipLabel, del, hint);
  for (const el of [sku, qty, price, skip]) el.addEventListener('input', () => refresh(row.closest('.nt-order') as HTMLElement));
  return row;
}

function append(d: OrderDraft) {
  const card = document.createElement('article');
  card.className = 'nt-order rounded border border-line p-4';
  const ch = document.createElement('select'); ch.className = field; ch.dataset.k = 'channel'; ch.required = true;
  ch.append(new Option('— Chọn kênh —', ''), ...Object.entries(CHANNEL_LABELS).map(([k, v]) => new Option(v, k)));
  ch.value = d.channel;
  const date = input(field, { type: 'date', max: today, 'aria-label': 'Ngày đặt' }); date.value = d.date || today; date.dataset.k = 'date';
  const name = input(field, { 'aria-label': 'Tên khách', autocomplete: 'off' }); name.value = d.name; name.dataset.k = 'name';
  const phone = input(field, { type: 'tel', inputmode: 'tel', 'aria-label': 'Số điện thoại', autocomplete: 'off' }); phone.value = d.phone; phone.dataset.k = 'phone';
  const addr = input(field, { 'aria-label': 'Địa chỉ', autocomplete: 'off' }); addr.value = d.address; addr.dataset.k = 'address';
  const ship = input(field + ' tabular-nums', { type: 'number', min: '0', step: '1000', inputmode: 'numeric' }); ship.value = d.shipping == null ? '' : String(d.shipping); ship.dataset.k = 'shipping';
  const paid = document.createElement('select'); paid.className = field; paid.dataset.k = 'paid';
  paid.append(new Option('Chưa thanh toán (COD / thu sau)', 'no'), new Option('Đã thanh toán', 'yes'));
  paid.value = d.paid ? 'yes' : 'no';
  const note = input(field, { maxlength: '300' }); note.value = d.note; note.dataset.k = 'note';
  const ref = input(field, { maxlength: '40' }); ref.value = d.ref; ref.dataset.k = 'ref';
  const lab = (t: string, el: HTMLElement, cls = '') => { const l = document.createElement('label'); l.className = 'text-sm ' + cls; l.append(t, el); return l; };
  const head = document.createElement('div'); head.className = 'grid gap-3 sm:grid-cols-3';
  head.append(lab('Kênh bán *', ch), lab('Ngày đặt', date), lab('Mã đơn bên kênh (nếu có)', ref), lab('Tên khách', name), lab('SĐT', phone), lab('Địa chỉ giao', addr), lab('Phí ship (đồng)', ship), lab('Thanh toán', paid), lab('Ghi chú', note));
  const lines = document.createElement('div'); lines.className = 'nt-lines mt-4 grid gap-2';
  const lh = document.createElement('p'); lh.className = 'text-sm font-medium'; lh.textContent = 'Sản phẩm';
  lines.append(lh);
  for (const l of d.lines) lines.append(lineRow(l));
  const add = document.createElement('button'); add.type = 'button'; add.textContent = '+ Thêm món'; add.className = 'mt-2 rounded border border-line px-3 py-2 text-sm';
  add.addEventListener('click', () => { lines.append(lineRow({ sku: '', text: '', qty: 1, price: null })); refresh(card); });
  const foot = document.createElement('div'); foot.className = 'mt-3 flex flex-wrap items-center gap-3';
  const total = document.createElement('strong'); total.className = 'nt-total tabular-nums';
  const dup = document.createElement('label'); dup.className = 'nt-dup text-sm'; dup.hidden = true;
  const dupBox = input('', { type: 'checkbox' }); dupBox.dataset.k = 'allow_duplicate'; dup.append(dupBox, ' Vẫn lưu (đây là đơn khác)');
  const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = 'Bỏ đơn này'; remove.className = 'ml-auto rounded border border-line px-3 py-2 text-sm';
  remove.addEventListener('click', () => { card.remove(); updateSaveLabel(); });
  const res = document.createElement('p'); res.className = 'nt-result w-full text-sm';
  foot.append(total, dup, remove, res);
  card.append(head, lines, add, foot);
  for (const el of [ship]) el.addEventListener('input', () => refresh(card));
  $('nt-orders').append(card);
  refresh(card);
  updateSaveLabel();
}

/** Totals, stock warnings and web-price hints for one card. */
function refresh(card: HTMLElement) {
  if (!card) return;
  let sum = 0, missing = false;
  const need = new Map<string, number>();
  const rows = [...card.querySelectorAll<HTMLElement>('.nt-line')];
  for (const row of rows) {
    const v = (k: string) => (row.querySelector(`[data-k="${k}"]`) as HTMLInputElement);
    const hit = findSku(v('sku').value, catalog);
    const qty = Number(v('qty').value), price = v('price').value === '' ? NaN : Number(v('price').value);
    if (Number.isFinite(qty) && Number.isFinite(price)) sum += qty * price; else missing = true;
    if (hit && !v('skip_stock').checked) need.set(hit.sku, (need.get(hit.sku) ?? 0) + (qty || 0));
  }
  for (const row of rows) {
    const v = (k: string) => (row.querySelector(`[data-k="${k}"]`) as HTMLInputElement);
    const hint = row.querySelector('.nt-hint') as HTMLElement;
    const code = v('sku').value.trim();
    const hit = findSku(code, catalog);
    hint.replaceChildren();
    hint.className = 'nt-hint col-span-12 text-xs text-muted';
    if (code && !hit) { hint.textContent = `Mã "${code}" không có trong kho. Chọn mã đúng hoặc để trống (đơn vẫn lưu, không trừ kho).`; hint.className += ' text-red-700'; continue; }
    if (!hit) { if (!code) hint.textContent = 'Chưa có mã SP: đơn vẫn lưu được nhưng không trừ kho.'; continue; }
    hint.append(`${hit.name} · Giá web ${fmt(hit.price)} đ · Còn ${hit.available}. `);
    if (v('price').value === '') {
      const use = document.createElement('button'); use.type = 'button'; use.className = 'underline';
      use.textContent = 'Dùng giá web';
      use.addEventListener('click', () => { v('price').value = String(hit.price); refresh(card); });
      hint.append(use);
    }
    if (!v('skip_stock').checked && (need.get(hit.sku) ?? 0) > hit.available) {
      const warn = document.createElement('span'); warn.className = 'ml-1 text-red-700';
      warn.textContent = `Kho không đủ (cần ${need.get(hit.sku)}). Sửa số lượng, nhập thêm hàng, hoặc tích "Không trừ kho".`;
      hint.append(warn);
    }
  }
  const ship = Number((card.querySelector('[data-k="shipping"]') as HTMLInputElement).value || 0);
  (card.querySelector('.nt-total') as HTMLElement).textContent = missing ? 'Tổng: còn thiếu số lượng hoặc giá' : `Tổng: ${fmt(sum + ship)} đ`;
}

function show(drafts: OrderDraft[]) {
  $('nt-orders').innerHTML = '';
  for (const d of drafts) {
    if (!d.lines.length) d.lines.push({ sku: '', text: '', qty: null, price: null });
    append(d);
  }
  renderEvidence();
  $('nt-review').hidden = false;
  $('nt-save').hidden = false;
  $('nt-save-msg').textContent = '';
  $('nt-review').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function renderEvidence() {
  const box = $('nt-evidence'); box.replaceChildren();
  if (evidenceFile && evidenceFile.type.startsWith('image/')) {
    const img = document.createElement('img'); img.src = URL.createObjectURL(evidenceFile); img.alt = 'Ảnh đơn gốc';
    img.className = 'max-h-[28rem] w-auto rounded border border-line';
    box.append(img);
  }
  const p = document.createElement('p'); p.className = 'mt-1 text-xs text-muted';
  p.textContent = kind === 'manual' ? 'Nhập tay: không có bằng chứng kèm theo.'
    : `Bằng chứng lưu kèm: ${evidenceFile ? evidenceFile.name : 'nội dung tin nhắn'}.` + (fromPhoto ? ' AI đọc từ ảnh nên không tự đối chiếu được: so kỹ SĐT và giá.' : '');
  box.append(p);
}

function updateSaveLabel() {
  const n = $('nt-orders').querySelectorAll('.nt-order').length;
  $('nt-save').textContent = n > 1 ? `Lưu ${n} đơn` : 'Lưu đơn';
  if (!$('nt-orders').children.length) $('nt-review').hidden = true;
}

$('nt-channel-all').addEventListener('change', (ev) => {
  const v = (ev.currentTarget as HTMLSelectElement).value;
  if (!v) return;
  for (const s of document.querySelectorAll<HTMLSelectElement>('.nt-order [data-k="channel"]')) if (!s.value) s.value = v;
});

$('nt-clear').addEventListener('click', () => {
  if (!window.confirm('Bỏ hết các đơn đang xem lại?')) return;
  $('nt-orders').innerHTML = ''; updateSaveLabel();
});

function collect(card: HTMLElement) {
  const head = (k: string) => (card.querySelector(`[data-k="${k}"]`) as HTMLInputElement).value.trim();
  return {
    channel: head('channel'), date: head('date'), name: head('name'), phone: head('phone'), address: head('address'),
    shipping: head('shipping') === '' ? 0 : Number(head('shipping')), paid: head('paid') === 'yes', note: head('note'), ref: head('ref'),
    allow_duplicate: (card.querySelector('[data-k="allow_duplicate"]') as HTMLInputElement).checked,
    lines: [...card.querySelectorAll<HTMLElement>('.nt-line')].map((row) => {
      const x = (k: string) => row.querySelector(`[data-k="${k}"]`) as HTMLInputElement;
      return { sku: x('sku').value.trim(), text: x('text').value.trim(), qty: x('qty').value === '' ? '' : Number(x('qty').value), price: x('price').value === '' ? '' : Number(x('price').value), skip_stock: x('skip_stock').checked };
    }),
  };
}

$('nt-save').addEventListener('click', async (ev) => {
  const btn = ev.currentTarget as HTMLButtonElement;
  const cards = [...document.querySelectorAll<HTMLElement>('.nt-order')];
  if (!cards.length) return;
  const orders = cards.map(collect);
  const fd = new FormData();
  fd.set('payload', JSON.stringify({ orders, kind, ai_provider: aiProvider, request_id: requestId }));
  if (evidenceFile) fd.set('file', evidenceFile);
  else if (evidenceText) fd.set('text', evidenceText);
  btn.disabled = true; $('nt-save-msg').textContent = 'Đang lưu…';
  try {
    const r = await fetch('/api/admin/orders/external/save', { method: 'POST', body: fd });
    const d = await r.json().catch(() => ({ error: 'Máy chủ trả lời không đọc được.' }));
    if (!d.results) throw new Error(d.error || 'Không lưu được, thử lại.');
    let ok = 0;
    for (const res of d.results as Array<{ index: number; ok: boolean; ref?: string; url?: string; error?: string; duplicate?: string }>) {
      const card = cards[res.index];
      const p = card.querySelector('.nt-result') as HTMLElement;
      p.replaceChildren();
      if (res.ok) {
        ok++;
        // Keep the page's stock figures in step with what was just taken out.
        for (const row of card.querySelectorAll('.nt-line')) {
          const hit = findSku(row.querySelector('[data-k="sku"]').value, catalog);
          if (hit && !row.querySelector('[data-k="skip_stock"]').checked) hit.available -= Number(row.querySelector('[data-k="qty"]').value) || 0;
        }
        card.dataset.saved = '1';
        card.className = 'nt-order rounded border border-green-600 bg-green-50 p-4';
        const a = document.createElement('a'); a.href = res.url!; a.className = 'underline'; a.textContent = `Đã lưu đơn #${res.ref}`;
        p.append(a);
        for (const el of card.querySelectorAll<HTMLInputElement | HTMLButtonElement | HTMLSelectElement>('input,select,button')) el.disabled = true;
      } else if (res.error) {
        p.className = 'nt-result w-full text-sm text-red-700';
        p.textContent = res.error;
        if (res.duplicate) (card.querySelector('.nt-dup') as HTMLElement).hidden = false;
      }
    }
    const saved = [...document.querySelectorAll<HTMLElement>('.nt-order[data-saved="1"]')];
    const left = cards.length - saved.length;
    $('nt-save-msg').textContent = left ? `Đã lưu ${ok} đơn. Còn ${left} đơn cần sửa (xem dòng đỏ).` : `Đã lưu ${ok} đơn.`;
    // Saved cards leave the batch so a second press never saves them twice.
    for (const c of saved) { c.classList.remove('nt-order'); c.classList.add('nt-done'); }
    if (!left) { kind = 'manual'; evidenceFile = null; evidenceText = ''; requestId = null; }
    updateSaveLabelAfterSave(left);
  } catch (e) {
    $('nt-save-msg').textContent = (e as Error).message;
  } finally { btn.disabled = false; }
});

function updateSaveLabelAfterSave(left: number) {
  $('nt-save').textContent = left > 1 ? `Lưu ${left} đơn còn lại` : 'Lưu đơn';
  $('nt-save').hidden = left === 0;
}

if (prefill) {
  show([JSON.parse(prefill.textContent || '{}')]);
  status('Đã điền từ yêu cầu đặt hàng. Thêm phí ship, kiểm tra rồi bấm Lưu.');
}
