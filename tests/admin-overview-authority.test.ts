import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {completeVersionFixture} from './helpers/complete-version-fixture';
import {commerceOrderFixture} from './helpers/commerce-order-fixture';
import {createCustomerReturnRequest, reviewReturnAsAdmin} from '../lib/db/repositories/returns';
import {processReminderDispatch} from '../lib/operations/reminder-dispatch';
import {createExceptionWork, exceptionHistory, updateExceptionWork} from '../lib/operations/exception-work';
import {taskTime} from '../lib/admin/task-time';

const fixture={db:null as D1Database|null,createElement,actorId:'reviewer',role:'super_admin',permissions:undefined as string[]|undefined};
(globalThis as typeof globalThis&{overviewAuthorityFixture:typeof fixture}).overviewAuthorityFixture=fixture;
const reactModule = import.meta.resolve('react');
registerHooks({resolve(specifier,context,next){const modules:Record<string,string>={
 'next/headers':'export async function headers(){return new Headers()}', 'cloudflare:workers':'export const env={get DB(){return globalThis.overviewAuthorityFixture.db}};',
 'next/navigation':'export function usePathname(){return "/admin"};export function useSearchParams(){return new URLSearchParams()};export function useRouter(){return{refresh(){}}};export function redirect(path){throw Error(path)};export function notFound(){throw Error("Not found")}',
 'next/image': `import React from ${JSON.stringify(reactModule)}; export default function Image({unoptimized,...props}){return React.createElement('img',props)}`,
 'next/link':'export default function Link({children,scroll,prefetch,...props}){return globalThis.overviewAuthorityFixture.createElement("a",props,children)}',
 '@/lib/auth/staff':'export async function requireStaffPage(){const f=globalThis.overviewAuthorityFixture;return{id:f.actorId,displayName:"Fictional session actor",role:f.role,permissions:f.permissions}}',
 };return modules[specifier]?{url:'data:text/javascript,'+encodeURIComponent(modules[specifier]),shortCircuit:true}:next(specifier,context);}});

void test('actual Overview native readers cannot return old private Super Admin data after role loss',async()=>{
 const f=await completeVersionFixture(Date.now());fixture.db=f.db;try{
  const {default:Overview}=await import('../app/admin/page');
  const original=renderToStaticMarkup(await Overview());assert.match(original,/Marketplace summary/);
  const batch=f.db.batch.bind(f.db);let raced=false;
  f.db.batch=async statements=>{if(!raced){raced=true;f.sqlite.exec("UPDATE user_roles SET role='admin' WHERE user_id='reviewer' AND role='super_admin'");}return batch(statements);};
  await assert.rejects(Overview());assert.equal(raced,true);
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM staff_permission_guards').get()!.n,0);
 }finally{fixture.db=null;f.dispose();}
});

void test('Overview uses the guard current permission snapshot instead of older session-page claims',async()=>{
 const f=await completeVersionFixture(Date.now());fixture.db=f.db;fixture.role='admin';fixture.permissions=['order.manage','payout.prepare','audit_log.view'];try{
  f.sqlite.exec("UPDATE user_roles SET role='admin' WHERE user_id='reviewer';INSERT INTO staff_permission_profiles(user_id,permissions_json,version,updated_by,updated_at) VALUES('reviewer','[]',1,'reviewer',1)");
  const prepare=f.db.prepare.bind(f.db);let privateCountReads=0;f.db.prepare=sql=>{if(/SELECT COUNT\(\*\).*FROM payout_requests/i.test(sql))privateCountReads++;return prepare(sql);};
  const {default:Overview}=await import('../app/admin/page');const html=renderToStaticMarkup(await Overview());
  assert.doesNotMatch(html,/href="\/admin\/(?:analytics|payouts|payments)(?:[/?"])/);
  assert.doesNotMatch(html,/Check seller payments|Check refunds|Check bank transfers/);
  assert.equal(privateCountReads,0);
 }finally{fixture.db=null;fixture.role='super_admin';fixture.permissions=undefined;f.dispose();}
});

