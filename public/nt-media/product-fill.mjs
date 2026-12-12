// Product form "AI đọc mô tả và điền": send the free-text description to the
// server, fill only the EMPTY fields with what the AI could trace to the text,
// highlight them, and list what is still missing. Nothing is saved here: the
// owner checks the form and presses Save. Price and stock are never touched.
const btn=document.getElementById('nt-fill');
const form=btn?.closest('form');
const out=document.getElementById('nt-fill-result');
const TECH={relief:'Vuốt đắp nổi','wheel-painted':'Vuốt vẽ tay','mold-painted':'Khuôn vẽ tay',rustic:'Gốm mộc'};
const el=n=>form.elements.namedItem(n);
const empty=f=>!f||!String(f.value??'').trim()||(f.name==='technique'&&f.value==='unknown');
function mark(f){f.style.outline='3px solid #f59e0b';f.style.outlineOffset='1px';const clear=()=>{f.style.outline='';};f.addEventListener('input',clear,{once:true});f.addEventListener('change',clear,{once:true});}
function fmtWeight(g,unit){const v=unit==='kg'?g/1000:unit==='oz'?g/28.349523125:unit==='lb'?g/453.59237:g;return String(Math.round(v*100)/100);}
const show=(lines)=>{out.replaceChildren();for(const [cls,t] of lines){const p=document.createElement('p');p.className=cls;p.textContent=t;out.append(p);}};
if(btn&&form)btn.addEventListener('click',async()=>{
 const notes=el('description')?.value??'';
 if(!notes.trim()){show([['text-red-700','Hãy gõ vài dòng mô tả trước.']]);return;}
 btn.disabled=true;show([['text-muted','AI đang đọc mô tả…']]);
 try{
  const r=await fetch('/api/admin/nt-content/extract',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({notes}),credentials:'same-origin',cache:'no-store'});
  const v=await r.json().catch(()=>({}));
  if(!r.ok)throw Error(v.error||'Không đọc được mô tả.');
  const x=v.fill,filled=[],kept=[];
  const put=(name,value,label,shown=value)=>{
   const f=el(name);if(!f||value==null||value==='')return;
   if(empty(f)){f.value=value;mark(f);filled.push(label+': '+shown);}
   else if(String(f.value)!==String(value))kept.push(label+' (AI đọc được "'+shown+'", đang giữ giá trị bạn nhập)');
  };
  put('name',x.name,'Tên');
  const cat=el('sku_category');
  if(cat&&x.category_id&&empty(cat)){cat.value=x.category_id;cat.dispatchEvent(new Event('change'));mark(cat);filled.push('Danh mục: '+(cat.selectedOptions[0]?.textContent??''));}
  put('technique',x.technique,'Kỹ thuật',TECH[x.technique]);
  put('height_mm',x.height_mm,'Chiều cao',x.height_mm+' mm');
  put('mouth_mm',x.mouth_mm,'Miệng',x.mouth_mm+' mm');
  put('body_mm',x.body_mm,'Thân',x.body_mm+' mm');
  put('glaze',x.glaze,'Men');
  const w=el('weight');
  if(w&&x.weight_grams){const val=fmtWeight(x.weight_grams,w.dataset.unit||'g');put('weight',val,'Khối lượng',val+' '+(w.dataset.unit||'g')+' (chưa tính bao bì, kiểm tra lại)');}
  const need=[['name','Tên sản phẩm'],['sku_category','Danh mục'],['price','Giá bán'],['technique','Kỹ thuật'],['height_mm','Chiều cao'],['mouth_mm','Đường kính miệng'],['body_mm','Đường kính thân'],['glaze','Màu men'],['weight','Khối lượng']]
   .filter(([n])=>el(n)&&(empty(el(n))||(n==='price'&&Number(el(n).value)<=0))).map(([,l])=>l);
  const lines=[];
  lines.push(['font-medium',filled.length?'AI đã điền (ô viền vàng, hãy kiểm tra): '+filled.join('; ')+'.':'AI không tìm thấy thông tin mới để điền.']);
  if(kept.length)lines.push(['',kept.join('; ')+'.']);
  if(x.other?.length)lines.push(['text-muted','Chi tiết khác trong mô tả (sẽ đưa vào bài viết ở bước sau): '+x.other.join('; ')+'.']);
  if(need.length)lines.push(['text-amber-700','Còn thiếu: '+need.join(', ')+'.']);
  show(lines);
 }catch(err){show([['text-red-700',err.message]]);}
 finally{btn.disabled=false;}
});

// Never fail silently on a phone: when the browser refuses to submit because a
// field is invalid (possibly hidden in a closed section or scrolled away), say
// which field and why next to the Save button, and bring the field into view.
const msg=document.getElementById('nt-form-msg');
const labelOf=f=>{const l=(f.id&&form.querySelector(`label[for="${f.id}"]`))||f.closest('label');return (l?.childNodes[0]?.textContent||l?.textContent||f.name||'').trim().replace(/\s+/g,' ').slice(0,60);};
if(form&&msg){
 let shown=false;
 form.addEventListener('invalid',ev=>{
  const f=ev.target;
  if(shown)return;shown=true;setTimeout(()=>{shown=false;},300);
  for(let d=f.closest('details');d;d=d.parentElement?.closest('details'))d.open=true;
  msg.textContent='Chưa lưu được: ô "'+labelOf(f)+'" — '+(f.validationMessage||'chưa hợp lệ').replace(/\.\s*$/,'')+'.';
  f.scrollIntoView({block:'center'});
 },true);
 form.addEventListener('submit',()=>{msg.textContent='';},true);
}
