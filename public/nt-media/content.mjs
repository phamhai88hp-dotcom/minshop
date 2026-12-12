const $=id=>document.getElementById(id),msg=t=>{$('nt-msg').textContent=t;};
async function post(action,body){const r=await fetch('/api/admin/nt-content/'+action,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),cache:'no-store'});const v=await r.json().catch(()=>({}));if(!r.ok)throw Error(v.error||'Lỗi');return v;}
const compose=$('nt-compose');
if(compose)compose.addEventListener('submit',async ev=>{ev.preventDefault();const b=compose.querySelector('button');b.disabled=true;msg('AI đang soạn, chờ khoảng 10–30 giây…');try{const v=await post('compose',{item_id:compose.dataset.item,notes:compose.elements.notes.value});msg(v.state==='ready'?'Đã soạn xong.':'AI đang bận; hệ thống sẽ thử lại.');location.reload();}catch(err){msg(err.message);b.disabled=false;}});
// Right after "Thêm sản phẩm" with a description typed: draft it straight away.
if(compose?.dataset.auto==='1')compose.requestSubmit();
const draft=$('nt-draft'),approve=$('nt-approve');
if(approve){
 approve.addEventListener('submit',async ev=>{ev.preventDefault();const f=Object.fromEntries(new FormData(approve));try{await post('approve',{id:Number(draft.dataset.id),...f});msg('Đã duyệt. Mô tả trên web đã được cập nhật.');location.reload();}catch(err){msg(err.message);}});
 $('nt-reject').addEventListener('click',async()=>{try{await post('reject',{id:Number(draft.dataset.id)});location.reload();}catch(err){msg(err.message);}});
 for(const b of approve.querySelectorAll('[data-copy]'))b.addEventListener('click',async()=>{try{await navigator.clipboard.writeText(approve.elements[b.dataset.copy].value);b.textContent='Đã chép';}catch{msg('Không sao chép được; hãy chọn và chép tay.');}});
}