void test('Today links a failed bank or payout count to the source without reporting zero', async () => {
  const f = await completeVersionFixture(Date.now());
  fixture.db = f.db;
  try {
    const prepare = f.db.prepare.bind(f.db);
    let transfers = false;
    f.db.prepare = sql => {
      if (sql.includes('FROM queue q JOIN orders o ON o.id=q.id')) {
        transfers = true;
        throw Error('Isolated transfer count failure');
      }
      if (sql.includes('FROM payout_requests r JOIN seller_profiles s') && sql.includes('JOIN audit_logs a')) {
        throw Error('Isolated payout feed failure');
      }
      return prepare(sql);
    };
    const { default: Overview } = await import('../app/admin/page');
    const html = renderToStaticMarkup(await Overview());
    assert.equal(transfers, true);
    assert.match(html, /couldn’t count transfers/);
    assert.match(html, /href="\/admin\/payments\?view=incoming"/);
    assert.match(html, /href="\/admin\/payouts\?returnTo=%2Fadmin"/);
    assert.match(html, /Check seller payments/);
    assert.doesNotMatch(html, /0 transfers need attention/);
  } finally { fixture.db = null; f.dispose(); }
});

void test('a failed operational count source stays unknown while independent original review work remains available',async()=>{
 const f=await completeVersionFixture(Date.now());fixture.db=f.db;try{
  const prepare=f.db.prepare.bind(f.db);let failed=false;
  f.db.prepare=sql=>{if(sql.includes('AS sellers,')&&sql.includes('AS payoutRequests')){failed=true;throw Error('Fictional operational count source outage');}return prepare(sql);};
 const {default:Overview}=await import('../app/admin/page'),html=renderToStaticMarkup(await Overview());assert.equal(failed,true);assert.match(html,/Operational queue counts are unavailable/);assert.match(html,/id="today-tasks-heading"/);assert.doesNotMatch(html,/Review queue unavailable/);
 }finally{fixture.db=null;f.dispose();}
});

void test('staff reminders use the original return deadline and stop linking when the seller or customer must reply', async context => {
  const f = await commerceOrderFixture();
  try {
    assert.ok(f.sqlite.prepare('PRAGMA database_list').all().every(row => row.file === ''));
    fixture.db = f.database;
    fixture.actorId = 'owner';
    await f.deliver();
    const startedAt = Date.now();
    const orderItemId = String(f.sqlite.prepare('SELECT id FROM order_items').get()!.id);
    const request = await createCustomerReturnRequest(f.database, {
      ...f.access, receiptTokenHash: null, orderItemId, quantity: 1, reason: 'defective', requestedResolution: 'refund',
      detail: 'Isolated item needs a return review.', locale: 'en-NP', idempotencyKey: 'today-reminder-return',
      evidence: [], now: startedAt,
    });
    const now = startedAt + 25 * 3_600_000;
    context.mock.timers.enable({ apis: ['Date'], now });
    f.sqlite.function('strftime', { varargs: true }, (...args) =>
      String(args[0]) === '%s' ? String(Math.floor(now / 1000)) : (now % 60000 / 1000).toFixed(3).padStart(6, '0'));
    assert.deepEqual((await processReminderDispatch(f.database, { now, limit: 50 })).failures, []);
    const milestone = f.sqlite.prepare("SELECT id, due_at FROM operational_reminder_milestones WHERE source_id=? AND milestone='first_review'").get(request.id)!;
    const id = String(milestone.id);
    const { default: Notifications } = await import('../app/admin/notifications/page');
    const { default: Reminder } = await import('../app/admin/reminders/[id]/page');
    const render = async (view?: string) => renderToStaticMarkup(await Notifications({ searchParams: Promise.resolve({ view }) }));
    const link = '/admin/reminders/' + id;
    const reminders = await render('reminders');
    assert.ok(reminders.includes(link));
    assert.ok(reminders.includes(taskTime(Number(milestone.due_at))));
    assert.match(reminders, /1 hour overdue/);
    assert.ok((await render()).includes(link));
    assert.ok(!(await render('money-notices')).includes(link));
    await assert.rejects(Reminder({ params: Promise.resolve({ id }) }), { message: '/admin/cases/returns/' + request.id });
    await reviewReturnAsAdmin(f.database, {
      returnRequestId: request.id, actorId: 'owner', actorRole: 'super_admin', action: 'request_changes',
      note: 'The return needs a customer clarification.', publicMessageEn: 'Please clarify which part is damaged.',
      publicMessageNe: 'Please clarify which part is damaged.', requestId: 'today-reminder-question', now,
    });
    assert.ok(!(await render('reminders')).includes(link));
    await assert.rejects(Reminder({ params: Promise.resolve({ id }) }), /Not found/);
  } finally {
    fixture.actorId = 'reviewer';
    fixture.db = null;
    await f.dispose();
  }
});

