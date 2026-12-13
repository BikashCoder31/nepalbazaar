import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {acceptLiveCurrentTerms} from './helpers/live-maker-current-proof-fixture';
import {addReviewedLiveClearance} from './helpers/live-clearance-fixture';
import {createBusinessSettingDraft,publishBusinessSettingDraft} from '../lib/db/repositories/business-settings';
import {publishedLiveMakerFixture} from './helpers/live-maker-offer-fixture';
import {getPublicOfferSet} from '../lib/products/public-offers';
import {reviewManagedClearance} from '../lib/managed-commerce/live-clearance';
import {deliveredLiveFinancialFixture} from './helpers/live-financial-lifecycle-fixture';
import {getLiveManagedPayoutPreview, prepareLiveManagedPayout} from '../lib/managed-commerce/live-payout-operations';
import {activateManagedMakerLive,getManagedLiveActivationReview,managedLiveEligibilityGuards,readManagedLiveEligibility} from '../lib/managed-commerce/live-activation';
import {getSellerReadiness} from '../lib/sellers/readiness';
import {sellerBankState, submitSellerBankDetails, reviewSellerBankDetails} from '../lib/sellers/bank-details';

void test('a cleared maker can sell and earn before adding a bank, but only a verified account can receive those earnings', async () => {
 const f = await deliveredLiveFinancialFixture(0, true);
 try {
  const {db, sqlite, sellerId, ownerId} = f;
  const readiness = await getSellerReadiness(db, sellerId, Date.now());
  assert.equal(readiness.newOrders, true);
  assert.equal(readiness.payouts, false);
  assert.equal(readiness.bankStatus, 'missing');
  assert.equal(f.liveProof.beneficiaryVersionId, null);
  assert.equal(f.liveProof.beneficiaryReference, null);
  assert.equal(f.clearance.scope.sources.payeeSource, 'seller_identity');
  assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM seller_beneficiary_versions WHERE seller_id=?').get(sellerId)!.n,0);
  await assert.rejects(reviewManagedClearance(db,f.ctx('unconfirmed-payee'),{...f.clearance.input,payoutBeneficiaryConfirmed:false}),/legal identity/);
  assert.throws(() => sqlite.prepare(`INSERT INTO managed_live_clearances(id,seller_id,owner_id,model,material_scope_digest,company_scope_digest,
    financial_scope_id,issuer_model,issuer_scope_digest,scope_json,evidence_ids_json,issuer,external_reference,issued_at,effective_from,
    valid_until,reviewed_by,reviewed_at,request_id,reason)
    SELECT 'wrong-payee',seller_id,owner_id,model,material_scope_digest,company_scope_digest,financial_scope_id,issuer_model,
    issuer_scope_digest,json_set(scope_json,'$.material.beneficiaryIdentity.holder','Unrelated person'),evidence_ids_json,
    issuer,external_reference,issued_at,effective_from,valid_until,reviewed_by,reviewed_at,'wrong-payee-request',reason
    FROM managed_live_clearances WHERE id=?`).run(f.clearance.clearanceId),/managed_live_current_source_required/);
  const snapshot = () => sqlite.prepare('SELECT payout_beneficiary_reference AS payee FROM managed_commercial_snapshots WHERE order_item_id=?').get(f.orderItemId)!.payee;
  assert.equal(snapshot(), 'MAKER:' + sellerId);
  const participation = () => sqlite.prepare('SELECT payout_beneficiary_reference AS bank FROM seller_participation_profiles WHERE seller_id=?').get(sellerId)!.bank;
  assert.equal(participation(), null);
  const checkHeld = async (tag:string) => {
   const preview = await getLiveManagedPayoutPreview(db, sellerId, Date.now());
   assert.ok(preview.balancePaisa > 0);
   assert.equal(preview.receivingReference, null);
   assert.equal(preview.amountPaisa, 0);
   await assert.rejects(prepareLiveManagedPayout(db, f.ctx(tag), {sellerId, scheduledFor:Date.now(), expectedAmountPaisa:preview.balancePaisa, expectedSnapshot:preview.snapshotDigest, reason:'Check that held earnings cannot be sent to an unverified account.'}), /bank|beneficiary|payout|receiving/i);
   assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM managed_payouts WHERE seller_id=?").get(sellerId)!.n, 0);
  };
  await checkHeld('without-bank');
  const state = await sellerBankState(db, sellerId);
  const id = 'first-bank-evidence';
  await submitSellerBankDetails(db, {sellerId, actorId:ownerId, revision:state.revision, now:Date.now(),
   details:{payoutBeneficiary:f.clearance.scope.seller.legalName, bankName:'Fictional Bank', bankBranch:'Fictional branch', bankAccountNumber:'TEST-FIRST-001'},
   document:{id, kind:'bank_verification', objectKey:'private/seller-documents/'+sellerId+'/'+id, originalName:'bank.png', mimeType:'image/png', sizeBytes:20}});
  const pending = await sellerBankState(db,sellerId);
  assert.equal((await readManagedLiveEligibility(db,sellerId,Date.now())).enabled, true);
  assert.equal((await getPublicOfferSet(db,f.productId))?.orderable,true);
  await checkHeld('pending-bank');
  await reviewSellerBankDetails(db, {sellerId, actorId:'reviewer', revision:pending.revision, reference:'FICTIONAL-INDEPENDENT-BENEFICIARY', reason:'Independently review the original maker identity and account.', ownershipBasis:'same_person', identityEvidenceConfirmed:true, releaseBankHold:true, commandId:'first-bank-verified', now:Date.now()});
  const live = await readManagedLiveEligibility(db,sellerId,Date.now());
  assert.equal(live.enabled, true, JSON.stringify(live.blockers));
  assert.equal(live.proof?.activationDecisionId, f.activation.id);
  assert.ok(live.proof?.beneficiaryVersionId);
  assert.equal(participation(), live.proof.beneficiaryReference);
  assert.equal(snapshot(), 'MAKER:' + sellerId);
  const ready = await getLiveManagedPayoutPreview(db, sellerId, Date.now());
  assert.equal(ready.receivingReference, live.proof.beneficiaryReference);
  assert.ok(ready.amountPaisa > 0);
  const expires = Date.now()+30000;
  sqlite.prepare('UPDATE seller_documents SET valid_until=? WHERE id=?').run(expires,id);
  const expired = await readManagedLiveEligibility(db,sellerId,expires+1);
  assert.equal(expired.enabled,true,JSON.stringify(expired.blockers));
  assert.ok(expired.proof);
  assert.equal(expired.proof.beneficiaryVersionId,null);
  await db.batch(await managedLiveEligibilityGuards(db,expired.proof,expires+1));
  assert.equal((await getLiveManagedPayoutPreview(db,sellerId,expires+1)).amountPaisa,0);
  // Before the expiry, a payout can use the newly verified account for the earlier sale.
  const current=await getLiveManagedPayoutPreview(db,sellerId,Date.now());
  assert.equal(current.amountPaisa,ready.amountPaisa);
  const prepared=await prepareLiveManagedPayout(db,f.ctx('verified-bank'),{
   sellerId, scheduledFor:Date.now(), expectedAmountPaisa:current.amountPaisa, expectedSnapshot:current.snapshotDigest,
   reason:'Review the earnings from the original order against the newly verified bank.'
  });
  const payment=sqlite.prepare('SELECT destination_reference AS destination, amount_paisa AS amount FROM managed_payouts WHERE id=?').get(prepared.id)!;
  assert.equal(payment.destination,live.proof.beneficiaryReference);
  assert.equal(payment.amount,ready.amountPaisa);
  assert.equal(snapshot(),'MAKER:'+sellerId);
  sqlite.prepare("UPDATE seller_documents SET valid_until=? WHERE seller_id=? AND kind='pan_certificate'").run(expires,sellerId);
  const identityExpired = await readManagedLiveEligibility(db,sellerId,expires+1);
  assert.equal(identityExpired.enabled,false);
  assert.ok(identityExpired.blockers.some(b=>b.id==='document:pan_certificate'));
 } finally { f.dispose(); }
});

