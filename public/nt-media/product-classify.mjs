// Product form "AI xem ảnh theo quy tắc phân loại v1.0" (Hải 2026-12-25).
// Photos come from what the owner already picked: photo files the browser can
// open, then the stills the page took from the video (#nt-frames). Each is
// shrunk to ≤1024 px JPEG here and labelled image_01… / video_01@00:03, so the
// AI's evidence can point at the photo it came from (mục 11.1).
// The form takes the NAME (plain words, no technique claim) when the name box
// is empty, and on a NEW product preselects the main category from the AI's
// code when that code has a shop category (Hải 2026-12-25: "lần đầu up lên thì
// theo mặc định"). A category already chosen is never changed ("sau khi tôi đã
// chuyển thì nó sẽ là đúng nhóm, không tự ý chuyển lại"), and the edit form
// never gets one. Nothing is saved until the owner presses Save.
import {renderResult,CODE} from './classify-view.mjs';
const btn=document.getElementById('nt-classify');
const form=btn?.closest('form');
const out=document.getElementById('nt-classify-result');
const el=n=>form?.elements.namedItem(n);
const isVideo=f=>f.type.startsWith('video/')||/\.(mov|mp4|m4v|3gp|3g2|webm|mkv)$/i.test(f.name);
const empty=f=>!f||!String(f.value??'').trim();
let running=false;
function mark(f){f.style.outline='3px solid #f59e0b';f.style.outlineOffset='1px';const clear=()=>{f.style.outline='';};f.addEventListener('input',clear,{once:true});f.addEventListener('change',e=>{if(e.isTrusted)clear();});}
const line=(cls,text)=>{const e=document.createElement('p');if(cls)e.className=cls;e.textContent=text;return e;};
function say(cls,text){out.replaceChildren(line(cls,text));}
const two=n=>String(n).padStart(2,'0');

function shrink(src,w,h){
 const k=Math.min(1,1024/Math.max(w,h));const c=document.createElement('canvas');
 c.width=Math.max(1,Math.round(w*k));c.height=Math.max(1,Math.round(h*k));
 c.getContext('2d').drawImage(src,0,0,c.width,c.height);
 return c.toDataURL('image/jpeg',0.8).split(',')[1]||'';
}
function loadImg(url){return new Promise((res,rej)=>{const i=new Image();i.onload=()=>res(i);i.onerror=()=>rej(Error('không mở được ảnh'));i.src=url;});}
async function fromFile(file){const url=URL.createObjectURL(file);try{const i=await loadImg(url);return shrink(i,i.naturalWidth,i.naturalHeight);}finally{URL.revokeObjectURL(url);}}
const pickedFiles=()=>[...(document.getElementById('nt-originals')?.files??[]),...(document.getElementById('image')?.files??[])];
/** Stills per video, in page order: [{img, on, video, sec}]. One grid per video. */
function frameImgs(){
 const box=document.getElementById('nt-frames');if(!box)return[];
 const all=[];let v=0;
 for(const child of box.children){
  if(child.tagName!=='DIV')continue;v++;
  for(const l of child.querySelectorAll('label')){
   const img=l.querySelector('img');if(!img?.complete||!img.naturalWidth)continue;
   const sec=Number((img.alt.match(/[\d.]+/)||['0'])[0]);
   all.push({img,on:l.querySelector('input')?.checked,video:v,sec});
  }
 }
 return [...all.filter(x=>x.on),...all.filter(x=>!x.on)];
}
const framesPending=()=>/đang lấy ảnh/.test(document.getElementById('nt-frames')?.textContent??'');
async function waitFrames(ms=60000){const t=Date.now();while(framesPending()&&Date.now()-t<ms)await new Promise(r=>setTimeout(r,500));}

async function collectPhotos(){
 const photos=[];let n=0;
 for(const f of pickedFiles().filter(f=>!isVideo(f))){
  if(photos.length>=2)break;
  try{const b=await fromFile(f);if(b)photos.push({mime:'image/jpeg',base64:b,source:'image_'+two(++n)});}catch{/* HEIC/RAW the browser can't open: skip */}
 }
 if(photos.length<4&&pickedFiles().some(isVideo)){
  await waitFrames();
  for(const x of frameImgs()){
   if(photos.length>=4)break;
   const s=Math.round(x.sec);const source=`video_${two(x.video)}@${two(Math.floor(s/60))}:${two(s%60)}`;
   if(photos.some(p=>p.source===source))continue;
   photos.push({mime:'image/jpeg',base64:shrink(x.img,x.img.naturalWidth,x.img.naturalHeight),source});
  }
 }
 return photos;
}

function show(v){
 out.replaceChildren();
 const name=el('name'),suggested=v.result.shop.name;
 if(name&&suggested){
  if(empty(name)){name.value=suggested;mark(name);out.append(line('font-medium','AI điền tên (ô viền vàng, bạn kiểm tra): '+suggested+'.'));}
  else if(name.value.trim()!==suggested)out.append(line('','AI gợi ý tên "'+suggested+'", đang giữ tên bạn nhập.'));
 }
 const cat=el('sku_category');
 if(cat&&v.default_category&&empty(cat)){
  const o=[...cat.options].find(o=>o.value===v.default_category.id);
  if(o){cat.value=o.value;cat.dispatchEvent(new Event('change'));mark(cat);out.append(line('font-medium','AI xếp nhóm mặc định: '+o.textContent.trim()+' (theo đề xuất '+v.default_category.from+' '+CODE[v.default_category.from]+', chưa duyệt). Bạn đổi được trước khi lưu; nhóm bạn đã chọn thì AI không đổi lại.'));}
 }
 if(v.same_name>0)out.append(line('text-amber-700','Shop đã có '+v.same_name+' sản phẩm tên "'+suggested+'". Bạn thêm chi tiết (cỡ, màu men) để khách phân biệt.'));
 renderResult(out,v);
 out.append(line('text-xs text-muted','Kết quả AI là đề xuất theo quy tắc v1.0; duyệt nhóm ở trang Phân loại theo quy tắc.'));
}

async function run(auto){
 if(running||!form)return;
 running=true;btn.disabled=true;
 try{
  const product=btn.dataset.product;
  let url='/api/admin/nt-content/classify',body;
  if(product&&!pickedFiles().length){url='/api/admin/nt-content/classify-product';body={product_id:product};}
  else{
   say('text-muted',pickedFiles().some(isVideo)&&!pickedFiles().some(f=>!isVideo(f))?'AI chờ lấy ảnh từ video…':'AI đang chuẩn bị ảnh…');
   const photos=await collectPhotos();
   if(!photos.length){if(auto)out.replaceChildren();else say('text-red-700','Chưa có ảnh AI xem được. Chọn ảnh JPG/PNG hoặc chờ máy lấy xong ảnh từ video.');return;}
   body={photos};
  }
  say('text-muted','AI đang xem ảnh theo checklist quy tắc v1.0…');
  const r=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),credentials:'same-origin',cache:'no-store'});
  const v=await r.json().catch(()=>({}));
  if(!r.ok)throw Error(v.error||'AI không xem được ảnh. Thử lại sau ít phút.');
  show(v);
 }catch(err){say('text-red-700',err.message);}
 finally{running=false;btn.disabled=false;}
}
if(btn&&form){
 btn.addEventListener('click',()=>run(false));
 // "User chỉ tải hình hoặc video lên": picking files starts it while the name or the category is still empty.
 for(const id of ['nt-originals','image'])document.getElementById(id)?.addEventListener('change',()=>{
  if(pickedFiles().length&&(empty(el('name'))||empty(el('sku_category'))))setTimeout(()=>run(true),300);
 });
}
