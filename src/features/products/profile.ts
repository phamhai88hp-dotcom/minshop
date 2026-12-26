import type { D1Database } from '@cloudflare/workers-types';
export function parseProfile(f:FormData) {
 const v=(k:string)=>String(f.get(k)??'').trim();
 const technique=v('technique');const nums=['height_mm','mouth_mm','body_mm','cost_vnd'].map(k=>v(k)===''?null:Number(v(k)));
 if(!['unknown','relief','wheel-painted','mold-painted','rustic'].includes(technique)||nums.some((n,i)=>n!==null&&(!Number.isSafeInteger(n)||n<(i===3?0:1)||n>(i===3?1000000000:100000)))||v('glaze').length>120||v('supplier').length>160||v('notes').length>2000)return String('Thông tin kỹ thuật hoặc giá vốn không hợp lệ.');
 if(f.has('verified')&&(technique==='unknown'||nums.slice(0,3).some(n=>n===null)))return String('Cần xác nhận kỹ thuật và đủ ba kích thước.');
 // Staff without the cost area never get these inputs (ProfileFields.astro), so an
 // absent field means "keep the stored value", not "clear it".
 return {technique,nums,glaze:v('glaze'),supplier:v('supplier'),notes:v('notes'),verified:f.has('verified')?1:0,keepCost:!f.has('cost_vnd'),keepSupplier:!f.has('supplier')};
}

export async function saveProfile(db:D1Database,id:string,profile:Exclude<ReturnType<typeof parseProfile>,string>,sku?:string) {
 if (sku !== undefined) {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{1,31}$/.test(sku)) throw new Error('Mã sản phẩm gồm 2–32 ký tự chữ, số, gạch ngang hoặc gạch dưới.');
  const result=await db.prepare('UPDATE nt_skus SET sku=? WHERE item_id=?').bind(sku,id).run();
  if (!result.meta.changes) throw new Error('Không tìm thấy mã sản phẩm.');
 }
 const {technique,nums,glaze,supplier,notes,verified,keepCost,keepSupplier}=profile;
 const set=['technique=excluded.technique','height_mm=excluded.height_mm','mouth_mm=excluded.mouth_mm','body_mm=excluded.body_mm','glaze=excluded.glaze',...(keepSupplier?[]:['supplier=excluded.supplier']),...(keepCost?[]:['cost_vnd=excluded.cost_vnd']),'verified=excluded.verified','notes=excluded.notes',"updated_at=datetime('now')"].join(',');
 await db.prepare(`INSERT INTO nt_profiles(product_id,technique,height_mm,mouth_mm,body_mm,glaze,supplier,cost_vnd,verified,notes) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(product_id) DO UPDATE SET ${set}`).bind(id,technique,...nums.slice(0,3),glaze,supplier,nums[3],verified,notes).run();
}
