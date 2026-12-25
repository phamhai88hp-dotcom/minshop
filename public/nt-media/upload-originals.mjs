// Shared by "Nạp ảnh gốc" and "Thêm sản phẩm mới": hash each file, open a
// create-only Drive session, upload in resumable chunks, then confirm. Files go
// straight from the phone/browser to Google Drive; nothing passes through R2.
import {sha256File} from './sha256.mjs';import {transfer} from './transfer.mjs';
export const EXT={dng:'image/x-adobe-dng',cr2:'image/x-canon-cr2',cr3:'image/x-canon-cr3',nef:'image/x-nikon-nef',arw:'image/x-sony-arw',raf:'image/x-fuji-raf',rw2:'image/x-panasonic-rw2',heic:'image/heic',heif:'image/heif',tiff:'image/tiff',tif:'image/tiff',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',mov:'video/quicktime',mp4:'video/mp4',mkv:'video/x-matroska',webm:'video/webm',avi:'video/x-msvideo','3gp':'video/3gpp','3g2':'video/3gpp2',m4v:'video/x-m4v',mpg:'video/mpeg',mpeg:'video/mpeg'};
const api='/api/admin/nt-media/';
async function post(action,body){const r=await fetch(api+action,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),cache:'no-store'});const v=await r.json().catch(()=>({}));if(!r.ok)throw Error(v.error||('Lỗi '+r.status));return v;}
/** Upload files for one SKU. Returns {ok,failed}; never throws for a single bad file. */
export async function uploadOriginals(item_id,files,{progress=()=>{},log=()=>{}}={}){
 let ok=0,failed=0;
 for(const f of files){
  try{
   if(!f.size||f.size>20*1024**3)throw Error('Dung lượng ngoài giới hạn');
   const normalized=EXT[f.name.split('.').pop().toLowerCase()]||f.type;
   if(!normalized)throw Error('Chưa hỗ trợ định dạng');
   const sha256=await sha256File(f,(n,t)=>progress(f.name,'Kiểm tra',n,t));
   const metadata={item_id,request_id:crypto.randomUUID(),name:f.name,mime_type:normalized,bytes:f.size,sha256};
   let v=await post('start',metadata);
   if(v.state!=='verified'){
    try{await transfer(f,v.session,{progress:(n,t)=>progress(f.name,'Tải lên Drive',n,t)});}
    catch(err){if(!err.expired)throw err;v=await post('start',{...metadata,restart_session:true});if(v.state!=='verified')await transfer(f,v.session,{progress:(n,t)=>progress(f.name,'Tải lên Drive',n,t)});}
    if(v.state!=='verified')await post('finish',{id:v.id});
   }
   ok++;log(f.name+': đã lên Drive'+(normalized.startsWith('video/')?'':', đang chờ tạo ảnh web'));
  }catch(err){failed++;log(f.name+': '+err.message);}
 }
 return {ok,failed};
}
