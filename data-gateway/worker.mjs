// Nguyet Thu AI: isolated, create-only ingestion gateway.
const json=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{"content-type":"application/json","cache-control":"no-store"}});
const fail=(status,message)=>Object.assign(new Error(message),{status});
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SKU=/^NT-[A-Z0-9-]{1,60}$/;
async function equal(a,b){if(!a||!b)return false;const enc=new TextEncoder();const x=new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(a))),y=new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(b)));let d=0;for(let i=0;i<x.length;i++)d|=x[i]^y[i];return d===0;}
async function db(e,table,query="",method="GET",body){const r=await fetch(e.SUPABASE_URL+"/rest/v1/"+table+query,{method,headers:{apikey:e.SUPABASE_SERVICE_ROLE_KEY,authorization:"Bearer "+e.SUPABASE_SERVICE_ROLE_KEY,"content-type":"application/json",prefer:"return=representation"},body:body===undefined?undefined:JSON.stringify(body)});if(!r.ok)throw fail(r.status===409?409:502,"Database request failed");return r.json();}
async function token(e){const r=await fetch("https://oauth2.googleapis.com/token",{method:"POST",body:new URLSearchParams({client_id:e.GOOGLE_CLIENT_ID,client_secret:e.GOOGLE_CLIENT_SECRET,refresh_token:e.GOOGLE_REFRESH_TOKEN,grant_type:"refresh_token"})});if(!r.ok)throw fail(503,"Drive authorization unavailable");const t=await r.json();if(!t.access_token)throw fail(503,"Drive authorization unavailable");return t.access_token;}
async function drive(t,path,init={}){return fetch("https://www.googleapis.com/"+path,{...init,headers:{...init.headers,authorization:"Bearer "+t}});}
const MAX_BYTES=20*1024*1024*1024; // per-file application limit; no file bytes enter Worker
const MIME=/^(image\/(jpeg|png|webp|heic|heif|tiff|x-adobe-dng|x-canon-cr2|x-canon-cr3|x-nikon-nef|x-sony-arw|x-fuji-raf|x-panasonic-rw2)|video\/(mp4|quicktime|webm|x-matroska|mpeg|x-msvideo))$/;
async function smallJson(req){const reader=req.body?.getReader();if(!reader)throw fail(400,"Missing body");let n=0;const parts=[];while(true){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>16384){await reader.cancel();throw fail(413,"Metadata too large");}parts.push(value);}try{return JSON.parse(await new Blob(parts).text());}catch{throw fail(400,"Invalid JSON");}}
const fields="id,size,sha256Checksum,parents,trashed,appProperties,mimeType";
async function verify(e,t,asset,sku){
 const r=await drive(t,"drive/v3/files/"+encodeURIComponent(asset.drive_file_id)+"?fields="+fields);
 if(r.status===404)return null;
 if(!r.ok)throw fail(502,"Drive metadata unavailable");
 const f=await r.json();
 if(f.id!==asset.drive_file_id||Number(f.size)!==Number(asset.bytes)||f.sha256Checksum!==asset.sha256||f.trashed!==false||!f.parents?.includes(e.GOOGLE_FOLDER_ID)||f.appProperties?.request_id!==asset.request_id||f.appProperties?.sku!==sku||f.appProperties?.product_id!==asset.product_id||f.mimeType!==asset.mime_type)throw fail(409,"Drive integrity verification failed");
 // Enqueue only after Drive confirms original. RPC is idempotent, so retry after partial failures.
 const kind=asset.mime_type.startsWith("video/")?"video":"inspect";
 const job=await db(e,"rpc/nt_ai_enqueue","","POST",{p_sku:sku,p_source_ref:"gdrive:"+asset.drive_file_id,p_revision:asset.sha256,p_kind:kind,p_key:"nt-ingest:"+asset.id+":"+kind});
 await db(e,"nt_assets","?id=eq."+asset.id+"&state=neq.verified","PATCH",{state:"verified"});
 return {id:asset.id,state:"verified",job_id:job};
}
async function start(req,e){
 const m=await smallJson(req);
 if(!SKU.test(m.sku||"")||!UUID.test(m.request_id||"")||typeof m.name!=="string"||!m.name.length||m.name.length>180||/[\\/\x00-\x1f]/.test(m.name)||!MIME.test(m.mime_type||"")||!Number.isSafeInteger(m.bytes)||m.bytes<1||m.bytes>MAX_BYTES||!/^[a-f0-9]{64}$/.test(m.sha256||""))throw fail(400,"Invalid file metadata");
 const [product]=await db(e,"nt_products","?sku=eq."+encodeURIComponent(m.sku)+"&select=id,name");if(!product)throw fail(404,"Product not found");
 const t=await token(e);
 let [asset]=await db(e,"nt_assets","?request_id=eq."+m.request_id);
 if(asset&&(asset.product_id!==product.id||asset.sha256!==m.sha256||Number(asset.bytes)!==m.bytes||asset.mime_type!==m.mime_type))throw fail(409,"Request ID already used");
 if(!asset){[asset]=await db(e,"nt_assets","?product_id=eq."+product.id+"&sha256=eq."+m.sha256);
 if(asset&&(Number(asset.bytes)!==m.bytes||asset.mime_type!==m.mime_type))throw fail(409,"Existing asset metadata differs");}
 if(!asset){const r=await drive(t,"drive/v3/files/generateIds?count=1&space=drive");if(!r.ok)throw fail(502,"Cannot reserve Drive ID");const id=(await r.json()).ids?.[0];if(!id)throw fail(502,"Cannot reserve Drive ID");
 try{[asset]=await db(e,"nt_assets","","POST",{product_id:product.id,request_id:m.request_id,original_name:m.name,mime_type:m.mime_type,bytes:m.bytes,sha256:m.sha256,drive_file_id:id,state:"pending"});}
 catch(err){if(err.status!==409)throw err;throw fail(409,"Concurrent reservation; retry");}}
 if(!asset.drive_file_id)throw fail(409,"Missing reserved Drive ID");
 const verified=await verify(e,t,asset,m.sku);if(verified)return json({...verified,duplicate:true});
 if(asset.state==="verified")throw fail(409,"Previously verified original missing; manual review required");
 const meta={id:asset.drive_file_id,name:m.sku+"-"+asset.request_id+"-"+asset.original_name,description:"Nguyet Thu AI | "+m.sku+" | "+product.name,parents:[e.GOOGLE_FOLDER_ID],mimeType:m.mime_type,appProperties:{request_id:asset.request_id,sku:m.sku,product_id:product.id}};
 const r=await drive(t,"upload/drive/v3/files?uploadType=resumable",{method:"POST",headers:{"content-type":"application/json; charset=UTF-8","x-upload-content-type":m.mime_type,"x-upload-content-length":String(m.bytes),"origin":new URL(req.url).origin},body:JSON.stringify(meta)});
 if(!r.ok)throw fail(502,"Cannot open Drive upload session; retry");
 const session=r.headers.get("location");if(!session||!validSession(session))throw fail(502,"Unexpected upload session");
 await db(e,"nt_assets","?id=eq."+asset.id+"&state=neq.verified","PATCH",{state:"uploading"});
 return json({id:asset.id,request_id:asset.request_id,state:"uploading",session});
}
export function validSession(value){try{const u=new URL(value);return u.protocol==="https:"&&["www.googleapis.com","upload.googleapis.com"].includes(u.hostname)&&!u.port&&!u.username&&!u.password&&u.pathname==="/upload/drive/v3/files"&&u.searchParams.has("upload_id");}catch{return false;}}
async function finish(req,e){const m=await smallJson(req);if(!UUID.test(m.id||""))throw fail(400,"Invalid asset ID");const [asset]=await db(e,"nt_assets","?id=eq."+m.id);if(!asset)throw fail(404,"Asset not found");const [product]=await db(e,"nt_products","?id=eq."+asset.product_id+"&select=sku");if(!product)throw fail(409,"Product missing");const result=await verify(e,await token(e),asset,product.sku);if(!result)throw fail(409,"Original not uploaded yet");return json(result);}
function normalizeAttributes(a){const o={};if(a&&typeof a==="object"){for(const k of ["category","material","dimensions","description","origin","condition"]){if(typeof a[k]==="string")o[k]=a[k].slice(0,2000);}for(const k of ["purchase_price","sale_price"]){if(a[k]!==undefined){if(!Number.isSafeInteger(a[k])||a[k]<0)throw fail(400,"Invalid price");o[k]=a[k];}}}return o;}
export default {async fetch(req,e){try{const path=new URL(req.url).pathname;if((path==="/"||path==="/app.js"||path==="/sha256.mjs"||path==="/transfer.mjs")&&req.method==="GET")return e.ASSETS.fetch(req);if(path==="/health"&&req.method==="GET")return json({service:"Nguyet Thu AI",status:"online"});if(!await equal(req.headers.get("authorization"),"Bearer "+(e.OPERATOR_TOKEN||""))||!e.OPERATOR_TOKEN||e.OPERATOR_TOKEN.length<32)return json({error:"Unauthorized"},401);
 if(path==="/api/v1/products"&&req.method==="POST"){if(Number(req.headers.get("content-length")||0)>16384)return json({error:"Body too large"},413);const p=await smallJson(req);if(!SKU.test(p.sku||"")||typeof p.name!=="string"||!p.name.trim()||p.name.length>200||!Number.isSafeInteger(p.total_stock)||!Number.isSafeInteger(p.sale_stock)||p.sale_stock<0||p.total_stock<p.sale_stock)throw fail(400,"Invalid product");const [v]=await db(e,"nt_products","","POST",{sku:p.sku,name:p.name.trim(),total_stock:p.total_stock,sale_stock:p.sale_stock,attributes:normalizeAttributes(p.attributes)});return json(v,201);}
 if(path==="/api/v1/assets/start"&&req.method==="POST")return await start(req,e);
 if(path==="/api/v1/assets/finish"&&req.method==="POST")return await finish(req,e);
 return json({error:"Not found or method not allowed"},404);
 }catch(err){return json({error:err.status?err.message:"Request failed"},err.status||500);}}};
