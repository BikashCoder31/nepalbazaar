import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test, { type TestContext } from 'node:test';
import { ACTOR_INTENT_HEADER } from '../lib/http/actor-intent';
import { correctAdminPackedWeight, readAdminPackedWeight } from '../lib/products/admin-packed-weight';
import { publishedOfferFixture } from './helpers/public-offer-fixture';

const origin = 'http://localhost:3018';
const tariff = JSON.stringify({includedGrams:1500,extraBpsPerKg:5000,maxGrams:15000});
const actor = 'reviewer';
const session = {db:null as D1Database | null,subject:'',tariff};
Object.assign(globalThis,{adminPackedWeightFixture:session});
registerHooks({
  resolve(specifier,context,next) {
    const fixtures: Record<string,string> = {
      'cloudflare:workers': `const s=globalThis.adminPackedWeightFixture;export const env={
        get DB(){return s.db},get HB_NCM_WEIGHT_TARIFF(){return s.tariff},
        APP_ORIGIN:"${origin}",HASTABAZAAR_RUNTIME_ENV:"local_staging"}`,
      '@/app/auth': `export async function getAuthenticatedUser(){
        const userId=globalThis.adminPackedWeightFixture.subject;
        return userId?{userId,email:userId+"@local.hastabazaar.test",mailboxVerified:false}:null;
      }export const requireAuthenticatedUser=getAuthenticatedUser`,
      'next/navigation':'export function redirect(){throw Error("Unexpected redirect")}',
    };
    return fixtures[specifier] ? {url:'data:text/javascript,'+encodeURIComponent(fixtures[specifier]),shortCircuit:true}
      : next(specifier,context);
  },
});

async function fixture(t: TestContext) {
  const f = await publishedOfferFixture();
  t.after(() => { session.db=null; session.subject=''; session.tariff=tariff; f.dispose(); });
  assert.ok(f.sqlite.prepare('PRAGMA database_list').all().every(row => row.file===''));
  assert.equal(await readAdminPackedWeight(f.db,actor,f.productId),null);
  f.sqlite.exec(`ALTER TABLE products ADD COLUMN packed_weight_grams INTEGER;
    CREATE TABLE seller_parcel_weights(order_id TEXT,seller_id TEXT,weight_grams INTEGER,
      item_count INTEGER,recorded_by TEXT,recorded_at INTEGER,request_id TEXT,PRIMARY KEY(order_id,seller_id))`);
  const read = () => readAdminPackedWeight(f.db,actor,f.productId);
  const row = await read();
  assert.ok(row && row.title && row.grams===null);
  const input = {grams:2000,expectedGrams:null,expectedUpdatedAt:row.updatedAt,
    reason:'Weighed the packed sample on the shop scale.',requestId:'weight-correction-1'};
  const save = (body: Record<string,unknown> = input) =>
    correctAdminPackedWeight(f.db,actor,f.productId,body,{HB_NCM_WEIGHT_TARIFF:tariff});
  const audits = () => f.sqlite.prepare(`SELECT actor_id,subject_type,subject_id,request_id,reason,created_at,previous_json,next_json
    FROM audit_logs WHERE action='product.packed_weight.corrected' ORDER BY created_at`).all();
  return {...f,read,row,input,save,audits};
}

void test('Super Admin corrects a published weight once and keeps the stock, seller and approval unchanged',async t => {
  const f = await fixture(t);
  const preserved = () => [
    f.sqlite.prepare('SELECT id,seller_id,inventory_quantity,status,published_at,price_paisa FROM products WHERE id=?').get(f.productId),
    f.sqlite.prepare('SELECT * FROM product_publication_heads WHERE product_id=?').get(f.productId),
    f.sqlite.prepare('SELECT * FROM product_publication_decisions ORDER BY id').all(),
    f.sqlite.prepare('SELECT * FROM offer_stock ORDER BY offer_id').all(),
  ];
  const original = preserved();
  const result = await f.save();
  assert.deepEqual(await f.read(), result);
  assert.equal(result.title,f.row.title);
  assert.equal(result.grams,2000);
  assert.ok(result.updatedAt>f.row.updatedAt);
  assert.deepEqual(await f.save(),result);
  assert.deepEqual(f.audits().map(a=>({...a})),[{
    actor_id:actor,subject_type:'product',subject_id:f.productId,request_id:f.input.requestId,
    reason:f.input.reason,created_at:result.updatedAt,
    previous_json:JSON.stringify({packedWeightGrams:null,updatedAt:f.row.updatedAt}),
    next_json:JSON.stringify({packedWeightGrams:2000,updatedAt:result.updatedAt}),
  }]);
  await assert.rejects(f.save({...f.input,grams:3000}),{status:409});
  await assert.rejects(f.save({...f.input,requestId:'weight-stale'}),{status:409});
  const second = await f.save({...f.input,expectedGrams:2000,expectedUpdatedAt:result.updatedAt,grams:50,requestId:'weight-2'});
  await assert.rejects(f.save(),{status:409,message:/Reload/});
  assert.deepEqual(await f.read(),second);
  assert.equal(f.audits().length,2);
  assert.deepEqual(preserved(),original);
});

