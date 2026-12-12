// Pull still photos out of a product video, in the browser, for free: seek a
// <video> to evenly spaced moments, draw each onto a canvas, and score how
// sharp it is (variance of a Laplacian on a small grayscale copy). The owner
// picks which frames to keep; kept frames upload like any photo and go through
// the same quality check and manual approval before reaching the web.
const once=(el,ev,ms=15000)=>new Promise((res,rej)=>{const t=setTimeout(()=>rej(Error('Hết thời gian chờ video')),ms);el.addEventListener(ev,()=>{clearTimeout(t);res();},{once:true});el.addEventListener('error',()=>{clearTimeout(t);rej(Error('Trình duyệt không đọc được video này'));},{once:true});});
function sharpness(canvas){
 const w=160,h=Math.max(1,Math.round(canvas.height*160/canvas.width));
 const c=document.createElement('canvas');c.width=w;c.height=h;const x=c.getContext('2d');x.drawImage(canvas,0,0,w,h);
 const d=x.getImageData(0,0,w,h).data,g=new Float32Array(w*h);
 for(let i=0;i<w*h;i++)g[i]=d[i*4]*.299+d[i*4+1]*.587+d[i*4+2]*.114;
 let n=0,s=0,s2=0;
 for(let y=1;y<h-1;y++)for(let xx=1;xx<w-1;xx++){const i=y*w+xx,l=4*g[i]-g[i-1]-g[i+1]-g[i-w]-g[i+w];s+=l;s2+=l*l;n++;}
 return n?s2/n-(s/n)**2:0;
}
/** Returns [{time, blob, url, score}] in time order. Throws if the browser can't decode the video. */
export async function extractFrames(file,{count=6,maxSide=2400}={}){
 const src=URL.createObjectURL(file);
 const v=document.createElement('video');v.muted=true;v.playsInline=true;v.preload='auto';v.src=src;
 try{
  await once(v,'loadeddata');
  const d=v.duration;if(!Number.isFinite(d)||d<=0||!v.videoWidth)throw Error('Video không có hình');
  const k=Math.min(1,maxSide/Math.max(v.videoWidth,v.videoHeight));
  const canvas=document.createElement('canvas');canvas.width=Math.round(v.videoWidth*k);canvas.height=Math.round(v.videoHeight*k);
  const ctx=canvas.getContext('2d');const frames=[];
  for(let i=0;i<count;i++){
   const t=Math.min(d-0.05,d*(i+0.5)/count);
   v.currentTime=t;await once(v,'seeked');
   ctx.drawImage(v,0,0,canvas.width,canvas.height);
   const blob=await new Promise(r=>canvas.toBlob(r,'image/jpeg',0.92));
   if(blob)frames.push({time:t,blob,url:URL.createObjectURL(blob),score:sharpness(canvas)});
  }
  return frames;
 }finally{v.removeAttribute('src');v.load();URL.revokeObjectURL(src);}
}
