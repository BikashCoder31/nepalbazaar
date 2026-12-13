import assert from 'node:assert/strict';
import test from 'node:test';
import {registerHooks} from 'node:module';
import {manualOrderFixture} from './helpers/manual-payment-fixture';
import {fakeProviderMail} from './helpers/fake-provider-mail';
import {commissionDatabase} from './helpers/commission-database';
declare global {var emailJobBindings:Record<string,unknown>;}
registerHooks({resolve(specifier,context,next){
 if(specifier==='cloudflare:workers')return {url:'data:text/javascript,export const env=new Proxy({},{get(_target,key){return globalThis.emailJobBindings[key]}})',shortCircuit:true};
 return next(specifier,context);
}});
function queueQaStaffNotice(sqlite: Awaited<ReturnType<typeof manualOrderFixture>>['sqlite'], orderId: string, createdAt: number) {
 sqlite.prepare(`INSERT INTO notification_messages(id,recipient_user_id,audience_role,channel,template_key,
   subject_en,subject_ne,body_en,body_ne,related_type,related_id,status,request_id,created_at,business_event_key,required_permission)
   VALUES ('due-staff-email','reviewer','staff','email','business.rider.update',
     'Fictional staff notice','Fictional staff notice','Staff follow-up','Staff follow-up','order',?,'queued',
     'due-staff-fixture',?,'business.rider.update','order.manage')`).run(orderId, createdAt);
}

void test('actual scheduled endpoint runs both workers without a signed-in staff session and watchdog cannot fabricate successful work',async()=>{
 const f=await commissionDatabase({seedSellers:false});const realClock=Date.now;try{
  assert.ok(f.sqlite.prepare('PRAGMA database_list').all().every(row=>row.file===''));
  // An empty installation is intentional; domain fixtures test unconfigured terms.
  let probes=0,sends=0;
  const workerSecret='fictional-worker-only-secret-0123456789',watchdogSecret='fictional-watchdog-only-secret-9876543210';
  globalThis.emailJobBindings={DB:f.database,APP_ORIGIN:'http://localhost:3018',HASTABAZAAR_RUNTIME_ENV:'test',ORDER_EMAIL_JOB_SECRET:workerSecret,EMAIL_WATCHDOG_SECRET:watchdogSecret,EMAIL_AUTOMATION_EXPECTED_SINCE:String(realClock()-1000),EMAIL:{configured:true,transport:'capture',transportKey:'fictional-capture',configurationFingerprint:'fictional-configuration',handoffAware:true,send:async(_message:unknown,context:{beforeHandoff():Promise<void>})=>{await context.beforeHandoff();sends++;return {outcome:'captured',transport:'capture',receipt:'fictional-only'};},probe:async()=>{probes++;return {available:true,transport:'capture'};}}};
  const worker=await import('../app/api/jobs/order-emails/route'),watchdog=await import('../app/api/jobs/email-health/route');
  const request=(path:string,secret?:string)=>new Request('http://localhost:3018/api/jobs/'+path,{method:'POST',headers:secret?{authorization:'Bearer '+secret}:{}});
  const missingCredential = await worker.POST(request('order-emails'));
  assert.equal(missingCredential.status,401);
  assert.deepEqual(await missingCredential.json(), {error:'Unauthorized'});
  assert.equal((await worker.POST(request('order-emails?secret='+workerSecret))).status,401);
  assert.equal((await worker.POST(request('order-emails',watchdogSecret))).status,401);
  assert.equal((await watchdog.POST(request('email-health',workerSecret))).status,401);
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM service_health_observations').get()!.n,0);
  assert.equal(probes+sends,0);
  const response=await worker.POST(request('order-emails',workerSecret));
  assert.equal(response.status,200,await response.clone().text());
  const result=await response.json() as {environment:string;observedAt:number;healthRecorded:boolean;sender:{functionalVerified:boolean}};
  assert.equal(result.environment,'test');assert.ok(result.observedAt>0);assert.equal(result.healthRecorded,true);assert.equal(result.sender.functionalVerified,true);assert.equal(probes+sends>0,true);
  assert.deepEqual(f.sqlite.prepare('SELECT service_key,functional_success FROM service_health_observations ORDER BY service_key').all().map(row=>({...row})),[{service_key:'email.evaluator',functional_success:1},{service_key:'email.sender',functional_success:1}]);
  Date.now=()=>realClock()+6*60_000;
  const health=await watchdog.POST(request('email-health',watchdogSecret));assert.equal(health.status,200);
  const body=await health.json() as {services:{state:string;incident:{state:string}|null}[]};assert.ok(body.services.every(service=>service.state==='action_needed'&&service.incident?.state==='detected'));
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM service_health_observations').get()!.n,2,'Watchdog inspection cannot manufacture worker success.');
  assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM notification_messages WHERE template_key='business.system.email_health'").get()!.n,4);
  await watchdog.POST(request('email-health',watchdogSecret));assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM notification_messages WHERE template_key='business.system.email_health'").get()!.n,4);
 }finally{Date.now=realClock;globalThis.emailJobBindings={};await f.dispose();}
});