void test('publishing the company account requires fresh maker consent, invoice approval and clearance before orders can start',async()=>{
 const f=await publishedLiveMakerFixture(true);
 try {
  const {db,sellerId}=f;
  const original=await getManagedLiveActivationReview(db,'reviewer',sellerId);
  assert.ok(original.scope.acceptedTerms);
  const key='managed_maker_company_account';
  const draft=await createBusinessSettingDraft(db,{key,value:original.scope.settings.company.value,actorId:'reviewer',
   reason:'Publish the current company selling account without changing the rate.',requestId:'publish-account-draft',now:Date.now()});
  const at=Date.now();
  await publishBusinessSettingDraft(db,{id:draft.id,actorId:'reviewer',expectedRevision:1,effectiveFrom:at,
   reason:'Record the account version used on future orders.',requestId:'publish-account-version',now:at});
  const review=await getManagedLiveActivationReview(db,'reviewer',sellerId);
  assert.equal(review.scope.currentOffer.retentionBps,original.scope.currentOffer.retentionBps);
  assert.equal(review.scope.acceptedTerms,null);
  assert.equal(review.blockers.find(b=>b.id==='current_terms')?.href,'/sell/application#selling-fee-terms');
  const readiness=await getSellerReadiness(db,sellerId,Date.now());
  assert.equal(readiness.checks.find(c=>c.id==='terms')?.ownerHref,'/sell/application#selling-fee-terms');
  assert.equal(readiness.checks.find(c=>c.id==='live:current_terms')?.ownerHref,'/sell/application#selling-fee-terms');
  assert.equal(readiness.checks.find(c=>c.id==='terms')?.staffHref,'/admin/sellers/'+sellerId+'#seller-live-trading');
  assert.ok(review.blockers.some(b=>b.id==='actual_invoice_scope'));
  assert.ok(review.blockers.some(b=>b.id==='external_clearance'));
  assert.equal((await getPublicOfferSet(db,f.productId))?.orderable,false);
  const clearance=await addReviewedLiveClearance(f,'without-bank-program');
  const waiting=await getManagedLiveActivationReview(db,'reviewer',sellerId);
  assert.deepEqual(waiting.blockers.map(b=>b.id),['current_terms']);
  assert.equal(waiting.readyForActivation,false);
  const accepted=await acceptLiveCurrentTerms(f,'maker-accepts-published-account');
  assert.notEqual(accepted.detailId,original.scope.acceptedTerms.detailId);
  const current=await getManagedLiveActivationReview(db,'reviewer',sellerId);
  assert.equal(current.readyForActivation,true,JSON.stringify(current.blockers));
  assert.equal(current.enabled,false);
  await activateManagedMakerLive(db,f.ctx('reviewed-activation',String(current.participationVersion)),{
   sellerId,clearanceId:clearance.clearanceId,readinessDigest:current.readinessDigest,
   reason:'Approve the independently cleared maker after acceptance of the published company account.'});
  assert.equal((await getPublicOfferSet(db,f.productId))?.orderable,true);
  assert.equal((await getSellerReadiness(db,sellerId,Date.now())).bankStatus,'missing');
 } finally { f.dispose(); }
});

