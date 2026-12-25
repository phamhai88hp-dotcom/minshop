// "Thêm sản phẩm mới": save the product first (the SKU must exist), then send
// the picked photos/videos straight to Google Drive, then say "Đã lưu" and go
// back to the list. Web photos and the AI description follow in the background.
// Without picked files the form submits exactly as before.
import {uploadOriginals} from './upload-originals.mjs';
import {extractFrames} from './video-frames.mjs';
const input=document.getElementById('nt-originals');
const form=input?.closest('form');
const $=id=>document.getElementById(id);
let busy=false,saved=null;
// Photos taken from the chosen videos: [{file, box}] (box = its "dùng" checkbox).
let frames=[];
const framesBox=$('nt-frames');
const isVideo=f=>f.type.startsWith('video/')||/\.(mov|mp4|m4v|3gp|3g2|webm|mkv)$/i.test(f.name);
async function showFrames(){
 if(!framesBox)return;
 for(const f of frames)URL.revokeObjectURL(f.url);
 frames=[];framesBox.replaceChildren();
 const videos=[...input.files].filter(isVideo);
 if(!videos.length)return;
 const head=document.createElement('p');head.className='mt-3 text-sm font-medium';head.textContent='Ảnh lấy từ video (đánh dấu ảnh muốn dùng cho web; đã chọn sẵn 2 ảnh nét nhất mỗi video)';framesBox.append(head);
 for(const video of videos){
  const note=document.createElement('p');note.className='text-xs text-muted';note.textContent=video.name+': đang lấy ảnh…';framesBox.append(note);
  try{
   const got=await extractFrames(video);
   const best=new Set([...got].sort((a,b)=>b.score-a.score).slice(0,2));
   note.textContent=video.name+':';
   const grid=document.createElement('div');grid.style.cssText='display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:4px';
   const base=video.name.replace(/\.[^.]+$/,'');
   for(const fr of got){
    const label=document.createElement('label');label.className='block text-xs';
    const img=document.createElement('img');img.src=fr.url;img.alt='Khung hình giây '+fr.time.toFixed(1);img.style.width='100%';img.style.borderRadius='4px';
    const box=document.createElement('input');box.type='checkbox';box.checked=best.has(fr);
    label.append(img,box,' giây '+fr.time.toFixed(1));grid.append(label);
    frames.push({url:fr.url,box,file:new File([fr.blob],`${base}-anh-${fr.time.toFixed(1).replace('.','_')}s.jpg`,{type:'image/jpeg'})});
   }
   framesBox.append(grid);
  }catch(err){note.textContent=video.name+': không lấy được ảnh trên máy này ('+err.message+'). Video gốc vẫn được tải lên.';}
 }
}
if(input)input.addEventListener('change',()=>{showFrames();});
const pickedFrames=()=>frames.filter(f=>f.box.checked).map(f=>f.file);
if(form&&input)form.addEventListener('submit',async ev=>{
 if(!input.files.length&&!pickedFrames().length)return;
 ev.preventDefault();if(busy)return;busy=true;
 const buttons=[...form.querySelectorAll('button[type=submit]')];buttons.forEach(b=>b.disabled=true);
 // Shown at the top (upload box) AND next to the Save button, where the thumb is.
 const status=t=>{$('nt-originals-status').textContent=t;const m=$('nt-form-msg');if(m)m.textContent=t;};
 const log=t=>{$('nt-originals-log').textContent+=t+'\n';};
 try{
  status('Đang lưu sản phẩm…');
  const data=new FormData(form);data.set('_after','compose');
  const r=await fetch(form.action,{method:'POST',body:data,credentials:'same-origin'});
  const url=new URL(r.url);
  const item=url.searchParams.get('created')||url.searchParams.get('item');
  if(!r.ok||!item){location.href=r.url;return;}
  saved=r.url;
  const bar=$('nt-originals-progress');bar.classList.remove('hidden');
  const files=[...input.files,...pickedFrames()];
  const {ok,failed}=await uploadOriginals(item,files,{log,progress:(name,phase,n,t)=>{bar.value=Math.floor(n/t*100)||0;status(name+' · '+phase+' '+bar.value+'%');}});
  status(failed?`Đã lưu sản phẩm. ${ok}/${files.length} file lên Drive; file lỗi có thể tải lại ở mục Nạp ảnh gốc.`:'Đã lưu. Ảnh và mô tả sẽ tự lên web sau vài phút, bạn không cần chờ ở đây.');
  if(!failed)setTimeout(()=>{location.href=r.url;},1500);
  else{const a=document.createElement('a');a.href=r.url;a.textContent='Về danh sách sản phẩm';a.className='underline';$('nt-originals-status').append(' ',a);}
 }catch(err){
  // Never re-enable submit once the product exists: a second click would make a duplicate.
  if(saved){status('Đã lưu sản phẩm nhưng tải file bị gián đoạn: '+err.message+'. ');const a=document.createElement('a');a.href=saved;a.textContent='Tiếp tục';a.className='underline';$('nt-originals-status').append(a);}
  else{status('Lỗi: '+err.message);buttons.forEach(b=>b.disabled=false);busy=false;}
 }
});
