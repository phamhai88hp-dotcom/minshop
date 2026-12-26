import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { catalogItem,coreEnvironment,loadMediaConfig,saveMediaConfig,publishWebImage } from '../../../../features/integrations/nt-media';
import { checkScope,db,fail,finishUpload,json,preview,readJson,safeError,startUpload,status } from '../../../../features/integrations/nt-media-core.mjs';
import { decryptSecret,encryptSecret } from '../../../../features/secrets/crypto';
import { connectFacebook,disconnectFacebook,facebookStatus,retryFacebookPost } from '../../../../features/integrations/nt-facebook';
import { FbError } from '../../../../features/integrations/nt-facebook-core';
export const prerender=false;
const scope='https://www.googleapis.com/auth/drive.file';
const callbackPath='/api/admin/nt-media/google-callback';
const base='/admin/media-intake';
const random=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');
const base64url=(a:ArrayBuffer)=>btoa(String.fromCharCode(...new Uint8Array(a))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
async function googleFolder(access:string,stored?:string):Promise<string>{
 const headers={authorization:'Bearer '+access,'content-type':'application/json'};
 const root='https://www.googleapis.com/drive/v3/files';
 const fields='id,mimeType,trashed,appProperties';
 const valid=(v:{id?:string;mimeType?:string;trashed?:boolean;appProperties?:Record<string,string>})=>Boolean(v.id&&v.mimeType==='application/vnd.google-apps.folder'&&v.trashed===false&&v.appProperties?.nt_app==='nguyet-thu-ai-originals');
 if(stored){const r=await fetch(root+'/'+encodeURIComponent(stored)+'?fields='+fields,{headers,redirect:'manual'});if(!r.ok||!valid(await r.json()))throw fail(409,'Không thể truy cập thư mục gốc cũ. Không tạo thư mục thay thế tự động.');return stored;}
 const q="trashed = false and mimeType = 'application/vnd.google-apps.folder' and appProperties has { key='nt_app' and value='nguyet-thu-ai-originals' }";
 const r=await fetch(root+'?'+new URLSearchParams({q,fields:'nextPageToken,files('+fields+')',pageSize:'100'}),{headers,redirect:'manual'});
 if(!r.ok)throw fail(502,'Không kiểm tra được thư mục Drive.');
 const data=await r.json() as {nextPageToken?:string;files?:Array<{id:string;mimeType:string;trashed:boolean;appProperties?:Record<string,string>}>};
 if(data.nextPageToken||!data.files||data.files.length>1)throw fail(409,'Có nhiều thư mục gốc; cần đối chiếu thủ công.');
 if(data.files.length===1){if(!valid(data.files[0]))throw fail(409,'Thư mục không hợp lệ.');return data.files[0].id;}
 const created=await fetch(root+'?fields='+fields,{method:'POST',headers,redirect:'manual',body:JSON.stringify({name:'NguyetThuAI - Originals',mimeType:'application/vnd.google-apps.folder',appProperties:{nt_app:'nguyet-thu-ai-originals'}})});
 if(!created.ok)throw fail(502,'Không tạo được thư mục Drive.');
 const folder=await created.json() as {id:string;mimeType:string;trashed:boolean;appProperties?:Record<string,string>};if(!valid(folder))throw fail(502,'Không xác minh được thư mục Drive.');return folder.id;
}
// Create only the app-owned San_pham folder (one subfolder per product lives in it);
// never move or delete existing assets.
async function ensureIntakeFolders(access:string,parent:string){
 const endpoint='https://www.googleapis.com/drive/v3/files';
 const headers={authorization:'Bearer '+access,'content-type':'application/json'};
 const names=['San_pham'];
 if(!/^[A-Za-z0-9_-]+$/.test(parent))throw fail(400,'Invalid folder ID');
 for(const name of names){
  const q="'"+parent+"' in parents and trashed = false and name = '"+name+"'";
  const r=await fetch(endpoint+'?'+new URLSearchParams({q,fields:'nextPageToken,files(id,name,mimeType,parents,appProperties)',pageSize:'100'}),{headers,redirect:'manual'});
  if(!r.ok)throw fail(502,'Không kiểm tra được thư mục nhập liệu.');
  const data=await r.json() as {nextPageToken?:string;files?:Array<{id:string;mimeType:string;appProperties?:Record<string,string>}>};
  if(!data.files||data.nextPageToken||data.files.length>1)throw fail(409,'Trùng thư mục: '+name);
  if(data.files.length){if(data.files[0].mimeType!=='application/vnd.google-apps.folder'||data.files[0].appProperties?.nt_folder!==name)throw fail(409,'Thư mục cần đối chiếu: '+name);continue;}
  const created=await fetch(endpoint+'?fields=id,mimeType,parents,appProperties',{method:'POST',headers,redirect:'manual',body:JSON.stringify({name,parents:[parent],mimeType:'application/vnd.google-apps.folder',appProperties:{nt_folder:name}})});
  if(!created.ok)throw fail(502,'Không tạo được thư mục: '+name);
  const folder=await created.json() as {id?:string;mimeType?:string;parents?:string[];appProperties?:Record<string,string>};
  if(!folder.id||folder.mimeType!=='application/vnd.google-apps.folder'||!folder.parents?.includes(parent)||folder.appProperties?.nt_folder!==name)throw fail(502,'Không xác minh được thư mục.');
 }
}

export const POST:APIRoute=async({request,url,params,cookies,redirect,locals})=>{
 try{
 if(request.headers.get('origin')!==url.origin)throw fail(403,'Yêu cầu khác nguồn bị từ chối.');
 const action=params.action;
 if(action==='google-authorize'){
  const {config}=await loadMediaConfig();const kek=env.SECRETS_KEK;
  if(!kek||!config.googleClientId||!config.googleClientSecret)throw fail(503,'Cần thiết lập OAuth client trước.');
  if(url.protocol!=='https:')throw fail(400,'OAuth yêu cầu HTTPS.');
  const state=random(),verifier=random()+random().slice(0,16);
  const challenge=base64url(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier)));
  cookies.set('nt_drive_oauth',await encryptSecret(kek,JSON.stringify({state,verifier,origin:url.origin,client:config.googleClientId,expires:Date.now()+600000})),{httpOnly:true,secure:true,sameSite:'lax',path:callbackPath,maxAge:600});
  return redirect('https://accounts.google.com/o/oauth2/v2/auth?'+new URLSearchParams({client_id:config.googleClientId,redirect_uri:url.origin+callbackPath,response_type:'code',scope,access_type:'offline',prompt:'consent',include_granted_scopes:'false',state,code_challenge:challenge,code_challenge_method:'S256'}),303);
 }
 const m=await readJson(request);
 if(action==='configure'){
  const {config,cipher}=await loadMediaConfig();
  const ref=typeof m.projectRef==='string'?m.projectRef.trim():'',key=typeof m.supabaseKey==='string'?m.supabaseKey.trim():'',client=typeof m.googleClientId==='string'?m.googleClientId.trim():'',secret=typeof m.googleClientSecret==='string'?m.googleClientSecret.trim():'';
  if(ref||key){if(!/^[a-z0-9]{20}$/.test(ref)||!key.startsWith('sb_secret_')||key.length>1000)throw fail(400,'Cần project ref và khóa sb_secret_ hợp lệ.');await db({...await coreEnvironment(),projectRef:ref,supabaseKey:key},'rpc/nt_ai_health','','POST',{});config.projectRef=ref;config.supabaseKey=key;}
  if(client||secret){if(!/^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(client)||!secret||secret.length>500)throw fail(400,'OAuth client không hợp lệ.');if(config.googleRefreshToken&&config.googleClientId!==client)throw fail(409,'Không đổi OAuth client của kho đã liên kết tự động.');config.googleClientId=client;config.googleClientSecret=secret;}
  const gemini=typeof m.geminiKey==='string'?m.geminiKey.trim():'';
  // Old AI Studio keys look like "AIza…"; new ones (auth keys, 2026) look like "AQ.Ab…".
  // Check the shape loosely, then prove the key with one free metadata call.
  if(gemini){
   if(!/^[A-Za-z0-9._-]{20,300}$/.test(gemini))throw fail(400,'Gemini API key không hợp lệ: chỉ dán đúng dãy key, không kèm khoảng trắng hay dấu ngoặc.');
   const check=await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1',{headers:{'x-goog-api-key':gemini}}).catch(()=>null);
   if(check&&(check.status===400||check.status===401||check.status===403))throw fail(400,'Google từ chối key này ('+check.status+'). Kiểm tra lại key trong AI Studio, hoặc tạo key mới.');
   config.geminiKey=gemini;
  }
  // Optional backup keys for when the first free quota runs out (same checks).
  const gemini2=typeof m.geminiKey2==='string'?m.geminiKey2.trim():'';
  if(gemini2){
   if(!/^[A-Za-z0-9._-]{20,300}$/.test(gemini2))throw fail(400,'Gemini API key thứ 2 không hợp lệ: chỉ dán đúng dãy key, không kèm khoảng trắng hay dấu ngoặc.');
   const check=await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1',{headers:{'x-goog-api-key':gemini2}}).catch(()=>null);
   if(check&&(check.status===400||check.status===401||check.status===403))throw fail(400,'Google từ chối key thứ 2 ('+check.status+'). Kiểm tra lại key trong AI Studio, hoặc tạo key mới.');
   config.geminiKey2=gemini2;
  }
  const groq=typeof m.groqKey==='string'?m.groqKey.trim():'';
  if(groq){
   if(!/^gsk_[A-Za-z0-9]{20,200}$/.test(groq))throw fail(400,'Groq API key không hợp lệ: key bắt đầu bằng gsk_, chỉ dán đúng dãy key.');
   const check=await fetch('https://api.groq.com/openai/v1/models',{headers:{authorization:'Bearer '+groq}}).catch(()=>null);
   if(check&&(check.status===400||check.status===401||check.status===403))throw fail(400,'Groq từ chối key này ('+check.status+'). Kiểm tra lại key, hoặc tạo key mới.');
   config.groqKey=groq;
  }
  await saveMediaConfig(config,cipher);return json({saved:true});
 }
 if(action==='facebook-connect'){
  try{return json(await connectFacebook(m,url.origin));}
  catch(err){if(err instanceof FbError)return json({error:err.message,code:err.code},400);throw err;}
 }
 if(action==='facebook-disconnect'){if(m.confirm!==true)throw fail(400,'Cần xác nhận.');await disconnectFacebook();return json({saved:true});}
 if(action==='facebook-retry'){await retryFacebookPost(String(m.product_id??''));return json({saved:true});}
 if(action==='agent-token'){
  const {config,cipher}=await loadMediaConfig();if(config.agentToken)throw fail(409,'Mã AI đã tồn tại; không tự động thay mã đang dùng.');
  config.agentToken=random();await saveMediaConfig(config,cipher);return json({token:config.agentToken});
 }
 const e=await coreEnvironment();
 if(action==='start'){const item=await catalogItem(String(m.item_id??''));
  // Finish even if the page moves on mid-call, so the session is stored and the
  // next Admin page continues it (public/nt-media/upload-queue.mjs).
  const started=startUpload(e,m,item,url.origin);locals.cfContext?.waitUntil(started.catch(()=>{}));
  return json(await started);}
 if(action==='finish')return json(await finishUpload(e,m.id));
 if(action==='publish'){if(m.confirm!==true)throw fail(400,'Cần xác nhận duyệt ảnh.');return json(await publishWebImage(String(m.id??'')));}
 return json({error:'Not found'},404);
 }catch(err){return safeError(err);}
};
export const GET:APIRoute=async({url,params,cookies,redirect})=>{
 let stage='state';
 try{
 const action=params.action;
 if(action==='google-callback'){
  const kek=env.SECRETS_KEK;const encrypted=cookies.get('nt_drive_oauth')?.value;
  cookies.delete('nt_drive_oauth',{path:callbackPath});
  if(!kek||!encrypted)throw fail(403,'OAuth state missing.');
  const plaintext=await decryptSecret(kek,encrypted);if(!plaintext)throw fail(403,'Invalid OAuth state.');
  const state=JSON.parse(plaintext) as {state:string;verifier:string;origin:string;client:string;expires:number};
  if(url.searchParams.has('error')){stage='consent';throw fail(403,'Consent not completed');}
  const code=url.searchParams.get('code');
  if(!code||url.searchParams.get('state')!==state.state||state.origin!==url.origin||Date.now()>state.expires)throw fail(403,'OAuth state expired.');
  stage='config';
  const {config,cipher}=await loadMediaConfig();if(!config.googleClientId||!config.googleClientSecret||config.googleClientId!==state.client)throw fail(409,'OAuth client changed.');
  stage='token';
  const r=await fetch('https://oauth2.googleapis.com/token',{method:'POST',redirect:'manual',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:config.googleClientId,client_secret:config.googleClientSecret,code,code_verifier:state.verifier,redirect_uri:url.origin+callbackPath,grant_type:'authorization_code'})});
  if(!r.ok){const v=await r.json().catch(()=>({})) as {error?:string};if(v.error==='invalid_client')stage='client';else if(v.error==='invalid_grant')stage='grant';throw fail(502,'OAuth exchange failed.');}
  const t=await r.json() as {access_token?:string;refresh_token?:string;scope?:string};
  stage='scope';
  if(!t.access_token||!t.refresh_token||!checkScope(t.scope))throw fail(403,'Ứng dụng chỉ chấp nhận quyền drive.file.');
  stage='root';
  const folder=await googleFolder(t.access_token,config.googleFolderId);
  stage='folders';
  await ensureIntakeFolders(t.access_token,folder);
  stage='save';
  config.googleRefreshToken=t.refresh_token;config.googleFolderId=folder;await saveMediaConfig(config,cipher);
  return redirect(base+'?setup=drive-ready',303);
 }
 if(action==='facebook-status')return json(await facebookStatus());
 const e=await coreEnvironment();
 if(action==='status'){const item=await catalogItem(url.searchParams.get('item')??'');return json(await status(e,item.item_id));}
 if(action==='preview')return await preview(e,url.searchParams.get('id')??'');
 return json({error:'Not found'},404);
 }catch(err){if(params.action==='google-callback'){console.warn(JSON.stringify({event:'nt_drive_callback_failed',stage}));return redirect(base+'?setup=drive-error&step='+stage,303);}return safeError(err);}
};
