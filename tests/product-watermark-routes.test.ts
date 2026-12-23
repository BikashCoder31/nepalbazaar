import assert from 'node:assert/strict';
import test from 'node:test';
import {existsSync} from 'node:fs';
import {registerHooks} from 'node:module';
import sharpImport from 'sharp';
import type {SharpConstructor} from '../node_modules/sharp/dist/index.d.mts';
const sharp=sharpImport as SharpConstructor;
import {categoryMediaDb} from './helpers/category-media-db';

const context=globalThis as typeof globalThis & {watermarkDb:D1Database;watermarkBucket:R2Bucket;watermarkSubject:string|null;watermarkSeller:boolean};
registerHooks({resolve(specifier,ctx,next){const stubs:Record<string,string>={
 'cloudflare:workers':'export const env={get DB(){return globalThis.watermarkDb},get MEDIA(){return globalThis.watermarkBucket}}',
 '@/app/auth':'export async function getAuthenticatedUser(){return globalThis.watermarkSubject?{userId:globalThis.watermarkSubject,email:"fictional@example.test"}:null}',
 '@/lib/auth/seller':'export async function getSellerUser(){return globalThis.watermarkSeller?{userId:globalThis.watermarkSubject,sellerId:"s"}:null}',
 '@/lib/auth/customer':'export class CustomerAuthorizationError extends Error{constructor(message,status){super(message);this.status=status}};export async function requireCustomerApi(){if(!globalThis.watermarkSubject)throw new CustomerAuthorizationError("Authentication required",401);return {userId:globalThis.watermarkSubject}}',
};return stubs[specifier]?{url:'data:text/javascript,'+encodeURIComponent(stubs[specifier]),shortCircuit:true}:next(specifier,ctx);}});
async function fixture(){const f=await categoryMediaDb();context.watermarkDb=f.db;context.watermarkSubject=null;context.watermarkSeller=false;
 for(const [id,role] of [['owner','seller'],['other','seller'],['reviewer','super_admin']]){f.sqlite.prepare("INSERT INTO users(id,auth_subject,email,display_name,status,created_at,updated_at) VALUES (?,?,?,'Fictional','active',1,1)").run(id,id,id+'@example.test');f.sqlite.prepare('INSERT INTO user_roles(user_id,role,assigned_at) VALUES (?,?,1)').run(id,role);}
 f.sqlite.exec("INSERT INTO seller_profiles(id,user_id,legal_name,trading_name,registration_authority,registration_number,tax_mode,tax_registration_number,representative_name,support_phone,support_email,province,district,municipality,locality,status,created_at,updated_at) VALUES ('s','owner','Fictional','Fictional','Local','REG','PAN','PAN','Fictional','9800000000','fixture@example.test','Madhesh','Dhanusha','Janakpur','Ward 1','approved',1,1);INSERT INTO categories(id,slug,name_en,is_active,sort_order,created_at,updated_at) VALUES ('c','c','Craft',1,1,1,1);INSERT INTO products(id,seller_id,category_id,slug,sku,name_en,description_en,price_paisa,inventory_quantity,producer,country_of_origin,materials,return_eligible,status,created_at,updated_at) VALUES ('p','s','c','p','p','Fictional','Fictional',10000,2,'Maker','NP','Craft',1,'published',1,1);INSERT INTO product_media(id,product_id,object_key,original_name,mime_type,size_bytes,alt_en,sort_order,created_at) VALUES ('m','p','private/product-media/s/p/m','fixture.png','image/png',100,'Fictional',0,1),('v','p','private/product-media/s/p/v','fixture.mp4','video/mp4',5,'Fictional',1,1)");
 const original=new Uint8Array(await sharp({create:{width:600,height:400,channels:3,background:'#ddc9aa'}}).png().toBuffer());const objects=new Map([['private/product-media/s/p/m',original],['private/product-media/s/p/v',new Uint8Array([1,2,3,4,5])]]);const reads:string[]=[];
 context.watermarkBucket={async get(key:string){reads.push(key);const bytes=objects.get(key);return bytes?{body:new Response(bytes).body,size:bytes.length,httpMetadata:{contentType:'image/webp'}}:null;},async put(key:string,bytes:Uint8Array){objects.set(key,new Uint8Array(bytes));}} as unknown as R2Bucket;
 return {...f,original,objects,reads};}
