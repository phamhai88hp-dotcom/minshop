// @ts-nocheck -- browser-only (DOMParser/DecompressionStream); workers-types' DOM declarations clash.
// Browser-only: read the first sheet of an .xlsx file into rows of cell values,
// with no library. An .xlsx is a zip of XML files; the zip entries are inflated
// with the built-in DecompressionStream and the XML read with DOMParser.
// Numbers stay numbers (dates arrive as Excel serial numbers), text stays text.

interface Entry { name: string; method: number; offset: number; size: number }

function entries(buf: ArrayBuffer): Entry[] {
  const v = new DataView(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65_557); i--) {
    if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Không phải file Excel (.xlsx) hợp lệ.');
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const out: Entry[] = [];
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (v.getUint32(p, true) !== 0x02014b50) break;
    const method = v.getUint16(p + 10, true);
    const size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true), extra = v.getUint16(p + 30, true), comment = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(buf, p + 46, nameLen));
    const dataStart = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    out.push({ name, method, offset: dataStart, size });
    p += 46 + nameLen + extra + comment;
  }
  return out;
}

async function read(buf: ArrayBuffer, list: Entry[], name: string): Promise<string | null> {
  const e = list.find((x) => x.name === name);
  if (!e) return null;
  const raw = new Uint8Array(buf, e.offset, e.size);
  if (e.method === 0) return new TextDecoder().decode(raw);
  if (e.method !== 8) throw new Error('Kiểu nén Excel không hỗ trợ.');
  const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Response(stream).text();
}

const xml = (s: string) => new DOMParser().parseFromString(s, 'application/xml');
const local = (el: Element, tag: string) => Array.from(el.getElementsByTagNameNS('*', tag));

function colIndex(ref: string): number {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? 'A';
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export async function readXlsx(buf: ArrayBuffer): Promise<unknown[][]> {
  const list = entries(buf);
  const shared: string[] = [];
  const ss = await read(buf, list, 'xl/sharedStrings.xml');
  if (ss) for (const si of local(xml(ss).documentElement, 'si')) shared.push(local(si, 't').map((t) => t.textContent ?? '').join(''));
  // First sheet in workbook order, via its relationship id.
  let sheetPath = 'xl/worksheets/sheet1.xml';
  const wb = await read(buf, list, 'xl/workbook.xml');
  const rels = await read(buf, list, 'xl/_rels/workbook.xml.rels');
  if (wb && rels) {
    const first = local(xml(wb).documentElement, 'sheet')[0];
    const rid = first?.getAttribute('r:id') ?? first?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
    const target = local(xml(rels).documentElement, 'Relationship').find((r) => r.getAttribute('Id') === rid)?.getAttribute('Target');
    if (target) sheetPath = target.startsWith('/') ? target.slice(1) : 'xl/' + target.replace(/^\.\//, '');
  }
  const sheet = await read(buf, list, sheetPath);
  if (!sheet) throw new Error('File Excel không có trang tính nào.');
  const rows: unknown[][] = [];
  for (const row of local(xml(sheet).documentElement, 'row').slice(0, 2000)) {
    const out: unknown[] = [];
    for (const c of local(row, 'c')) {
      const i = colIndex(c.getAttribute('r') ?? 'A');
      if (i > 60) continue;
      const t = c.getAttribute('t');
      const v = local(c, 'v')[0]?.textContent ?? '';
      let val: unknown;
      if (t === 's') val = shared[Number(v)] ?? '';
      else if (t === 'inlineStr') val = local(c, 't').map((x) => x.textContent ?? '').join('');
      else if (t === 'str' || t === 'e') val = v;
      else if (t === 'b') val = v === '1';
      else val = v === '' ? '' : Number(v);
      out[i] = val;
    }
    for (let i = 0; i < out.length; i++) if (out[i] === undefined) out[i] = '';
    rows.push(out);
  }
  return rows;
}
