import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { getProductWorkspace, saveProductWorkspace, submitProductIntake } from '../lib/products/intake-workspace';
import { getProductPublicationReview, reviewProductPublication, submitProductPriceRevision } from '../lib/products/publication';
import { readAdminPackedWeight, correctAdminPackedWeight } from '../lib/products/admin-packed-weight';
import { getPublicOfferSet } from '../lib/products/public-offers';
import { packedWeightIssue, retainOfferMatrix } from '../lib/products/offer-contracts';
import { productPublicationDraftFixture, publicationSnapshot } from './helpers/product-publication-fixture';
import { readyRegisteredSeller } from './helpers/ready-registered-seller';

function sizes() {
  const matrix = publicationSnapshot().offers;
  const values = [{id:'small',label:'Small'},{id:'large',label:'Large'}];
  matrix.axes = [{id:'size',label:'Size',values}];
  matrix.offers = values.map(({id}) => ({...matrix.offers[0], id, sku:id, selection:{size:id},
    stockFamilyKey:id, browseOnly:false, packedWeightGrams:id === 'small' ? 500 : 1501}));
  return matrix;
}

void test('whole grams per pack are optional on drafts, with courier limits checked on included choices', () => {
  const matrix = sizes();
  for (const packedWeightGrams of ['500', 49, 30001, 750.5, false, {}, [500]]) {
    assert.throws(() => retainOfferMatrix({...matrix,offers:[{...matrix.offers[0],packedWeightGrams}]}), /weight/i);
  }
  assert.equal(packedWeightIssue(matrix,undefined,1501),null);
  assert.match(packedWeightIssue(matrix,500,1500)!, /Large.*packed weight/i);
  matrix.offers[1].included = false;
  assert.equal(packedWeightIssue(matrix,undefined,1500),null);
  matrix.offers[0].packedWeightGrams = null;
  assert.match(packedWeightIssue(matrix,null,1500)!, /Small.*packed weight/i);
  assert.equal(packedWeightIssue(matrix,750,1500),null);
});

