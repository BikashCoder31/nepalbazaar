import assert from 'node:assert/strict';
import test from 'node:test';
import { readSellerDesk, readSellerDeskContext, sellerDeskTaskKey } from '../lib/admin/seller-desk';
import { readTodaySources } from '../components/admin/overview-today-data';
import { listReviewTasks } from '../lib/workflows/review-tasks';
import { getProductPublicationReview, reviewProductPublication } from '../lib/products/publication';
import { saveProductWorkspace, submitProductIntake } from '../lib/products/intake-workspace';
import { productPublicationFixture } from './helpers/product-publication-fixture';
import { companyStoreMakerFixture } from './helpers/company-store-maker-fixture';
import { readAdminJobs, readAdminSidebarCounts } from '../components/admin/admin-review-data';
import { getAdminWorkSummary } from '../lib/db/repositories/admin-workspace';
import {
  getAdminDashboardStats, getSellerRegistryCounts, listSellerApplicationsForReview,
  listSellerRegistry, reviewSellerApplication,
} from '../lib/db/repositories/seller-applications';

void test('approval for activation leaves an opening job until the shop can sell', async () => {
  const f = await companyStoreMakerFixture();
  try {
    const staff = { id: 'reviewer', role: 'super_admin' } as const;
    const check = async (expected: number) => {
      const desk = await readSellerDesk(f.db, staff.id, f.now + 10);
      const applications = desk.items.filter(row => row.group === 'applications');
      assert.equal(applications.length, expected);
      const {today} = await readAdminJobs(f.db,staff,'/admin',{});
      const counts = await readAdminSidebarCounts(f.db,staff);
      const open = today.rows.filter(job=>job.state!=='done');
      assert.equal(counts.today?.value,open.length);
      assert.equal(counts.sellers?.value,open.filter(job=>job.section==='Sellers').length);
      assert.equal(open.filter(job=>job.type==='Applications'||job.type==='Open shop').length,expected);
      assert.equal((await getAdminWorkSummary(f.db, staff.role, undefined, staff.id)).sellers, expected);
      const stats = await getAdminDashboardStats(f.db);
      assert.equal(stats.submittedSellers + stats.sellersUnderReview, expected);
      const filters = { status: 'awaiting_review' };
      assert.equal((await getSellerRegistryCounts(f.db, filters)).total, expected);
      assert.deepEqual((await listSellerRegistry(f.db, 1, 20, filters)).map(row => row.id),
        applications.map(row => row.sellerId));
    };
    await check(1);
    assert.equal((await getAdminWorkSummary(f.db, 'admin', [], 'limited')).sellers, 0);
    assert.equal((await getAdminWorkSummary(f.db, 'admin', ['seller.application.review'], f.actorId)).sellers, 0);
    assert.equal((await getAdminWorkSummary(f.db, 'admin', ['seller.application.review'], 'other')).sellers, 1);
    const review = { sellerId: f.sellerId, actorId: staff.id, reason: 'Checked the fictional maker application.' };
    await reviewSellerApplication(f.db, { ...review, action: 'start_review', requestId: 'desk-start', now: f.now + 1 });
    await check(1);
    await reviewSellerApplication(f.db, { ...review, action: 'approve_for_activation', requestId: 'desk-approved', now: f.now + 2 });
    await check(1);
    const today = await readTodaySources({db:f.db,actor:staff,now:f.now+3,returnTo:'/admin',
      tasks:await listReviewTasks(f.db,staff.id),financeDecisions:[]});
    assert.ok(today.rows.some(row=>row.title.startsWith('Open ') && row.context));
    const counts = await getSellerRegistryCounts(f.db);
    assert.equal(counts.approved, 1);
    assert.equal(counts.underReview, 0);
    const approved = await listSellerRegistry(f.db, 1, 20, { status: 'approved' });
    assert.equal(approved[0].applicationStage, 'approved_for_activation');
    assert.equal(approved[0].status, 'under_review');
    assert.equal((await listSellerApplicationsForReview(f.db))[0].applicationStage, 'approved_for_activation');
  } finally { f.sqlite.close(); }
});

