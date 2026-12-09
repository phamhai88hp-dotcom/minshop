import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
export const POST: APIRoute = async ({request,redirect})=>{
 const f=await request.formData(); const v=(k:string)=>String(f.get(k)??'').trim();
 const id=v('product_id'); const back=(m:string,ok=false)=>redirect('/admin/product-profiles?'+(ok?'saved':'error')+'='+encodeURIComponent(m)+'&product='+encodeURIComponent(id),303);
 if(!await env.DB.prepare('SELECT 1 FROM products WHERE public_id=?').bind(id).first())return back('Không tìm thấy sản phẩm.');
 const technique=v('technique');const nums=['height_mm','mouth_mm','body_mm','cost_vnd'].map(k=>v(k)===''?null:Number(v(k)));
 if(!['unknown','relief','wheel-painted','mold-painted','rustic'].includes(technique)||nums.some((n,i)=>n!==null&&(!Number.isSafeInteger(n)||n<(i===3?0:1)||n>(i===3?1000000000:100000)))||v('glaze').length>120||v('supplier').length>160||v('notes').length>2000)return back('Thông tin kỹ thuật hoặc giá vốn không hợp lệ.');
 if(f.has('verified')&&(technique==='unknown'||nums.slice(0,3).some(n=>n===null)))return back('Cần xác nhận kỹ thuật và đủ ba kích thước.');
 await env.DB.prepare("INSERT INTO nt_profiles(product_id,technique,height_mm,mouth_mm,body_mm,glaze,supplier,cost_vnd,verified,notes) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(product_id) DO UPDATE SET technique=excluded.technique,height_mm=excluded.height_mm,mouth_mm=excluded.mouth_mm,body_mm=excluded.body_mm,glaze=excluded.glaze,supplier=excluded.supplier,cost_vnd=excluded.cost_vnd,verified=excluded.verified,notes=excluded.notes,updated_at=datetime('now')").bind(id,technique,...nums.slice(0,3),v('glaze'),v('supplier'),nums[3],f.has('verified')?1:0,v('notes')).run();
 return back('Đã lưu hồ sơ.',true);
};
