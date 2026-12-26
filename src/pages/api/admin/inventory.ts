import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { purgeCacheTags } from '../../../features/cache/purge';
import { CACHE_TAG } from '../../../features/cache/tags';
import { slipOperation } from '../../../features/inventory/slip';
/**
 * Phiếu kho: only two kinds, Xuất (out) and Nhập (in). Every signed-in Admin
 * user may write one (Hải 2026-12-18); the physical count stays with 'Kho'.
 * Web orders and "Đơn ngoài web" move stock on their own pages.
 */
export const POST: APIRoute = async ({request,redirect,locals}) => {
  const f=await request.formData();
  const val=(k:string)=>String(f.get(k)??'').trim();
  const back=(msg:string,ok=false)=>redirect('/admin/inventory?'+(ok?'saved':'error')+'='+encodeURIComponent(msg),303);
  const type=val('type'), item=val('item'), id=val('command_id'), note=val('note'), ref=val('reference');
  if(type!=='out'&&type!=='in') return back('Chọn Xuất hoặc Nhập.');
  const plan=slipOperation(type,val('channel'),val('source'));
  if(!plan) return back('Chọn xuất cho đâu (bán lẻ, Facebook, TikTok…).');
  const rawQty=val('qty'), rawPrice=val(type==='out'?'price_out':'price_in').replace(/[.,\s]/g,'');
  const qty=Number(rawQty), price=rawPrice===''?null:Number(rawPrice);
  if(!/^[-a-z0-9_]{8,80}$/i.test(item)||!/^[0-9a-f-]{36}$/i.test(id)) return back('Chọn sản phẩm rồi ghi lại.');
  if(!/^\d+$/.test(rawQty)||qty<1||qty>1000000) return back('Số lượng phải từ 1 trở lên.');
  if(price!==null&&(!/^\d+$/.test(rawPrice)||!Number.isSafeInteger(price)||price>1000000000)) return back('Giá không hợp lệ.');
  if(note.length>300||ref.length>100||plan.source.length>100) return back('Lý do, mã đơn hoặc nguồn nhập quá dài.');
  const by=locals.adminUser?.username??'';
  const prior=await env.DB.prepare('SELECT item_id,operation,qty FROM nt_stock_commands WHERE command_id=?').bind(id).first<{item_id:string;operation:string;qty:number}>();
  if(prior) return prior.item_id===item&&prior.operation===plan.op&&prior.qty===qty?back('Phiếu đã được ghi trước đó.',true):back('Mã phiếu đã dùng, tải lại trang rồi ghi.');
  const u=await env.DB.prepare('SELECT available,product_id FROM nt_stock_units WHERE item_id=?').bind(item).first<{available:number;product_id:string}>();
  if(!u) return back('Sản phẩm không còn trong kho.');
  const after=u.available+(type==='in'?qty:-qty);
  if(after<0) return back(`Không đủ hàng: chỉ còn ${u.available}.`);
  const cols='command_id,item_id,operation,qty,channel,reference,note,price_vnd,before_qty,after_qty';
  const base=[id,item,plan.op,qty,plan.channel,ref,note,price,u.available,after];
  try {
    await env.DB.prepare(`INSERT INTO nt_stock_commands(${cols},source,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).bind(...base,plan.source,by).run()
      // The PR preview runs on the live database before migration 0054 exists; keep the source in the note there.
      .catch((e:unknown)=>{ if(!/no such column|has no column/i.test(String(e))) throw e; base[6]=[plan.source&&`Nhập từ: ${plan.source}`,note].filter(Boolean).join('. '); return env.DB.prepare(`INSERT INTO nt_stock_commands(${cols}) VALUES(?,?,?,?,?,?,?,?,?,?)`).bind(...base).run(); });
  } catch {return back('Không ghi được phiếu: tồn kho vừa thay đổi. Tải lại trang, xem lịch sử rồi thử lại.');}
  try {await purgeCacheTags([CACHE_TAG.catalog,CACHE_TAG.product(u.product_id)]);} catch {console.warn('Inventory cache invalidation failed after committed command');}
  return back(`Đã ghi phiếu ${type==='out'?'xuất':'nhập'} ${qty}. Tồn kho còn ${after}.`,true);
};
