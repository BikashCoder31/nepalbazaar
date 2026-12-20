import test from 'node:test';
import assert from 'node:assert/strict';
import { readReviewList } from '../app/admin/products/review-list';
import { listHelpRequests } from '../app/admin/products/intakes/catalog-queue-data';
import { filterReviewQueue, readReviewQueueFilters, reviewTaskLabel } from '../lib/admin/review-queue-view';
import { readSellerDesk } from '../lib/admin/seller-desk';
import { getAdminWorkSummary } from '../lib/db/repositories/admin-workspace';
import { publishCategoryContract } from '../lib/products/category-contracts';
import {
  getProductIntakeReview, getProductWorkspace, saveProductWorkspace, submitProductIntake, triageProductIntake,
} from '../lib/products/intake-workspace';
import { listReviewTasks, listSellerReviewTasks } from '../lib/workflows/review-tasks';
import { productPublicationDraftFixture, publicationCategory } from './helpers/product-publication-fixture';

async function unconfiguredCategory() {
  const f = await productPublicationDraftFixture('', undefined, true);
  try {
    f.sqlite.exec(`INSERT INTO categories(id,slug,name_en,is_active,sort_order,created_at,updated_at)
      VALUES('unmapped','fictional-new','Fictional baskets',1,0,1,1)`);
    const draft = await saveProductWorkspace(f.db, {
      ...f.ctx, requestId:'basket-save', expectedRevision:String(f.attached.revision), now:f.now+3,
    }, {...f.input, categoryId:'unmapped'});
    return {...f, draft};
  } catch (error) { f.dispose(); throw error; }
}

void test('a registered seller can submit the same version after asking for help, and staff can resume it once rules are published', async () => {
  const f = await unconfiguredCategory();
  try {
    const workspace = () => getProductWorkspace(f.db,f.ctx.actorId,f.draft.id);
    const count = async (actor='reviewer') => (await getAdminWorkSummary(f.db,'super_admin',undefined,actor)).products;
    const list = (shop='registered') => readReviewList(f.db,'reviewer',1,false,shop);
    const helpQueue = async () => listHelpRequests(f.db,await listReviewTasks(f.db,'reviewer'));
    const ctx = {...f.ctx, expectedRevision:String(f.draft.revision), requestId:'basket-help', now:f.now+4};
    const input = {draftId:f.draft.id, versionId:f.draft.versionId, note:''};
    const help = await submitProductIntake(f.db,ctx,{...input,intent:'help'});
    assert.equal((await workspace()).categoryReviewPending,false);
    assert.deepEqual((await helpQueue()).map(row=>row.id),[help.caseId]);
    assert.equal((await list()).categoryReviews.length,0);
    assert.equal(await count(),0);
    const sent = await submitProductIntake(f.db,{...ctx,requestId:'basket-submit',now:f.now+5},{
      ...input,intent:'review',expectedCaseId:help.caseId,expectedCaseRevision:String(help.revision),confirmInitialStock:true,
    });
    assert.equal(sent.caseId,help.caseId);
    assert.equal(sent.revision,help.revision+1);
    assert.equal((await workspace()).categoryReviewPending,true);
    assert.equal((await getProductIntakeReview(f.db,'reviewer',sent.caseId)).categoryReviewPending,true);
    assert.equal(await count(),1);
    assert.equal((await helpQueue()).length,0);
    assert.equal(await count(f.ctx.actorId),0);
    assert.equal((await list('other')).categoryReviews.length,0);
    assert.equal((await readReviewList(f.db,'reviewer',1,true)).categoryReviews.length,0);
    await assert.rejects(readReviewList(f.db,f.ctx.actorId,1,false));
    const queue = await list();
    assert.equal(queue.rows.length,0);
    assert.equal(queue.categoryReviews.length,1);
    assert.equal(queue.categoryReviews[0].caseId,sent.caseId);
    assert.equal(queue.categoryReviews[0].title,'Fictional new cup');
    assert.equal(queue.categoryReviews[0].category,'Fictional baskets');
    assert.equal(queue.categoryReviews[0].setup,'needed');
    const task = (await listReviewTasks(f.db,'reviewer')).find(row => row.sourceId===sent.caseId);
    assert.ok(task);
    assert.match(reviewTaskLabel(task),/Category check/);
    const filter = (type:string) => filterReviewQueue([task],'reviewer',readReviewQueueFilters(new URLSearchParams({reviewType:type})),f.now+6);
    assert.equal(filter('product_intake_help').length,0);
    assert.equal(filter('product_intake_review').length,1);
    assert.match((await listSellerReviewTasks(f.db,f.ctx.actorId)).find(row=>row.sourceId===sent.caseId)!.title,/Category check/);
    const desk = (await readSellerDesk(f.db,'reviewer',f.now+6)).items.find(item => item.sourceId===sent.caseId);
    assert.equal(desk?.group,'products');
    assert.equal(desk?.href,'/admin/products/intakes/'+sent.caseId);
    const staff = {actorId:'reviewer', requestId:'basket-blocked', expectedRevision:String(sent.revision), now:f.now+7};
    const start = {caseId:sent.caseId,versionId:sent.versionId,outcome:'reviewing' as const,sellerMessage:'We are reviewing the details you sent.'};
    await assert.rejects(triageProductIntake(f.db,staff,start),/A Super Admin needs to check this category/);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM products').get()?.n,0);
    await publishCategoryContract(f.db,{...staff,expectedRevision:null,requestId:'basket-policy',now:f.now+8},{
      categoryId:'unmapped',contract:publicationCategory.contract,reason:'Approved the requirements for the fictional basket category.',
    });
    assert.equal((await list()).categoryReviews[0].setup,'ready');
    await saveProductWorkspace(f.db,{...ctx,requestId:'basket-private',now:f.now+9},
      {...f.input,categoryId:'unmapped',answers:{...f.input.answers,nameEn:'New private name'}});
    assert.equal((await list()).categoryReviews[0].title,'Fictional new cup');
    await triageProductIntake(f.db,{...staff,requestId:'basket-start',now:f.now+10},start);
    const after = await list();
    assert.equal(after.categoryReviews.length,0);
    assert.equal((await helpQueue()).length,0);
    assert.equal(after.rows[0].submission?.title,'Fictional new cup');
    assert.equal(after.rows[0].submission?.state,'in_review');
    assert.equal(await count(),1);
    assert.equal(f.sqlite.prepare('SELECT available FROM offer_stock WHERE offer_id=?').get('cup')?.available,9);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM product_publication_decisions').get()?.n,0);
  } finally { f.dispose(); }
});

