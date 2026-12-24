import assert from 'node:assert/strict';
import test from 'node:test';
import {registerHooks} from 'node:module';
import {companyStoreMakerFixture} from './helpers/company-store-maker-fixture';

declare global { var shopDescriptionTestDb:D1Database; var shopDescriptionActor:string; }
const origin='https://description.local.hastabazaar.test';
registerHooks({resolve(specifier,context,next){
 const code:Record<string,string>={
   'cloudflare:workers':'export const env={get DB(){return globalThis.shopDescriptionTestDb},APP_ORIGIN:"'+origin+'",HASTABAZAAR_RUNTIME_ENV:"test"}',
   '@/lib/auth/customer':'export class CustomerAuthorizationError extends Error {} export async function requireExistingCustomerApi(){return {userId:globalThis.shopDescriptionActor}}',
 };
 if(specifier in code)return {url:'data:text/javascript,'+encodeURIComponent(code[specifier]),shortCircuit:true};
 return next(specifier,context);
}});

void test('the shop application saves both descriptions with the owner and rolls back if history cannot be saved',async()=>{
 const f=await companyStoreMakerFixture();
 try {
  assert.ok(f.sqlite.prepare('PRAGMA database_list').all().every(r=>r.file===''));
  globalThis.shopDescriptionTestDb=f.db;
  globalThis.shopDescriptionActor='maker-user';
  const route=await import('../app/api/seller/products-description/route');
  const read=()=>f.sqlite.prepare('SELECT business_description businessDescription,product_categories productCategories FROM seller_profiles WHERE id=?').get('maker');
  const logs=()=>f.sqlite.prepare("SELECT * FROM audit_logs WHERE action='seller.application.description_updated'").all();
  const previous=read();
  const initial=await route.GET();
  assert.equal(initial.status,200);
  const {version}=await initial.json() as {version:number};
  const changed={businessDescription:'Fictional woven pieces',productCategories:'Cotton bags'};
  const patch=(v:number,from=origin)=>route.PATCH(new Request(origin+'/api/seller/products-description',{
    method:'PATCH',headers:{origin:from,'content-type':'application/json'},
    body:JSON.stringify({...changed,businessDescription:' '+changed.businessDescription+' ',version:v}),
  }));
  assert.equal((await patch(version,'https://unrelated.test')).status,403);
  globalThis.shopDescriptionActor='reviewer';
  assert.equal((await patch(version)).status,404);
  globalThis.shopDescriptionActor='maker-user';
  assert.equal(logs().length,0);
  const start=Date.now();
  assert.equal((await patch(version)).status,200);
  assert.deepEqual({...read()},changed);
  const [event]=logs();
  assert.equal(event.actor_id,'maker-user');
  assert.equal(event.subject_id,'maker');
  assert.ok(Number(event.created_at)>=start);
  assert.deepEqual(JSON.parse(String(event.previous_json)),{...previous});
  assert.deepEqual(JSON.parse(String(event.next_json)),changed);
  assert.equal((await patch(version)).status,409);
  assert.equal(logs().length,1);
  f.sqlite.exec("CREATE TRIGGER stop_application_log BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT,'blocked'); END;");
  changed.businessDescription='This change must roll back';
  assert.equal((await patch(version+1)).status,503);
  assert.equal(logs().length,1);
  assert.equal(read()?.businessDescription,'Fictional woven pieces');
  assert.equal((await (await route.GET()).json() as {version:number}).version,version+1);
 } finally {f.dispose();}
});