void test('the original database reports the required site update and never asks a maker to fix order eligibility with bank details',async()=>{
 const f=await publishedLiveMakerFixture(true);
 try {
  const original=readFileSync(new URL('../drizzle/0145_managed_live_activation.sql',import.meta.url),'utf8');
  const old=original.split('--> statement-breakpoint').find(part=>part.includes('CREATE TRIGGER managed_live_clearance_original '));
  assert.ok(old);
  f.sqlite.exec('DROP TRIGGER managed_live_clearance_original;'+old);
  const ready=await readManagedLiveEligibility(f.db,f.sellerId,Date.now());
  assert.equal(ready.enabled,false);
  assert.ok(ready.blockers.some(b=>b.id==='order_storage' && b.detail.includes('0177')));
  assert.ok(ready.blockers.some(b=>b.id==='external_clearance'));
  assert.ok(!ready.blockers.some(b=>b.id==='beneficiary'));
  assert.equal((await getPublicOfferSet(f.db,f.productId))?.orderable,false);
 } finally { f.dispose(); }
});

for(const mode of ['at-submission','after-publication'] as const){
 void test('five options with stock checked '+mode+' reach delivery and held earnings without bank details',async()=>{
  const f=await deliveredLiveFinancialFixture(0,true,mode);
  try{
   const offers=await getPublicOfferSet(f.db,f.productId);
   assert.ok(offers?.orderable);
   assert.equal(offers.offers.length,5);
   assert.equal(offers.offers.find(item=>item.id==='cup')?.available,6,'only one of seven was sold');
   assert.equal(offers.offers.find(item=>item.id==='cup-black')?.orderable,mode==='at-submission');
   assert.equal(offers.offers.find(item=>item.id==='cup-black')?.available,mode==='at-submission'?4:0);
   assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM offer_stock_events WHERE kind='confirmed' AND offer_id LIKE 'cup%'").get()?.n,5);
   const readiness=await getSellerReadiness(f.db,f.sellerId);
   assert.equal(readiness.bankStatus,'missing');
   assert.equal(readiness.newOrders,true);
   const earnings=await getLiveManagedPayoutPreview(f.db,f.sellerId,Date.now());
   assert.ok(earnings.balancePaisa>0);
   assert.equal(earnings.amountPaisa,0);
   assert.equal(earnings.receivingReference,null);
  }finally{f.dispose();}
 });
}
