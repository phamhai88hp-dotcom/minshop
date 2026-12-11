import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {sha256File} from '../public/nt-media/sha256.mjs';
import {transfer,CHUNK} from '../public/nt-media/transfer.mjs';
import {startUpload,finishUpload,authorized,checkScope,publishable,commitReview,readJson} from '../src/features/integrations/nt-media-core.mjs';
const pid='11111111-1111-4111-8111-111111111111',aid='22222222-2222-4222-8222-222222222222',rid='33333333-3333-4333-8333-333333333333',job='44444444-4444-4444-8444-444444444444';
const session='https://www.googleapis.com/upload/drive/v3/files?upload_id=mock';
const catalog={item_id:'prod_fixture_01',sku:'D01',name:'Test ceramic',snapshot:{glaze:'blue'}};
const meta={request_id:rid,name:'test.jpg',mime_type:'image/jpeg',bytes:123,sha256:'a'.repeat(64)};
function fixture(){
 let asset=null,complete=false,createCount=0,finalizeCount=0,metadata=null,tampered=false;
 const response=v=>new Response(JSON.stringify(v),{headers:{'content-type':'application/json'}});
 const env={projectRef:'abcdefghijklmnopqrst',supabaseKey:'sb_secret_test',googleClientId:'client',googleClientSecret:'secret',googleRefreshToken:'refresh',googleFolderId:'folder',seal:async v=>'encrypted:'+v,unseal:async v=>v.slice(10),readDimensions:()=>null,
 fetcher:async(url,o={})=>{const u=new URL(url),body=typeof o.body==='string'?JSON.parse(o.body):null;
 if(u.hostname==='oauth2.googleapis.com')return response({access_token:'test',scope:'https://www.googleapis.com/auth/drive.file'});
 if(u.hostname==='www.googleapis.com'){
 if(u.pathname.endsWith('/generateIds'))return response({ids:['file-id']});
 if(u.pathname.startsWith('/upload/')){createCount++;metadata=body;return new Response(null,{status:200,headers:{location:session}});}
 if(u.pathname.endsWith('/file-id'))return complete?response({id:'file-id',size:'123',sha256Checksum:tampered?'b'.repeat(64):meta.sha256,trashed:false,parents:['folder'],appProperties:metadata.appProperties,mimeType:meta.mime_type}):new Response(null,{status:404});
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
 return {env,done:()=>{complete=true},tamper:()=>{tampered=true},counts:()=>({createCount,finalizeCount}),asset:()=>asset};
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
