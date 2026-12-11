import type { APIRoute } from 'astro';
import { coreEnvironment } from '../../../features/integrations/nt-media';
import { authorized,claim,commitReview,downloadOriginal,failJob,json,readJson,safeError } from '../../../features/integrations/nt-media-core.mjs';
export const prerender=false;
export const POST:APIRoute=async({request,params})=>{try{
 const e=await coreEnvironment();
 if(!await authorized(request,e.agentToken))return json({error:'Unauthorized'},401);
 const m=await readJson(request,params.action==='review'?1500000:16384);
 switch(params.action){
 case 'claim':return json(await claim(e));
 case 'original':return await downloadOriginal(e,m);
 case 'review':return json(await commitReview(e,m));
 case 'fail':return json(await failJob(e,m));
 default:return json({error:'Not found'},404);
 }
 }catch(err){return safeError(err);}};
