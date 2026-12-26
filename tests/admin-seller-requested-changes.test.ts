import { cancellationCauseSchemaAvailable } from '../lib/cancellation/attribution';
import assert from 'node:assert/strict';
import test from 'node:test';
import { captureDatabaseHealthScope } from '../lib/db/health-context';
import { ingestCommittedFormSaves, readFormHealth } from '../lib/operations/form-health';
import { companyStoreMakerFixture } from './helpers/company-store-maker-fixture';
import { readSellerRequestedChanges } from '../lib/admin/seller-requested-changes';
import { staffPublicProfileCommand } from '../lib/sellers/public-profile-commands';
import { getProfileContactLocations } from '../lib/sellers/profile-contact-locations';
import { readOverviewData } from '../app/admin/sellers/[id]/overview-data';
import { getSellerApplicationForReview, getSellerRegistryCounts, listSellerRegistry } from '../lib/db/repositories/seller-applications';

void test('a requested shop edit changes only the selected seller details and records the staff member once',async()=>{
  const f=await companyStoreMakerFixture();
  try {
    const {db,sqlite,sellerId:id,now}=f;
    const read=()=>readSellerRequestedChanges(db,id,'reviewer');
    const releaseId='assisted-edit-test';
    captureDatabaseHealthScope(db,{HASTABAZAAR_RUNTIME_ENV:'test',APP_ORIGIN:'http://localhost:3018',HASTABAZAAR_RELEASE_ID:releaseId,NODE_ENV:'test'});
    const original=await read();
    const facts=()=>sqlite.prepare(`SELECT u.email,s.legal_name,s.tax_registration_number,s.seller_agreement_accepted_at,
      s.payout_account_reference,s.status,p.application_stage FROM seller_profiles s JOIN users u ON u.id=s.user_id
      JOIN seller_participation_profiles p ON p.seller_id=s.id WHERE s.id=?`).get(id);
    const before=facts();
    const body={action:'seller_requested_changes',expectedRevision:original.revision,requestId:'assistance-1',confirmed:true,
      reason:'The seller asked us to correct the details by phone.',
      changes:{email:'Shop@local.hastabazaar.test',phone:'+9779800000001',pickupAddress:'12 Loom Lane, Kathmandu',
        returnAddress:'4 Return Street, Kathmandu',description:'A small clay studio making handmade cups.'}};
    const recipients:string[][]=[];
    const save=(patch:Record<string,unknown>={},actor='reviewer')=>staffPublicProfileCommand(db,id,actor,{...body,...patch},now+10,
      async addresses=>{recipients.push(addresses);return true;});
    await assert.rejects(save({},f.actorId),/permission/);
    await assert.rejects(readSellerRequestedChanges(db,id,f.actorId),/permission/);
    for(const patch of [{reason:' '},{confirmed:false},{changes:{phone:'invalid'}},{changes:{email:'bad'}},
      {changes:{pickupAddress:'Nepal'}},{changes:{returnAddress:'a'}},{changes:{description:'x'.repeat(2001)}},
      {changes:{email:'test@local.hastabazaar.test',taxStatus:'VAT'}},{ownerId:'reviewer'},{changes:{}}])
      await assert.rejects(save(patch));
    assert.deepEqual(await read(),original);
    await save();await save();
    assert.equal(recipients.length,1);
    assert.deepEqual(recipients[0].slice(1),[original.values.email,body.changes.email.toLowerCase()]);
    const after=await read();
    assert.deepEqual(after.values,{...original.values,...body.changes,email:body.changes.email.toLowerCase()});
    assert.equal(after.history.length,1);
    assert.equal(after.history[0].reason,body.reason);
    assert.equal(after.history[0].actor,'Fictional reviewer');
    assert.equal(after.history[0].changes.length,5);
    assert.deepEqual(facts(),before);
    const seller=await getProfileContactLocations(db,id,f.actorId);
    assert.equal(seller.locations.pickupAddress,after.values.pickupAddress);
    assert.equal(seller.locations.returnAddress,after.values.returnAddress);
    assert.equal(seller.support.email,after.values.email);
    assert.equal(seller.support.phone,after.values.phone);
    assert.equal(sqlite.prepare('SELECT status FROM seller_public_profile_corrections WHERE seller_id=?').get(id)?.status,'requested');
    assert.equal(sqlite.prepare('SELECT about FROM seller_public_profile_states WHERE seller_id=?').get(id)?.about,'');
    await assert.rejects(save({requestId:'stale'}),/changed/);
    await assert.rejects(save({reason:'Another request with the original ID.'}),/already used/);
    assert.deepEqual(await read(),after);
    const scope={environment:'test' as const,releaseId,now:now+100,formId:'staff.public-profile-correction-request'};
    assert.equal(await ingestCommittedFormSaves(db,scope),1);
    assert.equal(await ingestCommittedFormSaves(db,scope),0);
    const [health]=await readFormHealth(db,'reviewer',scope);
    assert.equal(health.lastSave?.outcome,'saved');
    assert.doesNotMatch(JSON.stringify(health),/Loom Lane|Return Street|shop@local|asked us to correct/);
  } finally { f.sqlite.close(); }
});

