// Kiểm AI phân loại: run the checklist on each product in turn and compare the
// AI's group with the group the owner chose. One request at a time with a
// pause between, so a free AI quota is not used up in a burst. Reads only.
const btn=document.getElementById('nt-check-run');
const score=document.getElementById('nt-check-score');
const rows=[...document.querySelectorAll('tr[data-product]')];
const MARK={yes:'có',no:'không',unsure:'không chắc'};
const wait=ms=>new Promise(r=>setTimeout(r,ms));
let stop=false;
function cell(row,key,text,cls=''){const c=row.querySelector(`[data-ai-${key}]`);c.textContent=text;c.className='pr-3 '+cls;return c;}
btn?.addEventListener('click',async()=>{
 if(btn.dataset.running){stop=true;btn.textContent='Đang dừng…';return;}
 btn.dataset.running='1';stop=false;btn.textContent='Dừng';
 let done=0,match=0,miss=0,none=0,fail=0;
 const tally=()=>{score.textContent=`Đã thử ${done}/${rows.length}: khớp ${match}, khác ${miss}, AI không chắc ${none}`+(fail?`, lỗi ${fail}`:'')+(done?` · tỉ lệ khớp ${Math.round(match/Math.max(1,match+miss+none)*100)}%`:'');};
 for(const row of rows){
  if(stop)break;
  cell(row,'result','Đang xem…','text-muted');
  try{
   const r=await fetch('/api/admin/nt-content/classify-product',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({product_id:row.dataset.product}),credentials:'same-origin',cache:'no-store'});
   const v=await r.json().catch(()=>({}));
   if(!r.ok)throw Error(v.error||'Lỗi '+r.status);
   cell(row,'group',v.group_label||'Không chắc');
   const n=cell(row,'name',v.name||'');
   if(v.same_name>0)n.append(' (trùng '+v.same_name+' tên)');
   let text,cls;
   if(!v.group){none++;text=v.stop||'AI không chắc';cls='text-amber-700';}
   else if(v.group===row.dataset.group){match++;text='Khớp';cls='text-green-700';}
   else{miss++;text='Khác nhóm';cls='text-red-700';}
   const res=cell(row,'result',text,cls);
   if(v.steps?.length){
    const d=document.createElement('details');const s=document.createElement('summary');s.className='cursor-pointer text-xs text-muted';s.textContent='checklist';d.append(s);
    for(const st of v.steps){const p=document.createElement('p');p.className='text-xs'+(st.decided?' font-medium':'');p.textContent=st.label+' → '+MARK[st.answer]+(st.seen?'. '+st.seen:'');d.append(p);}
    res.append(d);
   }
  }catch(err){fail++;cell(row,'result',err.message,'text-red-700');if(/hết lượt/.test(err.message)){done++;tally();break;}}
  done++;tally();
  await wait(8000);
 }
 delete btn.dataset.running;btn.textContent='Chạy lại';
 score.textContent+=stop?' · đã dừng':'';
});
