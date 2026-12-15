// @ts-nocheck -- browser-only. Workers-types' DOM declarations clash with the
// browser ones (append, Element…), as in external-page.ts; the logic it relies
// on (fillTemplate) lives in request-core.ts, which is type-checked and tested.
//
// Admin → Đơn hàng → Mẫu trả lời: fill templates for the chosen product, copy, edit.
import { fillTemplate, type TemplateProduct } from './request-core';

interface T { id: number; grp: string; title: string; body: string; position: number }
const data = JSON.parse(document.getElementById('rt-data')!.textContent || '{}') as { templates: T[]; products: TemplateProduct[]; origin: string; techniques: Record<string, string> };
const list = document.getElementById('rt-list')!;
const input = document.getElementById('rt-product') as HTMLInputElement;
let group = '';

const product = (): TemplateProduct | null => {
  const v = input.value.trim().toLowerCase();
  if (!v) return null;
  return data.products.find((p) => `${p.name} · ${p.sku}`.toLowerCase() === v)
    ?? data.products.find((p) => p.sku.toLowerCase() === v)
    ?? data.products.find((p) => p.name.toLowerCase().includes(v)) ?? null;
};

function render() {
  const p = product();
  list.replaceChildren();
  for (const t of data.templates.filter((x) => !group || x.grp === group)) {
    const card = document.createElement('article');
    card.className = 'rounded border border-line p-3';
    const h = document.createElement('h2'); h.className = 'text-sm font-medium'; h.textContent = `${t.grp} · ${t.title}`;
    const ta = document.createElement('textarea'); ta.rows = 5; ta.className = 'mt-2 block w-full rounded border border-line p-2 text-sm'; ta.setAttribute('aria-label', `Nội dung mẫu: ${t.title}`);
    ta.value = fillTemplate(t.body, p, data.origin, data.techniques);
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'mt-2 rounded bg-brand px-4 py-2 text-sm text-white'; btn.textContent = 'Sao chép';
    btn.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(ta.value); btn.textContent = 'Đã sao chép'; }
      catch { ta.select(); btn.textContent = 'Bôi đen sẵn, hãy sao chép tay'; }
      setTimeout(() => { btn.textContent = 'Sao chép'; }, 1500);
    });
    card.append(h, ta, btn);
    list.append(card);
  }
  if (!list.children.length) list.textContent = 'Chưa có mẫu nào trong nhóm này.';
}
input.addEventListener('input', render);
for (const b of document.querySelectorAll<HTMLButtonElement>('.rt-grp')) {
  b.addEventListener('click', () => {
    group = b.dataset.grp ?? '';
    for (const x of document.querySelectorAll('.rt-grp')) x.setAttribute('aria-pressed', String(x === b));
    render();
  });
}
render();

// ---------------------------------------------------------------- editing
async function send(body: Record<string, unknown>) {
  const r = await fetch('/api/admin/orders/templates', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error || 'Có lỗi, thử lại.');
}
function field(label: string, el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const l = document.createElement('label'); l.className = 'block text-sm'; l.textContent = label;
  el.value = value; el.className = 'mt-1 block w-full rounded border border-line p-2';
  l.append(el); return l;
}
function editor(t: T | null) {
  const box = document.createElement('div'); box.className = 'grid gap-2 rounded border border-line p-3';
  const grp = document.createElement('input'); grp.maxLength = 40;
  const title = document.createElement('input'); title.maxLength = 80;
  const body = document.createElement('textarea'); body.rows = 3; body.maxLength = 2000;
  const pos = document.createElement('input'); pos.type = 'number';
  const msg = document.createElement('p'); msg.className = 'text-sm'; msg.setAttribute('role', 'status');
  const save = document.createElement('button'); save.type = 'button'; save.className = 'rounded bg-brand px-4 py-2 text-white'; save.textContent = 'Lưu mẫu';
  save.addEventListener('click', async () => {
    save.disabled = true;
    try { await send({ id: t?.id ?? null, grp: grp.value, title: title.value, body: body.value, position: Number(pos.value) }); location.reload(); }
    catch (e) { msg.textContent = (e as Error).message; save.disabled = false; }
  });
  const row = document.createElement('div'); row.className = 'flex flex-wrap gap-2'; row.append(save);
  if (t) {
    const del = document.createElement('button'); del.type = 'button'; del.className = 'rounded border border-red-300 px-4 py-2 text-red-700'; del.textContent = 'Xoá';
    del.addEventListener('click', async () => {
      if (!window.confirm(`Xoá mẫu "${t.title}"?`)) return;
      try { await send({ action: 'delete', id: t.id }); location.reload(); } catch (e) { msg.textContent = (e as Error).message; }
    });
    row.append(del);
  }
  box.append(field('Nhóm (nút bấm)', grp, t?.grp ?? ''), field('Tên mẫu', title, t?.title ?? ''), field('Nội dung', body, t?.body ?? ''), field('Thứ tự', pos, String(t?.position ?? (data.templates.length + 1) * 10)), row, msg);
  return box;
}
const edit = document.getElementById('rt-edit')!;
for (const t of data.templates) edit.append(editor(t));
document.getElementById('rt-add')!.addEventListener('click', () => edit.prepend(editor(null)));