void test('only an active Super Admin can review their own shop and conflicting edits fail without partial writes',async()=>{
  const f=await companyStoreMakerFixture();
  try {
    const {db,sqlite,sellerId:id,now}=f;
    const {revision}=await readSellerRequestedChanges(db,id,'reviewer');
    const save=()=>staffPublicProfileCommand(db,id,'reviewer',{action:'seller_requested_changes',requestId:'guard-test',
      expectedRevision:revision,confirmed:true,reason:'The shop asked us to fix a spelling mistake.',changes:{returnAddress:'Corner of Market Lane'}},now+20);
    f.setBeforeBatch(()=>{sqlite.prepare("UPDATE seller_profiles SET support_phone='9800000087' WHERE id=?").run(id);});
    await assert.rejects(save());
    assert.equal((await readSellerRequestedChanges(db,id,'reviewer')).history.length,0);
    const seller=await getSellerApplicationForReview(db,id,'reviewer');
    assert.ok(seller);
    await assert.rejects(readOverviewData(db,seller,f.actorId,{},true),/permission/);
    sqlite.prepare("INSERT INTO user_roles(user_id,role,assigned_at) VALUES(?,'super_admin',1)").run(f.actorId);
    const own=await readSellerRequestedChanges(db,id,f.actorId);
    const other=await readSellerRequestedChanges(db,id,'reviewer');
    assert.deepEqual(own.values,other.values);
    assert.notEqual(own.revision,other.revision);
    const fresh=await readSellerRequestedChanges(db,id,'reviewer');
    f.setBeforeBatch(()=>{sqlite.exec("DELETE FROM user_roles WHERE user_id='reviewer' AND role='super_admin'");});
    await assert.rejects(staffPublicProfileCommand(db,id,'reviewer',{action:'seller_requested_changes',requestId:'guard-test-2',
      expectedRevision:fresh.revision,confirmed:true,reason:'Seller requested the new phone number.',changes:{phone:'+9779800000099'}},now+30));
    assert.equal(sqlite.prepare('SELECT support_phone FROM seller_profiles WHERE id=?').get(id)?.support_phone,'9800000087');
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM seller_public_profile_events WHERE action='staff_saved_seller_request'").get()?.n,0);
  } finally { f.sqlite.close(); }
});

void test('the overview reads the seller’s published option counts and subsequent withdrawal',async()=>{
  const { publishedOfferFixture }=await import('./helpers/public-offer-fixture');
  const { changeProductAvailability }=await import('../lib/products/availability');
  const f=await publishedOfferFixture();
  try {
    const seller=await getSellerApplicationForReview(f.db,'registered','reviewer');
    assert.ok(seller);
    const overview=()=>readOverviewData(f.db,seller,'reviewer',{},cancellationCauseSchemaAvailable(f.db));
    const before=await overview();
    const visible=before.products.find(p=>p.id===f.productId);
    assert.ok(visible);
    assert.equal(visible.qty,7);
    assert.equal(visible.hidden,0);
    await changeProductAvailability(f.db,{actorId:'registered-owner',expectedRevision:null,now:f.now+30,requestId:'hide-from-shop'},
      {productId:f.productId,action:'owner_stop',reason:'The seller wants to stop the fictional listing.'});
    const after=await overview();
    assert.equal(after.products.find(p=>p.id===f.productId)?.hidden,1);
    assert.equal(after.totals.products,before.totals.products);
  } finally { f.dispose(); }
});

