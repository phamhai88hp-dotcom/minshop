import test from 'node:test';import assert from 'node:assert/strict';import worker from './worker.mjs';
const env={OPERATOR_TOKEN:'a'.repeat(40),ASSETS:{fetch:()=>new Response('asset')}};
const call=(path,method='GET',auth=false,body)=>worker.fetch(new Request('https://example.test'+path,{method,headers:auth?{authorization:'Bearer '+env.OPERATOR_TOKEN,'content-type':'application/json'}:{},body}),env);
test('portal and script accessible; API requires authentication',async()=>{assert.equal((await call('/')).status,200);assert.equal((await call('/app.js')).status,200);assert.equal((await call('/api/v1/products','POST')).status,401);});
test('rejects stock greater than total',async()=>{assert.equal((await call('/api/v1/products','POST',true,JSON.stringify({sku:'NT-1',name:'test',total_stock:2,sale_stock:3}))).status,400);});
test('no delete or overwrite endpoints',async()=>{for(const method of ['DELETE','PUT','PATCH'])assert.equal((await call('/api/v1/assets',method,true)).status,404);});
test('invalid asset headers rejected before external calls',async()=>{assert.equal((await call('/api/v1/assets','POST',true,'bad')).status,400);});