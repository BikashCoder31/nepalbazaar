import assert from 'node:assert/strict';
import test from 'node:test';
import { productPublicationDraftFixture, productPublicationFixture } from './helpers/product-publication-fixture';
import { listPrivateDrafts, movePrivateDraft } from '../lib/products/draft-shelf';
import { listSellerIntakeStarter } from '../lib/products/intake-starter';
import { getProductWorkspace, saveProductWorkspace, submitProductIntake } from '../lib/products/intake-workspace';
import { pricingSubjectAuthority } from '../lib/products/private-price-inputs';
import { getSellerOnboardingChecklist } from '../lib/sellers/onboarding-checklist';
import { getSellerReadiness } from '../lib/sellers/readiness';

void test('putting one draft aside preserves its contents and protects both versions from older tabs',async()=>{
  const f=await productPublicationDraftFixture();
  try {
    const {actorId}=f.ctx;
    const {id,revision}=f.attached;
    const seller='registered';
    const command=(requestId:string, rev=revision)=>({actorId,expectedRevision:String(rev),requestId,now:f.now+rev+9});
    const before=await getProductWorkspace(f.db,actorId,id);
    const second=await saveProductWorkspace(f.db,{...command('same-title-second'),expectedRevision:null},
      {...f.input,draftId:null,mediaIds:[],offers:{axes:[],offers:[]}});
    const list=async(older:boolean)=>(await listPrivateDrafts(f.db,actorId,seller,older)).map(row=>row.id);
    const start=async()=>(await listSellerIntakeStarter(f.db,actorId,seller)).unfinishedDrafts.map(row=>row.id);
    const readiness=await getSellerReadiness(f.db,seller,f.now+20);
    const checklist=async()=>JSON.stringify(await getSellerOnboardingChecklist(f.db,{
      ownerId:actorId,sellerId:seller,readiness,stage:readiness.stage,viewer:{kind:'seller'},
    }));
    assert.deepEqual(await list(false),[second.id,id]);
    assert.deepEqual(await list(true),[]);
    const aside=command('one-old-draft');
    await assert.rejects(movePrivateDraft(f.db,{...aside,actorId:'foreign'},seller,id,'put_aside'),/no longer private/);
    await assert.rejects(movePrivateDraft(f.db,aside,'maker',id,'put_aside'),/no longer private/);
    const hidden=await movePrivateDraft(f.db,aside,seller,id,'put_aside');
    assert.deepEqual(hidden,{id,revision:revision+1,older:true});
    assert.deepEqual(await movePrivateDraft(f.db,aside,seller,id,'put_aside'),hidden);
    assert.deepEqual(await list(true),[id]);
    assert.deepEqual(await list(false),[second.id]);
    assert.deepEqual(await start(),[second.id]);
    assert.ok((await checklist()).includes('draftId='+second.id));
    assert.ok(!(await checklist()).includes('draftId='+id));
    assert.deepEqual(await listPrivateDrafts(f.db,'foreign',seller,true),[]);
    const parked=await getProductWorkspace(f.db,actorId,id);
    assert.equal(parked.putAside,true);
    await assert.rejects(saveProductWorkspace(f.db,command('old-tab-save'),f.input),/put aside/);
    await assert.rejects(saveProductWorkspace(f.db,command('new-save-while-aside',hidden.revision),f.input),/put aside/);
    await assert.rejects(submitProductIntake(f.db,command('old-draft-send',hidden.revision),{
      draftId:id,versionId:parked.versionId!,intent:'help',note:'',replaceVersionId:null,expectedCaseId:null,expectedCaseRevision:null,
    }),/put aside/);
    await assert.rejects(pricingSubjectAuthority(f.db,actorId,{kind:'intake',id,offerId:'base'}));
    await assert.rejects(movePrivateDraft(f.db,command('wrong-revision'),seller,id,'restore'),/changed/);
    const restored=await movePrivateDraft(f.db,command('restore-old-draft',hidden.revision),seller,id,'restore');
    assert.equal(restored.revision,revision+2);
    assert.deepEqual(await list(true),[]);
    assert.deepEqual(await start(),[id,second.id]);
    assert.ok((await checklist()).includes('draftId='+id));
    const current=await getProductWorkspace(f.db,actorId,id);
    assert.equal(current.putAside,undefined);
    for (const key of ['answers','offers','mediaIds','uploads','privateReview','categoryId','formContext'] as const)
      assert.deepEqual(current[key],before[key],key);
    await assert.rejects(saveProductWorkspace(f.db,command('stale-save-after-restore'),f.input),/changed/);
    const saved=await saveProductWorkspace(f.db,command('after-restore-edit',restored.revision),f.input);
    assert.equal(saved.revision,revision+3);
    assert.equal(f.sqlite.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE subject_id=? AND action IN ('product.draft.put_aside','product.draft.restore')").get(id)?.n,2);
  } finally {f.dispose();}
});

void test('a draft already sent to staff stays out of the cleanup list',async()=>{
  const f=await productPublicationFixture();
  try {
    const {actorId}=f.ctx;
    assert.deepEqual(await listPrivateDrafts(f.db,actorId,'registered',false),[]);
    await assert.rejects(movePrivateDraft(f.db,{actorId,requestId:'protect-in-review',expectedRevision:String(f.attached.revision),
      now:f.now+15},'registered',f.attached.id,'put_aside'),/no longer private/);
    assert.equal((await getProductWorkspace(f.db,actorId,f.attached.id)).case?.caseId,f.sent.caseId);
  } finally {f.dispose();}
});
