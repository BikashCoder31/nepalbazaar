import test from 'node:test';
import assert from 'node:assert/strict';
import {homepageVisibilityFixture} from './helpers/homepage-visibility-fixture';
import {readHomepageVisibilityOutcome} from '../lib/admin/homepage-visibility-outcomes';

void test('original homepage product decisions recover exact actor/product/form receipts read-only after a later decision',async()=>{
 const f=await homepageVisibilityFixture();try{const requestId=crypto.randomUUID();await f.decide(requestId);await f.decide(crypto.randomUUID(),false,1);const changes=f.sqlite.prepare('SELECT total_changes() n').get()?.n,outcome=await readHomepageVisibilityOutcome(f.db,f.actor,f.productId,requestId);assert.equal(outcome.status,'recorded');if(outcome.status!=='recorded')throw Error('Original native receipt required.');assert.equal(outcome.record.hidden,true);assert.equal(outcome.record.version,1);assert.equal(JSON.stringify(outcome).includes('private homepage decision'),false);assert.equal((await readHomepageVisibilityOutcome(f.db,{id:'foreign',authSubject:'foreign'},f.productId,requestId)).status,'unconfirmed');assert.equal(f.sqlite.prepare('SELECT total_changes() n').get()?.n,changes);
 }finally{f.dispose();}
});

void test('homepage outcome reading denies current role loss during the final proof',async()=>{
 const f=await homepageVisibilityFixture();try{const requestId=crypto.randomUUID();await f.decide(requestId);let changed=false;const raced=new Proxy(f.db,{get(target,key){if(key==='prepare')return(sql:string)=>{if(sql.includes('homepage_outcome_authority')&&!changed){changed=true;f.sqlite.prepare("DELETE FROM user_roles WHERE user_id='reviewer' AND role='super_admin'").run();}return target.prepare(sql);};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value;}});await assert.rejects(()=>readHomepageVisibilityOutcome(raced,f.actor,f.productId,requestId),(error:unknown)=>error instanceof Error&&'status'in error&&error.status===403);assert.equal(changed,true);assert.equal(f.sqlite.prepare('SELECT version FROM homepage_product_controls WHERE product_id=?').get(f.productId)?.version,1);
 }finally{f.dispose();}
});
void test('an original native homepage receipt cannot be recovered under another genuinely published product source',async()=>{
 const f=await homepageVisibilityFixture();try{const second=await f.secondProduct(),requestId=crypto.randomUUID();await f.decide(requestId);const changes=f.sqlite.prepare('SELECT total_changes() n').get()?.n;assert.equal((await readHomepageVisibilityOutcome(f.db,f.actor,second,requestId)).status,'unconfirmed');assert.equal((await readHomepageVisibilityOutcome(f.db,f.actor,f.productId,requestId)).status,'recorded');assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM homepage_product_controls WHERE product_id=?').get(second)?.n,0);assert.equal(f.sqlite.prepare('SELECT total_changes() n').get()?.n,changes);
 }finally{f.dispose();}
});

void test('only an assigned catalogue Admin can change another shop’s homepage listing and recover the saved result',async()=>{
 const f=await homepageVisibilityFixture();
 try {
  const actor={id:'catalog-worker',authSubject:'catalog-worker'}, requestId=crypto.randomUUID();
  f.sqlite.prepare("INSERT INTO users(id,auth_subject,email,display_name,status,created_at,updated_at) VALUES(?,?,'catalog@local.hastabazaar.test','Catalogue','active',1,1)").run(actor.id,actor.id);
  const owner=String(f.sqlite.prepare("SELECT s.user_id owner FROM products p JOIN seller_profiles s ON s.id=p.seller_id WHERE p.id=?").get(f.productId)?.owner);
  for(const id of [actor.id,owner]){
   f.sqlite.prepare("INSERT INTO user_roles(user_id,role,assigned_at) VALUES(?,'admin',1)").run(id);
   f.sqlite.prepare("INSERT INTO staff_permission_profiles(user_id,permissions_json,version,updated_by,updated_at) VALUES(?,?,1,'reviewer',1)").run(id,JSON.stringify(['job.catalog']));
  }
  await assert.rejects(f.decide(crypto.randomUUID(),true,0,owner),/Product not found/);
  await f.decide(requestId,true,0,actor.id);
  const read=()=>readHomepageVisibilityOutcome(f.db,actor,f.productId,requestId);
  assert.equal((await read()).status,'recorded');
  await f.decide(crypto.randomUUID(),false,1,actor.id);
  f.sqlite.prepare("UPDATE staff_permission_profiles SET permissions_json='[]',version=2 WHERE user_id=?").run(actor.id);
  await assert.rejects(read(),{status:403});
  await assert.rejects(f.decide(crypto.randomUUID(),true,2,actor.id),/permission/);
  assert.equal(f.sqlite.prepare("SELECT version FROM homepage_product_controls WHERE product_id=?").get(f.productId)?.version,2);
 } finally { f.dispose(); }
});