async function get(id='m',query=''){const {GET}=await import('../app/api/product-media/[id]/route');return GET(new Request('https://watermark.test/api/product-media/'+id+query),{params:Promise.resolve({id})});}
void test('a published photo can revalidate from metadata until the original or watermark changes', async () => {
  const f = await fixture();
  try {
    const { productPhotoResponse } = await import('../lib/products/watermark-delivery');
    const { defaultProductWatermarkPolicy: policy } = await import('../lib/products/watermark-policy');
    const objectKey = 'private/product-media/s/p/m';
    let httpEtag = '"first"';
    const source = () => f.objects.has(objectKey) ? { httpEtag, size: f.original.length } : null;
    const bucket = {
      head: source,
      async get(key: string) {
        const object = await context.watermarkBucket.get(key);
        return object && key === objectKey ? { ...object, ...source() } : object;
      },
      put: context.watermarkBucket.put.bind(context.watermarkBucket),
    } as unknown as R2Bucket;
    const read = (policyVersion: string, tag?: string) => productPhotoResponse({
      objectKey, bucket, mediaId: 'm', policy, policyVersion, mimeType: 'image/png',
      publicRequest: new Request('https://watermark.test/api/product-media/m', {
        headers: { Accept: 'image/webp', ...(tag ? { 'If-None-Match': tag } : {}) },
      }),
    });
    const tag = (await read('one')).headers.get('ETag');
    assert.ok(tag);
    f.reads.length = 0;
    assert.equal((await read('one', tag)).status, 304);
    assert.deepEqual(f.reads, []);
    const changedPolicy = await read('two', tag);
    assert.equal(changedPolicy.status, 200);
    assert.notEqual(changedPolicy.headers.get('ETag'), tag);
    httpEtag = '"second"';
    assert.equal((await read('one', tag)).status, 200);
    f.objects.delete(objectKey);
    const missing = await read('one', tag);
    assert.equal(missing.status, 404);
    assert.match(missing.headers.get('Cache-Control')!, /no-store/);
  } finally { f.dispose(); }
});

void test('browser revalidation checks the current published photo before acknowledging a cached copy', async () => {
  const f = await fixture();
  try {
    const { GET } = await import('../app/api/product-media/[id]/route');
    const { archiveSellerProduct } = await import('../lib/db/repositories/products');
    const image = (tag?: string, id = 'm') => GET(new Request('https://watermark.test/api/product-media/' + id, {
      headers: { 'Sec-Fetch-Dest': 'image', ...(tag ? { 'If-None-Match': tag } : {}) },
    }), { params: Promise.resolve({ id }) });
    const first = await image();
    assert.equal(first.status, 200);
    assert.equal(first.headers.get('Cache-Control'), 'private, max-age=0, must-revalidate');
    assert.equal(first.headers.get('CDN-Cache-Control'), 'no-store');
    const tag = first.headers.get('ETag');
    assert.ok(tag);
    const hit = await image('"other", ' + tag);
    assert.equal(hit.status, 304);
    assert.equal(hit.body, null);
    assert.equal(hit.headers.get('ETag'), tag);
    assert.equal(hit.headers.get('Cache-Control'), first.headers.get('Cache-Control'));
    assert.equal((await image('"wrong"')).status, 200);
    assert.match((await image(tag, 'v')).headers.get('Cache-Control')!, /no-store/);
    const key = 'private/product-media/s/p/m';
    f.objects.set(key, new Uint8Array(await sharp({ create: { width: 600, height: 400, channels: 3, background: '#292a21' } }).png().toBuffer()));
    const changed = await image(tag);
    assert.equal(changed.status, 200);
    const newTag = changed.headers.get('ETag');
    assert.ok(newTag && newTag !== tag);
    await archiveSellerProduct(f.db, { productId: 'p', sellerId: 's', actorId: 'owner', now: Date.now() });
    f.reads.length = 0;
    for (const oldTag of [newTag, '*']) {
      const gone = await image(oldTag);
      assert.equal(gone.status, 404);
      assert.match(gone.headers.get('Cache-Control')!, /no-store/);
      assert.equal(gone.headers.has('ETag'), false);
    }
    assert.equal(f.reads.length, 0);
    context.watermarkSubject = 'owner';
    const privateCopy = await image(newTag);
    assert.equal(privateCopy.status, 200);
    assert.match(privateCopy.headers.get('Cache-Control')!, /no-store/);
    assert.equal(privateCopy.headers.has('ETag'), false);
    f.sqlite.exec("UPDATE products SET status='draft'");
    assert.match((await image(newTag)).headers.get('Cache-Control')!, /no-store/);
  } finally { f.dispose(); }
});
void test('anonymous published photos including existing originals always deliver a marked copy; video stays byte-identical',async()=>{const f=await fixture();try{const response=await get('m','?original=1');assert.equal(response.status,200);assert.equal(response.headers.get('content-type'),'image/webp');assert.notDeepEqual(new Uint8Array(await response.arrayBuffer()),f.original);assert.deepEqual(f.objects.get('private/product-media/s/p/m'),f.original);assert.deepEqual(new Uint8Array(await (await get('v')).arrayBuffer()),new Uint8Array([1,2,3,4,5]));}finally{f.dispose();}});
void test('eligibility and owner/reviewer authorization run before derivative cache access',async()=>{const f=await fixture();try{await get();f.sqlite.exec("UPDATE products SET status='draft'");f.reads.length=0;assert.equal((await get()).status,404);assert.equal(f.reads.length,0);context.watermarkSubject='other';assert.equal((await get()).status,404);assert.equal(f.reads.length,0);context.watermarkSubject='owner';assert.equal((await get()).status,200);context.watermarkSubject='reviewer';assert.equal((await get()).status,200);context.watermarkSubject=null;f.sqlite.exec("UPDATE products SET status='published';UPDATE users SET status='disabled' WHERE id='owner'");f.reads.length=0;assert.equal((await get()).status,404);assert.equal(f.reads.length,0);}finally{f.dispose();}});
void test('seller preview refuses anonymous, unrelated customer, cross-origin and oversized inputs, and renders without storage',async()=>{assert.ok(existsSync(new URL('../app/api/seller/product-photo-preview/route.ts',import.meta.url)),'Authenticated seller preview endpoint exists');const {POST}=await import('../app/api/seller/product-photo-preview/route');const f=await fixture();try{const request=(origin='https://watermark.test',data=f.original)=>{const form=new FormData();form.set('file',new File([data],'fictional.png',{type:'image/png'}));return new Request('https://watermark.test/api/seller/product-photo-preview',{method:'POST',headers:{Origin:origin},body:form});};assert.equal((await POST(request())).status,401);context.watermarkSubject='other';assert.equal((await POST(request())).status,403);context.watermarkSeller=true;context.watermarkSubject='owner';assert.equal((await POST(request('https://hostile.test'))).status,403);assert.equal((await POST(request('https://watermark.test',new Uint8Array(5*1024*1024+1)))).status,400);const before=f.objects.size;const preview=await POST(request());assert.equal(preview.status,200);assert.equal(preview.headers.get('content-type'),'image/webp');assert.notDeepEqual(new Uint8Array(await preview.arrayBuffer()),f.original);assert.equal(f.objects.size,before);}finally{f.dispose();}});