void test('queue uses the submitted candidate, orders scheduled payouts by their run, and tracks two separate decisions on a corrected item', async () => {
  const f = await productPublicationFixture();
  try {
    const now = f.now + 100;
    const payout = f.sqlite.prepare(`INSERT INTO payouts(id,seller_id,payout_number,status,amount_paisa,destination_reference,
      prepared_by,scheduled_for,created_at,updated_at) VALUES(?,'registered',?,'prepared',1000,'FIXTURE','delegate',?,?,?)`);
    payout.run('later','LATER',now+1,f.now-30,f.now-30);
    payout.run('earlier','EARLIER',f.now-1,f.now-10,f.now-10);
    const first = await readSellerDesk(f.db,'reviewer',now);
    const id = 'product_intake_review:' + f.sent.caseId;
    const relevant = first.items.filter(row => row.id === id || ['earlier','later'].includes(row.sourceId));
    assert.deepEqual(relevant.map(row => row.id),['payout_candidate:earlier',id,'payout_candidate:later']);
    assert.equal(relevant[1].title,'Fictional new cup');
    const task = (await listReviewTasks(f.db,'reviewer',undefined,{sourceTypes:['product_intake_review']}))[0];
    assert.equal(sellerDeskTaskKey(task),id);
    const today = await readTodaySources({ db:f.db,actor:{id:'reviewer',role:'super_admin'},now,
      returnTo:'/admin?todayView=mine',tasks:[task],financeDecisions:[] });
    const link = new URL(today.rows.find(row => row.id === task.id)!.href,'https://example.test');
    assert.equal(link.pathname,'/admin/sellers/desk');
    assert.equal(link.searchParams.get('item'),id);
    assert.equal(link.searchParams.get('returnTo'),'/admin?todayView=mine');
    const work = await getProductPublicationReview(f.db,'reviewer',f.sent.caseId);
    const decision = {caseId:f.sent.caseId,versionId:work.candidate.versionId,expectedCaseRevision:String(f.sent.revision),
      action:'request_changes' as const, reason:'Please describe the actual item in the cover photo.',checks:null};
    const outcome = await reviewProductPublication(f.db,{actorId:'reviewer',requestId:'desk-fix',now:now+1,expectedRevision:String(work.revision)},decision);
    const waiting = await readSellerDesk(f.db,'reviewer',now+1);
    assert.ok(!waiting.items.some(row => row.id === id));
    assert.equal(waiting.doneToday,first.doneToday+1);
    const changed = await saveProductWorkspace(f.db,{...f.ctx,requestId:'desk-correction',now:now+2,expectedRevision:String(f.attached.revision)},
      {...f.input,answers:{...f.input.answers,descriptionEn:'A corrected photo and description of this ceramic cup.'}});
    const replacement = await submitProductIntake(f.db,{...f.ctx,requestId:'desk-resend',now:now+3,expectedRevision:String(changed.revision)},
      {draftId:changed.id,versionId:changed.versionId,intent:'review',note:'',replaceVersionId:f.sent.versionId,expectedCaseRevision:String(outcome.caseRevision)});
    const corrected = await readSellerDesk(f.db,'reviewer',now+3);
    assert.equal(corrected.items.find(row => row.id === id)?.kind,'Sent back after fix');
    const review = await getProductPublicationReview(f.db,'reviewer',f.sent.caseId);
    await reviewProductPublication(f.db,{actorId:'reviewer',requestId:'desk-publish',now:now+4,expectedRevision:String(review.revision)},
      {...decision,versionId:review.candidate.versionId,expectedCaseRevision:String(replacement.revision),action:'approve_and_publish',
        checks:{sameItem:true,accurateCover:true,eligibilityEvidence:[]}});
    const done = await readSellerDesk(f.db,'reviewer',now+4);
    assert.equal(done.doneToday,first.doneToday+2);
    assert.ok(!done.items.some(row => row.id === id));
  } finally { f.dispose(); }
});

void test('only a Super Admin can open the desk and inspect their own seller checklist facts', async () => {
  const f = await companyStoreMakerFixture();
  try {
    const desk = await readSellerDesk(f.db,'reviewer',f.now);
    const application = desk.items.find(row => row.id === 'seller_application:maker');
    assert.ok(application);
    assert.equal(application.group,'applications');
    assert.equal(application.dueAt,null);
    const context = await readSellerDeskContext(f.db,'reviewer',application,f.now);
    assert.equal(context.district,'Kathmandu');
    assert.equal(context.canSell,false);
    await assert.rejects(readSellerDesk(f.db,'maker-user',f.now),/staff permission/);
    await assert.rejects(readSellerDeskContext(f.db,'maker-user',application,f.now),/staff permission/);
    f.sqlite.prepare("INSERT INTO user_roles(user_id,role,assigned_at) VALUES('maker-user','super_admin',1)").run();
    const own = (await readSellerDesk(f.db,'maker-user',f.now)).items.find(row => row.id === application.id);
    assert.ok(own);
    assert.equal((await readSellerDeskContext(f.db,'maker-user',own,f.now)).district,'Kathmandu');
  } finally { f.sqlite.close(); }
});

