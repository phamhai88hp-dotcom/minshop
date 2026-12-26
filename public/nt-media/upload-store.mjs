// The upload queue's storage (IndexedDB on this phone/computer), so a picked
// video survives leaving the page, closing Admin or losing the network.
// Bytes are kept as 4 MB ArrayBuffer pieces, not Blobs: Safari can lose a stored
// Blob after a restart, and pieces keep memory flat for long videos.
export const PART=4*1024*1024;
let opening;
function open(){
 return opening??=new Promise((res,rej)=>{
  const r=indexedDB.open('nt-uploads',1);
  r.onupgradeneeded=()=>{r.result.createObjectStore('jobs',{keyPath:'id'});r.result.createObjectStore('parts');};
  r.onsuccess=()=>res(r.result);
  r.onerror=()=>{opening=undefined;rej(r.error);};
 });
}
/** Run `fn(jobs, parts)` in one transaction; resolves with its request's result once committed. */
async function tx(mode,fn){
 const t=(await open()).transaction(['jobs','parts'],mode);
 return new Promise((res,rej)=>{
  let req;
  t.oncomplete=()=>res(req?.result);
  t.onabort=t.onerror=()=>rej(t.error??Error('Không ghi được bộ nhớ máy'));
  req=fn(t.objectStore('jobs'),t.objectStore('parts'));
 });
}
export const listJobs=()=>tx('readonly',jobs=>jobs.getAll());
const partsOf=id=>IDBKeyRange.bound([id],[id,[]]);
export const removeJob=id=>tx('readwrite',(jobs,parts)=>{jobs.delete(id);parts.delete(partsOf(id));});
export const dropParts=id=>tx('readwrite',(_,parts)=>{parts.delete(partsOf(id));});
/** Change existing jobs; a job removed meanwhile stays removed. Resolves with how many were found. */
export async function updateJobs(ids,patch){
 let found=0;
 await tx('readwrite',jobs=>{for(const id of ids){const r=jobs.get(id);r.onsuccess=()=>{if(r.result){found++;jobs.put({...r.result,...patch});}};}});
 return found;
}
/** Copy a file into the store as a draft (not uploaded until a product claims it). */
export async function addDraft(file){
 const id=crypto.randomUUID();
 await tx('readwrite',jobs=>jobs.put({id,name:file.name,type:file.type,size:file.size,sent:0,state:'draft',at:Date.now()}));
 try{
  for(let i=0;i*PART<file.size;i++){
   const bytes=await file.slice(i*PART,(i+1)*PART).arrayBuffer();
   await tx('readwrite',(_,parts)=>parts.put(bytes,[id,i]));
  }
 }catch(err){await removeJob(id).catch(()=>{});throw err;}
 return id;
}
/** Bytes [from,to) out of fixed-size pieces. */
export async function readRange(part,from,to,size=PART){
 const out=[];
 for(let i=Math.floor(from/size);i*size<to;i++){
  const bytes=await part(i);
  if(!bytes)throw Object.assign(Error('File không còn trên máy này, hãy chọn lại'),{fatal:true,lost:true});
  out.push(new Uint8Array(bytes).subarray(Math.max(0,from-i*size),Math.min(size,to-i*size)));
 }
 return new Blob(out);
}
/** A stored file that uploadOne/sha256File can read like a File (slice is async). */
export const storedFile=job=>({name:job.name,size:job.size,type:job.type,
 slice:(from,to)=>readRange(i=>tx('readonly',(_,parts)=>parts.get([job.id,i])),from,Math.min(to,job.size))});
