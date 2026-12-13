import assert from 'node:assert/strict';
import test from 'node:test';
import { completeVersionFixture } from './helpers/complete-version-fixture';
import { assignReviewTask, ensureReviewTask, listReviewTasks, reconcileReviewTaskCoverage, reviewTaskAssignmentHistory } from '../lib/workflows/review-tasks';
import { todayQueue, todayReviewTask } from '../components/admin/overview-today-model';
import { executeTeamGovernance } from '../lib/operations/team-governance';

async function setup() {
 const f = await completeVersionFixture(Date.now() - 1000);
 f.sqlite.exec("INSERT INTO categories(id,slug,name_en,is_active,sort_order,created_at,updated_at) VALUES('coverage-category','coverage-category','Fictional',1,1,1,1);INSERT INTO products(id,seller_id,category_id,slug,sku,name_en,description_en,price_paisa,inventory_quantity,producer,country_of_origin,materials,status,created_at,updated_at) VALUES('coverage-product','maker','coverage-category','coverage-product','COVERAGE-FIXTURE','Fictional review','Fictional',10000,1,'Maker','NP','Clay','submitted',1,1)");
 f.sqlite.prepare("INSERT INTO audit_logs(id,actor_id,action,subject_type,subject_id,reason,next_json,request_id,created_at) VALUES('coverage-submission','maker-user','product.submitted','product','coverage-product','Original fictional submission','{}','coverage-submission',?)").run(f.now-3600000);
 const submit = () => ensureReviewTask(f.db, {sourceType:'product_review',sourceId:'coverage-product',now:f.now});
 const owner = (id:string) => f.sqlite.prepare('SELECT owner_id FROM review_tasks WHERE id=?').get(id)!.owner_id;
 const secondAdmin = () => f.sqlite.exec("INSERT INTO user_roles(user_id,role,assigned_at) VALUES ('foreign','super_admin',1)");
 return {...f, submit, owner, secondAdmin};
}

void test('new work goes to the only active Super Admin exactly once and the system records why', async () => {
 const f = await setup();
 try {
  const id = await f.submit();
  assert.equal(f.owner(id),'reviewer');
  assert.equal(await f.submit(),id);
  const history = await reviewTaskAssignmentHistory(f.db,'reviewer',id);
  assert.equal(history.length,1);
  assert.equal(history[0].previousOwnerId,null);
  assert.equal(history[0].ownerId,'reviewer');
  assert.equal(history[0].system,true);
  assert.match(history[0].reason,/only active Super Admin/);
  const tasks = await listReviewTasks(f.db,'reviewer',undefined,{reference:id});
  const queue = todayQueue(tasks.map(row=>todayReviewTask(row,'/admin','Reviewer')),'reviewer',f.now,
   {section:'',type:'',from:'',to:''});
  assert.deepEqual(queue.mine.map(task=>task.id),[id]);
  assert.equal(queue.unowned.length,0);
  assert.equal(queue.mine[0].startedAt,f.now-3600000);
  assert.equal(queue.mine[0].dueAt,f.now+23*3600000);
  const notices = f.sqlite.prepare("SELECT COUNT(*) n FROM notification_messages WHERE template_key='business.workflow.assignment' AND recipient_user_id='reviewer'");
  assert.ok(Number(notices.get()!.n)>0);
  await assignReviewTask(f.db,{actorId:'reviewer',requestId:'manual-release',expectedRevision:'1',now:f.now+1},
   {taskId:id,ownerId:null,reason:'Release this review to the shared queue.'});
  assert.equal(await f.submit(),id);
  await reconcileReviewTaskCoverage(f.db,{taskId:id,formerOwnerId:'reviewer',now:f.now+2});
  assert.equal(f.owner(id),null);
 } finally {f.dispose();}
});

void test('a saved eligible team responsibility takes priority over the sole Super Admin', async () => {
 const f = await setup();
 try {
  await executeTeamGovernance(f.db,{actorId:'reviewer',requestId:'duty',expectedRevision:null,now:f.now},
   {action:'save_duty',sourceId:'products',primaryId:'delegate',backupIds:['reviewer'],reason:'Assign product review to the designated eligible team member.'});
  assert.equal(f.owner(await f.submit()),'delegate');
 } finally {f.dispose();}
});