void test('The packed weight API checks origin, signed-in actor, independent Super Admin, fields and current courier limit', async t => {
  const f = await fixture(t);
  session.db=f.db;
  const {PUT} = await import('../app/api/admin/products/[id]/packed-weight/route');
  const put = (body:unknown, who:string|null=actor, site:string|null=origin) => PUT(new Request(
    origin+'/api/admin/products/'+encodeURIComponent(f.productId)+'/packed-weight',{
      method:'PUT',headers:{'Content-Type':'application/json',...(site?{Origin:site}:{}),...(who?{[ACTOR_INTENT_HEADER]:who}:{})},
      body:JSON.stringify(body),
    }),{params:Promise.resolve({id:f.productId})});
  const denied = async (response:Promise<Response>,status:number) => {
    const r = await response;
    assert.equal(r.status,status,await r.clone().text());
    assert.equal(r.headers.get('Cache-Control'),'no-store');
    assert.deepEqual(Object.keys(await r.json()),['error']);
  };
  await denied(put(f.input),401);
  session.subject='delegate';
  await denied(put(f.input,'delegate'),403);
  await assert.rejects(readAdminPackedWeight(f.db,'delegate',f.productId),{status:403});
  f.sqlite.exec("INSERT INTO user_roles(user_id,role,assigned_at) VALUES('registered-owner','super_admin',1)");
  session.subject='registered-owner';
  await denied(put(f.input,'registered-owner'),403);
  await assert.rejects(readAdminPackedWeight(f.db,'registered-owner',f.productId),{status:403});
  f.sqlite.exec("UPDATE seller_profiles SET user_id='delegate' WHERE id='registered'");
  await denied(put(f.input,'registered-owner'),403);
  await assert.rejects(readAdminPackedWeight(f.db,'registered-owner',f.productId),{status:403});
  f.sqlite.exec("UPDATE seller_profiles SET user_id='registered-owner' WHERE id='registered'");
  session.subject=actor;
  await denied(put(f.input,actor,'https://wrong.invalid'),403);
  await denied(put(f.input,actor,null),403);
  await denied(put(f.input,null),403);
  await denied(put(f.input,'delegate'),403);
  for (const change of [{grams:49},{grams:15001},{grams:2000.1},{grams:'2000'},{grams:null},
      {reason:'too short'},{reason:' '.repeat(20)},{reason:'x'.repeat(501)},{expectedUpdatedAt:undefined},
      {expectedGrams:undefined},{requestId:''},{sellerId:'another-shop'},{status:'approved'}])
    await denied(put({...f.input,...change}),400);
  session.tariff = 'bad';
  await denied(put(f.input),503);
  session.tariff = tariff;
  assert.deepEqual(f.audits(),[]);
  assert.deepEqual(await f.read(),f.row);
  const saved = await put({...f.input,grams:15000});
  assert.equal(saved.status,200,await saved.clone().text());
  assert.deepEqual(await saved.json(),await f.read());
  assert.equal((await put({...f.input,grams:15000})).status,200);
  f.sqlite.prepare('UPDATE products SET updated_at=updated_at+1 WHERE id=?').run(f.productId);
  await denied(put({...f.input,grams:15000}),409);
  assert.equal(f.audits().length,1);
});

void test('A pending review, a stale product, a lost role or an audit failure stops the entire weight correction', async t => {
  const f = await fixture(t);
  const pending = f.sqlite.prepare(`UPDATE product_publication_heads SET pending_version_id=current_version_id,
    revision=revision+1 WHERE product_id=?`);
  f.setBeforeBatch(()=>{pending.run(f.productId);});
  await assert.rejects(f.save(),{status:409});
  assert.equal(await f.read(),null);
  await assert.rejects(f.save(),{status:409,message:/review/i});
  f.sqlite.prepare('UPDATE product_publication_heads SET pending_version_id=NULL,revision=revision+1 WHERE product_id=?').run(f.productId);
  f.setBeforeBatch(()=>{ f.sqlite.prepare('UPDATE products SET packed_weight_grams=501 WHERE id=?').run(f.productId); });
  await assert.rejects(f.save(),{status:409});
  assert.equal((await f.read())?.grams,501);
  f.sqlite.prepare('UPDATE products SET packed_weight_grams=NULL WHERE id=?').run(f.productId);
  f.setBeforeBatch(()=>{f.sqlite.exec("UPDATE seller_profiles SET user_id='reviewer' WHERE id='registered'");});
  await assert.rejects(f.save(),{status:403});
  f.sqlite.exec("UPDATE seller_profiles SET user_id='registered-owner' WHERE id='registered'");
  f.setBeforeBatch(()=>{f.sqlite.exec("DELETE FROM user_roles WHERE user_id='reviewer' AND role='super_admin'");});
  await assert.rejects(f.save(),{status:403});
  f.sqlite.exec(`INSERT INTO user_roles(user_id,role,assigned_at) VALUES('reviewer','super_admin',1);
    CREATE TRIGGER reject_correction BEFORE INSERT ON audit_logs WHEN NEW.action='product.packed_weight.corrected'
    BEGIN SELECT RAISE(ABORT,'fixture audit unavailable'); END`);
  await assert.rejects(f.save());
  assert.deepEqual(await f.read(),f.row);
  f.sqlite.prepare("UPDATE products SET status='draft' WHERE id=?").run(f.productId);
  assert.equal(await f.read(),null);
  await assert.rejects(f.save(),{status:404});
  assert.deepEqual(f.audits(),[]);
});
