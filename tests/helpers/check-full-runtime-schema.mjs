// Deliberately run outside the legacy test preload, which hides owner-applied
// files from older fixtures. This must see the same directory as npm run dev.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { inspectCurrentRuntimeSchema } from '../../lib/operations/runtime-schema-readiness.mjs';

const directory = new URL('../../drizzle/', import.meta.url);
const files = readdirSync(directory).filter(name => /^\d{4}_.+\.sql$/.test(name)).sort();
assert.ok(files.includes('0181_single_super_admin_reviews.sql'));
const database = new DatabaseSync(':memory:');
const readTriggers = () => new Map(database.prepare("SELECT name,sql FROM sqlite_schema WHERE type='trigger'").all().map(row => [row.name, row.sql]));
try {
  database.exec('PRAGMA foreign_keys=OFF');
  let earlier, beforeReviews;
  for (const name of files) {
    if (name === '0181_single_super_admin_reviews.sql') beforeReviews = readTriggers();
    database.exec(readFileSync(new URL(name, directory), 'utf8'));
    if (name === '0174_single_super_admin_conflict_decisions.sql') earlier = readTriggers();
  }
  const current = readTriggers();
  const full = inspectCurrentRuntimeSchema(database, {});
  assert.deepEqual(full.missing, []);
  assert.deepEqual(full.changed, []);
  assert.equal(full.ready, true);

  const replaced = [...current.keys()].filter(name =>
    /^(managed_live_packet_|managed_live_allocation_original_parties$|parcel_cash_records_single_sa_)/.test(name) && earlier.has(name) && earlier.get(name) !== current.get(name));
  assert.equal(replaced.length, 10);
  for (const name of [
    ...replaced,
    'payouts_single_sa_update',
    'managed_payouts_single_sa_insert',
    'managed_live_payout_independent_actor',
    'managed_live_clearance_original',
    'managed_live_activation_document_representative_identity',
    'managed_live_activation_document_pan_certificate',
  ]) {
    database.exec('DROP TRIGGER ' + name);
    const missing = inspectCurrentRuntimeSchema(database, {});
    assert.equal(missing.ready, false);
    assert.deepEqual(missing.missing, ['trigger:' + name]);
    database.exec(beforeReviews.get(name));
    const stale = inspectCurrentRuntimeSchema(database, {});
    assert.equal(stale.ready, false);
    assert.deepEqual(stale.changed, ['trigger:' + name]);
    database.exec('DROP TRIGGER ' + name);
    database.exec(current.get(name));
  }
  assert.equal(inspectCurrentRuntimeSchema(database, {}).ready, true);
} finally {
  database.close();
}
