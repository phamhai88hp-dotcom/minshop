import {uploadOriginals} from './upload-originals.mjs';
import {enqueue,stage} from './upload-queue.mjs';
const e=id=>document.getElementById(id),api='/api/admin/nt-media/';
const log=s=>{e('nt-log').textContent+=s+'\n';};
async function post(action,body){const r=await fetch(api+action,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),cache:'no-store'});const v=await r.json();if(!r.ok)throw Error(v.error||'Lỗi');return v;}
e('nt-config').addEventListener('submit',async event=>{event.preventDefault();try{await post('configure',Object.fromEntries(new FormData(event.target)));location.reload();}catch(err){log(err.message);}});
e('nt-agent').addEventListener('click',async()=>{try{const v=await post('agent-token',{});e('nt-agent-result').textContent='Sao chép mã một lần để cấu hình AI Local: '+v.token;e('nt-agent').disabled=true;}catch(err){log(err.message);}});
let busy=false;
function progress(name,phase,n,total){e('nt-progress').value=Math.floor(n/total*100)||0;e('nt-status').textContent=name+' · '+phase+' '+e('nt-progress').value+'%';}
e('nt-upload').addEventListener('submit',async event=>{event.preventDefault();if(busy)return;busy=true;try{
 const item=e('nt-item').value,direct=[];let queued=0;
 for(const f of e('nt-files').files){
  e('nt-status').textContent=f.name+': đang chuyển sang tải ngầm…';
  const id=await stage(f).catch(()=>null);
  if(id&&await enqueue([id],item))queued++;else direct.push(f);
 }
 e('nt-files').value='';
 e('nt-status').textContent=queued?queued+' file đang tải ngầm, bạn làm việc khác được ngay.':'';
 // This browser can't keep the files: upload while the page waits.
 if(direct.length){await uploadOriginals(item,direct,{progress,log});await refresh();}
}finally{busy=false;}});
addEventListener('nt-upload-done',ev=>{log(ev.detail.name+': đã lên Drive');if(ev.detail.item===e('nt-item').value)refresh();});
async function refresh(){const item=e('nt-item').value;if(!item)return;const target=e('nt-results');target.replaceChildren();try{const r=await fetch(api+'status?item='+encodeURIComponent(item),{cache:'no-store'}),rows=await r.json();if(!r.ok)throw Error(rows.error||'Không đọc được trạng thái');for(const a of rows){const box=document.createElement('article');box.className='rounded border p-3';const title=document.createElement('p');title.textContent=a.original_name+' · '+a.state+' · AI: '+(a.ai_state||'chưa xếp việc');box.append(title);if(a.error_code){const x=document.createElement('p');x.textContent=a.error_code;box.append(x);}if(a.derivative_id){const img=document.createElement('img');img.src=api+'preview?id='+encodeURIComponent(a.derivative_id);img.alt='Bản web chờ duyệt';img.style.maxWidth='240px';box.append(img);const p=document.createElement('p');p.textContent=a.width+'×'+a.height+' · '+Math.ceil(a.web_bytes/1024)+' KiB · '+a.derivative_state+' · AI '+a.report?.vision_status;box.append(p);const report=document.createElement('pre');report.className='whitespace-pre-wrap text-xs';report.textContent=JSON.stringify(a.report,null,2);box.append(report);if(a.report?.technical_pass===true&&a.report?.vision_status==='passed'&&['needs_review','approved'].includes(a.derivative_state)){const b=document.createElement('button');b.textContent='Duyệt và đưa lên web';b.className='rounded border p-2';b.addEventListener('click',async()=>{if(!confirm('Xác nhận ảnh đúng sản phẩm, màu sắc và hình dáng?'))return;b.disabled=true;try{await post('publish',{id:a.derivative_id,confirm:true});await refresh();}catch(err){log(err.message);b.disabled=false;}});box.append(b);}}target.append(box);}}catch(err){log(err.message);}}
e('nt-refresh').addEventListener('click',refresh);e('nt-item').addEventListener('change',refresh);if(e('nt-item').value)refresh();
