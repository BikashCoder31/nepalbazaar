import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { sqlStatements } from '../scripts/testing/verify-current-native.mjs';
import mysql, { type Pool } from 'mysql2/promise';
import { stagingNativeFixture } from './helpers/staging-native-fixture';
import { historicalCommissionDatabase } from './helpers/commission-database';
import { assertBillingProductWorkflow } from './helpers/billing-workflow-scenario';

const enabled=process.env.HATSKALA_STAGING_NATIVE==='1';
const pools:Pool[]=[], originalCreatePool=mysql.createPool;
if(enabled) {
  await stagingNativeFixture();
  mysql.createPool=((...args:Parameters<typeof originalCreatePool>)=>{const pool=originalCreatePool(...args);pools.push(pool);return pool;}) as typeof originalCreatePool;
}
after(async()=>{mysql.createPool=originalCreatePool;for(const pool of pools)await pool.end();});

void test('native MariaDB product revision, checkout and delivery preserve captured billing identities, totals and populated accounting', {skip:!enabled}, async()=>{
  const {env}=await import('../lib/runtime/node-bindings'); const db=env.DB;
  // The release runner creates an empty, owned schema for this test file.
  // Copy only this test's explicit synthetic baseline, never retained local data.
  assert.equal(Number((await db.prepare('SELECT COUNT(*) AS n FROM users').first<{n:number}>())!.n),0);
  // The native runner starts each file on the pre-owner schema. Apply the
  // reviewed invoice migration only inside this attested empty test database.
  const manifest = JSON.parse(await readFile('deployment/babal/release-manifest.json','utf8'));
  const migration = manifest.ownerAppliedMigrations.find((entry:{path:string}) => entry.path==='deployment/babal/mariadb-shop-invoices.sql');
  assert.ok(migration?.requiresWriterPause);
  const source = await readFile('deployment/babal/mariadb-shop-invoices.sql');
  assert.equal(createHash('sha256').update(source).digest('hex'),migration.sha256);
  const connection = await mysql.createConnection(await stagingNativeFixture());
  try {
    for(const sql of sqlStatements(new TextDecoder().decode(source))) await connection.query(sql);
  } finally { await connection.end(); }
  const fixture=await historicalCommissionDatabase(true);
  try {
    for(const table of ['users','user_roles','seller_profiles','business_setting_versions','seller_agreement_acceptance_history']) {
      for(const row of fixture.sqlite.prepare(`SELECT * FROM ${table}`).all()) {
        // Billing does not opt in to per-customer COD calls. The native release
        // fixture also runs before the owner applies that optional migration.
        if(table==='users' && Object.hasOwn(row,'cod_confirmation_required')) {
          assert.equal(row.cod_confirmation_required,0);
          delete row.cod_confirmation_required;
        }
        const columns=Object.keys(row);
        await db.prepare(`INSERT INTO ${table} (${columns.map(column=>'`'+column+'`').join(',')}) VALUES (${columns.map(()=>'?').join(',')})`).bind(...Object.values(row)).run();
      }
    }
  } finally {await fixture.dispose();}
  await assertBillingProductWorkflow(db);
  const invoice = await db.prepare("SELECT invoice_number AS number, barcode_payload AS barcode FROM managed_invoice_groups WHERE record_kind='live'").first<{number:string;barcode:string}>();
  assert.equal(invoice?.number,'HB-01');
  assert.equal(invoice.barcode,invoice.number);
  assert.equal(Number((await db.prepare("SELECT COUNT(*) AS n FROM order_documents WHERE kind='payment_receipt'").first<{n:number}>())!.n),1);
});
