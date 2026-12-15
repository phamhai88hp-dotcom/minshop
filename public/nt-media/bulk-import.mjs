// "Nhập hàng loạt" (admin/products/import): match the picked files to each row
// by file name, then for every row in turn create the product hidden through the
// normal create endpoint and send its originals to Drive (same code as "Thêm sản
// phẩm mới"). One product at a time, so a failure stops nothing else and a
// re-run picks up where it left off (existing SKUs are only topped up).
import {uploadOriginals} from './upload-originals.mjs';
for(const section of document.querySelectorAll('[data-bulk-list]')){
 const input=section.querySelector('[data-bulk-files]');
 const start=section.querySelector('[data-bulk-start]');
 const match=section.querySelector('[data-bulk-match]');
 const summary=section.querySelector('[data-bulk-summary]');
 const currency=section.querySelector('[data-bulk-currency]').value;
 const rows=[...section.querySelectorAll('[data-bulk-row]')].map(tr=>({tr,item:JSON.parse(tr.dataset.item),existing:tr.dataset.existing||'',status:tr.querySelector('[data-bulk-status]'),cell:tr.querySelector('[data-bulk-files-cell]')}));
 let picked=new Map(),busy=false;
 const filesFor=r=>r.item.files.map(n=>picked.get(n)).filter(Boolean);
 input.addEventListener('change',()=>{
  picked=new Map([...input.files].map(f=>[f.name,f]));
  let need=0,found=0;
  for(const r of rows){const got=filesFor(r).length;need+=r.item.files.length;found+=got;r.cell.textContent=got+'/'+r.item.files.length;}
  match.textContent=`Đã ghép ${found}/${need} file.`+(found<need?' Sản phẩm thiếu file sẽ được bỏ qua lần này.':'');
  start.disabled=busy||found===0;
 });
 start.addEventListener('click',async()=>{
  if(busy)return;busy=true;start.disabled=true;input.disabled=true;
  let done=0,skipped=0,failed=0;
  for(const r of rows){
   const files=filesFor(r);
   if(files.length<r.item.files.length){skipped++;r.status.textContent='Bỏ qua: thiếu file';continue;}
   try{
    let item=r.existing;
    if(!item){
     r.status.textContent='Đang tạo sản phẩm…';
     const it=r.item,d=new FormData();
     d.set('name',it.name);d.set('sku',it.sku);d.set('description',it.description);
     d.set('price',String(it.price??0));d.set('stock',String(it.stock??0));d.set('currency',currency);
     d.set('requires_shipping','on');d.set('technique','unknown');
     for(const k of ['height_mm','mouth_mm','body_mm'])d.set(k,it[k]===null?'':String(it[k]));
     d.set('_after','compose');
     const res=await fetch('/api/admin/products',{method:'POST',body:d,credentials:'same-origin'});
     const url=new URL(res.url);
     item=url.searchParams.get('created')||'';
     if(!res.ok||!item)throw Error(url.searchParams.get('error')||('Lỗi '+res.status));
     r.existing=item;
    }
    if(files.length){
     const {ok,failed:bad}=await uploadOriginals(item,files,{progress:(name,phase,n,t)=>{r.status.textContent=`${name}: ${phase} ${Math.floor(n/t*100)||0}%`;}});
     if(bad)throw Error(`${ok}/${files.length} file lên Drive`);
    }
    done++;r.status.textContent='Xong (đang ẩn)';
   }catch(err){failed++;r.status.textContent='Lỗi: '+err.message;}
   summary.textContent=`Đang nhập: xong ${done}, lỗi ${failed}, bỏ qua ${skipped} / ${rows.length}`;
  }
  summary.textContent=`Đã xong ${done}/${rows.length} sản phẩm`+(failed?`, ${failed} lỗi (tải lại trang rồi bấm Nhập để thử tiếp)`:'')+(skipped?`, ${skipped} thiếu file`:'')+'. Ảnh web và mô tả sẽ tự lên sau vài phút.';
  busy=false;input.disabled=false;start.disabled=false;
 });
}
