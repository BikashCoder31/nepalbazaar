// Two disposable database fixtures. No connection options or existing database are accepted.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
const read=file=>readFileSync(file,'utf8');
const base=`
CREATE TABLE users (id VARCHAR(191) PRIMARY KEY,status VARCHAR(20));
CREATE TABLE user_roles (user_id VARCHAR(191),role VARCHAR(20));
CREATE TABLE products (id VARCHAR(191) PRIMARY KEY,seller_id VARCHAR(40),status VARCHAR(40));
CREATE TABLE managed_clearance_evidence_intents(id TEXT,object_key TEXT,seller_id TEXT,uploaded_by TEXT);
CREATE TABLE managed_clearance_evidence_files(id TEXT);
CREATE TABLE managed_live_clearances(company_scope_digest TEXT,effective_from TEXT,evidence_ids_json TEXT,external_reference TEXT,financial_scope_id TEXT,id TEXT,issued_at TEXT,issuer TEXT,issuer_model TEXT,issuer_scope_digest TEXT,material_scope_digest TEXT,model TEXT,owner_id TEXT,reason TEXT,request_id TEXT,reviewed_at TEXT,reviewed_by TEXT,revision TEXT,revocation_reason TEXT,revoked_at TEXT,revoked_by TEXT,scope_json TEXT,seller_id TEXT,state TEXT,valid_until TEXT);
CREATE TABLE managed_live_activation_decisions(actor_id TEXT,seller_id TEXT,owner_id TEXT,source_json TEXT,created_at BIGINT,id VARCHAR(40));
CREATE TABLE managed_entitlements(id VARCHAR(40),snapshot_id VARCHAR(40));
CREATE TABLE managed_commercial_snapshots(id VARCHAR(40),record_kind VARCHAR(40),seller_id VARCHAR(40),order_item_id VARCHAR(40),live_activation_decision_id VARCHAR(40),live_customer_id VARCHAR(40));
CREATE TABLE seller_recovery_repayment_attributions(actor_id TEXT,amount_paisa TEXT,case_id TEXT,case_revision TEXT,evidence_reference TEXT,owner_user_id TEXT,payer_user_id TEXT,public_message TEXT,reason TEXT,receipt_id TEXT,receipt_revision TEXT);
CREATE TABLE seller_recovery_payout_retirements(actor_id TEXT,case_id TEXT,case_revision TEXT,original_amount_paisa TEXT,original_destination TEXT,original_status TEXT,original_updated_at TEXT,payout_id TEXT,payout_model TEXT,seller_id TEXT);
CREATE TABLE seller_recovery_partial_sources(actor_id TEXT,case_id TEXT,case_revision TEXT,refund_id TEXT,seller_id TEXT);
CREATE TABLE seller_recovery_company_deductions(actor_id TEXT,amount_paisa TEXT,case_id TEXT,case_revision TEXT,kind TEXT,native_deduction_paisa TEXT,payout_id TEXT,refund_id TEXT,scope_id TEXT,seller_id TEXT,source_json TEXT);
CREATE TABLE seller_recovery_unpaid_corrections(actor_id TEXT,case_id TEXT,case_revision TEXT,original_charge_paisa TEXT,previous_restored_paisa TEXT);
CREATE TABLE seller_recovery_carrier_reviews(actor_id TEXT,amount_paisa TEXT,case_id TEXT,case_revision TEXT,receipt_id TEXT,receipt_revision TEXT,resolved_disputed_paisa TEXT,restored_paisa TEXT);
CREATE TABLE seller_recovery_payout_return_reviews(actor_id TEXT,amount_paisa TEXT,case_id TEXT,case_revision TEXT,payout_model TEXT,principal_excess_paisa TEXT,receipt_id TEXT,receipt_revision TEXT,resolved_disputed_paisa TEXT,restored_paisa TEXT);
CREATE TABLE seller_recovery_carrier_unpaid_reviews(actor_id TEXT,case_id TEXT,case_revision TEXT,receipt_id TEXT,receipt_revision TEXT);
CREATE TABLE seller_recovery_cases(id VARCHAR(40),seller_id VARCHAR(40),revision INT);
CREATE TABLE seller_recovery_calculation_reviews(id VARCHAR(40),case_id VARCHAR(40));
CREATE TABLE seller_recovery_calculation_answers(review_id VARCHAR(40),case_id VARCHAR(40),case_revision INT,actor_id VARCHAR(40));
INSERT INTO seller_recovery_cases VALUES('case','s',3);
INSERT INTO seller_recovery_calculation_reviews VALUES('question','case');
CREATE TABLE product_publication_links(product_id VARCHAR(40),draft_id VARCHAR(40));
CREATE TABLE product_intake_drafts(id VARCHAR(40),owner_id VARCHAR(40));
CREATE TABLE product_publication_heads(product_id VARCHAR(40),current_version_id VARCHAR(40));
CREATE TABLE product_availability_states(product_id VARCHAR(40),revision INT,last_event_id VARCHAR(40),owner_paused INT,owner_withdrawn INT,staff_withdrawn INT);
CREATE TABLE product_availability_events(product_id VARCHAR(40),revision INT,previous_event_id VARCHAR(40),kind VARCHAR(40),owner_paused INT,owner_withdrawn INT,staff_withdrawn INT,actor_id VARCHAR(40),public_version_id VARCHAR(40));
INSERT INTO product_publication_links VALUES('p','draft');
INSERT INTO product_intake_drafts VALUES('draft','one');
CREATE TABLE refunds(id VARCHAR(40) PRIMARY KEY,status VARCHAR(40),amount_paisa INT,wallet_credit_paisa INT,referral_discount_paisa INT,promo_discount_paisa INT,processed_by VARCHAR(40),approved_by VARCHAR(40),high_value_approved_by VARCHAR(40),order_id VARCHAR(40),return_request_id VARCHAR(40));
CREATE TABLE orders(id VARCHAR(40),customer_id VARCHAR(40),payment_mode VARCHAR(20));
CREATE TABLE shipping_jobs(id VARCHAR(40),seller_id VARCHAR(40),order_id VARCHAR(40));
CREATE TABLE shipping_parcels(shipping_job_id VARCHAR(40),collected_paisa INT,rider_user_id VARCHAR(40));
CREATE TABLE parcel_cash_records(id VARCHAR(40),shipping_job_id VARCHAR(40),kind VARCHAR(40),status VARCHAR(40),amount_paisa INT,rider_user_id VARCHAR(40),approved_by VARCHAR(40),created_by VARCHAR(40));
CREATE TABLE parcel_courier_costs(id VARCHAR(40),shipping_job_id VARCHAR(40),amount_paisa INT);
CREATE TABLE manual_receipt_uses(id VARCHAR(40),receipt_id VARCHAR(40),kind VARCHAR(40),target_id VARCHAR(40),amount_minor INT,state VARCHAR(40));
CREATE TABLE company_money_receipts(id VARCHAR(40),status VARCHAR(40),currency VARCHAR(40));
CREATE TABLE company_receipt_conflicts(receipt_id VARCHAR(40),user_id VARCHAR(40));
CREATE TABLE cod_company_receipt_allocations(receipt_use_id VARCHAR(40),shipping_job_id VARCHAR(40),receipt_id VARCHAR(40),amount_paisa INT,cash_record_id VARCHAR(40),approved_by VARCHAR(40));
CREATE TABLE cod_approved_deductions(shipping_job_id VARCHAR(40),courier_cost_id VARCHAR(40),amount_paisa INT,party_allocation_json TEXT,approved_by VARCHAR(40));
INSERT INTO shipping_jobs VALUES('job','s','order');
INSERT INTO shipping_parcels VALUES('job',110,NULL);
INSERT INTO parcel_cash_records VALUES('claim','job','remittance','pending',100,NULL,NULL,'two');
INSERT INTO parcel_courier_costs VALUES('cost','job',15);
INSERT INTO manual_receipt_uses VALUES('used','receipt','cod','job',100,'allocated');
INSERT INTO company_money_receipts VALUES('receipt','verified','NPR');
CREATE TABLE return_requests(id VARCHAR(40),requested_by VARCHAR(40));
INSERT INTO orders VALUES ('order','customer','cod');
INSERT INTO return_requests VALUES ('case','customer');
CREATE TABLE staff_permission_profiles(user_id VARCHAR(40),permissions_json TEXT);
CREATE TABLE order_items(order_id VARCHAR(40),seller_id VARCHAR(40),id VARCHAR(40));
CREATE TABLE payouts(id VARCHAR(40),seller_id VARCHAR(40),status VARCHAR(40),amount_paisa INT,processed_by VARCHAR(40),prepared_by VARCHAR(40),approved_by VARCHAR(40));
CREATE TABLE managed_payouts(id VARCHAR(40),seller_id VARCHAR(40),status VARCHAR(40),amount_paisa INT,prepared_by VARCHAR(40),approved_by VARCHAR(40),record_kind VARCHAR(40));
CREATE TABLE payout_entries(payout_id VARCHAR(40),ledger_entry_id VARCHAR(40),released_at INT);
CREATE TABLE seller_ledger_entries(id VARCHAR(40),order_item_id VARCHAR(40));
INSERT INTO payouts VALUES ('cashout','s','prepared',7000,NULL,'two',NULL);
INSERT INTO payout_entries VALUES ('cashout','earning',NULL);
INSERT INTO seller_ledger_entries VALUES ('earning','line');
CREATE TABLE refund_obligations(id VARCHAR(40),source_kind VARCHAR(40),source_id VARCHAR(40),order_id VARCHAR(40),customer_id VARCHAR(40));
CREATE TABLE outgoing_payment_packets(obligation_id VARCHAR(40),state VARCHAR(40),amount_paisa INT,started_by VARCHAR(40),recorded_by VARCHAR(40),bank_at INT,transaction_identity_hash VARCHAR(40),evidence_reference VARCHAR(120));
INSERT INTO refunds VALUES ('refund','approved',65000,5000,0,0,NULL,NULL,NULL,'order','case');
INSERT INTO refund_obligations VALUES ('bill','return_refund','refund','order','customer');
INSERT INTO outgoing_payment_packets VALUES ('bill','processing',60000,'two',NULL,NULL,NULL,NULL);
INSERT INTO order_items VALUES ('order','s','line');
INSERT INTO staff_permission_profiles VALUES ('two','[]');
CREATE TABLE seller_profiles (id VARCHAR(191) PRIMARY KEY,user_id VARCHAR(191),legal_name TEXT,applicant_type TEXT,payout_account_reference TEXT);
CREATE TABLE seller_participation_profiles(seller_id TEXT,participation_route TEXT,application_stage TEXT);
CREATE TABLE seller_protected_revisions(seller_id TEXT,identity_revision INT,bank_revision INT);
CREATE TABLE seller_beneficiary_versions(id TEXT,seller_id TEXT,identity_revision INT,verified_by TEXT,document_id TEXT);
CREATE TABLE seller_documents(id TEXT,seller_id TEXT,kind TEXT,status TEXT,reviewed_by TEXT,reviewed_at BIGINT,valid_until BIGINT,uploaded_at BIGINT);
CREATE TABLE managed_payout_allocations (id VARCHAR(191) PRIMARY KEY,actor_id VARCHAR(191),payout_id VARCHAR(191),entitlement_id VARCHAR(191));
CREATE TABLE payout_transfer_packets (id VARCHAR(191) PRIMARY KEY,payout_model VARCHAR(50),registered_payout_id VARCHAR(40),supplier_payment_id VARCHAR(40),seller_id VARCHAR(40),amount_paisa INT,managed_payout_id VARCHAR(191),state VARCHAR(50),prepared_by VARCHAR(191),approved_by VARCHAR(191),recorded_by VARCHAR(191),started_by VARCHAR(191));
INSERT INTO payout_transfer_packets(id,payout_model,registered_payout_id,seller_id,amount_paisa,state,started_by) VALUES ('transfer','registered','cashout','s',7000,'processing','two');
INSERT INTO users VALUES ('one','active'),('two','active');
INSERT INTO user_roles VALUES ('one','super_admin'),('two','admin');
INSERT INTO seller_profiles(id,user_id) VALUES ('s','one');
INSERT INTO products VALUES ('p','s','published');`;
const records=`
INSERT INTO managed_supply_records
(id,seller_id,product_id,quantity_proposed,agreed_unit_paisa,status,possession_status,quality_status,ownership_record_status,risk_record_status,agreement_version,agreement_language,payout_beneficiary_reference,simulation_label,created_by,proposal_request_id,created_at)
VALUES ('proposal','s','p',3,120,'proposed','not_received','not_inspected','not_recorded','not_recorded','a','en','fixture','test','one','r',1);
INSERT INTO seller_route_transition_applications
(id,seller_id,from_route,to_route,status,legal_name,registration_authority,registration_number,tax_mode,tax_registration_number,evidence_references_json,agreement_version,agreement_language,agreement_accepted_at,requested_by,request_id,version,created_at,updated_at)
VALUES ('change-one','s','managed_maker','registered_seller','submitted','Test Shop','Test office','1','PAN','111111111','[]','a','en',1,'one','r2',1,1,1);`;
const tables=['shipping_jobs','shipping_parcels','parcel_cash_records','parcel_courier_costs','manual_receipt_uses',
 'company_money_receipts','company_receipt_conflicts','cod_company_receipt_allocations','cod_approved_deductions',
 'seller_recovery_repayment_attributions','managed_clearance_evidence_intents','managed_clearance_evidence_files','managed_live_clearances','managed_live_activation_decisions','seller_recovery_payout_retirements','seller_recovery_partial_sources','seller_recovery_company_deductions','seller_recovery_unpaid_corrections','seller_recovery_carrier_reviews','seller_recovery_payout_return_reviews','seller_recovery_carrier_unpaid_reviews','seller_recovery_cases','seller_recovery_calculation_reviews','seller_recovery_calculation_answers','product_publication_links','product_intake_drafts','product_publication_heads','product_availability_states','product_availability_events','payouts','managed_payouts','payout_entries','seller_ledger_entries','managed_supplier_payments','managed_supplier_obligations','orders','return_requests','refunds','staff_permission_profiles','order_items','refund_obligations','outgoing_payment_packets','managed_supply_records','seller_route_transition_applications','seller_profiles','products','users','user_roles','payout_transfer_packets','managed_payout_allocations'];
