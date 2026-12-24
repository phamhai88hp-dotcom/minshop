// Resumable upload to a create-only Google session; no API credentials sent to Google.
export const CHUNK=8*1024*1024;
export function uploadedOffset(response,size){const range=response.headers.get("range");if(!range)return 0;const m=/^bytes=0-(\d+)$/.exec(range);if(!m)throw Error("Invalid Drive range");const n=Number(m[1])+1;if(!Number.isSafeInteger(n)||n<0||n>size)throw Error("Invalid Drive offset");return n;}
export function isSession(value){try{const u=new URL(value);return u.protocol==="https:"&&["www.googleapis.com","upload.googleapis.com"].includes(u.hostname)&&!u.port&&!u.username&&!u.password&&u.pathname==="/upload/drive/v3/files"&&u.searchParams.has("upload_id");}catch{return false;}}
export async function transfer(file,session,{fetcher=fetch,progress=()=>{},sleep=ms=>new Promise(r=>setTimeout(r,ms))}={}){
 if(!isSession(session))throw Error("Invalid Google session");
 const put=(body,range)=>fetcher(session,{method:"PUT",headers:{"Content-Range":range},body,credentials:"omit",redirect:"error",referrerPolicy:"no-referrer"});
 let offset=0,retries=0,probe=true;
 while(true){
 try{const end=Math.min(offset+CHUNK,file.size);
 const r=probe?await put(new Blob([]),"bytes */"+file.size):await put(await file.slice(offset,end),"bytes "+offset+"-"+(end-1)+"/"+file.size);
 if(r.status===200||r.status===201){await r.arrayBuffer?.().catch(()=>{});progress(file.size,file.size);return;}
 if(r.status===404||r.status===410)throw Object.assign(Error("Upload session expired"),{expired:true});
 if(r.status===308){const next=uploadedOffset(r,file.size);if(next===file.size){if(++retries>5)throw Object.assign(Error("Drive did not confirm completion"),{fatal:true});probe=true;await sleep(500);continue;}if(!probe&&next<=offset){if(++retries>5)throw Object.assign(Error("Drive made no upload progress; retry"),{fatal:true});}else if(next>offset)retries=0;offset=next;probe=false;progress(offset,file.size);continue;}
 if(r.status!==429&&r.status<500)throw Object.assign(Error("Drive refused upload: "+r.status),{fatal:true});
 throw Error("Temporary Drive error");
 }catch(e){if(e.expired||e.fatal)throw e;if(++retries>5)throw Error("Upload interrupted; retry with the same file");await sleep(Math.min(16000,500*2**retries));probe=true;}
 }
}
