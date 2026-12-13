import assert from 'node:assert/strict';
import test from 'node:test';
import { feedbackFilters, feedbackHref } from '../app/admin/feedback/support-filters';
import { readCareQueue, type CareView } from '../lib/admin/care-queue';
import { listReviewsForModeration } from '../lib/db/repositories/customers';
import { listDataRightsRequests } from '../lib/db/repositories/operations';
import { listSupportFeedbackDeliveryJobs } from '../lib/db/repositories/feedback-submissions';
import { securityDatabase } from './helpers/security-database';

void test('staff, customer, return and complaint queues reflect real follow-up state and keep closed cases accessible', async () => {
  const { sqlite, db, dispose } = securityDatabase();
  try {
    sqlite.exec(`
      CREATE TABLE orders(id,order_number);
      CREATE TABLE order_items(id,product_name_snapshot,seller_name_snapshot);
      CREATE TABLE return_requests(id,reference_number,reason,status,requested_at,updated_at,order_item_id);
      CREATE TABLE return_handling(case_id,waiting_for,first_action_at,first_due_at,next_update_at);
      CREATE TABLE complaints(id,reference_number,subject,status,created_at,updated_at,order_id,waiting_for,first_action_at,first_due_at,next_update_at);
      CREATE TABLE audit_logs(subject_id,subject_type,action,created_at);
      INSERT INTO orders VALUES(1,'Order');
      INSERT INTO order_items VALUES(1,'Cup','Shop');
      INSERT INTO return_requests VALUES('r','R1','damaged','requested',5,5,1);
      INSERT INTO return_handling VALUES('r','none',NULL,10,NULL);
      INSERT INTO complaints VALUES('c','C1','Cup','investigating',1,30,1,'platform',3,4,55),
        ('w','C2','Cup','waiting_customer',2,20,1,'customer',NULL,6,NULL),
        ('s','C3','Cup','investigating',1,15,1,'seller',9,12,80),
        ('x','C4','Cup','resolved',1,45,1,'none',NULL,3,NULL);
      INSERT INTO audit_logs VALUES('c','complaint','complaint.customer.replied',30);`);
    const views: Record<CareView,string[]> = {
      open: ['c','w','s','r'], closed: ['x'], waiting: ['w'], overdue: ['r'],
      staff: ['c','r'], returns: ['r'], complaints: ['c','w','s'],
    };
    for (const view of Object.keys(views) as CareView[]) {
      const queue = await readCareQueue(db, view, false, 9, 50);
      assert.equal(queue.observedAt, 50);
      assert.equal(queue.page, 1);
      assert.deepEqual(queue.rows.map(row => row.id), views[view]);
      assert.equal(queue.counts[view + 'Count'], views[view].length);
    }
    const staff = await readCareQueue(db, 'staff', false, 1, 55);
    assert.equal(staff.rows[0].reply, 1);
    assert.deepEqual(staff.rows.map(row => row.dueAt), [55,10]);
    assert.equal(staff.counts.overdueCount, 2);
  } finally { dispose(); }
});

void test('message source, Nepal day and cursor are applied before pagination, with no duplicate or missing messages', async () => {
  const { sqlite, db, dispose } = securityDatabase();
  try {
    sqlite.exec('CREATE TABLE feedback_delivery_jobs(id,request_id,form_id,payload_hash,feedback_json,status,lease_token,lease_expires_at,attempt_count,created_at)');
    const insert = sqlite.prepare('INSERT INTO feedback_delivery_jobs(id,form_id,created_at) VALUES(?,?,?)');
    const first = Date.parse('2026-12-11T18:15:00Z');
    const next = first + 86_400_000;
    insert.run('previous-day', 'public.contact', first - 1);
    insert.run('other-source', 'public.feedback', first);
    insert.run('first', 'public.contact', first);
    for (let i = 0; i < 50; i++) insert.run('feedback-' + i, 'public.contact', next - 1);
    insert.run('next-day', 'public.contact', next);
    const { invalid, range, filters } = feedbackFilters({
      source:'public.contact', from:'2026-12-12', to:'2026-12-12', calendar:'bs',
    });
    assert.equal(invalid, false);
    assert.deepEqual(range, {source:'public.contact', start:first, endExclusive:next});
    const page = await listSupportFeedbackDeliveryJobs(db, undefined, range);
    assert.equal(page.jobs.length, 50);
    assert.ok(page.jobs.every(job => job.id.startsWith('feedback-')));
    assert.ok(page.nextCursor);
    const more = await listSupportFeedbackDeliveryJobs(db, page.nextCursor, range);
    assert.deepEqual(more.jobs.map(job => job.id), ['first']);
    assert.equal(more.nextCursor, null);
    const link = new URL(feedbackHref(filters, page.nextCursor),'https://fixture.test');
    assert.equal(link.searchParams.get('calendar'), 'bs');
    assert.equal(link.searchParams.get('source'), filters.source);
    assert.equal(link.searchParams.get('from'), filters.from);
    assert.equal(link.searchParams.get('to'), filters.to);
    assert.equal(link.searchParams.get('before'), String(next - 1) + ':' + page.nextCursor.id);
    assert.equal(feedbackFilters({source:'public.other'}).invalid, true);
    assert.equal(feedbackFilters({from:'2026-02-31'}).invalid, true);
    assert.equal(feedbackFilters({from:'2026-12-13', to:'2026-12-12'}).invalid, true);
  } finally { dispose(); }
});