const decide="UPDATE managed_supply_records SET decided_by=created_by WHERE id='proposal';";
const review="UPDATE seller_route_transition_applications SET reviewed_by=requested_by WHERE id='change-one';";
const sha=rows=>createHash('sha256').update(JSON.stringify(rows)).digest('hex');
function checkMakerDocuments(run){
  run(`INSERT INTO users VALUES ('maker','active');
    INSERT INTO user_roles VALUES ('maker','customer'),('maker','admin');
    INSERT INTO seller_profiles VALUES ('clay','maker','Test Pottery','person','BENEFICIARY:test-bank');
    INSERT INTO seller_participation_profiles VALUES ('clay','managed_maker','active');
    INSERT INTO seller_protected_revisions VALUES ('clay',1,2);
    INSERT INTO seller_documents VALUES ('identity','clay','representative_identity','verified','maker',1,30,1),
      ('pan','clay','pan_certificate','verified','maker',1,30,1);
    INSERT INTO seller_beneficiary_versions VALUES ('test-bank','clay',1,'maker','identity');`);
  const activate = `INSERT INTO managed_live_activation_decisions VALUES ('maker','clay','maker','{"agreementVersion":"managed-supplier-maker-2026-10-20-v2"}',10,'clay-open');`;
  const clear = bank => `INSERT INTO managed_live_clearances(id,seller_id,owner_id,reviewed_at,reviewed_by,scope_json)
    VALUES ('check','clay','maker',10,'maker','${JSON.stringify({
      sources:{identityRevision:1,bankRevision:2,payeeSource:'seller_identity',bankReference:null,beneficiaryVersionId:bank},
      material:{sellerId:'clay',ownerId:'maker',beneficiaryIdentity:{holder:'Test Pottery',ownershipBasis:'same_person'}},
    })}');`;
  const blocked = statement => assert.throws(()=>run(statement), /managed_live_current_source_required/);
  for(const statement of [activate,clear(null),clear('test-bank')])blocked(statement);
  run("UPDATE user_roles SET role='super_admin' WHERE user_id='maker' AND role='admin';");
  run(clear(null)+clear('test-bank')+activate);
  run("UPDATE seller_documents SET valid_until=9 WHERE id='pan';");
  blocked(activate);
  run("UPDATE seller_documents SET valid_until=9 WHERE id='identity';");
  blocked(clear(null));
  blocked(clear('test-bank'));
  run("UPDATE seller_documents SET valid_until=30; UPDATE users SET status='suspended' WHERE id='maker';");
  for(const statement of [activate,clear(null),clear('test-bank')])blocked(statement);
}
function compare(run,sql,upgrade,readRows){
  run(sql);
  assert.throws(()=>run(decide),/constraint/i);
  assert.throws(()=>run(review),/constraint/i);
  const digest=()=>Object.fromEntries(tables.map(table=>{
    const rows=readRows('SELECT * FROM '+table+' ORDER BY 1;');
    return [table,[rows.length,sha(rows)]];
  }));
  const before=digest();
  run(upgrade);
  const after=digest();
  assert.deepEqual(before,after);
  console.log(JSON.stringify({before,after}));
  checkMakerDocuments(run);
  const match="INSERT INTO cod_company_receipt_allocations VALUES('used','job','receipt',100,'claim','two');";
  const deduct=`INSERT INTO cod_approved_deductions VALUES('job','cost',10,'{"party":"company"}','two');`;
  const blockedCash=()=>{
    assert.throws(()=>run(match),/cod_actual_receipt_required/);
    assert.throws(()=>run(deduct),/cod_authorized_company_cost_required/);
  };
  blockedCash();
  run(`UPDATE staff_permission_profiles SET permissions_json='["job.cash"]'; UPDATE users SET status='disabled' WHERE id='two';`);
  blockedCash();
  run("UPDATE users SET status='active' WHERE id='two'; UPDATE orders SET customer_id='two';");
  blockedCash();
  run("UPDATE orders SET customer_id='customer'; UPDATE seller_profiles SET user_id='two';");
  blockedCash();
  run("UPDATE seller_profiles SET user_id='one'; UPDATE shipping_parcels SET rider_user_id='two';");
  blockedCash();
  run("UPDATE shipping_parcels SET rider_user_id=NULL; UPDATE company_money_receipts SET status='pending';");
  assert.throws(()=>run(match),/cod_actual_receipt_required/);
  run("UPDATE company_money_receipts SET status='verified';");
  assert.throws(()=>run(match.replace(',100,',',99,')),/cod_actual_receipt_required/);
  const post="UPDATE parcel_cash_records SET status='posted',approved_by='two' WHERE id='claim';";
  assert.throws(()=>run(post),/parcel_cash_records_approval_requires/);
  run(match);
  run("UPDATE parcel_cash_records SET rider_user_id='two';");
  assert.throws(()=>run(post),/parcel_cash_records_approval_requires/);
  run("UPDATE parcel_cash_records SET rider_user_id=NULL;");
  run(post);
  assert.throws(()=>run(deduct.replace(',10,',',11,')),/cod_collection_allocation_exceeded/);
  run(deduct);
  run("UPDATE staff_permission_profiles SET permissions_json='[]';");
  const approve="UPDATE refunds SET approved_by='two',high_value_approved_by='two' WHERE id='refund';";
  const insert="INSERT INTO refunds VALUES('large','approved',65000,5000,0,0,NULL,'two','two','order','case');";
  const denied=()=>{for(const sql of [approve,insert])assert.throws(()=>run(sql),/refunds_approval_requires_active_super_admin/);};
  denied();
  run(`UPDATE staff_permission_profiles SET permissions_json='["job.refunds"]'; UPDATE orders SET customer_id='two';`);
  denied();
  run("UPDATE orders SET customer_id='customer';UPDATE seller_profiles SET user_id='two';");
  denied();
  run("UPDATE seller_profiles SET user_id='one';UPDATE return_requests SET requested_by='two';");
  denied();
  run("UPDATE return_requests SET requested_by='customer';UPDATE users SET status='suspended' WHERE id='two';");
  denied();
  run("UPDATE users SET status='active' WHERE id='two';"+approve+insert);
  run("UPDATE staff_permission_profiles SET permissions_json='[]';");
  const startRefund="UPDATE refunds SET status='processing',processed_by='two' WHERE id='refund';";
  const blocked=()=>assert.throws(()=>run(startRefund),/refund_requires_actual_execution_packet/);
  blocked();
  run(`UPDATE staff_permission_profiles SET permissions_json='["job.refunds"]';UPDATE refund_obligations SET customer_id='two';`);
  blocked();
  run("UPDATE refund_obligations SET customer_id='customer'; UPDATE seller_profiles SET user_id='two';");
  blocked();
  run("UPDATE seller_profiles SET user_id='one'; UPDATE outgoing_payment_packets SET amount_paisa=60001;");
  blocked();
  run("UPDATE outgoing_payment_packets SET amount_paisa=60000;");
  run(startRefund);
  run("UPDATE outgoing_payment_packets SET state='paid',recorded_by='two';");
  const finishRefund="UPDATE refunds SET status='paid' WHERE id='refund';";
  assert.throws(()=>run(finishRefund),/refund_requires_actual_execution_packet/);
  run("UPDATE outgoing_payment_packets SET bank_at=1,transaction_identity_hash='fictional-id',evidence_reference='fictional-reference';");
  run(finishRefund);
  // Only this assigned staff member may approve the exact registered transfer.
  const approvePayout="UPDATE payouts SET status='approved',approved_by='two' WHERE id='cashout';";
  const makeManaged="INSERT INTO managed_payouts VALUES('maker-pay','s','approved',7000,'two','two','live');";
  const blockRegistered=()=>assert.throws(()=>run(approvePayout),/payouts_approval_requires_active_super_admin/);
  const blockManaged=()=>assert.throws(()=>run(makeManaged),/managed_(payouts_approval|live_payout_independent_actor)/);
  run("UPDATE payout_transfer_packets SET state='approved',approved_by='two';");
  blockRegistered();
  blockManaged();
  run(`UPDATE staff_permission_profiles SET permissions_json='["job.payouts"]';UPDATE users SET status='suspended' WHERE id='two';`);
  blockRegistered();
  blockManaged();
  run("UPDATE users SET status='active' WHERE id='two'; UPDATE seller_profiles SET user_id='two' WHERE id='s';");
  blockRegistered();
  blockManaged();
  run("UPDATE seller_profiles SET user_id='one' WHERE id='s'; UPDATE orders SET customer_id='two';");
  blockRegistered();
  run("UPDATE orders SET customer_id='customer'; UPDATE payout_transfer_packets SET amount_paisa=7001;");
  blockRegistered();
  run("UPDATE payout_transfer_packets SET amount_paisa=7000,state='prepared';");
  blockRegistered();
  run("UPDATE payout_transfer_packets SET state='approved';");
  run(approvePayout);
  run(makeManaged);
  run(`UPDATE payout_transfer_packets SET state='processing';UPDATE staff_permission_profiles SET permissions_json='["job.refunds"]';`);
  const pay="UPDATE payouts SET status='processing',processed_by='two' WHERE id='cashout';";
  const denyPay=()=>assert.throws(()=>run(pay),/payout_requires_actual_execution_packet/);
  denyPay();
  run(`UPDATE staff_permission_profiles SET permissions_json='["job.payouts"]';UPDATE orders SET customer_id='two';`);
  denyPay();
  run("UPDATE orders SET customer_id='customer'; UPDATE seller_profiles SET user_id='two';");
  denyPay();
  run("UPDATE seller_profiles SET user_id='one'; UPDATE payouts SET amount_paisa=7001;");
  denyPay();
  run("UPDATE payouts SET amount_paisa=7000;");
  run(pay);
  assert.throws(()=>run("UPDATE payouts SET status='paid';"),/payout_requires_actual_execution_packet/);
  const answer=(actor,revision)=>"INSERT INTO seller_recovery_calculation_answers VALUES('question','case',"+revision+",'"+actor+"');";
  assert.throws(()=>run(answer('two',3)),/recovery_calculation_current_reviewer_required/);
  assert.throws(()=>run(answer('one',2)),/recovery_calculation_current_reviewer_required/);
  run(answer('one',3));
  const withdraw=actor=>"INSERT INTO product_availability_events VALUES('p',0,NULL,'staff_withdraw',0,0,1,'"+actor+"',NULL);";
  const denyWithdrawal=()=>assert.throws(()=>run(withdraw('two')),/availability_event_source/);
  run(withdraw('one'));
  denyWithdrawal();
  run('UPDATE staff_permission_profiles SET permissions_json=\'["job.products"]\'; UPDATE seller_profiles SET user_id=\'two\';');
  denyWithdrawal();
  run("UPDATE seller_profiles SET user_id='one'; UPDATE product_intake_drafts SET owner_id='two';");
  denyWithdrawal();
  run("UPDATE product_intake_drafts SET owner_id='one';");
  run(withdraw('two'));
  run(decide+review);
  run("UPDATE users SET status='suspended' WHERE id='one'; UPDATE managed_supply_records SET decided_by=NULL;");
  assert.throws(()=>run(decide),/active_super_admin_required/);
  run("UPDATE seller_route_transition_applications SET requested_by='two',reviewed_by=NULL;");
  assert.throws(()=>run(review),/active_super_admin_required/);
  assert.throws(()=>run('UPDATE managed_supply_records SET quantity_proposed=-1;'),/constraint/i);
}
const d1=new DatabaseSync(':memory:');
const upgrade=read('drizzle/0181_single_super_admin_reviews.sql');
const oldTriggers=Array.from(upgrade.matchAll(/DROP TRIGGER (\w+);/g),m=>'CREATE TRIGGER '+m[1]+' BEFORE INSERT ON payout_transfer_packets BEGIN SELECT 1; END;').join('\n');
try{
 const schema=base+read('drizzle/0054_managed_fixed_supply.sql')+
    'ALTER TABLE seller_route_transition_applications ADD COLUMN registered_terms_snapshot_json TEXT CHECK(registered_terms_snapshot_json IS NULL OR json_valid(registered_terms_snapshot_json));'+oldTriggers+records;
 compare(q=>d1.exec(q),schema,'PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE;\n'+upgrade+'\nCOMMIT; PRAGMA foreign_keys=ON;',q=>d1.prepare(q).all());
 assert.deepEqual(d1.prepare('PRAGMA foreign_key_check').all(),[]);
 console.log('SQLite passed');
}finally{d1.close();}
if(process.argv.includes('--mariadb')){
 const name='hb-roles-'+randomUUID();
 execFileSync('docker',['run','--detach','--rm','--network','none','--name',name,'--tmpfs','/var/lib/mysql','-e','MARIADB_ALLOW_EMPTY_ROOT_PASSWORD=1','mariadb:10.11.20','--skip-networking','--character-set-server=utf8mb4','--collation-server=utf8mb4_unicode_ci']);
 try{
   const run=(sql,db=true)=>execFileSync('docker',['exec','-i',name,'mariadb','-uroot','--batch','--skip-column-names',...(db?['isolated']:[])],{encoding:'utf8',input:sql,stdio:'pipe'});
   // The entry point briefly starts a temporary server before handing over to mariadbd.
   for(let i=0;;i++) {
     try {
       const pidOne=execFileSync('docker',['exec',name,'cat','/proc/1/comm'],{encoding:'utf8'}).trim();
       if(pidOne!=='mariadbd') throw new Error('Waiting for isolated MariaDB.');
       run('CREATE DATABASE isolated;',false);
       break;
     } catch(error) {
       if(i===60)throw error;
       await new Promise(r=>setTimeout(r,500));
     }
   }
   const schema=base+read('deployment/babal/mariadb-managed-fixed-supply.sql').split('\n').filter(line=>/^CREATE TABLE IF NOT EXISTS .(managed_supply_records|managed_supplier_obligations|managed_supplier_payments|seller_route_transition_applications). /.test(line)).join('\n')+records;
   // The real 0180 approval guard anchors the replacement refund checks.
   const original=read('deployment/babal/mariadb-single-super-admin-approvals.sql')
     .split('\n').find(line=>line.startsWith('CREATE TRIGGER refunds_single_sa_update '));
   assert.ok(original);
   const previous=schema+'\nDELIMITER $$\n'+original+'\nDELIMITER ;\n';
   compare(run,previous,read('deployment/babal/mariadb-single-super-admin-reviews.sql'),q=>run(q).trim().split('\n').filter(Boolean));
   console.log('MariaDB passed');
 }finally{execFileSync('docker',['stop',name]);}
}
