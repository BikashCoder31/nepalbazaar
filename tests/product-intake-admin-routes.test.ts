import assert from 'node:assert/strict';
import test from 'node:test';
import {registerHooks} from 'node:module';
import {completeVersionFixture} from './helpers/complete-version-fixture';
import {saveProductWorkspace,submitProductIntake,getProductWorkspace} from '../lib/products/intake-workspace';
import {listNotifications} from '../lib/db/repositories/operations';
import {getNotificationPanel} from '../lib/operations/notification-panel';
declare global{var intakeAdminHttpDb:D1Database;var intakeAdminHttpActor:string|null;var intakeAdminSupportOnly:boolean;}
registerHooks({resolve(specifier,context,next){const source=specifier==='cloudflare:workers'?'export const env={get DB(){return globalThis.intakeAdminHttpDb}}':specifier==='@/lib/auth/staff'?"export class StaffAuthorizationError extends Error{constructor(message,status){super(message);this.status=status}};export async function requireStaffApi(permission){if(!globalThis.intakeAdminHttpActor)throw new StaffAuthorizationError('Sign in',401);if(globalThis.intakeAdminSupportOnly&&permission!=='support.manage')throw new StaffAuthorizationError('Permission unavailable',403);return {id:globalThis.intakeAdminHttpActor}}":null;return source?{url:'data:text/javascript,'+encodeURIComponent(source),shortCircuit:true}:next(specifier,context);}});
void test('staff HTTP enforces current independent authority, masks private review evidence for support and suppresses stale shared notices',async()=>{
 const f=await completeVersionFixture();globalThis.intakeAdminHttpDb=f.db;globalThis.intakeAdminSupportOnly=false;try{
  const route=await import('../app/api/admin/product-intakes/route'),owner={actorId:'registered-owner',requestId:'http-staff-source',expectedRevision:null,now:f.now},saved=await saveProductWorkspace(f.db,owner,{draftId:null,sellerId:'registered',categoryId:null,answers:{nameEn:'Actual fictional statement'},offers:{axes:[],offers:[]},mediaIds:[],privateReview:{originEvidenceReference:'PRIVATE-REVIEW-EVIDENCE'}}),sent=await submitProductIntake(f.db,{...owner,requestId:'http-staff-send',expectedRevision:String(saved.revision)},{draftId:saved.id,versionId:saved.versionId,intent:'help',note:''}),url='http://localhost:3018/api/admin/product-intakes',get=new Request(url+'?caseId='+sent.caseId),post=(body:unknown,origin='http://localhost:3018')=>new Request(url,{method:'POST',headers:{origin,'Content-Type':'application/json'},body:JSON.stringify(body)}),input={action:'propose',caseId:sent.caseId,versionId:sent.versionId,expectedRevision:String(sent.revision),requestId:'http-staff-propose',patch:{answers:{nameEn:'Clarified actual statement'}},sourceNote:'The owner supplied this exact wording in their assistance clarification.'};
  globalThis.intakeAdminHttpActor=null;assert.equal((await route.GET(get)).status,401);globalThis.intakeAdminHttpActor='foreign';assert.equal((await route.GET(get)).status,403);globalThis.intakeAdminHttpActor='registered-owner';assert.equal((await route.GET(get)).status,403);globalThis.intakeAdminHttpActor='delegate';
  assert.equal((await route.POST(post(input,'https://untrusted.example'))).status,403);assert.equal((await route.POST(post({...input,actorId:'reviewer'}))).status,400);assert.equal((await route.GET(new Request(get.url+'&caseId=another'))).status,400);
  assert.equal((await route.POST(post({...input,requestId:'http-empty-proposal',patch:{answers:{}}}))).status,400);
  const oldNotices=await listNotifications(f.db,'registered-owner',100,'seller');assert.equal(oldNotices.length,1);const response=await route.POST(post(input));assert.equal(response.status,200);const proposed=await response.json() as {revision:number};assert.deepEqual(await(await route.POST(post(input))).json(),proposed);const notices=await listNotifications(f.db,'registered-owner',100,'seller');assert.equal(notices.length,1);assert.notEqual(notices[0].id,oldNotices[0].id);assert.equal((await getProductWorkspace(f.db,'registered-owner',saved.id)).answers.nameEn,'Actual fictional statement');
  f.sqlite.exec("UPDATE staff_permission_profiles SET permissions_json='[\"support.manage\"]' WHERE user_id='delegate'");globalThis.intakeAdminSupportOnly=true;const support=await route.GET(get);assert.equal(support.status,200);assert.ok(!(await support.text()).includes('PRIVATE-REVIEW-EVIDENCE'));
  f.sqlite.exec("UPDATE staff_permission_profiles SET permissions_json='[]' WHERE user_id='delegate'");assert.equal((await route.GET(get)).status,403);assert.equal((await getNotificationPanel(f.db,{userId:'delegate',audience:'staff',staff:{role:'admin',permissions:[]}})).unreadCount,0);
  globalThis.intakeAdminSupportOnly=false;globalThis.intakeAdminHttpActor='reviewer';const triaged=await route.POST(post({action:'triage',caseId:sent.caseId,versionId:sent.versionId,expectedRevision:String(proposed.revision),requestId:'http-sa-response',outcome:'needs_information',sellerMessage:'Please confirm the proposed wording using the same saved product reference.'}));assert.equal(triaged.status,200);assert.equal((await listNotifications(f.db,'reviewer',100,'staff')).filter(notice=>notice.relatedId===sent.caseId).length,1,'The Super Admin retains oversight of their own action.');
 }finally{f.dispose();}
});