void test('private draft photos follow the real maker ownership and restriction rules', async () => {
 const f = await fixture();
 try {
  f.sqlite.exec(`UPDATE products SET status='draft'; DELETE FROM user_roles WHERE user_id='owner';
   INSERT INTO user_roles(user_id,role,assigned_at) VALUES('owner','customer',1);
   INSERT INTO seller_participation_profiles(seller_id,participation_route,application_stage,public_name,public_city,created_at,updated_at)
   VALUES('s','managed_maker','submitted','SIMULATED Maker','Kathmandu',1,1)`);
  context.watermarkSubject='owner';
  const response=await get();
  assert.equal(response.status,200,'The owned applicant draft must show its saved photo');
  assert.equal(response.headers.get('content-type'),'image/webp');
  assert.notDeepEqual(new Uint8Array(await response.arrayBuffer()),f.original);
  for(const sql of [
   "UPDATE users SET status='disabled' WHERE id='owner'",
   "DELETE FROM user_roles WHERE user_id='owner' AND role='customer'",
   "UPDATE seller_participation_profiles SET application_stage='rejected'",
   "UPDATE seller_participation_profiles SET application_stage='suspended'",
   "UPDATE seller_participation_profiles SET participation_route='registered_seller'",
   "INSERT INTO seller_restrictions(seller_id,mode,obligation_mode,reason_code,private_reason,applied_by,applied_at,updated_at) VALUES('s','disabled','admin_review','qa','SIMULATED','reviewer',1,1)",
   `INSERT INTO seller_restrictions(seller_id,mode,suspended_until,obligation_mode,reason_code,private_reason,applied_by,applied_at,updated_at) VALUES('s','suspended',${Date.now()+86400000},'admin_review','qa','SIMULATED','reviewer',1,1)`,
  ]) {
   f.sqlite.exec('SAVEPOINT negative_case'); f.sqlite.exec(sql); f.reads.length=0;
   assert.equal((await get()).status,404,sql); assert.equal(f.reads.length,0,'Denied requests cannot read cached derivatives');
   f.sqlite.exec('ROLLBACK TO negative_case; RELEASE negative_case');
  }
  context.watermarkSubject='other'; f.reads.length=0;
  assert.equal((await get()).status,404); assert.equal(f.reads.length,0);
  context.watermarkSubject=null; assert.equal((await get()).status,404);
 } finally { f.dispose(); }
});