void test('a failed parcel moves from the first check to its recorded follow-up with a guarded history', async () => {
  const f = await commerceOrderFixture();
  try {
    assert.ok(f.sqlite.prepare('PRAGMA database_list').all().every(row => row.file === ''));
    fixture.db = f.database;
    fixture.actorId = 'owner';
    if (!f.sqlite.prepare("SELECT 1 FROM pragma_table_info('shipping_jobs') WHERE name='delivery_failure_reason'").get()) {
      f.sqlite.exec('ALTER TABLE shipping_jobs ADD COLUMN delivery_failure_reason TEXT DEFAULT NULL');
    }
    await f.operate('assign', { method: 'courier', courierName: 'Fictional courier', trackingCode: 'LOCAL-FIXTURE' });
    f.sqlite.prepare("UPDATE order_items SET fulfillment_status='ready_for_pickup' WHERE order_id=?").run(f.orderId);
    await f.operate('dispatch');
    const { jobId } = await f.operate('fail', { failureReason: 'courier_problem' });
    const { default: Problems } = await import('../app/admin/exceptions/page');
    const render = async () => renderToStaticMarkup(await Problems());
    const first = await render();
    assert.match(first, /Needs a first check \(1\)/);
    assert.ok(first.includes('/admin/orders/' + f.orderId + '?tab=parcel-cash&amp;returnTo=%2Fadmin%2Fexceptions#exceptions'));
    const now = Date.now();
    const nextAction = 'Check delivery evidence with the courier.';
    const id = await createExceptionWork(f.database, {
      actorId: 'owner', jobId, kind: 'failed_delivery', note: 'The parcel was not delivered as planned.',
      ownerId: 'owner', nextAction, requestId: 'today-record-parcel', now,
    });
    const recorded = await render();
    assert.match(recorded, /Needs a first check \(0\)/);
    assert.match(recorded, /Recorded follow-ups \(1\)/);
    assert.ok(recorded.includes(nextAction));
    assert.ok(recorded.includes(taskTime(now)));
    await assert.rejects(updateExceptionWork(f.database, {
      id, actorId: 'owner', version: 0, ownerId: 'owner', nextAction, note: 'The delivery failure is still unresolved.',
      requestId: 'today-reject-close', now, resolve: true,
    }));
    assert.equal((await exceptionHistory(f.database, 'owner', id)).length, 1);
    assert.ok((await render()).includes(nextAction));
  } finally {
    fixture.actorId = 'reviewer';
    fixture.db = null;
    await f.dispose();
  }
});

void test('Today shares one job read with its menu, isolated by request, staff member and navigation',async()=>{
 const f=await completeVersionFixture(Date.now());
 try {
  const {readAdminJobs,readAdminSidebarCounts,countTodayJobs}=await import('../components/admin/admin-review-data');
  const request=new Headers(), staff={id:'reviewer',role:'super_admin' as const,permissions:[]};
  const jobs=readAdminJobs(f.db,staff,'/admin',{},request);
  const menu=readAdminSidebarCounts(f.db,staff,'/admin',{},request);
  assert.equal(jobs,readAdminJobs(f.db,{...staff},'/admin',{},request));
  assert.deepEqual((await menu).today,countTodayJobs((await jobs).today.rows).today);
  const fresh=readAdminJobs(f.db,staff,'/admin',{},new Headers(request));
  assert.notEqual(fresh,jobs);
  await fresh;
  const next=readAdminJobs(f.db,staff,'/admin?period=week',{},request);
  assert.notEqual(next,jobs);
  await next;
  await assert.rejects(readAdminJobs(f.db,{...staff,id:'foreign'},'/admin?period=week',{},request));
 }finally{f.dispose();}
});
