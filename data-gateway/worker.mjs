// Nguyet Thu AI: isolated, create-only ingestion gateway.
const json=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{"content-type":"application/json","cache-control":"no-store"}});
const fail=(status,message)=>Object.assign(new Error(message),{status});
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SKU=/^NT-[A-Z0-9-]{1,60}$/;
const MAX=10*1024*1024;
async function equal(a,b){if(!a||!b)return false;const enc=new TextEncoder();const x=new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(a))),y=new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(b)));let d=0;for(let i=0;i<x.length;i++)d|=x[i]^y[i];return d===0;}
async function db(e,table,query="",method="GET",body){const r=await fetch(e.SUPABASE_URL+"/rest/v1/"+table+query,{method,headers:{apikey:e.SUPABASE_SERVICE_ROLE_KEY,authorization:"Bearer "+e.SUPABASE_SERVICE_ROLE_KEY,"content-type":"application/json",prefer:"return=representation"},body:body===undefined?undefined:JSON.stringify(body)});if(!r.ok)throw fail(r.status===409?409:502,"Database request failed");return r.json();}
async function token(e){const r=await fetch("https://oauth2.googleapis.com/token",{method:"POST",body:new URLSearchParams({client_id:e.GOOGLE_CLIENT_ID,client_secret:e.GOOGLE_CLIENT_SECRET,refresh_token:e.GOOGLE_REFRESH_TOKEN,grant_type:"refresh_token"})});if(!r.ok)throw fail(503,"Drive authorization unavailable");const t=await r.json();if(!t.access_token)throw fail(503,"Drive authorization unavailable");return t.access_token;}
async function drive(t,path,init={}){return fetch("https://www.googleapis.com/"+path,{...init,headers:{...init.headers,authorization:"Bearer "+t}});}
const hex=b=>Array.from(new Uint8Array(b),n=>n.toString(16).padStart(2,"0")).join("");
async function upload(req,e){
 const sku=req.headers.get("x-product-sku"),requestId=req.headers.get("x-request-id"),name=decodeURIComponent(req.headers.get("x-file-name")||"image"),mime=req.headers.get("content-type")||"";
 if(!SKU.test(sku||"")||!UUID.test(requestId||"")||name.length>180||/[\\/\x00-\x1f]/.test(name)||!["image/jpeg","image/png","image/webp","image/heic","image/heif"].includes(mime))throw fail(400,"Invalid file metadata");
 const size=Number(req.headers.get("content-length"));if(!Number.isSafeInteger(size)||size<1||size>MAX)throw fail(413,"Image must be 1–10 MiB with known length");
 const reader=req.body?.getReader();if(!reader)throw fail(400,"Missing image");const bytes=new Uint8Array(size);let offset=0;while(true){const {done,value}=await reader.read();if(done)break;if(offset+value.length>size){await reader.cancel();throw fail(413,"Length mismatch");}bytes.set(value,offset);offset+=value.length;}if(offset!==size)throw fail(400,"Length mismatch");
 const hash=hex(await crypto.subtle.digest("SHA-256",bytes));
 const [product]=await db(e,"nt_products","?sku=eq."+encodeURIComponent(sku)+"&select=id");if(!product)throw fail(404,"Product not found");
 let [asset]=await db(e,"nt_assets","?request_id=eq."+requestId);
 if(asset&&(asset.product_id!==product.id||asset.sha256!==hash||asset.mime_type!==mime))throw fail(409,"Request ID already used");
 if(!asset){[asset]=await db(e,"nt_assets","?product_id=eq."+product.id+"&sha256=eq."+hash);if(asset&&asset.state==="verified")return json({id:asset.id,state:asset.state,duplicate:true});if(asset)throw fail(409,"Existing upload pending; retry original request ID");
 const t=await token(e);const ids=await drive(t,"drive/v3/files/generateIds?count=1&space=drive");if(!ids.ok)throw fail(502,"Cannot reserve Drive ID");const id=(await ids.json()).ids?.[0];if(!id)throw fail(502,"Cannot reserve Drive ID");
 [asset]=await db(e,"nt_assets","","POST",{product_id:product.id,request_id:requestId,original_name:name,mime_type:mime,bytes:size,sha256:hash,drive_file_id:id,state:"pending"});}
 if(asset.state==="verified")return json({id:asset.id,state:asset.state,duplicate:true});
 if(!asset.drive_file_id)throw fail(409,"Missing reserved Drive ID");
 const t=await token(e);const id=encodeURIComponent(asset.drive_file_id),fields="id,size,sha256Checksum,parents,trashed";
 let r=await drive(t,"drive/v3/files/"+id+"?fields="+fields);
 if(r.status===404){const boundary="nt_"+crypto.randomUUID();const meta={id:asset.drive_file_id,name:sku+"-"+requestId+"-"+asset.original_name,parents:[e.GOOGLE_FOLDER_ID],mimeType:mime,appProperties:{request_id:requestId}};
 const body=new Blob(["--"+boundary+"\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n"+JSON.stringify(meta)+"\r\n--"+boundary+"\r\nContent-Type: "+mime+"\r\n\r\n",bytes,"\r\n--"+boundary+"--\r\n"]);
 const created=await drive(t,"upload/drive/v3/files?uploadType=multipart&fields="+fields,{method:"POST",headers:{"content-type":"multipart/related; boundary="+boundary},body});
 if(!created.ok&&created.status!==409)throw fail(502,"Drive upload failed; retry same request ID");
 r=await drive(t,"drive/v3/files/"+id+"?fields="+fields);}
 if(!r.ok)throw fail(502,"Drive verification unavailable; retry same request ID");
 const f=await r.json();if(f.id!==asset.drive_file_id||Number(f.size)!==size||f.sha256Checksum!==hash||f.trashed||!f.parents?.includes(e.GOOGLE_FOLDER_ID))throw fail(409,"Drive integrity verification failed");
 await db(e,"nt_assets","?id=eq."+asset.id+"&state=neq.verified","PATCH",{state:"verified"});
 return json({id:asset.id,state:"verified"},201);
}
export default {async fetch(req,e){try{const path=new URL(req.url).pathname;if((path==="/"||path==="/app.js")&&req.method==="GET")return e.ASSETS.fetch(req);if(path==="/health"&&req.method==="GET")return json({service:"Nguyet Thu AI",status:"online"});if(!await equal(req.headers.get("authorization"),"Bearer "+(e.OPERATOR_TOKEN||""))||!e.OPERATOR_TOKEN||e.OPERATOR_TOKEN.length<32)return json({error:"Unauthorized"},401);
 if(path==="/api/v1/products"&&req.method==="POST"){if(Number(req.headers.get("content-length")||0)>16384)return json({error:"Body too large"},413);const p=await req.json();if(!SKU.test(p.sku||"")||typeof p.name!=="string"||!p.name.trim()||p.name.length>200||!Number.isSafeInteger(p.total_stock)||!Number.isSafeInteger(p.sale_stock)||p.sale_stock<0||p.total_stock<p.sale_stock)throw fail(400,"Invalid product");const [v]=await db(e,"nt_products","","POST",{sku:p.sku,name:p.name.trim(),total_stock:p.total_stock,sale_stock:p.sale_stock});return json(v,201);}
 if(path==="/api/v1/assets"&&req.method==="POST")return await upload(req,e);
 return json({error:"Not found or method not allowed"},404);
 }catch(err){return json({error:err.status?err.message:"Request failed"},err.status||500);}}};