void test('reviewed choice grams survive correction, stale autosave, a shared update and a retained price publication', async t => {
  const f = await productPublicationDraftFixture('',Date.now()-60_000,true);
  t.after(() => f.dispose());
  assert.ok(f.sqlite.prepare('PRAGMA database_list').all().every(row => row.file === ''));
  f.sqlite.exec(readFileSync(new URL('../drizzle/0168_packed_parcel_weight.sql',import.meta.url),'utf8'));
  await readyRegisteredSeller(f,true);
  const input = {...f.input,offers:sizes()};
  const draft = await saveProductWorkspace(f.db,{...f.ctx,requestId:'weigh-two-sizes',
    expectedRevision:String(f.attached.revision),now:f.now+3},input);
  const send = (limit:number) => submitProductIntake(f.db,{...f.ctx,requestId:'send-two-sizes',
    expectedRevision:String(draft.revision),now:f.now+4},{
    draftId:draft.id,versionId:draft.versionId,intent:'review',note:'',confirmInitialStock:true,
  },()=>limit);
  await assert.rejects(send(1500),/Large.*packed weight/i);
  const sent = await send(1501);
  const view = await getProductPublicationReview(f.db,'reviewer',sent.caseId);
  assert.deepEqual(view.candidate.snapshot.offers.offers.map(row=>row.packedWeightGrams),[500,1501]);
  const checks = {sameItem:true,accurateCover:true,eligibilityEvidence:[]};
  const context = {actorId:'reviewer',requestId:'approve-two-sizes',expectedRevision:String(view.revision),now:f.now+6};
  const decision = {caseId:sent.caseId,versionId:view.candidate.versionId,expectedCaseRevision:String(view.caseRevision),
    action:'approve_only' as const,reason:'Checked both sizes and the packaging.',checks};
  await assert.rejects(reviewProductPublication(f.db,context,decision,()=>1500),/Large.*packed weight/i);
  const approved = await reviewProductPublication(f.db,context,decision,()=>1501);
  assert.equal(await getPublicOfferSet(f.db,view.productId),null);
  const published = await reviewProductPublication(f.db,{...context,requestId:'publish-two-sizes',expectedRevision:String(approved.revision),now:f.now+7},
    {...decision,action:'publish_approved',expectedCaseRevision:String(approved.caseRevision),checks:null},()=>1501);
  const visible = async () => Object.fromEntries((await getPublicOfferSet(f.db,view.productId))!.offers.map(row=>[row.id,row.packedWeightGrams]));
  assert.deepEqual(await visible(),{small:500,large:1501});
  const original = () => f.sqlite.prepare('SELECT snapshot_json FROM product_intake_workspace_versions WHERE id=?').get(draft.versionId);
  const frozen = original();
  const weight = await readAdminPackedWeight(f.db,'reviewer',view.productId);
  const large = weight?.choices?.find(choice=>choice.offerId==='large');
  assert.ok(weight && large && large.grams===1501 && !large.usesShared);
  const change = {offerId:large.offerId,versionId:large.versionId,grams:1400,expectedGrams:large.grams,
    expectedUpdatedAt:weight.updatedAt,reason:'Weighed the large cup with a lighter box.',requestId:'weigh-large-again'};
  const correct = (data:Record<string,unknown>) => correctAdminPackedWeight(f.db,'reviewer',view.productId,data,{});
  await assert.rejects(correct({...change,versionId:'expired'}),{status:409});
  await assert.rejects(correct({...change,offerId:'unknown'}),{status:409});
  await assert.rejects(correct({...change,offerId:undefined}),{status:400});
  const corrected = await correct(change);
  assert.deepEqual(await correct(change),corrected);
  await assert.rejects(correct({...change,offerId:'small'}),{status:409});
  assert.deepEqual(await visible(),{small:500,large:1400});
  const audit = f.sqlite.prepare("SELECT previous_json,next_json FROM audit_logs WHERE request_id='weigh-large-again'").get();
  assert.equal(JSON.parse(String(audit?.previous_json)).packedWeightGrams,1501);
  assert.equal(JSON.parse(String(audit?.next_json)).offerId,'large');
  assert.equal(JSON.parse(String(audit?.next_json)).packedWeightGrams,1400);
  const shared = await correct({expectedUpdatedAt:corrected.updatedAt,expectedGrams:null,grams:850,
    reason:'Checked the shared box for the next options.',requestId:'weigh-shared'});
  assert.deepEqual(await visible(),{small:500,large:1400});
  const stale = await saveProductWorkspace(f.db,{...f.ctx,requestId:'old-editor',expectedRevision:String(draft.revision),now:shared.updatedAt+1},input);
  const workspace = await getProductWorkspace(f.db,f.ctx.actorId,stale.id);
  assert.equal(workspace.packedWeightGrams,850);
  assert.deepEqual(workspace.offers.offers.map(row=>row.packedWeightGrams),[500,1400]);
  assert.equal(workspace.publication?.current?.packedWeightGrams,850);
  assert.deepEqual(workspace.publication?.current?.offers.map(row=>row.packedWeightGrams),[500,1400]);
  assert.deepEqual(workspace.submitted?.snapshot.offers.offers.map(row=>row.packedWeightGrams),[500,1501]);
  const price = await submitProductPriceRevision(f.db,{...f.ctx,requestId:'weighed-price-only',
    expectedRevision:String(published.revision),now:shared.updatedAt+2},{
      draftId:draft.id,baseVersionId:published.versionId,expectedDraftRevision:String(stale.revision),expectedCaseId:sent.caseId,
      expectedCaseRevision:String(published.caseRevision),replaceVersionId:draft.versionId,offerId:'small',price:'900',
      note:'Only the smaller size has a price change.',
    });
  const review = await getProductPublicationReview(f.db,'reviewer',price.caseId);
  assert.deepEqual(review.candidate.snapshot.offers.offers.map(row=>row.packedWeightGrams),[500,1400]);
  await reviewProductPublication(f.db,{...context,requestId:'accept-price-only',expectedRevision:String(review.revision),now:shared.updatedAt+3},
    {...decision,action:'approve_and_publish',caseId:price.caseId,versionId:review.candidate.versionId,expectedCaseRevision:String(review.caseRevision)},()=>1500);
  assert.deepEqual(await visible(),{small:500,large:1400});
  assert.deepEqual(original(),frozen);
  const legacy = structuredClone(f.input);
  legacy.offers = sizes();
  for (const row of legacy.offers.offers) delete row.packedWeightGrams;
  const saved = await saveProductWorkspace(f.db,{...f.ctx,requestId:'legacy-save',expectedRevision:String(stale.revision),now:shared.updatedAt+4},legacy);
  const retained = await getProductWorkspace(f.db,f.ctx.actorId,saved.id);
  assert.deepEqual(retained.offers.offers.map(row=>row.packedWeightGrams),[500,1400]);
  const reset = structuredClone(legacy);
  reset.offers.offers[1].packedWeightGrams = null;
  const switched = await saveProductWorkspace(f.db,{...f.ctx,requestId:'switch-to-shared',expectedRevision:String(saved.revision),now:shared.updatedAt+5},reset);
  const edited = await getProductWorkspace(f.db,f.ctx.actorId,switched.id);
  assert.deepEqual(edited.offers.offers.map(row=>row.packedWeightGrams),[500,null]);
  assert.equal(edited.packedWeightGrams,850);
  assert.deepEqual(await visible(),{small:500,large:1400},'A private weight edit is never a publication.');
});