void test('the admin endpoint checks who confirmed a seller request and accepts only specific changes',async()=>{
 const f=await completeVersionFixture();
 globalThis.intakeAdminHttpDb=f.db;
 globalThis.intakeAdminSupportOnly=false;
 try{
  const route=await import('../app/api/admin/product-intakes/route');
  const ctx={actorId:'registered-owner',requestId:'admin-http-draft',expectedRevision:null,now:f.now};
  const draft=await saveProductWorkspace(f.db,ctx,{draftId:null,sellerId:'registered',categoryId:null,
   answers:{nameEn:'Flower key ring'},offers:{axes:[],offers:[]},mediaIds:[],privateReview:{}});
  const sent=await submitProductIntake(f.db,{...ctx,expectedRevision:String(draft.revision),requestId:'admin-http-help'},
   {draftId:draft.id,versionId:draft.versionId,intent:'help',note:''});
  const origin='http://localhost:3018';
  const input={action:'propose',caseId:sent.caseId,versionId:sent.versionId,expectedRevision:String(sent.revision),
   requestId:'admin-http-requested',sourceNote:'The seller confirmed Nepal by phone.',sellerRequested:true,patch:{answers:{countryOfOrigin:'Nepal'}}};
  const send=(extra:Record<string,unknown>={})=>route.POST(new Request(origin+'/api/admin/product-intakes',{
   method:'POST',headers:{origin,'Content-Type':'application/json','X-Hastabazaar-Actor':globalThis.intakeAdminHttpActor!},
   body:JSON.stringify({...input,...extra})}));
  globalThis.intakeAdminHttpActor='delegate';
  assert.equal((await send()).status,403);
  globalThis.intakeAdminHttpActor='reviewer';
  assert.equal((await send({sellerRequested:false})).status,400);
  assert.equal((await send({patch:{answers:{inventoryQuantity:'12'}}})).status,400);
  assert.equal((await send({patch:{answers:{nameEn:''}}})).status,400);
  const response=await send();
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),await (await send()).json());
  const after=await getProductWorkspace(f.db,ctx.actorId,draft.id);
  assert.deepEqual(after.proposal?.patch,input.patch);
  assert.deepEqual(after.answers,{nameEn:'Flower key ring'});
 }finally{f.dispose();}
});
