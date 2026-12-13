import { env } from 'cloudflare:workers';
import { decryptSecret, encryptSecret } from '../secrets/crypto';
import { readImageDimensions } from '../media/dimensions';
import { createMediaRecord, getMediaByKey, attachMediaToProduct } from '../media/db';
import { syncPrimaryImage } from '../products/db';
import { purgeCacheTags } from '../cache/purge';
import { CACHE_TAG } from '../cache/tags';
import { approve, digest, fail, getPublication, markPublished } from './nt-media-core.mjs';

export interface MediaConfig {
  projectRef?: string; supabaseKey?: string; googleClientId?: string; googleClientSecret?: string;
  googleRefreshToken?: string; googleFolderId?: string; agentToken?: string;
  /** Free Gemini API key (Google AI Studio). Used for photo QC and content drafts. */
  geminiKey?: string; geminiModel?: string;
  /** Optional backups when the first free quota runs out: a second AI Studio key, a free Groq key. */
  geminiKey2?: string; groqKey?: string;
  /** Facebook Page auto-post: non-expiring Page token and where links point. */
  fbPageId?: string; fbPageName?: string; fbPageToken?: string; fbOrigin?: string; fbSince?: string;
}
const CONFIG_KEY='enc:nt_media_config';
export async function loadMediaConfig(): Promise<{config:MediaConfig;cipher:string|null}> {
  if(!env.SECRETS_KEK) return {config:{},cipher:null};
  const row=await env.DB.prepare('SELECT value FROM settings WHERE key=?').bind(CONFIG_KEY).first<{value:string}>();
  if(!row) return {config:{},cipher:null};
  const plaintext=await decryptSecret(env.SECRETS_KEK,row.value);
  if(!plaintext) throw fail(503,'Không giải mã được cấu hình kho ảnh.');
  try{return {config:JSON.parse(plaintext) as MediaConfig,cipher:row.value};}
  catch{throw fail(503,'Cấu hình kho ảnh không hợp lệ.');}
}
export async function saveMediaConfig(config:MediaConfig,expected:string|null): Promise<void> {
  if(!env.SECRETS_KEK) throw fail(503,'Kho bí mật chưa được thiết lập.');
  const cipher=await encryptSecret(env.SECRETS_KEK,JSON.stringify(config));
  const result=expected===null
    ? await env.DB.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO NOTHING').bind(CONFIG_KEY,cipher).run()
    : await env.DB.prepare("UPDATE settings SET value=?,updated_at=datetime('now') WHERE key=? AND value=?").bind(cipher,CONFIG_KEY,expected).run();
  if(!result.meta.changes)throw fail(409,'Cấu hình vừa thay đổi. Hãy tải lại trang.');
}
export async function coreEnvironment() {
  const {config}=await loadMediaConfig();
  const kek=env.SECRETS_KEK;
  return {...config,staging:env.FILES,readDimensions:readImageDimensions,
    seal:kek?(value:string)=>encryptSecret(kek,value):undefined,
    unseal:kek?(value:string)=>decryptSecret(kek,value):undefined};
}
export async function mediaReadiness(){
  const {config}=await loadMediaConfig();
  return {vault:Boolean(env.SECRETS_KEK),supabase:Boolean(config.projectRef&&config.supabaseKey),googleClient:Boolean(config.googleClientId&&config.googleClientSecret),drive:Boolean(config.googleRefreshToken&&config.googleFolderId),agent:Boolean(config.agentToken),gemini:Boolean(config.geminiKey),gemini2:Boolean(config.geminiKey2),groq:Boolean(config.groqKey),facebook:Boolean(config.fbPageToken),images:Boolean(env.IMAGES)};
}
interface CatalogRow {item_id:string;sku:string;product_id:string;name:string;description:string|null;price_cents:number;currency:string;technique:string|null;height_mm:number|null;mouth_mm:number|null;body_mm:number|null;glaze:string|null;verified:number|null;kind:string;}
export async function catalogItem(item:string){
 if(!/^[A-Za-z0-9_-]{8,100}$/.test(item))throw fail(400,'SKU không hợp lệ.');
 const row=await env.DB.prepare(`SELECT s.item_id,s.sku,s.product_id,s.kind,
 CASE WHEN s.kind='variant' THEN p.name||' / '||v.label ELSE p.name END AS name,
 p.description,CASE WHEN s.kind='variant' THEN v.price_cents ELSE p.price_cents END AS price_cents,p.currency,
 f.technique,f.height_mm,f.mouth_mm,f.body_mm,f.glaze,f.verified
 FROM nt_skus s JOIN products p ON p.public_id=s.product_id
 LEFT JOIN product_variants v ON v.public_id=s.item_id AND v.product_id=p.id
 LEFT JOIN nt_profiles f ON f.product_id=p.public_id
 WHERE s.item_id=? AND (s.kind='product' OR v.public_id IS NOT NULL)`).bind(item).first<CatalogRow>();
 if(!row)throw fail(404,'Không tìm thấy sản phẩm.');
 return {item_id:row.item_id,sku:row.sku,name:row.name,snapshot:{catalog_product_id:row.product_id,kind:row.kind,name:row.name,description:(row.description??'').slice(0,4000),price_minor:row.price_cents,currency:row.currency,technique:row.technique,height_mm:row.height_mm,mouth_mm:row.mouth_mm,body_mm:row.body_mm,glaze:row.glaze,profile_verified:row.verified===1,captured_at:new Date().toISOString()}};
}
export async function publishWebImage(id:string){
 const e=await coreEnvironment();
 const {d,p}=await getPublication(e,id);
 if(d.state==='published')return {state:'published',image_key:d.published_key,duplicate:true};
 const item=await catalogItem(p.catalog_ref);
 if(item.sku!==p.sku)throw fail(409,'Mã SKU đã thay đổi.');
 const product=await env.DB.prepare('SELECT id,public_id FROM products WHERE public_id=?').bind(item.snapshot.catalog_product_id).first<{id:number;public_id:string}>();
 if(!product)throw fail(409,'Sản phẩm không còn tồn tại.');
 const object=await env.FILES.get(d.preview_key);
 if(!object||object.size!==d.bytes)throw fail(409,'Thiếu bản ảnh đã xử lý.');
 const bytes=await object.arrayBuffer();
 if(await digest(bytes)!==d.sha256)throw fail(409,'Bản ảnh xử lý không còn toàn vẹn.');
 const dim=readImageDimensions(new Uint8Array(bytes));
 if(!dim||dim.width!==d.width||dim.height!==d.height)throw fail(409,'Kích thước ảnh không hợp lệ.');
 await approve(e,d);
 const key='media/nt-'+d.id+'-'+d.sha256.slice(0,16)+'.webp';
 const put=await env.BUCKET.put(key,bytes,{onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'image/webp'}});
 if(!put){const previous=await env.BUCKET.get(key);if(!previous||await digest(await previous.arrayBuffer())!==d.sha256)throw fail(409,'Bản web đã tồn tại với nội dung khác.');}
 let media=await getMediaByKey(env.DB,key);
 if(!media){try{media=await createMediaRecord(env.DB,{image_key:key,original_name:item.sku+'-web.webp',mime_type:'image/webp',size_bytes:d.bytes,width:d.width,height:d.height});}catch{media=await getMediaByKey(env.DB,key);if(!media)throw fail(502,'Chưa ghi được thư viện ảnh; thử lại.');}}
 const attached=await attachMediaToProduct(env.DB,product.id,media.id);
 if(!attached.ok&&!await env.DB.prepare('SELECT 1 FROM product_images WHERE product_id=? AND image_key=?').bind(product.id,key).first())throw fail(409,'Chưa gắn được ảnh vào sản phẩm; thử lại.');
 await syncPrimaryImage(env.DB,product.id);
 await purgeCacheTags([CACHE_TAG.catalog,CACHE_TAG.product(product.public_id)]);
 await markPublished(e,d,key);
 return {state:'published',image_key:key};
}
