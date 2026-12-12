const $=id=>document.getElementById(id),msg=t=>{$('nt-msg').textContent=t;};
async function post(action,body){const r=await fetch('/api/admin/nt-content/'+action,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),cache:'no-store'});const v=await r.json().catch(()=>({}));if(!r.ok)throw Error(v.error||'Lỗi');return v;}
const compose=$('nt-compose');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function follow(id){
 // Drafting runs in the background; check every 4 s for up to ~2 minutes.
 for(let i=0;i<30;i++){
  await wait(4000);
  let v;try{v=await post('status',{id});}catch{continue;}
  if(v.state==='ready'){msg('Đã soạn xong.');location.reload();return;}
  if(v.state!=='queued'){location.reload();return;}
  if(v.error&&!v.error.startsWith('gemini_cooldown')){msg('Lần này AI chưa soạn được. Hệ thống tự thử lại sau ít phút (tối đa 3 lần, sau đó tạo bản nháp từ ghi chú để bạn sửa tay). Bạn có thể đóng trang.');return;}
  msg('AI đang soạn… ('+(i+1)*4+' giây)');
 }
 msg('AI đang bận hoặc hết lượt miễn phí. Hệ thống tự thử lại mỗi 5 phút; bạn có thể đóng trang và quay lại sau.');
}
if(compose)compose.addEventListener('submit',async ev=>{ev.preventDefault();const b=compose.querySelector('button');b.disabled=true;msg('Đang gửi cho AI…');
 try{const v=await post('compose',{item_id:compose.dataset.item,notes:compose.elements.notes.value});await follow(v.id);}
 catch(err){msg('Chưa gửi được ('+err.message+'). Kiểm tra mạng rồi bấm lại.');}
 finally{b.disabled=false;}
});
// Right after "Thêm sản phẩm" with a description typed: draft it straight away.
if(compose?.dataset.auto==='1')compose.requestSubmit();
const draft=$('nt-draft'),approve=$('nt-approve');
if(draft?.dataset.state==='queued')follow(Number(draft.dataset.id));
if(approve){
 approve.addEventListener('submit',async ev=>{ev.preventDefault();const f=Object.fromEntries(new FormData(approve));try{await post('approve',{id:Number(draft.dataset.id),...f});msg('Đã duyệt. Mô tả trên web đã được cập nhật.');location.reload();}catch(err){msg(err.message);}});
 $('nt-reject').addEventListener('click',async()=>{try{await post('reject',{id:Number(draft.dataset.id)});location.reload();}catch(err){msg(err.message);}});
 for(const b of approve.querySelectorAll('[data-copy]'))b.addEventListener('click',async()=>{try{await navigator.clipboard.writeText(approve.elements[b.dataset.copy].value);b.textContent='Đã chép';}catch{msg('Không sao chép được; hãy chọn và chép tay.');}});
}
