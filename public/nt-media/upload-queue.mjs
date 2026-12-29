// Background uploads for the whole Admin (loaded by AdminLayout on every page
// while the 'nt-uploads' flag says files are waiting).
// A form hands its files over and moves on; whichever Admin page is open keeps
// sending them to Google Drive and shows the small bar. Changing page or closing
// Admin only pauses: the next Admin page continues from the last received byte.
import {addDraft,dropParts,listJobs,removeJob,storedFile,updateJobs} from './upload-store.mjs';
import {uploadOne} from './upload-originals.mjs';
import {sha256File} from './sha256.mjs';

const bar=document.getElementById('nt-upload-bar');
const part=name=>bar.querySelector(`[data-upload-${name}]`);
const channel='BroadcastChannel' in window?new BroadcastChannel('nt-uploads'):null;
const DONE_MS=8000,START_MS=8000,DRAFT_MS=24*3600_000;
let stop=new AbortController(),chain=Promise.resolve();
const wait=new Map(); // job id → {tries, until, why}: failed for now, tried again by itself

/** Copy a picked file into the queue. Resolves with its id; rejects when this browser can't store it. */
export async function stage(file){const id=await addDraft(file);flag();return id;}
const flag=()=>localStorage.setItem('nt-uploads','1');
export const discard=id=>removeJob(id);
/** Give staged files to a saved product and start sending. False if one is no longer there. */
export async function enqueue(ids,item){
 if(await updateJobs(ids,{item,state:'queued'})!==ids.length)return false;
 flag(); changed();kick();return true;
}

function changed(){channel?.postMessage('changed');render();}

// 408/429/5xx and network errors pass by themselves; the rest needs a person.
// Drive may refuse a piece, or the server answer 409, while the previous page's
// last request is still landing, so those only count after a few tries.
const permanent=(err,tries)=>err.lost||((err.fatal||err.status===409)&&tries>=3)||(err.status>=400&&err.status<500&&![401,408,409,429].includes(err.status));
function explain(err){
 if(err.lost)return err.message;
 if(err.status===401)return 'Phiên đăng nhập đã hết, hãy đăng nhập lại';
 if(err.status===403)return 'Tài khoản này chưa có quyền tải ảnh';
 if(err.status===404)return 'Sản phẩm không còn nữa';
 if(err.status===503)return 'Google Drive đang mất kết nối với web, xem mục Nạp ảnh gốc';
 if(err.status>=400&&err.status<500)return 'Web không nhận file này: '+err.message;
 if(err.fatal)return 'Google Drive không nhận file này';
 return 'Mạng chập chờn';
}

async function send(job,signal){
 const file=storedFile(job);
 let sha256=job.sha256;
 if(!sha256){
  sha256=await sha256File(file,()=>{},{state:job.hash,save:async hash=>{signal.throwIfAborted();await updateJobs([job.id],{hash});changed();}});
  await updateJobs([job.id],{sha256,hash:null});
 }
 signal.throwIfAborted();
 // The previous page left while the server was still opening the Drive session:
 // let that finish instead of opening a second one (two product folders).
 const held=job.startedAt?job.startedAt+START_MS-Date.now():0;
 if(held>0)await new Promise(r=>setTimeout(r,held));
 signal.throwIfAborted();
 // The job id is the request id: asking again returns the same Drive session.
 await uploadOne(job.item,file,{request_id:job.id,sha256,signal,onStart:on=>updateJobs([job.id],{startedAt:on?Date.now():0}),progress:(_,sent)=>{updateJobs([job.id],{sent}).then(changed,()=>{});}});
 await dropParts(job.id);
 await updateJobs([job.id],{state:'done',sent:job.size,doneAt:Date.now()});
 dispatchEvent(new CustomEvent('nt-upload-done',{detail:{item:job.item,name:job.name}}));
}

async function drain(){
 const signal=stop.signal;
 while(!signal.aborted){
  const queued=(await listJobs()).filter(j=>j.state==='queued');
  // Small files first: photos reach the web without waiting for a long video.
  const job=queued.filter(j=>!(wait.get(j.id)?.until>Date.now())).sort((a,b)=>a.size-b.size)[0];
  if(!job){
   if(queued.length)setTimeout(kick,Math.max(1000,Math.min(...queued.map(j=>wait.get(j.id).until))-Date.now()));
   return;
  }
  try{await send(job,signal);wait.delete(job.id);}
  catch(err){
   if(signal.aborted)return; // page is closing; the next one continues
   console.warn('nt-upload',job.name,err);
   const tries=(wait.get(job.id)?.tries??0)+1;
   if(permanent(err,tries)){wait.delete(job.id);await updateJobs([job.id],{state:'failed',why:explain(err)});}
   else wait.set(job.id,{tries,why:explain(err),until:Date.now()+Math.min(300_000,15_000*2**(tries-1))});
  }
  changed();
 }
}
// One tab sends at a time; other tabs wait for the lock and take over when it closes.
function kick(){
 chain=chain.then(()=>navigator.locks?navigator.locks.request('nt-uploads',{signal:stop.signal},drain):drain()).catch(()=>{});
}

