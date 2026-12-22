import assert from 'node:assert/strict';
import test from 'node:test';
import {registerHooks} from 'node:module';
import {productPublicationDraftFixture, productPublicationFixture} from './helpers/product-publication-fixture';
import {readyRegisteredSeller} from './helpers/ready-registered-seller';
import {saveProductWorkspace,submitProductIntake} from '../lib/products/intake-workspace';
import {getProductPublicationReview,reviewProductPublication} from '../lib/products/publication';
import {getPublishedProductBySlug} from '../lib/db/repositories/products';
import {productStructuredData} from '../lib/seo/discovery';
import {reviewTaskHref} from '../lib/admin/review-task-links';
import {listReviewTasks} from '../lib/workflows/review-tasks';

declare global{var productReadPageDb:D1Database;}
registerHooks({resolve(specifier,context,next){
 if(specifier.endsWith('.css'))return{url:'data:text/javascript,export default {}',shortCircuit:true};
 if(specifier==='cloudflare:workers')return{url:'data:text/javascript,export const env={get DB(){return globalThis.productReadPageDb}}',shortCircuit:true};
 if(specifier==='@/app/auth')return{url:'data:text/javascript,export async function getAuthenticatedUser(){return{userId:"reviewer"}};export async function requireAuthenticatedUser(){return{userId:"reviewer"}};export function signInPath(path){return "/sign-in?returnTo="+encodeURIComponent(path)}',shortCircuit:true};
 if(specifier==='next/link')return{url:'data:text/javascript,export default function Link(){return null}',shortCircuit:true};
 if(specifier==='next/image')return{url:'data:text/javascript,export default function Image(){return null}',shortCircuit:true};
 if(specifier==='next/navigation')return{url:'data:text/javascript,export function redirect(path){throw new Error("Fixture redirect: "+path)};export function notFound(){throw new Error("Fixture record not found")};export function useRouter(){return{refresh(){}}};export function usePathname(){return "/admin/products/intakes"};export function useSearchParams(){return new URLSearchParams()}',shortCircuit:true};
 return next(specifier,context);
}});

void test('the actual assistance page must read private work after its last category and query awaits',async()=>{
 const f=await productPublicationFixture('',Date.now()-1000);try{let changed=false;const db=Object.create(f.db)as D1Database;
  db.prepare=(sql:string)=>{const statement=f.db.prepare(sql);if(sql.includes('FROM categories')&&sql.includes('is_active')){const all=statement.all.bind(statement);statement.all=(async()=>{const result=await all();if(!changed){changed=true;f.sqlite.prepare("UPDATE users SET status='disabled' WHERE id='reviewer'").run();}return result;})as D1PreparedStatement['all'];}return statement;};globalThis.productReadPageDb=db;
  const page=await import('../app/admin/products/intakes/[id]/page');
  await assert.rejects(page.default({params:Promise.resolve({id:f.sent.caseId}),searchParams:Promise.resolve({returnTo:'/admin/products/intakes'})}),/access|current|staff|permission|sign-in|reviewer/i);assert.equal(changed,true);
 }finally{f.dispose();}
});

void test('Catalog and the review queue open one-tick approval for each newly submitted product',async()=>{
 const page=await import('../app/admin/products/[id]/page');
 for(const compareAt of ['', '1000']){
  const f=await productPublicationFixture(compareAt,Date.now()-1000);
  try{
   globalThis.productReadPageDb=f.db;
   const candidate=f.sqlite.prepare('SELECT product_id AS id FROM product_publication_candidates WHERE case_id=?').get(f.sent.caseId);
   assert.equal(typeof candidate?.id,'string');
   const review=(await listReviewTasks(f.db,'reviewer',undefined,{sourceTypes:['product_intake_review']})).find(task=>task.sourceId===f.sent.caseId);
   assert.ok(review);
   const path='/admin/products/publications/'+f.sent.caseId;
   assert.equal(reviewTaskHref(review,'/admin'),path+'?returnTo=%2Fadmin');
   await assert.rejects(page.default({params:Promise.resolve({id:String(candidate?.id)}),searchParams:Promise.resolve({returnTo:'/admin/products'})}),
    error=>error instanceof Error&&error.message==='Fixture redirect: '+path+'?returnTo=%2Fadmin%2Fproducts');
  }finally{f.dispose();}
 }
});

void test('sharing a product uses its first published photo even when a video comes first', async () => {
  const f = await productPublicationDraftFixture('', Date.now() - 60_000, true, undefined, ['second-photo']);
  try {
    globalThis.productReadPageDb = f.db;
    await readyRegisteredSeller(f, true);
    f.sqlite.prepare(`INSERT INTO product_intake_media
      (id,draft_id,owner_id,request_id,object_key,mime_type,size_bytes,original_name,content_digest,state,created_at,completed_at)
      VALUES('clip',?,'registered-owner','fixture-video','private/clip.mp4','video/mp4',100,'clip.mp4','fixture-video','ready',1,1)`
    ).run(f.attached.id);
    const mediaIds = ['clip', 'photo', 'second-photo'];
    const saved = await saveProductWorkspace(f.db, {
      ...f.ctx, requestId: 'save-video-first', expectedRevision: String(f.attached.revision), now: f.now + 10,
    }, { ...f.input, mediaIds });
    const sent = await submitProductIntake(f.db, {
      ...f.ctx, requestId: 'submit-video-first', expectedRevision: String(saved.revision), now: f.now + 11,
    }, { draftId: saved.id, versionId: saved.versionId, intent: 'review', note: '' });
    const review = await getProductPublicationReview(f.db, 'reviewer', sent.caseId);
    await reviewProductPublication(f.db, {
      actorId: 'reviewer', requestId: 'publish-video-first', expectedRevision: String(review.revision), now: f.now + 12,
    }, {
      caseId: sent.caseId, versionId: review.candidate.versionId, expectedCaseRevision: String(review.caseRevision),
      action: 'approve_and_publish', reason: 'Reviewed this fictional cup, its photos and its video.',
      checks: { sameItem: true, accurateCover: true, eligibilityEvidence: [] },
    });
    const slug = String(f.sqlite.prepare('SELECT slug FROM products WHERE id=?').get(review.productId)!.slug);
    const product = await getPublishedProductBySlug(f.db, slug);
    assert.ok(product);
    assert.deepEqual(product.media.map(file => file.id), mediaIds);
    const page = await import('../app/products/[slug]/page');
    const metadata = await page.generateMetadata({ params: Promise.resolve({ slug }) });
    const photos = ['photo', 'second-photo'].map(id => 'https://hastabazaar.com/api/product-media/' + id);
    assert.deepEqual(metadata.openGraph?.images, [{ url: photos[0], alt: product.nameEn }]);
    assert.deepEqual(productStructuredData(product, { count: 0, average: null }).image, photos);
  } finally {
    f.dispose();
  }
});