void test('new required details still block review and staff can ask the seller without leaving an active category check', async () => {
  const f = await unconfiguredCategory();
  try {
    const sent = await submitProductIntake(f.db,{
      ...f.ctx,expectedRevision:String(f.draft.revision),requestId:'basket-submit',now:f.now+4,
    },{draftId:f.draft.id,versionId:f.draft.versionId,note:'',intent:'review'});
    const staff = {actorId:'reviewer',requestId:'basket-new-policy',expectedRevision:null,now:f.now+5};
    await publishCategoryContract(f.db,staff,{
      categoryId:'unmapped',reason:'Check what material each fictional basket is made of.',
      contract:{...publicationCategory.contract,publicationRules:[{field:'materials',reason:'List the materials in this basket.'}]},
    });
    const start = {caseId:sent.caseId,versionId:sent.versionId,outcome:'reviewing' as const,sellerMessage:'Review the rules for this basket.'};
    const action = {...staff,expectedRevision:String(sent.revision),requestId:'basket-hold',now:f.now+6};
    await assert.rejects(triageProductIntake(f.db,action,start),/material/i);
    await triageProductIntake(f.db,{...action,requestId:'basket-question',now:f.now+7},{
      ...start,outcome:'needs_information',sellerMessage:'What is this basket made of?',
    });
    assert.equal((await getAdminWorkSummary(f.db,'super_admin',undefined,'reviewer')).products,0);
    assert.equal((await readReviewList(f.db,'reviewer',1,false)).categoryReviews.length,0);
    const help = await listHelpRequests(f.db,await listReviewTasks(f.db,'reviewer'));
    assert.equal(help[0]?.waitingForSeller,true);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM products').get()?.n,0);
  } finally { f.dispose(); }
});

void test('complete details sent only for help never create a candidate until the owner requests review', async () => {
  const f = await productPublicationDraftFixture();
  try {
    const ctx = {...f.ctx,expectedRevision:String(f.attached.revision),requestId:'complete-help',now:f.now+3};
    const input = {draftId:f.attached.id,versionId:f.attached.versionId,note:''};
    const help = await submitProductIntake(f.db,ctx,{...input,intent:'help'});
    assert.equal(help.state,'details_needed');
    assert.equal((await getProductIntakeReview(f.db,'reviewer',help.caseId)).categoryReviewPending,false);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM products').get()?.n,0);
    assert.equal((await getAdminWorkSummary(f.db,'super_admin',undefined,'reviewer')).products,0);
    const sent = await submitProductIntake(f.db,{...ctx,requestId:'complete-review',now:f.now+4},{
      ...input,intent:'review',expectedCaseId:help.caseId,expectedCaseRevision:String(help.revision),
    });
    assert.equal(sent.state,'submitted');
    const result = await readReviewList(f.db,'reviewer',1,false);
    assert.equal(result.rows.length,1);
    assert.equal(result.categoryReviews.length,0);
    assert.equal(result.rows[0].submission?.caseId,help.caseId);
  } finally { f.dispose(); }
});
