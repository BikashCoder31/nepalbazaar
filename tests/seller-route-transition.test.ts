import { registerTransitionFixture,submitRegisteredTransitionFixture as submitRegisteredSellerTransition } from './helpers/registered-transition-fixture';
import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {DatabaseSync,type SQLInputValue,type StatementSync} from 'node:sqlite';import test from 'node:test';
import {applyDueRouteTransitions,reviewRouteTransition} from '../lib/managed-commerce/route-transition';import {resolveRuntimeEnvironment} from '../lib/staging/environment';
import { createHash } from 'node:crypto';
import {getRegisteredSellerTerms,retainedRegisteredSellerTerms,prepareSellerCommissionAcceptance} from '../lib/db/repositories/marketplace-settings';
import { getArchivedLegalPolicy } from '../lib/content/legal-policies';
class S{private v:SQLInputValue[]=[];constructor(private s:StatementSync){}bind(...v:SQLInputValue[]){this.v=v;return this;}async first<T>(){return (this.s.get(...this.v) as T|undefined)??null;}async all<T>(){return{results:this.s.all(...this.v) as T[]};}async run(){const r=this.s.run(...this.v);return{success:true,meta:{changes:Number(r.changes)},results:[]};}}
class D{constructor(private d:DatabaseSync){}prepare(q:string){return new S(this.d.prepare(q));}async batch(rows:readonly S[]){this.d.exec('BEGIN');try{const out=[];for(const r of rows)out.push(await r.run());this.d.exec('COMMIT');return out;}catch(e){this.d.exec('ROLLBACK');throw e;}}}
const environment=resolveRuntimeEnvironment({runtimeEnvironment:'local_staging',appOrigin:'http://127.0.0.1:4173'});

function consentContext({agreementVersion,commissionSettingVersionId,commissionBps,document}: Parameters<typeof retainedRegisteredSellerTerms>[1]) {
  return createHash('sha256').update(JSON.stringify({agreementVersion,commissionSettingVersionId,commissionBps,document})).digest('hex');
}

for (const priorBrand of [false, true]) {
  void test(`registered transitions preserve pre-clarification consent ${priorBrand ? 'with the former brand spelling' : 'when already scheduled'}`, async () => {
    const f=await fixture();
    try {
      const id=await submitRegisteredSellerTransition(f.database,{sellerId:'seller',actorId:'maker',legalName:'Registered Craft Firm',registrationAuthority:'Cottage Office',registrationNumber:'REG-001',taxMode:'PAN',taxRegistrationNumber:'PAN-001',evidenceReferences:['private-doc-1'],agreementVersion:'SIM-REGISTERED-V1',agreementLanguage:'en',agreementAcceptedAt:100,requestId:'prior-submit',now:100,environment});
      const approve=()=>reviewRouteTransition(f.database,{applicationId:id,actorId:'reviewer',action:'approve',reason:'SIMULATED prior agreement application review',effectiveAt:500,requestId:'prior-approve',now:200,environment});
      if (!priorBrand) await approve();

      const row=f.sqlite.prepare('SELECT registered_terms_snapshot_json AS json FROM seller_route_transition_applications WHERE id=?').get(id)!;
      const saved=JSON.parse(String(row.json));
      const archivedBrand=getArchivedLegalPolicy('0b923645ace01cc06a872780f4109f64e115ebdf0526f17128ef2557d0ce4799');
      assert.ok(archivedBrand);
      saved.document=priorBrand ? archivedBrand.body : archivedBrand.body.replace(/\bHastaBazaar\b/g,'Hastabazaar');
      saved.context=consentContext(saved);
      saved.settlementTermsReference=`registered-seller-agreement:${saved.context}`;
      const historical=JSON.stringify(saved);
      f.sqlite.prepare('UPDATE seller_route_transition_applications SET registered_terms_snapshot_json=? WHERE id=?').run(historical,id);

      const current=await getRegisteredSellerTerms(f.database,200);
      assert.notEqual(current.context,saved.context);
      assert.deepEqual(await retainedRegisteredSellerTerms(current,saved),{...current,document:saved.document,context:saved.context});
      for (const changed of [
        {...saved,document:saved.document+' New obligation'},
        {...saved,agreementVersion:'different'},
        {...saved,commissionBps:1000},
        {...saved,commissionSettingVersionId:'different'},
        {...saved,document:current.document.replace(/\bHastabazaar\b/g,'HastaBazaar')},
      ]) {
        assert.equal(await retainedRegisteredSellerTerms(current,{...changed,context:consentContext(changed)}),null);
      }
      assert.equal(await retainedRegisteredSellerTerms(current,{...saved,context:current.context}),null);
      await assert.rejects(()=>prepareSellerCommissionAcceptance(f.database,{sellerId:'seller',actorId:'maker',context:saved.context,requestId:'fresh-old-context',now:200,mode:'application'}),/changed/);

      if (priorBrand) await approve();
      assert.equal(await applyDueRouteTransitions(f.database,500,environment),1);
      assert.equal(f.sqlite.prepare('SELECT registered_terms_snapshot_json AS json FROM seller_route_transition_applications WHERE id=?').get(id)!.json,historical);
      assert.equal(f.sqlite.prepare('SELECT settlement_terms_reference AS ref FROM seller_profiles WHERE id=?').get('seller')!.ref,saved.settlementTermsReference);
    } finally { f.sqlite.close(); }
  });
}
async function fixture(){const sqlite=new DatabaseSync(':memory:');sqlite.exec(`PRAGMA foreign_keys=ON;CREATE TABLE users(id TEXT PRIMARY KEY,status TEXT NOT NULL);CREATE TABLE user_roles(user_id TEXT,role TEXT,PRIMARY KEY(user_id,role));CREATE TABLE seller_profiles(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,legal_name TEXT,registration_authority TEXT,registration_number TEXT,tax_mode TEXT,tax_registration_number TEXT,seller_agreement_version TEXT,seller_agreement_accepted_at INTEGER,updated_at INTEGER);CREATE TABLE seller_participation_profiles(seller_id TEXT PRIMARY KEY,participation_route TEXT,application_stage TEXT,commercial_model TEXT,version INTEGER,updated_at INTEGER);CREATE TABLE products(id TEXT PRIMARY KEY,seller_id TEXT);CREATE TABLE business_setting_versions(id TEXT PRIMARY KEY);CREATE TABLE audit_logs(id TEXT PRIMARY KEY,actor_id TEXT,action TEXT,subject_type TEXT,subject_id TEXT,reason TEXT,previous_json TEXT,next_json TEXT,request_id TEXT UNIQUE,ip_hash TEXT,created_at INTEGER);INSERT INTO users VALUES('maker','active'),('reviewer','active');INSERT INTO user_roles VALUES('reviewer','super_admin');INSERT INTO seller_profiles VALUES('seller','maker','Original Maker','','','NONE','',NULL,NULL,1);INSERT INTO seller_participation_profiles VALUES('seller','managed_maker','active','managed_sale_linked_percentage_v1',1,1);INSERT INTO products VALUES('product','seller');`);sqlite.exec((await readFile(new URL('../drizzle/0054_managed_fixed_supply.sql',import.meta.url),'utf8')).replaceAll('--> statement-breakpoint',''));const database=new D(sqlite) as unknown as D1Database;registerTransitionFixture(database,sqlite);return{sqlite,database};}

