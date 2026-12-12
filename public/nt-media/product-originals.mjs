// "Thêm sản phẩm mới": save the product first (the SKU must exist), then send
// the picked photos/videos straight to Google Drive, then open the description
// step. Without picked files the form submits exactly as before.
import {uploadOriginals} from './upload-originals.mjs';
const input=document.getElementById('nt-originals');
const form=input?.closest('form');
const $=id=>document.getElementById(id);
let busy=false,saved=null;
if(form&&input)form.addEventListener('submit',async ev=>{
 if(!input.files.length)return;
 ev.preventDefault();if(busy)return;busy=true;
 const buttons=[...form.querySelectorAll('button[type=submit]')];buttons.forEach(b=>b.disabled=true);
 const status=t=>{$('nt-originals-status').textContent=t;};
 const log=t=>{$('nt-originals-log').textContent+=t+'\n';};
 try{
  status('Đang lưu sản phẩm…');
  const data=new FormData(form);data.set('_after','compose');
  const r=await fetch(form.action,{method:'POST',body:data,credentials:'same-origin'});
  const url=new URL(r.url);
  const item=url.searchParams.get('item');
  if(!r.ok||!item){location.href=r.url;return;}
  saved=r.url;
  const bar=$('nt-originals-progress');bar.classList.remove('hidden');
  const files=[...input.files];
  const {ok,failed}=await uploadOriginals(item,files,{log,progress:(name,phase,n,t)=>{bar.value=Math.floor(n/t*100)||0;status(name+' · '+phase+' '+bar.value+'%');}});
  status(failed?`Đã lưu sản phẩm. ${ok}/${files.length} file lên Drive; file lỗi có thể tải lại ở mục Nạp ảnh gốc.`:'Đã lưu sản phẩm và tải xong. Chuyển sang bước mô tả…');
  if(!failed)setTimeout(()=>{location.href=r.url;},800);
  else{const a=document.createElement('a');a.href=r.url;a.textContent='Tiếp tục sang bước mô tả';a.className='underline';$('nt-originals-status').append(' ',a);}
 }catch(err){
  // Never re-enable submit once the product exists: a second click would make a duplicate.
  if(saved){status('Đã lưu sản phẩm nhưng tải file bị gián đoạn: '+err.message+'. ');const a=document.createElement('a');a.href=saved;a.textContent='Tiếp tục';a.className='underline';$('nt-originals-status').append(a);}
  else{status('Lỗi: '+err.message);buttons.forEach(b=>b.disabled=false);busy=false;}
 }
});
