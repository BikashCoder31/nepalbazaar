import test from 'node:test';
import {localInvoiceDatabase, usesLocalInvoiceNumbers} from '../lib/staging/local-invoice-database';
import assert from 'node:assert/strict';
import {incentiveReportDatabase} from './helpers/incentive-report-database';
import {commercialReadScope,commercialReadReplay} from '../lib/incentives/commercial-read-scope';

void test('request-local reads share only exact SQL/binds/method/column and return independent native row copies',async()=>{
 const f=await incentiveReportDatabase();try{let executed=0;const observed=new Proxy(f.db,{get(target,key){if(key==='prepare')return(sql:string)=>{const statement=target.prepare(sql);const wrap=(raw:D1PreparedStatement):D1PreparedStatement=>new Proxy(raw,{get(value,property){if(property==='bind')return(...bindings:unknown[])=>wrap(value.bind(...bindings));if(property==='first'||property==='all')return(...args:unknown[])=>{executed++;return Reflect.apply(Reflect.get(value,property),value,args);};const field=Reflect.get(value,property);return typeof field==='function'?field.bind(value):field;}});return wrap(statement);};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value;}}),scope=commercialReadScope(observed),sql='SELECT ? first_value,? second_value';const first=await scope.db.prepare(sql).bind(1,'A').first<{first_value:number;second_value:string}>();assert.ok(first);first.first_value=999;assert.equal((await scope.db.prepare(sql).bind(1,'A').first<{first_value:number}>())?.first_value,1);assert.equal(executed,1);assert.equal(await scope.db.prepare(sql).bind(1,'A').first('second_value'),'A');await scope.db.prepare(sql).bind(1,'A').all();assert.equal(executed,3);assert.equal((await scope.db.prepare(sql).bind('1','A').first<{first_value:string}>())?.first_value,'1');assert.equal((await scope.db.prepare(sql).bind(1,'B').first<{second_value:string}>())?.second_value,'B');assert.equal(executed,5);const other=commercialReadScope(observed);await other.db.prepare(sql).bind(1,'A').first();assert.equal(executed,6,'There is no global/cross-request cache.');const reads=await scope.snapshots();assert.equal(reads.length,5);const row=await f.db.prepare(sql).bind(1,'A').all();assert.equal(commercialReadReplay(reads[0],row),'same');assert.equal(commercialReadReplay(reads[0],{...row,results:[{first_value:2,second_value:'A'}]}),'changed');
 }finally{f.dispose();}
});

void test('commercial preview preserves checked local numbering without marking ordinary or MariaDB connections', () => {
  const raw = {} as D1Database;
  const bindings = { HASTABAZAAR_LOCAL_INVOICE_TEST: 'on', HASTABAZAAR_RUNTIME_ENV: 'local_staging',
    APP_ORIGIN: 'http://localhost:3018', NODE_ENV: 'development' };
  const scoped = commercialReadScope(localInvoiceDatabase(raw, bindings));
  assert.equal(usesLocalInvoiceNumbers(scoped.db), true);
  assert.equal(usesLocalInvoiceNumbers(raw), false);
  assert.equal(usesLocalInvoiceNumbers(commercialReadScope(raw).db), false);
  const maria = {dialect:'mariadb'} as unknown as D1Database;
  assert.equal(commercialReadScope(localInvoiceDatabase(maria,bindings)).db, maria);
  assert.equal(usesLocalInvoiceNumbers(maria), false);
});
