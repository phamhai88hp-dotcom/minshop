// Product form "AI xem ảnh: gợi ý nhóm và tên" (Hải 2026-12-25).
// Photos come from what the owner already picked: photo files the browser can
// open, else the stills that the page took from the video (#nt-frames). They
// are shrunk to ≤1024 px JPEG here, so only small pictures leave the phone.
// The server walks the checklist; this script fills only EMPTY fields (name,
// main category, technique), outlines them, and shows the checklist so the
// owner sees why. Nothing is saved: the owner checks and presses Save.
const btn=document.getElementById('nt-classify');
const form=btn?.closest('form');
const out=document.getElementById('nt-classify-result');
const el=n=>form?.elements.namedItem(n);
const isVideo=f=>f.type.startsWith('video/')||/\.(mov|mp4|m4v|3gp|3g2|webm|mkv)$/i.test(f.name);
const empty=f=>!f||!String(f.value??'').trim()||(f.name==='technique'&&f.value==='unknown');
const MARK={yes:'có',no:'không',unsure:'không chắc'};
let running=false;
function mark(f){f.style.outline='3px solid #f59e0b';f.style.outlineOffset='1px';const clear=()=>{f.style.outline='';};f.addEventListener('input',clear,{once:true});f.addEventListener('change',clear,{once:true});}
function line(cls,text,tag='p'){const p=document.createElement(tag);if(cls)p.className=cls;p.textContent=text;return p;}
function say(cls,text){out.replaceChildren(line(cls,text));}

/** Draw an image source onto a ≤1024 px canvas and return base64 JPEG (no prefix). */
function shrink(src,w,h){
 const k=Math.min(1,1024/Math.max(w,h));const c=document.createElement('canvas');
 c.width=Math.max(1,Math.round(w*k));c.height=Math.max(1,Math.round(h*k));
 c.getContext('2d').drawImage(src,0,0,c.width,c.height);
 return c.toDataURL('image/jpeg',0.8).split(',')[1]||'';
}
function loadImg(url){return new Promise((res,rej)=>{const i=new Image();i.onload=()=>res(i);i.onerror=()=>rej(Error('không mở được ảnh'));i.src=url;});}
async function fromFile(file){
 const url=URL.createObjectURL(file);
 try{const i=await loadImg(url);return shrink(i,i.naturalWidth,i.naturalHeight);}finally{URL.revokeObjectURL(url);}
}
const pickedFiles=()=>[...(document.getElementById('nt-originals')?.files??[]),...(document.getElementById('image')?.files??[])];
/** Stills the page took from the video: the ticked ones first. */
function frameImgs(){
 const box=document.getElementById('nt-frames');if(!box)return[];
 const imgs=[...box.querySelectorAll('label')].map(l=>({img:l.querySelector('img'),on:l.querySelector('input')?.checked})).filter(x=>x.img?.complete&&x.img.naturalWidth);
 return [...imgs.filter(x=>x.on),...imgs.filter(x=>!x.on)].map(x=>x.img);
}
const framesPending=()=>/đang lấy ảnh/.test(document.getElementById('nt-frames')?.textContent??'');
async function waitFrames(ms=60000){const t=Date.now();while(framesPending()&&Date.now()-t<ms)await new Promise(r=>setTimeout(r,500));}

async function collectPhotos(){
 const photos=[];
 for(const f of pickedFiles().filter(f=>!isVideo(f))){
  if(photos.length>=2)break;
  try{const b=await fromFile(f);if(b)photos.push(b);}catch{/* HEIC/RAW the browser can't open: skip */}
 }
 if(photos.length<3&&pickedFiles().some(isVideo)){
  await waitFrames();
  for(const i of frameImgs()){if(photos.length>=3)break;photos.push(shrink(i,i.naturalWidth,i.naturalHeight));}
 }
 return photos.map(base64=>({mime:'image/jpeg',base64}));
}

