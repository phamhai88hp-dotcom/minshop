// Phân loại theo quy tắc v1.0: run the AI per product, show the evidence, and
// let the owner approve a code (HUMAN_APPROVED) or reject the run, with a
// reason (mục 9). Reads products, writes only nt_classifications.
import {renderResult,codeLine,CODE,CONF} from './classify-view.mjs';
const DEFAULT_REASON='Duyệt nghiệp vụ theo ảnh; chưa có bằng chứng chế tác trực tiếp.';
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const post=async(action,body)=>{const r=await fetch('/api/admin/nt-content/'+action,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),credentials:'same-origin',cache:'no-store'});const v=await r.json().catch(()=>({}));if(!r.ok)throw Error(v.error||'Lỗi '+r.status);return v;};
const btn=(label,cls='')=>{const b=document.createElement('button');b.type='button';b.textContent=label;b.className='rounded-md border border-line px-3 py-1 text-xs hover:bg-surface '+cls;return b;};
const sections=[...document.querySelectorAll('section[data-product]')];

function reviewTools(sec,runId,result){
 const box=sec.querySelector('[data-actions]');
 box.querySelectorAll('[data-review]').forEach(e=>e.remove());
 if(!sec.dataset.owner||!runId)return;
 const c=result.classification;
 const reason=document.createElement('input');reason.dataset.review='1';reason.value=DEFAULT_REASON;reason.maxLength=300;reason.className='w-full rounded border border-line px-2 py-1 text-xs';reason.setAttribute('aria-label','Lý do duyệt');
 const msg=document.createElement('span');msg.dataset.review='1';msg.className='text-xs';
 const send=async(decision,code)=>{
  box.querySelectorAll('button').forEach(b=>b.disabled=true);msg.textContent='Đang lưu…';
  try{
   const v=await post('classify-review',{run_id:runId,decision,code,reason:reason.value});
   sec.querySelector('[data-review-line]').textContent=(v.review_status==='HUMAN_APPROVED'?'Đã duyệt '+v.code+' '+CODE[v.code]:'Đã từ chối kết quả AI')+' · '+(v.reviewed_by||'')+' · '+(v.reviewed_at||'')+' · '+(v.reason||'');
   msg.textContent='Đã lưu.';
  }catch(err){msg.textContent=err.message;}
  finally{box.querySelectorAll('button').forEach(b=>b.disabled=false);}
 };
 const codes=c.official_code!=='UNK'?[c.official_code]:c.candidate_codes;
 for(const code of codes){const b=btn('Duyệt '+code+' '+CODE[code],'font-medium');b.dataset.review='1';b.addEventListener('click',()=>send('approve',code));box.append(b);}
 const other=document.createElement('select');other.dataset.review='1';other.className='rounded border border-line px-2 py-1 text-xs';other.setAttribute('aria-label','Chọn nhóm khác');
 other.append(new Option('Nhóm khác…',''));for(const k of ['VDN','VVT','KDN','BM','OTH'])if(!codes.includes(k))other.append(new Option(k+' '+CODE[k],k));
 other.addEventListener('change',()=>{if(other.value)send('approve',other.value);});
 const no=btn('Không đồng ý kết quả AI');no.dataset.review='1';no.addEventListener('click',()=>send('reject',null));
 box.append(other,no,reason,msg);
}

function showRun(sec,v){
 const c=v.result.classification;
 sec.dataset.run=v.run_id??'';
 sec.querySelector('[data-ai-line]').textContent='AI: '+codeLine(c)+' · mức '+CONF[c.confidence]+' · '+c.rule_ids.join(', ')+(v.result.review?.status==='REOPENED'?' · mở lại hồ sơ':'');
 const d=sec.querySelector('[data-detail]');d.replaceChildren();renderResult(d,v);
 reviewTools(sec,v.run_id,v.result);
}

async function runOne(sec){
 const line=sec.querySelector('[data-ai-line]');line.textContent='AI đang xem ảnh…';
 try{showRun(sec,await post('classify-product',{product_id:sec.dataset.product}));return true;}
 catch(err){line.textContent=err.message;if(/hết lượt/.test(err.message))throw err;return false;}
}

for(const sec of sections){
 // Stored run: show it and its review tools without calling the AI again.
 if(sec.dataset.json){try{const result=JSON.parse(sec.dataset.json);const d=sec.querySelector('[data-detail]');renderResult(d,{result});reviewTools(sec,Number(sec.dataset.run),result);}catch{}}
 sec.querySelector('[data-act="run"]').addEventListener('click',async e=>{e.target.disabled=true;await runOne(sec).catch(()=>{});e.target.disabled=false;});
}

const all=document.getElementById('nt-rules-run'),score=document.getElementById('nt-rules-score');
let stop=false;
all?.addEventListener('click',async()=>{
 if(all.dataset.running){stop=true;all.textContent='Đang dừng…';return;}
 all.dataset.running='1';stop=false;all.textContent='Dừng';
 const todo=sections.filter(s=>!s.dataset.run);let done=0;
 try{
  for(const sec of todo){
   if(stop)break;
   await runOne(sec);done++;score.textContent=`Đã chạy ${done}/${todo.length}`;
   if(done<todo.length)await wait(8000);
  }
 }catch(err){score.textContent=`Dừng ở ${done}/${todo.length}: ${err.message}`;}
 delete all.dataset.running;all.textContent='Chạy AI cho các món chưa chạy';
});
