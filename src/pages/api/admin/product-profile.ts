import {parseProfile,saveProfile} from '../../../features/products/profile';
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
export const POST: APIRoute = async ({request,redirect})=>{
 const f=await request.formData(); const v=(k:string)=>String(f.get(k)??'').trim();
 const id=v('product_id'); const back=(m:string,ok=false)=>redirect('/admin/product-profiles?'+(ok?'saved':'error')+'='+encodeURIComponent(m)+'&product='+encodeURIComponent(id),303);
 if(!await env.DB.prepare('SELECT 1 FROM products WHERE public_id=?').bind(id).first())return back('Không tìm thấy sản phẩm.');
 const profile=parseProfile(f);
 if(typeof profile==='string') return back(profile);
 await saveProfile(env.DB,id,profile);
 return back('Đã lưu hồ sơ.',true);
};
