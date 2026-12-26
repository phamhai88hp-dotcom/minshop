import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {sha256File} from '../public/nt-media/sha256.mjs';
import {readRange} from '../public/nt-media/upload-store.mjs';
import {transfer,CHUNK} from '../public/nt-media/transfer.mjs';
import {startUpload,finishUpload,authorized,checkScope,publishable,commitReview,readJson,slugify,libraryFileName,productFolderName,fileExt} from '../src/features/integrations/nt-media-core.mjs';
const pid='11111111-1111-4111-8111-111111111111',aid='22222222-2222-4222-8222-222222222222',rid='33333333-3333-4333-8333-333333333333',job='44444444-4444-4444-8444-444444444444';
const session='https://www.googleapis.com/upload/drive/v3/files?upload_id=mock';
const catalog={item_id:'prod_fixture_01',sku:'D01',name:'Test ceramic',snapshot:{glaze:'blue'}};
const meta={request_id:rid,name:'test.jpg',mime_type:'image/jpeg',bytes:123,sha256:'a'.repeat(64)};
function fixture(){
 let folders=[],asset=null,complete=false,createCount=0,finalizeCount=0,metadata=null,tampered=false;
 const response=v=>new Response(JSON.stringify(v),{headers:{'content-type':'application/json'}});
 const env={projectRef:'abcdefghijklmnopqrst',supabaseKey:'sb_secret_test',googleClientId:'client',googleClientSecret:'secret',googleRefreshToken:'refresh',googleFolderId:'folder',seal:async v=>'encrypted:'+v,unseal:async v=>v.slice(10),readDimensions:()=>null,
 fetcher:async(url,o={})=>{const u=new URL(url),body=typeof o.body==='string'?JSON.parse(o.body):null;
 if(u.hostname==='oauth2.googleapis.com')return response({access_token:'test',scope:'https://www.googleapis.com/auth/drive.file'});
 if(u.hostname==='www.googleapis.com'){
 if(u.pathname.endsWith('/generateIds'))return response({ids:['file-id']});
 if(u.pathname==='/drive/v3/files'&&o.method==='POST'){const f={id:'fold'+(folders.length+1)+'-xxxxxxxx',mimeType:'application/vnd.google-apps.folder',trashed:false,...body};folders.push(f);return response(f);}
 if(u.pathname==='/drive/v3/files'){const q=u.searchParams.get('q');return response({files:folders.filter(f=>q.includes("'"+f.parents[0]+"' in parents")&&Object.entries(f.appProperties).every(([k,v])=>q.includes("key='"+k+"' and value='"+v+"'")))});}
 const folder=folders.find(f=>u.pathname.endsWith('/'+f.id));if(folder)return response(folder);
 if(u.pathname.startsWith('/upload/')){createCount++;metadata=body;return new Response(null,{status:200,headers:{location:session}});}
 if(u.pathname.endsWith('/file-id'))return complete?response({id:'file-id',size:'123',sha256Checksum:tampered?'b'.repeat(64):meta.sha256,trashed:false,parents:metadata.parents,appProperties:metadata.appProperties,mimeType:meta.mime_type}):new Response(null,{status:404});
 }
 if(u.pathname.endsWith('/rpc/nt_ingest_register_catalog')){assert.equal(body.p_catalog_ref,catalog.item_id);return response(pid);}
 if(u.pathname.endsWith('/rpc/nt_ingest_finalize')){finalizeCount++;asset.state='verified';return response(job);}
 if(u.pathname.endsWith('/nt_products'))return response([{id:pid,sku:catalog.sku}]);
 if(u.pathname.endsWith('/nt_assets')){
 if(o.method==='POST'){asset={id:aid,...body};return response([asset]);}
 if(o.method==='PATCH'){Object.assign(asset,body);return response([asset]);}
 if(!asset)return response([]);
 const request=u.searchParams.get('request_id');return response(!request||request==='eq.'+asset.request_id?[asset]:[]);
 }
 throw Error('Unexpected mocked request '+u.pathname);
 }};
 return {env,folders:()=>folders,metadata:()=>metadata,done:()=>{complete=true},tamper:()=>{tampered=true},counts:()=>({createCount,finalizeCount}),asset:()=>asset};
}
test('catalog metadata and immutable original session; finalize only after verified Drive data',async()=>{
 const f=fixture();const a=await startUpload(f.env,meta,catalog,'https://example.test');
 assert.equal(a.session,session);assert.equal(f.asset().catalog_snapshot.glaze,'blue');assert.equal(f.counts().finalizeCount,0);
 await assert.rejects(finishUpload(f.env,aid),e=>e.status===409);
 f.done();assert.equal((await finishUpload(f.env,aid)).job_id,job);assert.equal(f.asset().state,'verified');
 assert.equal(f.asset().session_ciphertext,null);
});
test('same SKU and content reuse encrypted session and avoid duplicate original',async()=>{
 const f=fixture();await startUpload(f.env,meta,catalog,'https://example.test');
 const a=await startUpload(f.env,{...meta,request_id:job},catalog,'https://example.test');assert.equal(a.session,session);assert.equal(f.counts().createCount,1);
 f.done();assert.equal((await startUpload(f.env,meta,catalog,'https://example.test')).state,'verified');assert.equal(f.counts().createCount,1);
});
test('integrity mismatch prevents AI enqueue',async()=>{
 const f=fixture();await startUpload(f.env,meta,catalog,'https://example.test');f.done();f.tamper();
 await assert.rejects(finishUpload(f.env,aid),e=>e.status===409);assert.equal(f.counts().finalizeCount,0);
});
test('streaming checksum matches native SHA256 across chunk boundaries',async()=>{
 for(const n of [0,1,55,56,63,64,65,4194303,4194304,4194305]){
 const buf=Buffer.alloc(n,115);assert.equal(await sha256File(new Blob([buf])),createHash('sha256').update(buf).digest('hex'));}
});
test('checksum continues from a saved step after a page change',async()=>{
 const buf=Buffer.alloc(9*1024*1024+7,'gốm'),steps=[];
 const whole=await sha256File(new Blob([buf]),()=>{},{save:s=>{steps.push(s);}});
 assert.equal(whole,createHash('sha256').update(buf).digest('hex'));assert.equal(steps.length,2);
 for(const state of steps)assert.equal(await sha256File(new Blob([buf]),()=>{},{state}),whole);
});
test('queued file pieces read back as the original bytes',async()=>{
 const buf=Buffer.from(Array.from({length:25},(_,i)=>i)),part=async i=>i<3?Uint8Array.from(buf.subarray(i*10,i*10+10)).buffer:undefined;
 for(const [a,b] of [[0,25],[0,10],[3,7],[8,23],[10,20],[20,25],[5,5]])
  assert.deepEqual(Buffer.from(await (await readRange(part,a,b,10)).arrayBuffer()),buf.subarray(a,b));
 await assert.rejects(readRange(async()=>undefined,0,5,10),e=>e.lost===true);
});
test('direct transfer probes after network failure and resumes remaining bytes',async()=>{
 const file=new Blob([new Uint8Array(CHUNK+12)]);let phase=0;
 await transfer(file,session,{sleep:async()=>{},fetcher:async(url,o)=>{assert.equal(url,session);assert.equal(o.headers.authorization,undefined);phase++;
 if(phase===1)return new Response(null,{status:308});
 if(phase===2){assert.equal(o.body.size,CHUNK);throw Error('network');}
 if(phase===3)return new Response(null,{status:308,headers:{range:'bytes=0-'+(CHUNK-1)}});
 assert.equal(o.body.size,12);return new Response(null,{status:200});
 }});assert.equal(phase,4);
});
test('scope, token, review and request boundaries fail closed',async()=>{
 assert.equal(checkScope('https://www.googleapis.com/auth/drive.file'),true);
 assert.equal(checkScope('https://www.googleapis.com/auth/drive'),false);
 assert.equal(checkScope('https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive'),false);
 assert.equal(await authorized(new Request('https://example.test'), 'x'.repeat(40)),false);
 assert.equal(await authorized(new Request('https://example.test',{headers:{authorization:'Bearer '+'x'.repeat(40)}}),'x'.repeat(40)),true);
 assert.equal(publishable({state:'needs_review',report:{technical_pass:true,vision_status:'unavailable'}}),false);
 assert.equal(publishable({state:'needs_review',report:{technical_pass:true,vision_status:'passed'}}),true);
 assert.equal(publishable({state:'rejected',report:{technical_pass:true,vision_status:'passed'}}),false);
 await assert.rejects(transfer(new Blob(['x']),'https://evil.example/upload?upload_id=x'));
 await assert.rejects(commitReview({},{job_id:'bad',lease_token:'bad'}),e=>e.status===400);
 await assert.rejects(readJson(new Request('https://example.test',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({x:'a'.repeat(20000)})})),e=>e.status===413);
});
test('Drive layout: originals go to San_pham/<SKU - Tên>/ named <SKU>-<ten>-goc-NN',async()=>{
 const f=fixture();await startUpload(f.env,{...meta,name:'IMG_3755.HEIC'},{...catalog,sku:'KVT-50305',name:'Bình gốm đèn lồng đỏ'},'https://example.test');
 const [lib,prod]=f.folders();assert.equal(lib.name,'San_pham');assert.deepEqual(lib.parents,['folder']);
 assert.equal(prod.name,'KVT-50305 - Bình gốm đèn lồng đỏ');assert.deepEqual(prod.parents,[lib.id]);assert.equal(prod.appProperties.nt_sku,'KVT-50305');
 assert.deepEqual(f.metadata().parents,[prod.id]);assert.equal(f.metadata().name,'KVT-50305-binh-gom-den-long-do-goc-01.heic');
 // Second upload reuses the same folders.
 await startUpload(f.env,{...meta,request_id:job,sha256:'c'.repeat(64)},{...catalog,sku:'KVT-50305',name:'Bình gốm đèn lồng đỏ'},'https://example.test');assert.equal(f.folders().length,2);
});
test('Drive names: no diacritics, SKU first, two-digit number',()=>{
 assert.equal(slugify('Bình lồng đèn trái tim – Đỏ!'),'binh-long-den-trai-tim-do');
 assert.equal(libraryFileName('MD-20285','Bình lồng đèn trái tim','tiktok',3,'jpg'),'MD-20285-binh-long-den-trai-tim-tiktok-03.jpg');
 assert.equal(libraryFileName('X1','','web',12,'webp'),'X1-web-12.webp');
 assert.equal(productFolderName('MD-20285','Bình / lồng'),'MD-20285 - Bình lồng');
 assert.equal(fileExt('a.MOV','video/quicktime'),'mov');assert.equal(fileExt('noext','video/quicktime'),'mov');
});
