// Admin → Nạp ảnh gốc → Facebook Page box. Errors show right under the box (phone-friendly).
const e=id=>document.getElementById(id),api='/api/admin/nt-media/';
const msg=(s,bad)=>{const m=e('nt-fb-msg');m.textContent=s;m.style.color=bad?'#b91c1c':'';};
async function call(action,body){const r=await fetch(api+action,body===undefined?{cache:'no-store'}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),cache:'no-store'});const v=await r.json().catch(()=>({}));if(!r.ok)throw Error(v.error||'Lỗi '+r.status);return v;}
const label={posted:'Đã đăng',posting:'Đang đăng / chưa rõ, hãy xem trên Page',failed:'Lỗi'};
async function load(){
 try{
  const s=await call('facebook-status');
  e('nt-fb-state').textContent=s.connected?(s.tokenDead?'Token Facebook đã hết hiệu lực (đổi mật khẩu FB hoặc mất quyền Page). Hãy kết nối lại.':'Đã kết nối Page: '+s.page+'. Tự đăng sản phẩm duyệt từ '+s.since+' (giờ UTC).'):'Chưa kết nối.';
  const ul=e('nt-fb-posts');ul.replaceChildren();
  for(const p of s.posts){const li=document.createElement('li');li.className='rounded border p-2';
   li.append(p.name+' · '+(label[p.state]||p.state)+(p.error?' ('+p.error+')':'')+' · '+p.at+' ');
   if(p.url){const a=document.createElement('a');a.href=p.url;a.target='_blank';a.rel='noopener';a.className='underline';a.textContent='Xem bài';li.append(a);}
   if(p.state==='failed'){const b=document.createElement('button');b.className='ml-2 rounded border px-2';b.textContent='Đăng lại';b.onclick=async()=>{try{await call('facebook-retry',{product_id:p.product_id});msg('Sẽ thử đăng lại trong vài phút.');load();}catch(err){msg(err.message,true);}};li.append(b);}
   ul.append(li);}
 }catch(err){msg(err.message,true);}
}
e('nt-fb').addEventListener('submit',async ev=>{ev.preventDefault();const btn=e('nt-fb-save');btn.disabled=true;msg('Đang kiểm tra với Facebook…');
 try{const v=await call('facebook-connect',Object.fromEntries(new FormData(ev.target)));ev.target.reset();msg('Đã kết nối Page: '+v.page);load();}
 catch(err){msg(err.message,true);}finally{btn.disabled=false;}});
e('nt-fb-off')?.addEventListener('click',async()=>{if(!confirm('Ngắt kết nối Facebook? Hệ thống sẽ ngừng tự đăng.'))return;try{await call('facebook-disconnect',{confirm:true});location.reload();}catch(err){msg(err.message,true);}});
load();
