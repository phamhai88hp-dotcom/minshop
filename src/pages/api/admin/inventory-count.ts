import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { purgeCacheTags } from '../../../features/cache/purge';
import { CACHE_TAG } from '../../../features/cache/tags';
export const POST: APIRoute = async ({request,redirect})=>{
 const f=await request.formData(), v=(k:string)=>String(f.get(k)??'').trim();
 const back=(m:string,ok=false)=>redirect('/admin/inventory?'+(ok?'saved':'error')+'='+encodeURIComponent(m),303);
 const item=v('item'), id=v('command_id'), note=v('note');
 const vals=['total','sale','expected_sale','expected_count','expected_event'].map(v);
 if(!/^[-a-z0-9_]{8,80}$/i.test(item)||!/^[0-9a-f-]{36}$/i.test(id)||!note||note.length>300||vals.some(x=>!/^\d+$/.test(x)||!Number.isSafeInteger(Number(x))))return back('Thông tin không hợp lệ.');
 const [total,sale,before,count,event]=vals.map(Number);
 if(total>1000000||sale>total)return back('Cho bán không được vượt tồn tổng.');
 const prior=await env.DB.prepare('SELECT item_id,total_qty,sale_qty,note FROM nt_physical_counts WHERE command_id=?').bind(id).first<{item_id:string;total_qty:number;sale_qty:number;note:string}>();
 if(prior)return prior.item_id===item&&prior.total_qty===total&&prior.sale_qty===sale&&prior.note===note?back('Phiếu đã được ghi.',true):back('Mã phiếu đã dùng.');
 const unit=await env.DB.prepare('SELECT product_id FROM nt_stock_units WHERE item_id=?').bind(item).first<{product_id:string}>();
 if(!unit)return back('SKU không còn hợp lệ.');
 try{
  await env.DB.batch([
   env.DB.prepare("INSERT INTO nt_stock_commands(command_id,item_id,operation,qty,note,before_qty,after_qty) SELECT ?,?,'count',?,?,?,? WHERE COALESCE((SELECT MAX(id) FROM nt_physical_counts WHERE item_id=?),0)=? AND COALESCE((SELECT MAX(id) FROM nt_stock_events WHERE item_id=?),0)=?").bind(id,item,sale,note,before,sale,item,count,item,event),
   env.DB.prepare("INSERT INTO nt_physical_counts(command_id,item_id,total_qty,sale_qty,event_id,note) VALUES(?,?,?,?,COALESCE((SELECT MAX(id) FROM nt_stock_events WHERE item_id=?),0),?)").bind(id,item,total,sale,item,note)
  ]);
 }catch{return back('Không ghi được phiếu. Số liệu có thể vừa thay đổi; tải lại trang trước khi lưu.');}
 try{await purgeCacheTags([CACHE_TAG.catalog,CACHE_TAG.product(unit.product_id)]);}catch{console.warn('Stock count cache purge failed after commit');}
 return back('Đã cập nhật tồn tổng và số cho bán.',true);
};