void test('managed maker transition is reviewed, future-effective and preserves stable identity',async()=>{const f=await fixture();try{const id=await submitRegisteredSellerTransition(f.database,{sellerId:'seller',actorId:'maker',legalName:'Registered Craft Firm',registrationAuthority:'Cottage Office',registrationNumber:'REG-001',taxMode:'PAN',taxRegistrationNumber:'PAN-001',evidenceReferences:['private-doc-1'],agreementVersion:'SIM-REGISTERED-V1',agreementLanguage:'ne',agreementAcceptedAt:100,requestId:'submit',now:100,environment});assert.equal((f.sqlite.prepare("SELECT participation_route AS route FROM seller_participation_profiles").get() as {route:string}).route,'managed_maker');await reviewRouteTransition(f.database,{applicationId:id,actorId:'reviewer',action:'approve',reason:'SIMULATED registration and agreement review',effectiveAt:500,requestId:'approve',now:200,environment});assert.equal(await applyDueRouteTransitions(f.database,499,environment),0);assert.equal(await applyDueRouteTransitions(f.database,500,environment),1);const profile=f.sqlite.prepare('SELECT id,legal_name AS legalName,registration_number AS registrationNumber FROM seller_profiles').get() as {id:string;legalName:string;registrationNumber:string};assert.deepEqual({...profile},{id:'seller',legalName:'Registered Craft Firm',registrationNumber:'REG-001'});const participation=f.sqlite.prepare('SELECT participation_route AS route,commercial_model AS model FROM seller_participation_profiles').get() as {route:string;model:string|null};assert.deepEqual({...participation},{route:'registered_seller',model:null});assert.equal((f.sqlite.prepare('SELECT seller_id AS sellerId FROM products').get() as {sellerId:string}).sellerId,'seller');}finally{f.sqlite.close();}});

void test('editing registration data cannot switch route and self-approval is rejected',async()=>{const f=await fixture();try{const id=await submitRegisteredSellerTransition(f.database,{sellerId:'seller',actorId:'maker',legalName:'Registered Craft Firm',registrationAuthority:'Cottage Office',registrationNumber:'REG-002',taxMode:'VAT',taxRegistrationNumber:'VAT-002',evidenceReferences:['private-doc-2'],agreementVersion:'SIM-REGISTERED-V1',agreementLanguage:'en',agreementAcceptedAt:100,requestId:'submit-2',now:100,environment});await assert.rejects(reviewRouteTransition(f.database,{applicationId:id,actorId:'maker',action:'approve',reason:'Attempted self approval is not allowed',effectiveAt:300,requestId:'bad-approve',now:200,environment}),/different active Super Admin|Current staff permission/i);assert.equal((f.sqlite.prepare('SELECT participation_route AS route FROM seller_participation_profiles').get() as {route:string}).route,'managed_maker');}finally{f.sqlite.close();}});
