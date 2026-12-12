import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { purgeCacheTags } from '../../../features/cache/purge';
import { CACHE_TAG } from '../../../features/cache/tags';
export const POST: APIRoute = async ({request,redirect}) => {
  const f=await request.formData();
  const val=(k:string)=>String(f.get(k)??'').trim();
  const back=(msg:string,ok=false)=>redirect('/admin/inventory?'+(ok?'saved':'error')+'='+encodeURIComponent(msg),303);
  const op=val('operation'), item=val('item'), id=val('command_id'), note=val('note'), channel=val('channel'), ref=val('reference');
  const qty=Number(val('qty')), price=val('price')===''?null:Number(val('price'));
  if (!['receive','issue','damage','return','count','external','cancel'].includes(op)||!/^[-a-z0-9_]{8,80}$/i.test(item)||!/^[0-9a-f-]{36}$/i.test(id)||!note||note.length>300||!/^\d+$/.test(val('qty'))||!Number.isSafeInteger(qty)||qty<0||qty>1000000||(qty===0&&op!=='count')||ref.length>100||!['','facebook','zalo','tiktok','shopee','offline','other'].includes(channel)||(price!==null&&(!Number.isSafeInteger(price)||price<0||price>1000000000))) return back('Thông tin phiếu không hợp lệ.');
  if(['external','cancel'].includes(op)&&(!channel||!ref)) return back('Cần kênh bán và mã đơn duy nhất.');
  const prior=await env.DB.prepare('SELECT item_id,operation,qty,channel,reference,note,price_vnd FROM nt_stock_commands WHERE command_id=?').bind(id).first<{item_id:string;operation:string;qty:number;channel:string;reference:string;note:string;price_vnd:number|null}>();
  if(prior) return prior.item_id===item&&prior.operation===op&&prior.qty===qty&&prior.channel===channel&&prior.reference===ref&&prior.note===note&&prior.price_vnd===price?back('Phiếu đã được ghi trước đó.',true):back('Mã phiếu đã dùng.');
  const u=await env.DB.prepare('SELECT available,product_id,active FROM nt_stock_units WHERE item_id=?').bind(item).first<{available:number;product_id:string;active:number}>();
  if(!u) return back('SKU không còn hợp lệ.');
  const after=op==='count'?qty:u.available+(['receive','return','cancel'].includes(op)?qty:-qty);
  if(after<0) return back('Không đủ hàng khả dụng.');
  try {
    await env.DB.prepare('INSERT INTO nt_stock_commands(command_id,item_id,operation,qty,channel,reference,note,price_vnd,before_qty,after_qty) VALUES(?,?,?,?,?,?,?,?,?,?)').bind(id,item,op,qty,channel,ref,note,price,u.available,after).run();
  } catch {return back('Không ghi phiếu: tồn kho vừa thay đổi, mã đơn trùng hoặc dữ liệu không hợp lệ. Kiểm tra lịch sử trước khi thử lại.');}
  try {await purgeCacheTags([CACHE_TAG.catalog,CACHE_TAG.product(u.product_id)]);} catch {console.warn('Inventory cache invalidation failed after committed command');}
  return back('Đã ghi phiếu và cập nhật tồn khả dụng.',true);
};