// Forget finished files, and drafts from forms that were never saved.
async function tidy(){
 try{for(const j of await listJobs())if((j.state==='done'&&Date.now()-j.doneAt>DONE_MS)||(j.state==='draft'&&Date.now()-j.at>DRAFT_MS))await removeJob(j.id);}catch{}
}
// Keep the screen on while files go up: a phone that locks itself, or an
// iPhone that leaves the page, pauses the upload until Admin is open again.
const canHold='wakeLock' in navigator;
let screenLock=null,asking=false;
async function holdScreen(on){
 if(!canHold)return;
 try{
  if(on&&!screenLock&&!asking&&document.visibilityState==='visible'){
   asking=true;
   try{screenLock=await navigator.wakeLock.request("screen");screenLock.addEventListener("release",()=>{screenLock=null;});}
   finally{asking=false;}
  }else if(!on&&screenLock){const s=screenLock;screenLock=null;await s.release();}
 }catch{screenLock=null;} // refused (battery saver, not allowed): upload goes on as before
}
const count=n=>n+' file';
async function render(){
 if(!bar)return;
 const all=await listJobs().catch(()=>null);
 if(all?.length===0)localStorage.removeItem('nt-uploads');
 const jobs=(all??[]).filter(j=>j.state!=='draft');
 const queued=jobs.filter(j=>j.state==='queued'),failed=jobs.filter(j=>j.state==='failed');
 const done=jobs.filter(j=>j.state==='done'&&Date.now()-j.doneAt<DONE_MS);
 const stuck=queued.length>0&&queued.every(j=>wait.get(j.id)?.until>Date.now());
 const state=failed.length?'failed':stuck?'waiting':queued.length?'busy':done.length?'done':'idle';
 const batch=[...queued,...done],total=batch.reduce((n,j)=>n+j.size,0);
 const pct=total?Math.floor(batch.reduce((n,j)=>n+j.sent,0)/total*100):0;
 // A long video is checksummed before its first byte goes up; the bar shows that too.
 const checking=pct===0&&queued.some(j=>j.hash);
 const text={
  failed:[`${count(failed.length)} chưa tải lên được`,failed.map(j=>`${j.name}: ${j.why}`).join('. ')+'.'],
  waiting:[`Đang chờ tải ${count(queued.length)}`,(wait.get(queued[0]?.id)?.why??'')+'. Web sẽ tự thử lại.'],
  busy:[`Đang tải ngầm ${count(queued.length)} · ${checking?'đang kiểm tra file':pct+'%'}`,(canHold?'Màn hình được giữ sáng tới khi tải xong. ':'')+'Bạn cứ làm việc khác trong Admin. Nếu thoát ra hoặc khoá máy, lần sau mở Admin sẽ tải tiếp.'],
  done:['Đã tải xong ảnh và video',''],
  idle:['',''],
 }[state];
 part('title').textContent=text[0];part('note').textContent=text[1];
 part('progress').hidden=state!=='busy';part('progress').value=checking?Math.floor(Math.max(...queued.map(j=>(j.hash?.off??0)/j.size))*100):pct;
 part('actions').hidden=state!=='failed';
 bar.hidden=state==='idle';bar.dataset.state=state;
 holdScreen(state==='busy');
 // Room to scroll the page's last button out from under the bar.
 document.body.style.paddingBottom=bar.hidden?'':bar.offsetHeight+16+'px';
 // A field or button that is scrolled to or focused stops above the bar, not under it.
 document.documentElement.style.scrollPaddingBottom=bar.hidden?'':innerHeight-bar.getBoundingClientRect().top+8+'px';
 if(state==='done')setTimeout(()=>tidy().then(render),DONE_MS+100);
}

async function retryFailed(){
 await updateJobs((await listJobs()).filter(j=>j.state==='failed').map(j=>j.id),{state:'queued'});
 changed();kick();
}
async function dropFailed(){
 const failed=(await listJobs()).filter(j=>j.state==='failed');
 if(!confirm(`Bỏ ${count(failed.length)} chưa tải lên được? File gốc trong máy bạn vẫn còn.`))return;
 for(const j of failed)await removeJob(j.id);
 changed();
}

if(bar){
 part('retry').addEventListener('click',retryFailed);
 part('drop').addEventListener('click',dropFailed);
 channel?.addEventListener('message',render);
 const wake=()=>{wait.clear();render();kick();};
 addEventListener('online',wake);
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')wake();});
 // Let go before the page is frozen or closed, and pick up again if it comes back.
 addEventListener('pagehide',()=>stop.abort());
 addEventListener('pageshow',ev=>{if(ev.persisted){stop=new AbortController();wake();}});
 tidy().then(()=>{render();kick();});
}