void test('the staging queue cutoff refuses another origin and unauthorised recipients before running maintenance', async () => {
 const f = await commissionDatabase({seedSellers:false});
 const secret = 'fictional-scoped-worker-secret-0123456789';
 const createdFrom = Date.now() - 2000;
 const staging = 'https://staging.hastabazaar.com';
 const previousAllowlist = process.env.SMTP_RECIPIENT_ALLOWLIST;
 const { POST } = await import('../app/api/jobs/order-emails/route');
 try {
  process.env.SMTP_RECIPIENT_ALLOWLIST = JSON.stringify(['qa-staging@hastabazaar.com']);
  const request = (origin: string) => new Request(origin + '/api/jobs/order-emails', {
   method: 'POST', headers: {authorization: 'Bearer ' + secret},
  });
  let databaseName = 'hastabaz_marketplace';
  const db = {
   batch: f.database.batch.bind(f.database),
   prepare(sql: string) {
    if (sql === 'SELECT DATABASE() AS databaseName, CURRENT_USER() AS principal')
     return {first: async () => ({databaseName,principal:'hastabaz_stageapp@localhost'})};
    return f.database.prepare(sql);
   },
  };
  let sends = 0;
  globalThis.emailJobBindings = {
   DB: db, APP_ORIGIN: 'https://hastabazaar.com', HASTABAZAAR_RUNTIME_ENV: 'production', ORDER_EMAIL_JOB_SECRET: secret,
   STAGING_QA_EMAIL_QUEUE_FROM: String(createdFrom),
   EMAIL: {configured:true,transport:'provider',send:async () => {sends++;}},
  };
  assert.equal((await POST(request('https://hastabazaar.com'))).status, 503);
  globalThis.emailJobBindings.APP_ORIGIN = staging;
  delete globalThis.emailJobBindings.STAGING_QA_EMAIL_QUEUE_FROM;
  assert.equal((await POST(request(staging))).status, 503, 'staging must fail closed without a cutoff');
  globalThis.emailJobBindings.STAGING_QA_EMAIL_QUEUE_FROM = String(Date.now() + 10000);
  assert.equal((await POST(request(staging))).status, 503, 'a future cutoff is a configuration error');
  globalThis.emailJobBindings.STAGING_QA_EMAIL_QUEUE_FROM = String(createdFrom);
  assert.equal((await POST(request(staging))).status, 503, 'another database is out of scope');
  databaseName = 'hastabaz_staging';
  const result = await POST(request(staging));
  assert.equal(result.status, 200, await result.clone().text());
  const body = await result.json() as {scope?:string; environment?:string};
  assert.equal(body.scope, 'staging_qa');
  assert.equal(body.environment, 'production', 'the hosted sender uses the Node runtime environment');
  await f.database.prepare("INSERT INTO notification_messages(id,recipient_user_id,audience_role,channel,template_key,subject_en,subject_ne,body_en,body_ne,status,created_at,request_id) VALUES ('outside-qa','owner','staff','email','outside','test','test','test','test','queued',?,'fixture')")
   .bind(createdFrom).run();
  assert.equal((await POST(request(staging))).status, 503);
  assert.equal(f.sqlite.prepare("SELECT status FROM notification_messages WHERE id='outside-qa'").get()?.status, 'queued');
  assert.equal(sends, 0);
 } finally {
  if (previousAllowlist === undefined) delete process.env.SMTP_RECIPIENT_ALLOWLIST;
  else process.env.SMTP_RECIPIENT_ALLOWLIST = previousAllowlist;
  globalThis.emailJobBindings = {};
  await f.dispose();
 }
});

