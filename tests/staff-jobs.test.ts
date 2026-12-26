import test from 'node:test';
import assert from 'node:assert/strict';
import {can,jobGrants,validateAdminPermissions,type Permission} from '../lib/marketplace/permissions';
import {staffMutationGuard} from '../lib/db/repositories/staff-mutation-guard';
import {STAFF_JOBS} from '../lib/staff/access';
import {completeVersionFixture} from './helpers/complete-version-fixture';
import {sellerJobGuard} from '../lib/staff/seller-job';
import {issueGiftCard} from '../lib/db/repositories/gift-cards';
import {listBusinessActivity} from '../lib/db/repositories/business-activity';

void test('twelve separate Admin jobs validate on the server and cannot grant another job or a reserved power',async()=>{
 const f=await completeVersionFixture(Date.now());
 try{
  assert.deepEqual(STAFF_JOBS.map(entry=>entry.permission),[...jobGrants]);
  const reserved:Permission[]=['commercial_policy.manage','tax_policy.manage','shipping_credentials.manage','payment_credentials.manage',
    'admin.invite','admin.permissions.manage','business_settings.manage','legal_content.publish'];
  for(const [index,job] of jobGrants.entries()){
   const id='scope-'+index;
   f.sqlite.prepare("INSERT INTO users(id,auth_subject,email,display_name,status,created_at,updated_at) VALUES(?,?,?,?,'active',?,?)")
    .run(id,id,id+'@local.hastabazaar.test','Test '+index,f.now,f.now);
   f.sqlite.prepare("INSERT INTO user_roles(user_id,role,assigned_at) VALUES(?,'admin',?)").run(id,f.now);
   const grants=validateAdminPermissions([job]);
   f.sqlite.prepare("INSERT INTO staff_permission_profiles(user_id,permissions_json,version,updated_by,updated_at) VALUES(?,?,1,'reviewer',?)")
    .run(id,JSON.stringify(grants),f.now);
   const access=await staffMutationGuard(f.db,id,job,Error);
   await f.db.batch(access.statements);
   for(const other of [...jobGrants,...reserved]){
    if(other===job)continue;
    assert.equal(can(access,other),false,job+' must not grant '+other);
    await assert.rejects(staffMutationGuard(f.db,id,other,Error),/permission/);
   }
   assert.equal(can(access,'case.manage'),job==='job.returns');
   assert.equal(can(access,'support.manage'),job==='job.support');
   const gift=()=>issueGiftCard(f.db,{actorId:id,amountPaisa:1000,requestId:'gift-job-'+index,now:f.now});
   if(job==='job.offers')await gift();else await assert.rejects(gift());
   if(job==='job.reports')await listBusinessActivity(f.db,access,{});
   else await assert.rejects(listBusinessActivity(f.db,access,{}));
   if(job==='job.seller_details'||job==='job.shops'){
    const seller=await sellerJobGuard(f.db,id,'registered',[job],Error);
    await f.db.batch(seller.statements);
    f.sqlite.prepare("UPDATE seller_profiles SET user_id=? WHERE id='registered'").run(id);
    await assert.rejects(sellerJobGuard(f.db,id,'registered',[job],Error),/own shop/);
    await assert.rejects(f.db.batch(seller.statements));
    f.sqlite.exec("UPDATE seller_profiles SET user_id='registered-owner' WHERE id='registered'");
   }
   f.sqlite.prepare("UPDATE staff_permission_profiles SET permissions_json='[]' WHERE user_id=?").run(id);
   await assert.rejects(f.db.batch(access.statements));
  }
  for(const job of jobGrants)assert.equal(can('admin',job),false);
  assert.equal(can('admin','case.manage'),true);
  assert.equal(can({role:'admin',permissions:['support.manage']},'case.manage'),true);
  assert.equal(can({role:'admin',permissions:[]},'case.manage'),false);
  for(const job of ['job.cash','job.payouts','job.refunds'] as const)assert.equal(can({role:'admin',permissions:['payment.receipt.verify','payout.prepare','refund.approve.standard']},job),false);
 }finally{f.dispose();}
});
