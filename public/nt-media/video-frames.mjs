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
// iPhone Safari notes: it ignores preload="auto" (so "loadeddata" may never
// fire until playback), and may paint nothing for a detached video. So: attach
// a hidden muted inline video, wait for metadata, nudge it with play()/pause()
// (muted inline playback needs no tap), then seek and wait for the frame to be
// presented before drawing.
const frameReady=v=>new Promise(res=>{if(v.requestVideoFrameCallback){const t=setTimeout(res,600);v.requestVideoFrameCallback(()=>{clearTimeout(t);res();});}else setTimeout(res,150);});
/** Returns [{time, blob, url, score}] in time order. Throws if the browser can't decode the video. */
export async function extractFrames(file,{count=6,maxSide=2400}={}){
 const src=URL.createObjectURL(file);
 const v=document.createElement('video');
 v.muted=true;v.defaultMuted=true;v.playsInline=true;v.setAttribute('playsinline','');v.setAttribute('muted','');v.preload='auto';
 v.style.cssText='position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none';
 document.body.append(v);
 try{
  const meta=once(v,'loadedmetadata',20000);v.src=src;v.load();await meta;
  try{await v.play();v.pause();}catch{}
  if(v.readyState<2)await once(v,'loadeddata',8000).catch(()=>{});
  const d=v.duration;if(!Number.isFinite(d)||d<=0||!v.videoWidth)throw Error('Video không có hình');
  const k=Math.min(1,maxSide/Math.max(v.videoWidth,v.videoHeight));
  const canvas=document.createElement('canvas');canvas.width=Math.round(v.videoWidth*k);canvas.height=Math.round(v.videoHeight*k);
  const ctx=canvas.getContext('2d');const frames=[];
  for(let i=0;i<count;i++){
   const t=Math.min(d-0.05,d*(i+0.5)/count);
   const seeked=once(v,'seeked');v.currentTime=t;await seeked;await frameReady(v);
   ctx.drawImage(v,0,0,canvas.width,canvas.height);
   const score=sharpness(canvas);
   if(score<1)continue; // blank/black frame: the browser gave us nothing to keep
   const blob=await new Promise(r=>canvas.toBlob(r,'image/jpeg',0.92));
   if(blob)frames.push({time:t,blob,url:URL.createObjectURL(blob),score});
  }
  if(!frames.length)throw Error('Trình duyệt không vẽ được khung hình nào');
  return frames;
 }finally{v.pause();v.removeAttribute('src');v.load();v.remove();URL.revokeObjectURL(src);}
}