void test('the staging mail queue uses the same numbered recipients for orders and notices', async () => {
 const {assertStagingQaQueueRecipients} = await import('../lib/email/staging-queue-scope');
 const staging = 'https://staging.hastabazaar.com';
 const setting = 'SMTP_STAGING_NUMBERED_ACCOUNT_ALIASES';
 const previous = {SMTP_RECIPIENT_ALLOWLIST: process.env.SMTP_RECIPIENT_ALLOWLIST, [setting]: process.env[setting]};
 const orders = [{address:'qa-staging+customer-8@hastabazaar.com'}];
 const notices = ['admin-14', 'seller-4'].map(tag => ({address:'qa-staging+'+tag+'@hastabazaar.com', answers:null}));
 const db = {prepare(sql:string) {
   if (sql.includes('SELECT DATABASE()')) return {first:async()=>({databaseName:'hastabaz_staging',principal:'hastabaz_stageapp@localhost'})};
   return {bind:()=>({all:async()=>({results:sql.includes('order_email_jobs')?orders:notices})})};
 }} as unknown as D1Database;
 try {
  process.env.SMTP_RECIPIENT_ALLOWLIST = JSON.stringify(['qa-staging@hastabazaar.com']);
  process.env[setting]='false';
  await assert.rejects(assertStagingQaQueueRecipients(db,1,staging), /outside the approved scope/);
  process.env[setting]='true';
  await assertStagingQaQueueRecipients(db,1,staging);
  await assert.rejects(assertStagingQaQueueRecipients(db,1,'https://hastabazaar.com'), /outside the approved scope/);
  notices[0].address = 'qa-staging+superadmin-1@hastabazaar.com';
  await assert.rejects(assertStagingQaQueueRecipients(db,1,staging), /outside the approved scope/);
 } finally {
  for (const [key,value] of Object.entries(previous)) {
   if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
 }
});

void test('the staging scheduled job gives the first paced slot to the buyer expiry and the next slot to staff', async () => {
 const f = await manualOrderFixture();
 const staging = 'https://staging.hastabazaar.com';
 const secret = 'fictional-staging-expiry-worker-0123456789';
 const buyer = 'qa-staging+buyer@hastabazaar.com';
 const staff = 'qa-staging+superadmin@hastabazaar.com';
 const originalClock = Date.now;
 const previousAllowlist = process.env.SMTP_RECIPIENT_ALLOWLIST;
 const expired = f.sqlite.prepare('SELECT issued_at,deadline_at FROM manual_payment_cutoffs WHERE order_id=?').get(f.orderId)!;
 const now = Number(expired.deadline_at) + 1;
 const cutoff = Number(expired.issued_at) + 1;
 const { POST } = await import('../app/api/jobs/order-emails/route');
 const submitted: {to:string;subject:string}[] = [];
 let clock = now;
 let nextSendAt = 0;
 try {
  assert.equal(now - cutoff, 3_600_000);
  Date.now = () => clock;
  f.sqlite.function('strftime', {varargs:true}, format => {
   if (format === '%s') return String(Math.floor(clock / 1000));
   if (format === '%f') return (clock % 60_000 / 1000).toFixed(3).padStart(6, '0');
   throw new Error('Unexpected clock format');
  });
  f.sqlite.prepare("UPDATE users SET email=? WHERE id='customer'").run(buyer);
  f.sqlite.prepare("UPDATE users SET email=? WHERE id='reviewer'").run(staff);
  // An ordinary admin receives the fixture notice without the separate Super Admin expiry copy.
  f.sqlite.prepare("UPDATE user_roles SET role='admin' WHERE user_id='reviewer' AND role='super_admin'").run();
  f.sqlite.prepare("UPDATE users SET email='qa-staging+admin@hastabazaar.com' WHERE id='delegate'").run();
  f.sqlite.prepare("UPDATE users SET email='qa-staging+seller@hastabazaar.com' WHERE id='registered-owner'").run();
  f.sqlite.prepare('UPDATE orders SET customer_email=? WHERE id=?').run(buyer, f.orderId);
  // Represents a stale email for this order that the normal reminder reconciler would cancel.
  f.sqlite.prepare(`INSERT INTO notification_messages(id,recipient_user_id,audience_role,channel,template_key,
    subject_en,subject_ne,body_en,body_ne,related_type,related_id,status,request_id,created_at,business_event_key)
    VALUES ('old-payment-email','customer','customer','email','business.payment.reminder',
      'Old reminder','Old reminder','Old reminder','Old reminder','order_payment',?,'queued','old-fixture',?,'business.payment.reminder')`)
   .run(f.orderId, cutoff - 1);
  queueQaStaffNotice(f.sqlite, f.orderId, cutoff + 1);
  const history = () => ({
   order: f.sqlite.prepare('SELECT * FROM order_email_jobs WHERE created_at<? ORDER BY id').all(cutoff),
   business: f.sqlite.prepare("SELECT * FROM notification_messages WHERE channel='email' AND created_at<? ORDER BY id").all(cutoff),
   attempts: f.sqlite.prepare('SELECT * FROM email_delivery_attempts WHERE started_at<? ORDER BY id').all(cutoff),
  });
  const before = history();
  process.env.SMTP_RECIPIENT_ALLOWLIST = JSON.stringify([buyer, staff, 'qa-staging+admin@hastabazaar.com', 'qa-staging+seller@hastabazaar.com']);
  globalThis.emailJobBindings = {
   APP_ORIGIN: staging, HASTABAZAAR_RUNTIME_ENV: 'production', ORDER_EMAIL_JOB_SECRET: secret,
   STAGING_QA_EMAIL_QUEUE_FROM: String(cutoff),
   DB: {
    batch: f.db.batch.bind(f.db),
    prepare(sql: string) {
     if (sql === 'SELECT DATABASE() AS databaseName, CURRENT_USER() AS principal')
      return {first: async () => ({databaseName:'hastabaz_staging',principal:'hastabaz_stageapp@localhost'})};
     return f.db.prepare(sql);
    },
   },
   EMAIL: { ...fakeProviderMail({
    async reserveQueuedSend() {
     if (clock < nextSendAt) return nextSendAt;
     nextSendAt = clock + 60_000;
     return null;
    },
    send: async message => { submitted.push({to:message.to,subject:message.subject}); },
   }), configured:true },
  };
  const tick = () => POST(new Request(staging + '/api/jobs/order-emails', {
   method:'POST', headers:{authorization:'Bearer ' + secret},
  }));
  const first = await tick();
  assert.equal(first.status, 200, await first.clone().text());
  assert.equal(f.sqlite.prepare('SELECT closure_reason FROM manual_payment_windows WHERE order_id=?').get(f.orderId)?.closure_reason, 'expired');
  assert.equal(f.sqlite.prepare('SELECT status FROM orders WHERE id=?').get(f.orderId)?.status, 'cancelled');
  assert.deepEqual(submitted.map(message => message.to), [buyer]);
  assert.match(submitted[0]!.subject, /payment window expired/i);
  clock += 60_000;
  const second = await tick();
  assert.equal(second.status, 200, await second.clone().text());
  assert.deepEqual(submitted.map(message => message.to), [buyer, staff]);
  assert.equal(f.sqlite.prepare("SELECT status FROM notification_messages WHERE id='due-staff-email'").get()?.status, 'sent');
  clock += 60_000;
  const third = await tick();
  assert.equal(third.status, 200, await third.clone().text());
  assert.deepEqual(submitted.filter(message => message.to===buyer).map(message => /payment window expired/i.test(message.subject)), [true]);
  assert.equal(submitted.filter(message => /fictional staff notice/i.test(message.subject)).length, 1);
  assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM audit_logs WHERE subject_id=? AND action='manual.payment.expired'").get(f.orderId)?.n, 1);
  assert.deepEqual(history(), before);
 } finally {
  Date.now = originalClock;
  if (previousAllowlist === undefined) delete process.env.SMTP_RECIPIENT_ALLOWLIST;
  else process.env.SMTP_RECIPIENT_ALLOWLIST = previousAllowlist;
  globalThis.emailJobBindings = {};
  f.dispose();
 }
});

void test('the scoped staging outbox offers standard buyer order updates a slot before staff notices', async () => {
 const f = await manualOrderFixture({method:'cod'});
 const staging = 'https://staging.hastabazaar.com';
 const buyer = 'qa-staging+buyer@hastabazaar.com';
 const staff = 'qa-staging+superadmin@hastabazaar.com';
 const now = Date.now();
 const cutoff = now - 100;
 const sent: string[] = [];
 try {
  f.sqlite.prepare('UPDATE orders SET customer_email=? WHERE id=?').run(buyer, f.orderId);
  f.sqlite.prepare("UPDATE users SET email=? WHERE id='reviewer'").run(staff);
  const orderEmail = f.sqlite.prepare(`UPDATE order_email_jobs SET created_at=?,next_attempt_at=?
    WHERE order_id=? AND order_status=(SELECT status FROM orders WHERE id=?)`).run(now, now, f.orderId, f.orderId);
  assert.equal(orderEmail.changes, 1);
  queueQaStaffNotice(f.sqlite, f.orderId, cutoff);
  const { processEmailOutbox } = await import('../lib/email/outbox-runner');
  const result = await processEmailOutbox(f.db, fakeProviderMail({
   async reserveQueuedSend() { return sent.length === 0 ? null : now + 60_000; },
   send: async message => { sent.push(message.to); },
  }), staging, {createdFrom:cutoff,now});
  assert.equal(result.business.failed + result.orders.failed, 0);
  assert.deepEqual(sent, [buyer]);
  assert.equal(result.orders.sent, 1);
  const deferred = f.sqlite.prepare("SELECT delivery_attempts,delivery_next_attempt_at FROM notification_messages WHERE id='due-staff-email'").get();
  assert.equal(deferred?.delivery_attempts, 0);
  assert.equal(deferred?.delivery_next_attempt_at, now + 60_000);
 } finally {
  f.dispose();
 }
});

void test('production origin without a QA cutoff still runs both existing workers', async () => {
 const f = await commissionDatabase({seedSellers:false});
 const secret = 'fictional-production-origin-worker-0123456789';
 const origin = 'https://hastabazaar.com';
 const { POST } = await import('../app/api/jobs/order-emails/route');
 try {
  globalThis.emailJobBindings = {DB:f.database,APP_ORIGIN:origin,HASTABAZAAR_RUNTIME_ENV:'production',
   ORDER_EMAIL_JOB_SECRET:secret,EMAIL:{ ...fakeProviderMail({send:async () => {assert.fail('empty fixture');},
    probe:async () => ({available:true,transport:'provider'})}), configured:true }};
  const response = await POST(new Request(origin + '/api/jobs/order-emails', {
   method:'POST',headers:{authorization:'Bearer '+secret},
  }));
  assert.equal(response.status, 200, await response.clone().text());
  const body = await response.json() as {healthRecorded:boolean;scope?:string};
  assert.equal(body.scope, undefined);
  assert.equal(body.healthRecorded, true);
  assert.deepEqual(f.sqlite.prepare('SELECT service_key FROM service_health_observations ORDER BY service_key').all()
   .map(row => row.service_key), ['email.evaluator','email.sender']);
 } finally {
  globalThis.emailJobBindings = {};
  await f.dispose();
 }
});