void test('registered seller re-uploads, product assistance and original payout requests appear once and disappear after staff decisions', async () => {
  const { completeVersionFixture } = await import('./helpers/complete-version-fixture');
  const { submitUnverifiedDocumentCorrection, reviewSellerDocument } = await import('../lib/sellers/document-review');
  const f = await completeVersionFixture();
  try {
    f.sqlite.prepare("DELETE FROM seller_restrictions WHERE seller_id='registered'").run();
    f.sqlite.prepare(`INSERT INTO seller_documents(id,seller_id,kind,object_key,original_name,mime_type,size_bytes,status,uploaded_at)
      VALUES('former','registered','business_registration','private/seller-documents/registered/former','old.pdf','application/pdf',60,'rejected',?)`).run(f.now);
    await submitUnverifiedDocumentCorrection(f.db,{actorId:'registered-owner',sellerId:'registered',documentId:'former',now:f.now+1,
      document:{id:'replacement',kind:'business_registration',objectKey:'private/seller-documents/registered/replacement',
        originalName:'corrected.pdf',mimeType:'application/pdf',sizeBytes:70}});
    const ctx = {actorId:'registered-owner',requestId:'start-help',expectedRevision:null,now:f.now+2};
    const draft = await saveProductWorkspace(f.db,ctx,{sellerId:'registered',draftId:null,mediaIds:[],categoryId:null,
      answers:{nameEn:'Help with this cup'},privateReview:{},offers:{axes:[],offers:[]},formContext:null});
    const help = await submitProductIntake(f.db,{...ctx,requestId:'submit-help',expectedRevision:String(draft.revision),now:f.now+3},
      {draftId:draft.id,versionId:draft.versionId,intent:'help',note:'I need help adding photos.'});
    // The original request's matching author is required for a protected Finance read.
    f.sqlite.prepare(`INSERT INTO audit_logs(id,actor_id,action,subject_type,subject_id,request_id,created_at)
      VALUES('retained-request','registered-owner','payout.seller.requested','payout_request','legacy-payout','legacy-payout',1)`).run();
    const desk = await readSellerDesk(f.db,'reviewer',f.now+4);
    assert.equal(desk.items.filter(row => row.sourceId==='replacement').length,1);
    assert.equal(desk.items.find(row => row.sourceId==='replacement')?.kind,'Re-uploaded document');
    assert.equal(desk.items.find(row => row.sourceId===help.caseId)?.group,'questions');
    assert.ok(desk.items.some(row => row.id==='payout_request:legacy-payout'));
    await reviewSellerDocument(f.db,{actorId:'reviewer',sellerId:'registered',documentId:'replacement',decision:'request_correction',
      reason:'The official registration number must be legible.',now:f.now+5});
    const after = await readSellerDesk(f.db,'reviewer',f.now+6);
    assert.ok(!after.items.some(row => row.sourceId==='replacement'));
    assert.equal(after.doneToday,desk.doneToday+1);
  } finally { f.dispose(); }
});

void test('only an active Super Admin can see their own prepared payment in the seller desk', async () => {
  const f=await productPublicationFixture();
  try {
    const owner='registered-owner';
    f.sqlite.prepare(`INSERT INTO payouts(id,seller_id,payout_number,status,amount_paisa,destination_reference,
      prepared_by,scheduled_for,created_at,updated_at) VALUES('personal','registered','OWN','prepared',1000,'FIXTURE','delegate',?,?,?)`)
      .run(f.now,f.now,f.now);
    const role=f.sqlite.prepare("INSERT INTO user_roles(user_id,role,assigned_at) VALUES(?,?,1)");
    role.run(owner,'super_admin');
    const read=()=>readSellerDesk(f.db,owner,f.now+100);
    assert.equal((await read()).items.filter(row=>row.id==='payout_candidate:personal').length,1);
    f.sqlite.prepare("UPDATE users SET status='disabled' WHERE id=?").run(owner);
    await assert.rejects(read);
    f.sqlite.prepare("UPDATE users SET status='active' WHERE id=?").run(owner);
    f.sqlite.prepare("UPDATE user_roles SET role='admin' WHERE user_id=? AND role='super_admin'").run(owner);
    await assert.rejects(read);
  } finally {f.dispose();}
});