function show(v){
 out.replaceChildren();
 const filled=[],kept=[];
 const put=(name,value,label,shown=value)=>{
  const f=el(name);if(!f||value==null||value==='')return;
  if(empty(f)){f.value=value;f.dispatchEvent(new Event('change'));mark(f);filled.push(label+': '+shown);}
  else if(String(f.value)!==String(value))kept.push(label+' "'+shown+'" (đang giữ giá trị bạn nhập)');
 };
 put('name',v.name,'Tên');
 const cat=el('sku_category');
 if(cat&&v.category_id){const o=[...cat.options].find(o=>o.value===v.category_id);if(o)put('sku_category',v.category_id,'Nhóm',o.textContent.trim());}
 put('technique',v.technique,'Kỹ thuật',v.group_label);
 out.append(line('font-medium',filled.length?'AI gợi ý (ô viền vàng, bạn kiểm tra trước khi lưu): '+filled.join('; ')+'.':'AI không có gì mới để điền.'));
 if(kept.length)out.append(line('','AI gợi ý khác: '+kept.join('; ')+'.'));
 if(v.stop)out.append(line('text-amber-700',v.stop+'. Bạn chọn nhóm tay.'));
 else if(v.group_label&&!v.category_id)out.append(line('text-amber-700','Nhóm theo checklist: '+v.group_label+', nhưng không khớp danh mục nào. Bạn chọn tay.'));
 if(v.same_name>0)out.append(line('text-amber-700','Shop đã có '+v.same_name+' sản phẩm tên "'+v.name+'". Bạn thêm chi tiết (cỡ, màu men) để khách phân biệt.'));
 if(v.steps?.length){
  const d=document.createElement('details');d.className='mt-1';
  d.append(line('cursor-pointer text-muted','Xem checklist AI đã trả lời','summary'));
  const ol=document.createElement('ol');ol.className='mt-1 list-decimal space-y-1 pl-5 text-xs';
  for(const s of v.steps){
   const li=line(s.decided?'font-medium':'', s.label+' → '+MARK[s.answer]+(s.decided?' (câu quyết định nhóm)':'')+(s.seen?'. AI thấy: '+s.seen:''),'li');
   ol.append(li);
  }
  d.append(ol);out.append(d);
 }
}

async function run(auto){
 if(running||!form)return;
 running=true;btn.disabled=true;
 try{
  const product=btn.dataset.product;
  let body;
  if(product&&!pickedFiles().length)body={product_id:product};
  else{
   say('text-muted',pickedFiles().some(isVideo)&&!pickedFiles().some(f=>!isVideo(f))?'AI chờ lấy ảnh từ video…':'AI đang xem ảnh…');
   const photos=await collectPhotos();
   if(!photos.length){if(!auto)say('text-red-700',product?'Ảnh vừa chọn không mở được trên máy này. Bỏ chọn file để AI xem ảnh đang có của sản phẩm.':'Chưa có ảnh AI xem được. Chọn ảnh JPG/PNG hoặc chờ máy lấy xong ảnh từ video.');else out.replaceChildren();return;}
   body={photos};
  }
  say('text-muted','AI đang xem ảnh và đi qua checklist…');
  const r=await fetch(body.photos?'/api/admin/nt-content/classify':'/api/admin/nt-content/classify-product',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),credentials:'same-origin',cache:'no-store'});
  const v=await r.json().catch(()=>({}));
  if(!r.ok)throw Error(v.error||'AI không xem được ảnh. Thử lại sau ít phút.');
  show(v);
 }catch(err){say('text-red-700',err.message);}
 finally{running=false;btn.disabled=false;}
}
if(btn&&form){
 btn.addEventListener('click',()=>run(false));
 // "User chỉ tải hình hoặc video lên": picking files starts it, but only while
 // the name or the group is still empty, so a filled form is never touched.
 for(const id of ['nt-originals','image'])document.getElementById(id)?.addEventListener('change',()=>{
  if(!pickedFiles().length)return;
  if(!empty(el('name'))&&!empty(el('sku_category')))return;
  setTimeout(()=>run(true),300);
 });
}
