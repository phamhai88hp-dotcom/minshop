// Shared by the background queue, "Nhập hàng loạt" and the fallback in "Thêm sản
// phẩm mới": hash each file, open a create-only Drive session, upload in
// resumable chunks, then confirm. Files go straight from the phone/browser to
// Google Drive; nothing passes through R2.
import {sha256File} from './sha256.mjs';import {transfer} from './transfer.mjs';
export const EXT={dng:'image/x-adobe-dng',cr2:'image/x-canon-cr2',cr3:'image/x-canon-cr3',nef:'image/x-nikon-nef',arw:'image/x-sony-arw',raf:'image/x-fuji-raf',rw2:'image/x-panasonic-rw2',heic:'image/heic',heif:'image/heif',tiff:'image/tiff',tif:'image/tiff',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',mov:'video/quicktime',mp4:'video/mp4',mkv:'video/x-matroska',webm:'video/webm',avi:'video/x-msvideo','3gp':'video/3gpp','3g2':'video/3gpp2',m4v:'video/x-m4v',mpg:'video/mpeg',mpeg:'video/mpeg'};
const api='/api/admin/nt-media/';
async function post(action,body,signal){const r=await fetch(api+action,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),cache:'no-store',signal});const v=await r.json().catch(()=>({}));if(!r.ok)throw Object.assign(Error(v.error||('Lỗi '+r.status)),{status:r.status});return v;}
/** The Drive type for a file, or an error that says why it can't be uploaded. */
export function fileType(f){
 if(!f.size||f.size>20*1024**3)throw Error('Dung lượng ngoài giới hạn');
 const type=EXT[f.name.split('.').pop().toLowerCase()]||f.type;
 if(!type)throw Error('Chưa hỗ trợ định dạng');
 return type;
}
/**
 * Upload one file (a File, or anything with name/size/type/slice). Calling again
 * with the same request_id continues the same Drive session where it stopped.
 * onStart(true/false) brackets the call that opens that session.
 */
export async function uploadOne(item_id,f,{request_id=crypto.randomUUID(),sha256,progress=()=>{},onStart=()=>{},signal}={}){
 const mime_type=fileType(f);
 sha256??=await sha256File(f,(n,t)=>progress('Kiểm tra',n,t));
 const metadata={item_id,request_id,name:f.name,mime_type,bytes:f.size,sha256};
 const send=session=>transfer(f,session,{progress:(n,t)=>progress('Tải lên Drive',n,t),fetcher:(url,init)=>signal?.aborted?Promise.reject(Object.assign(Error('Đã dừng'),{fatal:true})):fetch(url,{...init,signal})});
 await onStart(true);
 let v=await post('start',metadata,signal);
 await onStart(false);
 if(v.state==='verified')return;
 try{await send(v.session);}
 catch(err){if(!err.expired)throw err;v=await post('start',{...metadata,restart_session:true},signal);if(v.state==='verified')return;await send(v.session);}
 await post('finish',{id:v.id},signal);
}
/** Upload files for one SKU while the page waits. Returns {ok,failed}; never throws for a single bad file. */
export async function uploadOriginals(item_id,files,{progress=()=>{},log=()=>{}}={}){
 let ok=0,failed=0;
 for(const f of files){
  try{
   await uploadOne(item_id,f,{progress:(phase,n,t)=>progress(f.name,phase,n,t)});
   ok++;log(f.name+': đã lên Drive'+(fileType(f).startsWith('video/')?'':', đang chờ tạo ảnh web'));
  }catch(err){failed++;log(f.name+': '+err.message);}
 }
 return {ok,failed};
}
