// Nguyet Thu AI: server-only media intake and lease-scoped processing.
export const MAX_ORIGINAL=20*1024**3, MAX_WEB=1024**2;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SKU=/^[A-Z0-9_-]{1,100}$/;
const REF=/^[A-Za-z0-9_-]{8,100}$/;
const HASH=/^[a-f0-9]{64}$/;
const MIME=/^(image\/(jpeg|png|webp|heic|heif|tiff|x-adobe-dng|x-canon-cr2|x-canon-cr3|x-nikon-nef|x-sony-arw|x-fuji-raf|x-panasonic-rw2)|video\/(mp4|quicktime|webm|x-matroska|mpeg|x-msvideo|3gpp|3gpp2|x-m4v))$/;
const SCOPE="https://www.googleapis.com/auth/drive.file";
export const json=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"private, no-store","referrer-policy":"no-referrer"}});
export const fail=(status,message)=>Object.assign(new Error(message),{status});
export function safeError(err){return json({error:err?.status?err.message:"Không thể hoàn thành yêu cầu."},err?.status||500);}
const fetchFor=e=>e.fetcher||fetch;
export async function readJson(req,limit=16384){if(!req.headers.get("content-type")?.startsWith("application/json"))throw fail(415,"Expected JSON");const r=req.body?.getReader();if(!r)throw fail(400,"Missing body");let n=0;const chunks=[];while(true){const {done,value}=await r.read();if(done)break;n+=value.length;if(n>limit){await r.cancel();throw fail(413,"Metadata too large");}chunks.push(value);}try{const v=JSON.parse(await new Blob(chunks).text());if(!v||typeof v!=="object"||Array.isArray(v))throw Error();return v;}catch{throw fail(400,"Invalid JSON");}}
export async function digest(bytes){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),v=>v.toString(16).padStart(2,"0")).join("");}
export async function authorized(req,secret){if(typeof secret!=="string"||secret.length<32)return false;const enc=new TextEncoder(),given=req.headers.get("authorization")||"";const a=new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(given))),b=new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode("Bearer "+secret)));let d=0;for(let i=0;i<32;i++)d|=a[i]^b[i];return d===0;}
export async function db(e,table,query="",method="GET",body){if(!/^[a-z0-9]{20}$/.test(e.projectRef||"")||!(/^(sb_secret_|eyJ)/.test(e.supabaseKey||"")))throw fail(503,"Supabase chưa được kết nối.");const headers={apikey:e.supabaseKey,"content-type":"application/json",prefer:"return=representation"};if(e.supabaseKey.startsWith("eyJ"))headers.authorization="Bearer "+e.supabaseKey;const r=await fetchFor(e)("https://"+e.projectRef+".supabase.co/rest/v1/"+table+query,{method,headers,redirect:"manual",body:body===undefined?undefined:JSON.stringify(body)});if(!r.ok)throw fail(r.status===409?409:502,"Database request failed; retry.");return r.status===204?null:r.json();}
export const rpc=(e,name,body)=>db(e,"rpc/"+name,"","POST",body);
export function checkScope(scope){return typeof scope==="string"&&scope.trim().split(/\s+/).every(s=>s===SCOPE)&&scope.trim().split(/\s+/).includes(SCOPE);}
async function token(e){if(!e.googleClientId||!e.googleClientSecret||!e.googleRefreshToken||!e.googleFolderId)throw fail(503,"Google Drive chưa được kết nối.");const r=await fetchFor(e)("https://oauth2.googleapis.com/token",{method:"POST",redirect:"manual",headers:{"content-type":"application/x-www-form-urlencoded"},body:new URLSearchParams({client_id:e.googleClientId,client_secret:e.googleClientSecret,refresh_token:e.googleRefreshToken,grant_type:"refresh_token"})});if(!r.ok)throw fail(503,"Drive authorization unavailable");const t=await r.json();if(!t.access_token||(t.scope&&!checkScope(t.scope)))throw fail(503,"Invalid Drive permission; reconnect using drive.file");return t.access_token;}
async function drive(e,t,path,init={}){return fetchFor(e)("https://www.googleapis.com/"+path,{...init,redirect:"manual",headers:{...init.headers,authorization:"Bearer "+t}});}
export function validSession(value){try{const u=new URL(value);return u.protocol==="https:"&&["www.googleapis.com","upload.googleapis.com"].includes(u.hostname)&&!u.port&&!u.username&&!u.password&&u.pathname==="/upload/drive/v3/files"&&u.searchParams.has("upload_id")&&!u.hash;}catch{return false;}}
const fields="id,size,sha256Checksum,parents,trashed,appProperties,mimeType";
const assetById=async(e,id)=>{if(!UUID.test(id||""))throw fail(400,"Invalid asset ID");const [a]=await db(e,"nt_assets","?id=eq."+id);if(!a)throw fail(404,"Asset not found");return a;};
async function verify(e,t,a,p){const r=await drive(e,t,"drive/v3/files/"+encodeURIComponent(a.drive_file_id)+"?fields="+fields);if(r.status===404)return null;if(!r.ok)throw fail(502,"Drive verification unavailable");
 const f=await r.json();if(f.id!==a.drive_file_id||Number(f.size)!==Number(a.bytes)||f.sha256Checksum!==a.sha256||f.trashed!==false||!f.parents?.includes(e.googleFolderId)||f.appProperties?.request_id!==a.request_id||f.appProperties?.sku!==p.sku||f.appProperties?.product_id!==p.id||f.mimeType!==a.mime_type)throw fail(409,"Original integrity mismatch; manual review required");
 const job_id=await rpc(e,"nt_ingest_finalize",{p_asset:a.id});
 if(a.session_ciphertext)await db(e,"nt_assets","?id=eq."+a.id,"PATCH",{session_ciphertext:null,session_expires_at:null});
 return {id:a.id,state:"verified",job_id};
}
export async function startUpload(e,m,catalog,origin){if(!catalog||!REF.test(catalog.item_id||"")||!SKU.test(catalog.sku||"")||typeof catalog.name!=="string"||catalog.name.length>300)throw fail(400,"Invalid catalog identity");
 if(!UUID.test(m.request_id||"")||typeof m.name!=="string"||!m.name.length||m.name.length>180||/[\\/\x00-\x1f]/.test(m.name)||!MIME.test(m.mime_type||"")||!Number.isSafeInteger(m.bytes)||m.bytes<1||m.bytes>MAX_ORIGINAL||!HASH.test(m.sha256||""))throw fail(400,"Invalid file metadata");
 if(typeof e.seal!=="function"||typeof e.unseal!=="function")throw fail(503,"Encrypted upload session storage unavailable");
 const snapshot=catalog.snapshot||{};const pid=await rpc(e,"nt_ingest_register_catalog",{p_catalog_ref:catalog.item_id,p_sku:catalog.sku,p_name:catalog.name,p_attrs:snapshot});
 if(!UUID.test(pid||""))throw fail(502,"Catalog bridge unavailable");const p={id:pid,sku:catalog.sku};
 const t=await token(e);let [a]=await db(e,"nt_assets","?request_id=eq."+m.request_id);
 if(a&&(a.product_id!==pid||a.sha256!==m.sha256||Number(a.bytes)!==m.bytes||a.mime_type!==m.mime_type))throw fail(409,"Request ID already used");
 if(!a){[a]=await db(e,"nt_assets","?product_id=eq."+pid+"&sha256=eq."+m.sha256);if(a&&(Number(a.bytes)!==m.bytes||a.mime_type!==m.mime_type))throw fail(409,"Existing asset metadata differs");}
 if(!a){const r=await drive(e,t,"drive/v3/files/generateIds?count=1&space=drive");if(!r.ok)throw fail(502,"Cannot reserve Drive ID");const id=(await r.json()).ids?.[0];if(!id)throw fail(502,"Cannot reserve Drive ID");[a]=await db(e,"nt_assets","","POST",{product_id:pid,request_id:m.request_id,original_name:m.name,mime_type:m.mime_type,bytes:m.bytes,sha256:m.sha256,drive_file_id:id,state:"pending",catalog_snapshot:snapshot});}
 if(!a.drive_file_id)throw fail(409,"Missing reserved Drive ID");
 const existing=await verify(e,t,a,p);if(existing)return {...existing,duplicate:true};
 if(a.state==="verified")throw fail(409,"Verified original missing; manual review required");
 if(!m.restart_session&&a.session_ciphertext&&Date.parse(a.session_expires_at)>Date.now()){
  const session=await e.unseal(a.session_ciphertext);if(validSession(session))return {id:a.id,request_id:a.request_id,state:"uploading",session};
 }
 const meta={id:a.drive_file_id,name:p.sku+"-"+a.request_id+"-"+a.original_name,description:"Nguyet Thu AI | "+p.sku+" | "+catalog.name,parents:[e.googleFolderId],mimeType:a.mime_type,appProperties:{request_id:a.request_id,sku:p.sku,product_id:p.id,catalog_ref:catalog.item_id}};
 const r=await drive(e,t,"upload/drive/v3/files?uploadType=resumable",{method:"POST",headers:{"content-type":"application/json; charset=UTF-8","x-upload-content-type":a.mime_type,"x-upload-content-length":String(a.bytes),origin},body:JSON.stringify(meta)});
 if(!r.ok)throw fail(502,"Cannot open Drive upload session; retry");const session=r.headers.get("location");if(!validSession(session))throw fail(502,"Unexpected upload session");
 const ciphertext=await e.seal(session);const expires=new Date(Date.now()+6*86400000).toISOString();
 const rows=await db(e,"nt_assets","?id=eq."+a.id+"&state=neq.verified","PATCH",{state:"uploading",session_ciphertext:ciphertext,session_expires_at:expires});
 if(!rows?.length)throw fail(409,"Upload already finalized; retry");
 return {id:a.id,request_id:a.request_id,state:"uploading",session};
}
// QA cleanup only: delete one Drive original that the end-to-end check uploaded.
// Refuses any file whose Drive metadata does not carry a QA-E2E- SKU in our folder.
export async function deleteQaOriginal(e,fileId){if(typeof fileId!=="string"||!/^[A-Za-z0-9_-]{10,200}$/.test(fileId))throw fail(400,"Invalid Drive file");const t=await token(e);const r=await drive(e,t,"drive/v3/files/"+encodeURIComponent(fileId)+"?fields=id,parents,appProperties");if(r.status===404)return "missing";if(!r.ok)throw fail(502,"Drive lookup unavailable");const f=await r.json();if(!String(f.appProperties?.sku||"").startsWith("QA-E2E-")||!f.parents?.includes(e.googleFolderId))throw fail(409,"Not a QA file");const d=await drive(e,t,"drive/v3/files/"+encodeURIComponent(fileId),{method:"DELETE"});if(d.status===404)return "missing";if(!d.ok)throw fail(502,"Drive delete failed");return "deleted";}
export async function finishUpload(e,id){const a=await assetById(e,id);const [p]=await db(e,"nt_products","?id=eq."+a.product_id+"&select=id,sku");if(!p)throw fail(409,"Product link missing");const v=await verify(e,await token(e),a,p);if(!v)throw fail(409,"Original not uploaded yet");return v;}
export async function status(e,item){if(!REF.test(item||""))throw fail(400,"Invalid catalog identity");return rpc(e,"nt_ingest_status",{p_catalog_ref:item});}
export async function getDerivative(e,id){if(!UUID.test(id||""))throw fail(400,"Invalid derivative");const [d]=await db(e,"nt_web_derivatives","?id=eq."+id);if(!d)throw fail(404,"Preview not found");return d;}
export function publishable(d){return d.report?.technical_pass===true&&d.report?.vision_status==="passed"&&["needs_review","approved","published"].includes(d.state);}
export async function getPublication(e,id){const d=await getDerivative(e,id);if(!publishable(d))throw fail(409,"Ảnh chưa đạt kiểm tra kỹ thuật và AI.");const a=await assetById(e,d.asset_id);if(a.state!=="verified")throw fail(409,"Original not verified");const [p]=await db(e,"nt_products","?id=eq."+a.product_id+"&select=catalog_ref,sku");if(!p?.catalog_ref)throw fail(409,"Catalog identity missing");return {d,a,p};}
export async function approve(e,d){if(d.state==="needs_review")await db(e,"nt_web_derivatives","?id=eq."+d.id+"&state=eq.needs_review","PATCH",{state:"approved"});}
export async function markPublished(e,d,key){if(d.state==="published"){if(d.published_key!==key)throw fail(409,"Publication conflict");return;}const rows=await db(e,"nt_web_derivatives","?id=eq."+d.id+"&state=eq.approved","PATCH",{state:"published",published_key:key});if(!rows?.length){const current=await getDerivative(e,d.id);if(current.state!=="published"||current.published_key!==key)throw fail(409,"Publication confirmation failed; retry");}}
export async function claim(e){return rpc(e,"nt_ingest_claim_image",{p_lease_seconds:900});}
async function lease(e,m){if(!UUID.test(m.job_id||"")||!UUID.test(m.lease_token||""))throw fail(400,"Invalid lease");const a=await rpc(e,"nt_ingest_authorize_image",{p_job:m.job_id,p_token:m.lease_token});if(!a)throw fail(403,"Lease expired or invalid");return a;}
export async function downloadOriginal(e,m){const a=await lease(e,m);const r=await drive(e,await token(e),"drive/v3/files/"+encodeURIComponent(a.drive_file_id)+"?alt=media");if(!r.ok||!r.body)throw fail(502,"Original download unavailable");const len=r.headers.get("content-length");if(len&&Number(len)!==Number(a.bytes))throw fail(409,"Original size mismatch");return new Response(r.body,{headers:{"content-type":"application/octet-stream","cache-control":"private, no-store","x-nt-sha256":a.sha256,"x-nt-size":String(a.bytes),"x-nt-mime":a.mime_type}});}
// Cron-only: list verified product videos, and stream one from Drive (no job
// lease: videos have no image job; the caller only reads, never writes Drive).
export async function verifiedVideos(e,limit=25){return db(e,"nt_assets","?state=eq.verified&mime_type=like.video%2F*&select=id,product_id,drive_file_id,bytes,mime_type,created_at&order=created_at.asc&limit="+Math.min(100,Math.max(1,limit|0)));}
export async function videoProduct(e,productId){if(!UUID.test(productId||""))throw fail(400,"Invalid product");const [p]=await db(e,"nt_products","?id=eq."+productId+"&select=catalog_ref,sku");return p??null;}
export async function downloadVideo(e,assetId){const a=await assetById(e,assetId);if(a.state!=="verified"||!String(a.mime_type).startsWith("video/"))throw fail(409,"Not a verified video");const r=await drive(e,await token(e),"drive/v3/files/"+encodeURIComponent(a.drive_file_id)+"?alt=media");if(!r.ok||!r.body)throw fail(502,"Video download unavailable");return r;}
export async function failJob(e,m){await lease(e,m);if(!/^[A-Za-z0-9_-]{1,80}$/.test(m.error_code||""))throw fail(400,"Invalid error code");return rpc(e,"nt_ai_fail",{p_job:m.job_id,p_token:m.lease_token,p_error_code:m.error_code});}
export async function commitReview(e,m){await lease(e,m);if(typeof m.webp_b64!=="string"||m.webp_b64.length>Math.ceil(MAX_WEB/3)*4||!m.report||typeof m.report!=="object"||Array.isArray(m.report)||typeof m.report.technical_pass!=="boolean"||!["passed","flagged","unavailable"].includes(m.report.vision_status)||m.report.rubric!=="nt-image-v1"||new TextEncoder().encode(JSON.stringify(m.report)).length>16000)throw fail(400,"Invalid review result");
 let bytes;try{bytes=Uint8Array.from(atob(m.webp_b64),c=>c.charCodeAt(0));}catch{throw fail(400,"Invalid WebP encoding");}
 return storeReview(e,m,bytes);
}
// In-process path for the Cloudflare cron processor: same checks, no base64 round trip.
export async function commitReviewBytes(e,m,bytes,report){await lease(e,m);if(!(bytes instanceof Uint8Array)||!report||typeof report!=="object"||Array.isArray(report)||typeof report.technical_pass!=="boolean"||!["passed","flagged","unavailable"].includes(report.vision_status)||report.rubric!=="nt-image-v1"||new TextEncoder().encode(JSON.stringify(report)).length>16000)throw fail(400,"Invalid review result");
 return storeReview(e,{...m,report},bytes);
}
async function storeReview(e,m,bytes){
 if(bytes.length<16||bytes.length>MAX_WEB||String.fromCharCode(...bytes.slice(0,4))!=="RIFF"||String.fromCharCode(...bytes.slice(8,12))!=="WEBP")throw fail(400,"Invalid WebP preview");
 const dims=e.readDimensions(bytes);if(!dims||!Number.isInteger(dims.width)||!Number.isInteger(dims.height)||dims.width<1||dims.height<1||dims.width>1600||dims.height>1600)throw fail(400,"Invalid preview dimensions");
 const hash=await digest(bytes);const key="nt-staging/"+m.job_id+"/"+m.lease_token+"/"+hash+".webp";
 if(!e.staging)throw fail(503,"Private staging unavailable");
 const stored=await e.staging.put(key,bytes,{onlyIf:{etagDoesNotMatch:"*"},httpMetadata:{contentType:"image/webp"}});if(!stored){const existing=await e.staging.get(key);if(!existing||await digest(await existing.arrayBuffer())!==hash)throw fail(409,"Preview conflict");}
 const id=await rpc(e,"nt_ingest_commit_review",{p_job:m.job_id,p_token:m.lease_token,p_preview_key:key,p_sha256:hash,p_bytes:bytes.length,p_width:dims.width,p_height:dims.height,p_report:m.report});
 return {id,state:"needs_review"};
}
export async function preview(e,id){const d=await getDerivative(e,id);const obj=await e.staging?.get(d.preview_key);if(!obj)throw fail(404,"Preview missing");return new Response(obj.body,{headers:{"content-type":"image/webp","cache-control":"private, no-store","x-content-type-options":"nosniff"}});}