void test('moderation finds new replies beyond the old first 100 reviews and never reopens a superseded reply', async () => {
  const { sqlite, db, dispose } = securityDatabase();
  try {
    sqlite.exec(`
      CREATE TABLE product_reviews(id,rating,title,body,status,created_at,customer_id,product_id,order_item_id);
      CREATE TABLE products(id,name_en,slug);
      CREATE TABLE orders(id,order_number);
      CREATE TABLE order_items(id,order_id);
      CREATE TABLE review_replies(review_id,status,version);
      INSERT INTO users VALUES('customer','customer','review@local.hastabazaar.test','Reviewer','active',1);
      INSERT INTO products VALUES('product','Cup','cup');
      INSERT INTO orders VALUES(1,'Order');
      INSERT INTO order_items VALUES(1,1);
      INSERT INTO review_replies VALUES(1,'pending',1),(2,'pending',1),(2,'published',2),(3,'pending',1);
    `);
    const add = sqlite.prepare("INSERT INTO product_reviews VALUES(?,5,'Cup','Excellent',?,?,'customer','product',1)");
    for (let i = 1; i <= 112; i++) add.run(i, i === 3 ? 'hidden' : i === 4 ? 'pending' : 'published', i);
    const replies = await listReviewsForModeration(db, 41, 'replies');
    assert.deepEqual(replies.map(row => row.id), [1]);
    const all = await listReviewsForModeration(db, 100);
    assert.equal(all.length, 100);
    assert.equal(all[0].status, 'pending');
    assert.equal(all.some(row => Number(row.id) === 1), false);
    const rest = await listReviewsForModeration(db, 100, 'all', 100);
    assert.equal(rest.length, 11);
    assert.equal(new Set([...all, ...rest].map(row => row.id)).size, 111);
    assert.equal((await listReviewsForModeration(db, 41, 'pending')).length, 1);
    assert.equal((await listReviewsForModeration(db, 120, 'published')).length, 110);
  } finally { dispose(); }
});

void test('privacy pages retain the customer, assigned staff, and status filters past the first 200 records', async () => {
  const { sqlite, db, dispose } = securityDatabase();
  try {
    sqlite.exec(`
      CREATE TABLE data_rights_requests(id,reference_number,customer_id,request_type,detail,status,assigned_to,resolution,created_at,updated_at);
      INSERT INTO users VALUES('customer','customer','customer@local.hastabazaar.test','Customer','active',1),
        ('other','other','other@local.hastabazaar.test','Other','active',1);
      INSERT INTO data_rights_requests VALUES(300,'other','other','access','Other request','submitted','staff',NULL,300,300);`);
    const add = sqlite.prepare("INSERT INTO data_rights_requests VALUES(?,?,'customer','access','Request',?,?,NULL,?,?)");
    for (let i = 1; i <= 210; i++) add.run(i, String(i), i <= 3 ? 'submitted' : i === 4 ? 'rejected' : 'completed', i < 3 ? 'staff' : 'other', i, i);
    const customer = await listDataRightsRequests(db, 'customer');
    assert.equal(customer.length, 200);
    assert.ok(customer.every(row => row.customerId === 'customer'));
    const following = await listDataRightsRequests(db, 'customer', {limit:40, offset:200});
    assert.equal(following.length, 10);
    assert.equal(new Set([...customer, ...following].map(row => row.id)).size, 210);
    const mine = await listDataRightsRequests(db, 'customer', {limit:40, offset:0, state:'open', ownerId:'staff'});
    assert.deepEqual(mine.map(row => row.id), [2,1]);
    assert.equal((await listDataRightsRequests(db, undefined, {limit:40, offset:0, state:'open'})).length, 4);
    assert.equal((await listDataRightsRequests(db, 'customer', {limit:250, offset:0, state:'finished'})).length, 207);
  } finally { dispose(); }
});