void test('multiple active Super Admins leave unallocated work shared, even on replay after one leaves',async()=>{
 const f = await setup();
 try {
  f.secondAdmin();
  await executeTeamGovernance(f.db,{actorId:'reviewer',requestId:'second-absence',expectedRevision:null,now:f.now},
   {action:'availability',sourceId:'foreign',startsAt:f.now,endsAt:f.now+3600000,available:false,reason:'The other active Super Admin is away for an hour.'});
  const id=await f.submit();
  assert.equal(f.owner(id),null);
  f.sqlite.exec("DELETE FROM user_roles WHERE user_id='foreign' AND role='super_admin'");
  assert.equal(await f.submit(),id);
  await reconcileReviewTaskCoverage(f.db,{taskId:id,formerOwnerId:'',now:f.now});
  assert.equal(f.owner(id),null);
 } finally {f.dispose();}
});

void test('automatic routing cannot give a seller their own review',async()=>{
 const f = await setup();
 try {
  f.sqlite.exec("DELETE FROM user_roles WHERE user_id='reviewer'; INSERT INTO user_roles(user_id,role,assigned_at) VALUES ('maker-user','super_admin',1)");
  assert.equal(f.owner(await f.submit()),null);
 } finally {f.dispose();}
});

void test('work waiting on the seller stays out of the active reviewer queue',async()=>{
 const f=await setup();
 try {
  f.sqlite.exec("UPDATE products SET status='needs_changes' WHERE id='coverage-product'");
  const id=await f.submit();
  assert.equal(f.owner(id),null);
  const [task]=await listReviewTasks(f.db,'reviewer',undefined,{reference:id});
  assert.equal(task.status,'waiting_on_seller');
 } finally {f.dispose();}
});

void test('a named backup receives a new review when the primary reviewer is unavailable',async()=>{
 const f=await setup();
 try {
  f.secondAdmin();
  await executeTeamGovernance(f.db,{actorId:'reviewer',requestId:'product-coverage',expectedRevision:null,now:f.now},
   {action:'save_duty',sourceId:'products',primaryId:'delegate',backupIds:['foreign'],reason:'Send product reviews to the named backup during an absence.'});
  await executeTeamGovernance(f.db,{actorId:'reviewer',requestId:'primary-absence',expectedRevision:null,now:f.now},
   {action:'availability',sourceId:'delegate',startsAt:f.now,endsAt:f.now+3600000,available:false,reason:'Primary reviewer unavailable for the next hour.'});
  const id=await f.submit();
  assert.equal(f.owner(id),'foreign');
  const [assignment]=await reviewTaskAssignmentHistory(f.db,'reviewer',id);
  assert.match(assignment.reason,/saved responsibilities/);
 } finally {f.dispose();}
});

void test('an absence prevents automatic assignment even for the only Super Admin',async()=>{
 const f=await setup();
 try {
  await executeTeamGovernance(f.db,{actorId:'reviewer',requestId:'unexpected-absence',expectedRevision:null,now:f.now},
   {action:'availability',sourceId:'reviewer',startsAt:f.now,endsAt:f.now+3600000,available:false,reason:'Unavailable to take new reviews during this interval.'});
  assert.equal(f.owner(await f.submit()),null);
 } finally {f.dispose();}
});

for (const scenario of ['second admin at commit','notice failure']) {
 void test(scenario+' preserves the submission and rolls back ownership, history and notices', async () => {
  const f=await setup();
  try {
   if(scenario==='second admin at commit'){
    // The first batch inserts the task. The next guarded batch assigns it.
    f.setBeforeBatch(()=>f.setBeforeBatch(f.secondAdmin));
   } else {
    f.sqlite.exec("CREATE TRIGGER assignment_notice_failure BEFORE INSERT ON notification_messages WHEN NEW.template_key='business.workflow.assignment' BEGIN SELECT RAISE(ABORT,'fixture_notice_failure'); END");
   }
   const id=await f.submit();
   assert.equal(f.owner(id),null);
   assert.equal(f.sqlite.prepare('SELECT revision FROM review_tasks WHERE id=?').get(id)!.revision,0);
   assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM audit_logs WHERE subject_type='review_task' AND subject_id=?").get(id)!.n,0);
   assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM notification_messages WHERE template_key='business.workflow.assignment'").get()!.n,0);
   assert.equal(await f.submit(),id);
   assert.equal(f.owner(id),null);
  } finally {f.dispose();}
 });
}
