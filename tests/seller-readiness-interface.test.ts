import assert from 'node:assert/strict';
import test from 'node:test';
import {registerHooks} from 'node:module';
import {createElement} from 'react';
import {renderToStaticMarkup,renderToReadableStream} from 'react-dom/server';
async function renderStaffPage(element:React.ReactNode){
 const stream=await renderToReadableStream(element);
 await stream.allReady;
 return (await new Response(stream).text()).replaceAll('<!-- -->','');
}
import {readyMaker} from './helpers/company-store-lifecycle-fixture';
import {companyStoreMakerFixture} from './helpers/company-store-maker-fixture';
import {listReviewTasks} from '../lib/workflows/review-tasks';
import {activateManagedMakerForSimulation} from '../lib/managed-commerce/activation';
import {getPublicMakerProfile} from '../lib/db/repositories/customers';
import {getPublicProfileWorkspace, requestStaffPublicProfileCorrection, respondPublicProfileCorrection, reviewPublicProfileCorrection} from '../lib/sellers/public-profile';
import {getSellerReadiness} from '../lib/sellers/readiness';
import {listProductsForReview} from '../lib/db/repositories/products';
void test('eligible Super Admin detail and directory share capability states and retain the return filter',async()=>{
 const f=await readyMaker();try{
  globalThis.readinessTestDb=f.db;globalThis.readinessStaff={id:'reviewer',role:'super_admin'};
  f.sqlite.prepare(`INSERT INTO product_intake_drafts(id,owner_id,seller_id,revision,answers_json,created_at,updated_at)
    VALUES('private-unsubmitted-draft','maker-user','maker',1,'{}',1,1)`).run();
  const detail=await import('../app/admin/sellers/[id]/page');
  const html=await renderStaffPage(await detail.default({params:Promise.resolve({id:'maker'}),searchParams:Promise.resolve({returnTo:'/admin/sellers?reviewView=waiting&reviewQ=Fictional'})}));
  assert.match(html,/Shared review queue/);assert.match(html,/Product submission/);assert.match(html,/reviewView=waiting/);assert.match(html,/approved for activation/);
  assert.match(html, /Seller onboarding checklist/);
  assert.match(html, /Next step:[^<]*Publish the first product/);
  assert.match(html, /href="\/admin\/products\/cup[^"]*"[^>]*>Open publication review/);
  assert.doesNotMatch(html, /private-unsubmitted-draft|Continue saved draft/);
  const directory=await import('../app/admin/sellers/page');
  const rows=await renderStaffPage(await directory.default({searchParams:Promise.resolve({workspace:'directory'})}));
  assert.match(rows,/Submission: <!-- -->available|Submission: available/);assert.match(rows,/New orders: <!-- -->held|New orders: held/);assert.match(rows,/returnTo=/);
  assert.match(rows, /Approved for activation/);
  assert.equal((await listProductsForReview(f.db,1,false,'maker')).length,1);assert.equal((await listProductsForReview(f.db,1,false,'absent-seller')).length,0);
  f.sqlite.prepare("UPDATE products SET status='draft' WHERE id='cup'").run();
  const waiting = await renderStaffPage(await detail.default({params:Promise.resolve({id:'maker'})}));
  assert.match(waiting, /Next step:[^<]*Seller sends the first product for review/);
  assert.match(waiting, /Who acts: <strong>Seller<\/strong>/);
  assert.doesNotMatch(waiting, /private-unsubmitted-draft|Continue saved draft|Open product review/);
 }finally{f.dispose();}
});
declare global{var readinessTestDb:D1Database;var readinessStaff:{id:string;role:'admin'|'super_admin'};var readinessElement:typeof createElement;}
declare global {var readinessSearch: string | undefined;}
globalThis.readinessElement=createElement;
registerHooks({resolve(specifier,context,next){
 if(specifier==='cloudflare:workers')return{url:'data:text/javascript,export const env={get DB(){return globalThis.readinessTestDb},HASTABAZAAR_RUNTIME_ENV:"local_staging",APP_ORIGIN:"http://localhost:3018"}',shortCircuit:true};
 if(specifier==='@/lib/auth/staff')return{url:'data:text/javascript,export async function requireStaffPage(){return globalThis.readinessStaff};export class StaffAuthorizationError extends Error{}',shortCircuit:true};
 if(specifier==='next/link'||specifier==='next/image')return{url:`data:text/javascript,export default function Element(props){return globalThis.readinessElement(${JSON.stringify(specifier==='next/link'?'a':'img')},props)}`,shortCircuit:true};
 if(specifier==='next/navigation')return{url:'data:text/javascript,export function useRouter(){return{refresh(){}}};export function usePathname(){return globalThis.readinessSearch ? "/admin/sellers" : "/admin/sellers/maker"};export function useSearchParams(){return new URLSearchParams(globalThis.readinessSearch)};export function redirect(url){throw new Error(url)};export function notFound(){throw new Error("not-found")}',shortCircuit:true};
 return next(specifier,context);
}});
void test('seller document tasks lead to the exact private review with a safe way back for eligible reviewers only', async () => {
  const f = await companyStoreMakerFixture();
  try {
    globalThis.readinessTestDb = f.db;
    globalThis.readinessStaff = {id: 'reviewer', role: 'super_admin'};
    globalThis.readinessSearch = 'reviewType=seller_document';
    const task = (await listReviewTasks(f.db, 'reviewer')).find(item => item.sourceType === 'seller_document');
    assert.ok(task);
    const sellerList = await import('../app/admin/sellers/page');
    const documentPage = await import('../app/admin/seller-documents/[id]/review/page');
    const html = await renderStaffPage(await sellerList.default({searchParams: Promise.resolve({reviewType: 'seller_document'})}));
    const ref = encodeURIComponent(task.sourceId);
    const link = html.match(/href="(\/admin\/seller-documents\/[^"]+)"/)?.[1];
    assert.ok(link);
    const url = new URL(link, 'https://example.test');
    assert.equal(url.pathname, '/admin/seller-documents/' + ref + '/review');
    const returnTo = url.searchParams.get('returnTo')!;
    assert.ok(returnTo.startsWith('/admin/sellers?reviewType=seller_document'));
    assert.ok(returnTo.endsWith('#review-task-' + encodeURIComponent(task.id)));
    assert.match(html, /View shop/);
    assert.doesNotMatch(html, /PRIVATE-GOVERNMENT-IDENTITY-QA-ONLY/);
    const args = {params: Promise.resolve({id: task.sourceId}), searchParams: Promise.resolve({returnTo})};
    const review = await renderStaffPage(await documentPage.default(args));
    assert.ok(review.includes('href="/api/admin/seller-documents/' + ref + '"'));
    assert.ok(review.includes('href="' + returnTo.replaceAll('&', '&amp;') + '"'));
    assert.match(review, /Next eligible task/);
    assert.match(review, /Taking orders/);
    assert.match(review, /Receiving payments/);
    globalThis.readinessStaff = {id: 'operations', role: 'admin'};
    await assert.rejects(documentPage.default(args), /staff-access-denied/);
  } finally {
    globalThis.readinessSearch = undefined;
    f.dispose();
  }
});
void test('owner and staff readiness use the same states and real resolution routes with honest unavailable rendering',async()=>{
 const f=await readyMaker();try{
  const {SellerReadinessSummary}=await import('../components/seller/readiness-summary');const readiness=await getSellerReadiness(f.db,'maker',f.now+3);
  const owner=renderToStaticMarkup(createElement(SellerReadinessSummary,{readiness})),staff=renderToStaticMarkup(createElement(SellerReadinessSummary,{readiness,audience:'staff'}));
  for(const html of [owner,staff]){assert.match(html,/approved for activation/);assert.doesNotMatch(html,/PRIVATE-GOVERNMENT-IDENTITY-QA-ONLY/);}
  assert.match(staff,/Product submission/);assert.match(staff,/Live order acceptance/);assert.match(staff,/Not currently available/);
  assert.match(owner,/Send products for review/);assert.match(owner,/Take orders/);assert.match(owner,/Not yet/);
  assert.match(owner,/See all remaining checks/);assert.match(owner,/Your shop can’t take new orders yet/);
  assert.match(owner,/href="\/seller\/finance"/);assert.match(staff,/href="\/admin\/sellers\/maker#seller-bank"/);
  const unavailable=renderToStaticMarkup(createElement(SellerReadinessSummary,{readiness:null}));assert.match(unavailable,/Readiness unavailable/);assert.doesNotMatch(unavailable,/0 pending|All ready/);
 }finally{f.dispose();}
});
void test('Seller Operations can open a managed seller operational workspace without government or bank evidence',async()=>{
 const f=await readyMaker();try{
  f.sqlite.exec(`INSERT INTO users(id,email,display_name,status,created_at,updated_at) VALUES('seller-ops','seller-ops@local.hastabazaar.test','Fictional Seller Operations','active',1,1);
   INSERT INTO user_roles(user_id,role,assigned_at) VALUES('seller-ops','admin',1);
   INSERT INTO staff_permission_profiles(user_id,permissions_json,version,updated_by,updated_at) VALUES('seller-ops','["seller.application.review"]',0,'reviewer',1);`);
  globalThis.readinessTestDb=f.db;globalThis.readinessStaff={id:'seller-ops',role:'admin'};
  const page=await import('../app/admin/sellers/[id]/page');
  const html=await renderStaffPage(await page.default({params:Promise.resolve({id:'maker'})}));
  assert.match(html,/Operational summary/);assert.match(html,/Seller readiness/);assert.match(html,/Public profile review/);
  assert.doesNotMatch(html,/PRIVATE-GOVERNMENT-IDENTITY-QA-ONLY|Submitted bank details|Record profile decision|Verify document/);
 }finally{f.dispose();}
});
void test('an older profile correction opens at the right shop and reaches the storefront only after a scoped decision', async () => {
  const f = await readyMaker();
  try {
    await activateManagedMakerForSimulation(f.db, f.activation);
    const before = await getPublicMakerProfile(f.db, f.sellerId);
    assert.ok(before);
    const id = await requestStaffPublicProfileCorrection(f.db, {
      actorId: 'reviewer', sellerId: f.sellerId, fields: ['publicCity'], baseVersion: 0,
      requestId: 'city-correction-requested', now: f.now + 10, nextUpdateAt: f.now + 60_000,
      reason: 'Please confirm the correct public city for this shop.',
    });
    await respondPublicProfileCorrection(f.db, {
      actorId: f.actorId, sellerId: f.sellerId, correctionId: id, expectedVersion: 0,
      baseVersion: 0, desired: {publicCity: 'Patan'}, reason: 'My shop is now in Patan.',
      requestId: 'city-correction-response', now: f.now + 20,
    });
    assert.equal((await getPublicMakerProfile(f.db, f.sellerId))?.publicCity, before.publicCity);
    const addLaterRequest = f.sqlite.prepare(`
      INSERT INTO seller_public_profile_corrections
        (id,seller_id,owner_id,category,fields_json,scope_hash,original_base_version,original_json,base_version,
          requested_by,requested_at,reason,status,operation_request_id)
        SELECT ?,seller_id,owner_id,category,fields_json,scope_hash,original_base_version,original_json,base_version,
          requested_by,?,reason,'withdrawn',? FROM seller_public_profile_corrections WHERE id=?`);
    for (let n = 0; n < 100; n++)
      addLaterRequest.run('later-' + n, f.now + 30 + n, 'operation-' + n, id);
    const usual = await getPublicProfileWorkspace(f.db, f.sellerId, 'reviewer', 'staff', f.now + 140);
    assert.ok(!usual.corrections.some(row => row.id === id));
    const selected = await getPublicProfileWorkspace(f.db, f.sellerId, 'reviewer', 'staff', f.now + 140, id);
    assert.equal(selected.corrections.length, 101);
    assert.equal(selected.corrections.find(row => row.id === id)?.desired?.publicCity, 'Patan');
    globalThis.readinessTestDb = f.db;
    globalThis.readinessStaff = {id: 'reviewer', role: 'super_admin'};
    const correction = await import('../app/admin/seller-profile-corrections/[id]/page');
    const returnTo = '/admin/sellers?reviewType=public_profile_correction';
    await assert.rejects(correction.default({params: Promise.resolve({id}), searchParams: Promise.resolve({returnTo})}), (error: Error) => {
      const url = new URL(error.message, 'https://example.test');
      assert.equal(url.pathname, '/admin/sellers/maker');
      assert.equal(url.searchParams.get('correction'), id);
      assert.equal(url.searchParams.get('returnTo'), returnTo);
      assert.equal(url.hash, '#shop-correction-' + id);
      return true;
    });
    const shop = await import('../app/admin/sellers/[id]/page');
    const html = await renderStaffPage(await shop.default({params: Promise.resolve({id: f.sellerId}),
      searchParams: Promise.resolve({returnTo, correction: id})}));
    assert.ok(html.includes('id="shop-correction-' + id + '"'));
    assert.match(html, /With the requested changes/);
    assert.match(html, /Patan/);
    const decision = {actorId: 'reviewer', correctionId: id, expectedVersion: 1, action: 'apply' as const,
      reason: 'Approved the confirmed shop city only.', requestId: 'city-correction-applied', now: f.now + 150};
    await assert.rejects(reviewPublicProfileCorrection(f.db, {...decision, scopeConfirmed: false}), /confirm/);
    await reviewPublicProfileCorrection(f.db, {...decision, scopeConfirmed: true});
    const owner = await getPublicProfileWorkspace(f.db, f.sellerId, f.actorId, 'owner', f.now + 160, id);
    assert.equal(owner.corrections.length, 100);
    assert.equal(owner.state.current.publicCity, 'Patan');
    assert.equal((await getPublicMakerProfile(f.db, f.sellerId))?.publicCity, 'Patan');
  } finally { f.dispose(); }
});