void test('the Seller details job can request and approve public name and town without changing the registration',async()=>{
  const {readyMaker}=await import('./helpers/company-store-lifecycle-fixture');
  const {activateManagedMakerForSimulation}=await import('../lib/managed-commerce/activation');
  const f=await readyMaker();
  try{
    const {db,sqlite,sellerId:id,now}=f;
    await activateManagedMakerForSimulation(db,f.activation);
    for(const actor of ['reviewer',f.actorId]){
      if(actor==='reviewer') sqlite.exec("UPDATE user_roles SET role='admin' WHERE user_id='reviewer' AND role='super_admin'");
      else sqlite.prepare("INSERT INTO user_roles(user_id,role,assigned_at) VALUES(?,'admin',1)").run(actor);
      sqlite.prepare("INSERT INTO staff_permission_profiles(user_id,permissions_json,version,updated_by,updated_at) VALUES(?,?,1,'reviewer',1) ON CONFLICT(user_id) DO UPDATE SET permissions_json=excluded.permissions_json").run(actor,JSON.stringify(['job.seller_details']));
    }
    const facts=()=>sqlite.prepare('SELECT s.trading_name,s.legal_name,s.municipality,s.updated_at,r.answers_json,r.version FROM seller_profiles s LEFT JOIN seller_registration_intakes r ON r.seller_id=s.id WHERE s.id=?').get(id);
    const registration=facts();
    const read=()=>readSellerRequestedChanges(db,id,'reviewer');
    const original=await read(),changes={publicName:'Fictional Clay Shop',publicCity:'Pokhara'};
    const request={action:'seller_requested_changes',expectedRevision:original.revision,requestId:'public-edit',confirmed:true,
      reason:'The seller asked for the spelling on the shop page to change.',changes};
    await assert.rejects(staffPublicProfileCommand(db,id,f.actorId,request,now+100),/own shop/i);
    await assert.rejects(staffPublicProfileCommand(db,id,'reviewer',{...request,changes:{publicCity:'a'.repeat(121)}},now+101));
    await staffPublicProfileCommand(db,id,'reviewer',request,now+102);
    await staffPublicProfileCommand(db,id,'reviewer',request,now+103);
    const pending=await read();
    assert.deepEqual(pending.values,original.values);
    assert.equal(pending.history.length,1);
    assert.equal(pending.history[0].reason,request.reason);
    assert.deepEqual(pending.history[0].changes,Object.entries(changes).map(([field,after])=>({field,before:original.values[field as keyof typeof changes],after})));
    const row=sqlite.prepare("SELECT id,version FROM seller_public_profile_corrections WHERE seller_id=? AND status='requested'").get(id)!;
    const approval={action:'apply',correctionId:row.id,expectedVersion:row.version,scopeConfirmed:true,reason:'I checked the requested shop name and town.',requestId:'approve-public-edit'};
    await assert.rejects(staffPublicProfileCommand(db,id,f.actorId,approval,now+104),/own shop/i);
    await staffPublicProfileCommand(db,id,'reviewer',approval,now+105);
    assert.deepEqual((await read()).values,{...original.values,...changes});
    assert.deepEqual(facts(),registration);
    const application=await getSellerApplicationForReview(db,id,'reviewer');
    assert.equal(application?.publicName,changes.publicName);
    assert.equal(application?.publicCity,changes.publicCity);
    const filter={q:changes.publicName};
    assert.equal((await getSellerRegistryCounts(db,filter)).total,1);
    const shops=await listSellerRegistry(db,1,12,filter);
    assert.equal(shops[0]?.publicName,changes.publicName);
    assert.equal(shops[0]?.id,id);
  } finally {f.dispose();}
});
