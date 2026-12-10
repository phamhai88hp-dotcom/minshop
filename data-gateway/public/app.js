import {sha256File} from "./sha256.mjs";
import {transfer} from "./transfer.mjs";
const el=id=>document.getElementById(id);const log=s=>{el("log").textContent+=s+"\n";};const auth=()=>({authorization:"Bearer "+el("token").value});let busy=false;
async function send(path,body){const r=await fetch(path,{method:"POST",headers:{...auth(),"content-type":"application/json"},body:JSON.stringify(body),cache:"no-store"});const v=await r.json();if(!r.ok)throw Error(v.error||"Lỗi");return v;}
function showProgress(name,phase,n,total){el("progress").value=Math.floor(n/total*100)||0;el("status").textContent=name+" · "+phase+" "+el("progress").value+"%";}
el("product").addEventListener("submit",async ev=>{ev.preventDefault();if(busy)return;busy=true;try{const sku=el("sku").value;const attributes={};for(const k of ["category","material","dimensions","description","origin","condition","purchase_price","sale_price"]){const v=el(k).value;if(v!=="")attributes[k]=k.endsWith("_price")?Number(v):v;}await send("/api/v1/products",{sku,name:el("name").value,total_stock:Number(el("total").value),sale_stock:Number(el("sale").value),attributes});el("target").value=sku;log("Đã tạo "+sku);}catch(e){log(e.message);}finally{busy=false;}});
const extensions={dng:"image/x-adobe-dng",cr2:"image/x-canon-cr2",cr3:"image/x-canon-cr3",nef:"image/x-nikon-nef",arw:"image/x-sony-arw",raf:"image/x-fuji-raf",rw2:"image/x-panasonic-rw2",heic:"image/heic",heif:"image/heif",tif:"image/tiff",tiff:"image/tiff",mov:"video/quicktime",mp4:"video/mp4",mkv:"video/x-matroska",webm:"video/webm",avi:"video/x-msvideo"};
function getSaved(k){try{return JSON.parse(sessionStorage.getItem(k)||"null");}catch{return null;}}
function save(k,v){try{sessionStorage.setItem(k,JSON.stringify(v));}catch{}}
function clear(k){try{sessionStorage.removeItem(k);}catch{}}
el("upload").addEventListener("submit",async ev=>{ev.preventDefault();if(busy)return;busy=true;try{const sku=el("target").value;for(const f of el("images").files){try{
 if(!f.size||f.size>20*1024**3)throw Error("Tệp phải lớn hơn 0 và không quá 20 GiB");
 const sha256=await sha256File(f,(n,t)=>showProgress(f.name,"Kiểm tra",n,t));const key="nt-upload:"+sku+":"+sha256;
 const mime=f.type&&f.type!=="application/octet-stream"?f.type:extensions[f.name.split(".").pop().toLowerCase()];if(!mime)throw Error("Định dạng chưa được hỗ trợ");
 let saved=getSaved(key)||{request_id:crypto.randomUUID()};save(key,saved);
 const start=async()=>{const v=await send("/api/v1/assets/start",{sku,request_id:saved.request_id,name:f.name,mime_type:mime,bytes:f.size,sha256});if(v.state==="verified"){clear(key);return v;}saved={...saved,id:v.id,request_id:v.request_id,session:v.session};save(key,saved);return v;};
 let v;if(!saved.session)v=await start();if(v?.state==="verified"){log(f.name+": đã có bản gốc, AI đã được xếp việc");continue;}
 try{await transfer(f,saved.session,{progress:(n,t)=>showProgress(f.name,"Đang tải",n,t)});}catch(e){if(!e.expired)throw e;v=await start();if(v.state!=="verified")await transfer(f,saved.session,{progress:(n,t)=>showProgress(f.name,"Đang tải",n,t)});}
 if(v?.state!=="verified")await send("/api/v1/assets/finish",{id:saved.id});clear(key);log(f.name+": đã xác minh ảnh/video gốc, đưa vào hàng đợi AI");
 }catch(e){log(f.name+": "+e.message);}}}finally{busy=false;}});
