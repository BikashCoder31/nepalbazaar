import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {publishedLiveMakerFixture} from './helpers/live-maker-offer-fixture';
import {addReviewedLiveClearance} from './helpers/live-clearance-fixture';
import {activateManagedMakerLive,getManagedLiveActivationReview} from '../lib/managed-commerce/live-activation';
import {revokeManagedClearance} from '../lib/managed-commerce/live-clearance';

void test('one active Super Admin can clear, open and pause their own managed shop with real evidence',async()=>{
 const f=await publishedLiveMakerFixture();
 try{
  assert.ok(f.sqlite.prepare('PRAGMA database_list').all().every(row=>row.file===''));
  const {ownerId,sellerId,db,sqlite}=f;
  const actor={...f,ctx:(key:string,revision:string|null=null)=>({...f.ctx(key,revision),actorId:ownerId})};
  sqlite.prepare("INSERT INTO user_roles(user_id,role,assigned_at) VALUES(?,'super_admin',1)").run(ownerId);
  sqlite.exec("UPDATE user_roles SET role='admin' WHERE user_id='reviewer' AND role='super_admin'");
  const upgrade=readFileSync('drizzle/0181_single_super_admin_reviews.sql','utf8');
  const start=upgrade.indexOf('DROP TRIGGER managed_clearance_upload_source;');
  const end=upgrade.indexOf('DROP TRIGGER recovery_repayment_attribution_source;');
  assert.ok(start>=0 && end>start);
  sqlite.exec(upgrade.slice(start,end));
  const saved=await addReviewedLiveClearance(actor,'ownshop');
  const review=await getManagedLiveActivationReview(db,ownerId,sellerId);
  assert.equal(review.readyForActivation,true,JSON.stringify(review.blockers));
  await activateManagedMakerLive(db,actor.ctx('own-shop-activate',String(review.participationVersion)),{
    sellerId,readinessDigest:review.readinessDigest,clearanceId:saved.clearanceId,
    reason:'The shop papers and the test payment account match the saved records.',
  });
  assert.equal((await getManagedLiveActivationReview(db,ownerId,sellerId)).enabled,true);
  const row=sqlite.prepare('SELECT reviewed_by,revision FROM managed_live_clearances WHERE id=?').get(saved.clearanceId);
  assert.equal(row?.reviewed_by,ownerId);
  const change={clearanceId:saved.clearanceId,reason:'Shop papers need a new review before the next order.'};
  await assert.rejects(revokeManagedClearance(db,f.ctx('admin-pause',String(row?.revision)),change));
  await revokeManagedClearance(db,actor.ctx('owner-pause',String(row?.revision)),change);
  assert.equal((await getManagedLiveActivationReview(db,ownerId,sellerId)).enabled,false);
  assert.equal(sqlite.prepare('SELECT revoked_by FROM managed_live_clearances WHERE id=?').get(saved.clearanceId)?.revoked_by,ownerId);
 }finally{f.dispose();}
});
