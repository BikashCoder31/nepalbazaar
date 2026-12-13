import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { applicationActivity } from '../lib/admin/activity';
import { listSellerApplicationsForReview } from '../lib/db/repositories/seller-applications';
import { readCareQueue } from '../lib/admin/care-queue';

function fixture() {
  const sqlite=new DatabaseSync(':memory:');
  sqlite.exec('CREATE TABLE audit_logs(id,subject_id,subject_type,action,created_at)');
  const db={prepare(sql:string){
    const stmt=sqlite.prepare(sql);
    return {bind(...args:SQLInputValue[]){
      return {first:()=>stmt.get(...args),all:()=>({results:stmt.all(...args)})};
    }};
  }} as unknown as D1Database;
  return {db,sqlite};
}

void test('applications page by meaningful event across the former 50-row cutoff',async()=>{
  const {db,sqlite}=fixture();
  try {
    sqlite.exec(`CREATE TABLE seller_profiles(id TEXT,application_reference,legal_name,trading_name,
      representative_name,support_email,support_phone,district,tax_mode,applicant_type,status,created_at);
      CREATE TABLE seller_participation_profiles(seller_id,participation_route,application_stage);
      CREATE TABLE seller_documents(id,seller_id,uploaded_at);
      INSERT INTO seller_documents VALUES('doc','2',201);
      INSERT INTO audit_logs VALUES('a','1','seller','seller.registration.updated',200),
        ('b','3','seller','seller.application.review_started',500),('c','4','seller','draft.saved',600);`);
    for(let id=1;id<=65;id++)sqlite.prepare("INSERT INTO seller_profiles(id,status,created_at) VALUES(?,'submitted',?)").run(String(id),id);
    const first=await listSellerApplicationsForReview(db,20);
    assert.equal(first[0].total,65);
    assert.deepEqual(first.slice(0,3).map(r=>r.id),['2','1','65']);
    assert.equal(applicationActivity('2',2,first[0]).label,'Document uploaded');
    assert.equal((await listSellerApplicationsForReview(db,20,1,true))[0].id,'1');
    assert.equal((await listSellerApplicationsForReview(db,20,4)).length,5);
  }finally{sqlite.close();}
});

void test('Care merges replies and returns, excluding answered, closed and waiting cases from overdue',async()=>{
  const {db,sqlite}=fixture();
  try {
    sqlite.exec(`CREATE TABLE orders(id,order_number);
      CREATE TABLE order_items(id,product_name_snapshot,seller_name_snapshot);
      CREATE TABLE return_requests(id,reference_number,reason,status,requested_at,updated_at,order_item_id);
      CREATE TABLE return_handling(case_id,waiting_for,first_action_at,first_due_at,next_update_at);
      CREATE TABLE complaints(id,reference_number,subject,status,created_at,updated_at,order_id,waiting_for,first_action_at,first_due_at,next_update_at);
      INSERT INTO orders VALUES(1,'O1');
      INSERT INTO order_items VALUES(1,'Cup','Demo');
      INSERT INTO return_requests VALUES('r','R1','damaged','requested',5,5,1);
      INSERT INTO return_handling VALUES('r','none',NULL,10,NULL);
      INSERT INTO complaints VALUES('c','C1','Cup','investigating',1,30,1,'none',3,4,55),
        ('w','C2','Cup','waiting_customer',2,20,1,'customer',NULL,6,NULL),
        ('x','C3','Cup','resolved',1,45,1,'none',NULL,3,NULL);
      INSERT INTO audit_logs VALUES('a','c','complaint','complaint.customer.replied',30);`);
    const queue=await readCareQueue(db,'open',false,1,50);
    assert.deepEqual(queue.rows.map(r=>r.id),['c','w','r']);
    assert.equal(queue.rows[0].reply,1);
    assert.equal(queue.counts.overdueCount,1);
    assert.deepEqual((await readCareQueue(db,'overdue',false,1,50)).rows.map(r=>r.id),['r']);
  }finally{sqlite.close();}
});
