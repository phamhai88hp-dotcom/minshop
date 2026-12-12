export const MAX_ORIGINAL:number,MAX_WEB:number;
export interface CoreEnvironment {projectRef?:string;supabaseKey?:string;googleClientId?:string;googleClientSecret?:string;googleRefreshToken?:string;googleFolderId?:string;agentToken?:string;geminiKey?:string;geminiModel?:string;fetcher?:typeof fetch;seal?:(value:string)=>Promise<string>;unseal?:(value:string)=>Promise<string|null>;staging?:import('@cloudflare/workers-types').R2Bucket;readDimensions:(bytes:Uint8Array)=>{width:number;height:number}|null;}
export interface Derivative {id:string;asset_id:string;preview_key:string;sha256:string;bytes:number;width:number;height:number;state:string;published_key:string|null;report:{technical_pass?:boolean;vision_status?:string};}
export function json(value:unknown,status?:number):Response;
export function fail(status:number,message:string):Error;
export function safeError(error:unknown):Response;
export function readJson(req:Request,limit?:number):Promise<Record<string,unknown>>;
export function digest(bytes:BufferSource):Promise<string>;
export function authorized(req:Request,secret?:string):Promise<boolean>;
export function db(e:CoreEnvironment,table:string,query?:string,method?:string,body?:unknown):Promise<unknown>;
export function rpc(e:CoreEnvironment,name:string,body:unknown):Promise<unknown>;
export function checkScope(scope:unknown):boolean;
export function validSession(value:unknown):boolean;
export function startUpload(e:CoreEnvironment,m:Record<string,unknown>,catalog:{item_id:string;sku:string;name:string;snapshot:Record<string,unknown>},origin:string):Promise<unknown>;
export function deleteQaOriginal(e:CoreEnvironment,fileId:string):Promise<'deleted'|'missing'>;
export function finishUpload(e:CoreEnvironment,id:unknown):Promise<unknown>;
export function status(e:CoreEnvironment,item:string):Promise<unknown>;
export function getDerivative(e:CoreEnvironment,id:string):Promise<Derivative>;
export function publishable(d:Derivative):boolean;
export function getPublication(e:CoreEnvironment,id:string):Promise<{d:Derivative;a:{state:string};p:{catalog_ref:string;sku:string}}>;
export function approve(e:CoreEnvironment,d:Derivative):Promise<void>;
export function markPublished(e:CoreEnvironment,d:Derivative,key:string):Promise<void>;
export function claim(e:CoreEnvironment):Promise<unknown>;
export function downloadOriginal(e:CoreEnvironment,m:Record<string,unknown>):Promise<Response>;
export function failJob(e:CoreEnvironment,m:Record<string,unknown>):Promise<unknown>;
export function commitReview(e:CoreEnvironment,m:Record<string,unknown>):Promise<unknown>;
export function commitReviewBytes(e:CoreEnvironment,m:Record<string,unknown>,bytes:Uint8Array,report:Record<string,unknown>):Promise<unknown>;
export function preview(e:CoreEnvironment,id:string):Promise<Response>;
