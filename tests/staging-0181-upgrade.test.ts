import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  assertStaging0181Pins, staging0181Catalog, staging0181Data,
} from '../scripts/deployment/mariadb-schema-upgrade.mjs';

const runner = fileURLToPath(new URL('../scripts/deployment/mariadb-schema-upgrade.mjs', import.meta.url));
const manifest = JSON.parse(readFileSync(new URL('../deployment/babal/release-manifest.json', import.meta.url), 'utf8'));
manifest.release = 'hastabazaar-release-staging-review';
const step = manifest.ownerAppliedMigrations.at(-1);
const target = 'a'.repeat(64);
const before = 'b'.repeat(64);
const prior = {
  target, after: before,
  release: 'hastabazaar-release-ci-51460074049-1',
  manifestSha256: '6e51f03d2f0cab4ee3588c102cc1b3ad40824cb9aefa4c2ca85741c190dfda87',
};
const previous = { ...manifest, release: prior.release, ownerAppliedMigrations: manifest.ownerAppliedMigrations.slice(0, -1) };
const approval = { target, before, prior, release: manifest.release, writersPaused: true,
  phase: 'owner-staging-0181', environment: 'staging' };
const pins = { manifest, previous, approval, target: 'staging' };

void test('0181 refuses production, target overrides and shared review credentials before database access', () => {
  for (const { args, reader = 'reader' } of [
    { args: ['--target=production'] }, { args: ['--target=staging', '--database=other'] },
    { args: ['--target=rehearsal', '--database=hastabaz_staging'] }, { args: ['--target=staging', '--phase=owner'] },
    { args: ['--target=production', '--target=staging'] }, { args: ['--target=staging'], reader: 'writer' },
  ]) {
    const result = spawnSync(process.execPath, [runner, 'apply-staging-0181',
      '--manifest-sha256=' + target, '--credentials=/missing/writer.cnf',
      '--read-only-credentials=/missing/' + reader + '.cnf', ...args], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /requires a staging or rehearsal target|explicit approved target|option once/);
  }
});

void test('0181 is an isolated addition with fixed SQL, manifest, target and writer pause', () => {
  const sql = readFileSync(new URL('../' + step.path, import.meta.url));
  assert.equal(createHash('sha256').update(sql).digest('hex'), step.sha256);
  assert.doesNotThrow(() => assertStaging0181Pins(pins));
  for (const patch of [
    { writersPaused: false }, { environment: 'production' }, { phase: 'owner' },
    { prior: { ...prior, target: before } }, { prior: { ...prior, after: target } },
    { prior: { ...prior, manifestSha256: target } }, { prior: { ...prior, release: manifest.release } },
  ]) {
    assert.throws(() => assertStaging0181Pins({ ...pins, approval: { ...approval, ...patch } }), /paused 0180/);
  }
  for (const change of [
    { ...step, sha256: target }, { ...step, requiresWriterPause: false },
    { ...step, requiredExactTriggerDefinitions: {} },
  ]) {
    const altered = { ...manifest, ownerAppliedMigrations: [...previous.ownerAppliedMigrations, change] };
    assert.throws(() => assertStaging0181Pins({ ...pins, manifest: altered }), /pinned review/);
  }
  assert.throws(() => assertStaging0181Pins({ ...pins, previous: { ...previous, migrations: [] } }), /pinned review/);
});

const checks = [
  ['check', 'managed_supply_records', 'CONSTRAINT_7', '(\x60decided_by\x60 IS NULL OR \x60decided_by\x60 <> \x60created_by\x60)'],
  ['check', 'seller_route_transition_applications', 'CONSTRAINT_4', 'reviewed_by is null or reviewed_by <> requested_by'],
];
const retained = ['check', 'managed_supply_records', 'other', 'id > 0'];
const refundRules = [
  ['trigger', 'refunds_promo_offset_immutable', 'refunds', 'BEFORE', 'UPDATE', 1, 'BEGIN END'],
  ['trigger', 'priced_return_original_no_rewrite', 'refunds', 'BEFORE', 'UPDATE', 4, 'BEGIN END'],
];
const triggers = Object.keys(step.requiredTriggerShapes).map(name => {
  const { table, timing, event } = step.requiredTriggerShapes[name];
  const order = name === 'refunds_single_sa_update' ? 2 : name === 'refund_execution_packet_required' ? 3 : 1;
  return ['trigger', name, table, timing, event, order, step.requiredExactTriggerDefinitions[name]];
});
const original = triggers.slice(4).map(row => [...row.slice(0, 6), 'BEGIN /* prior */ END']);
const oldCatalog = [...checks, ...original, ...refundRules, retained];
const newCatalog = [...triggers, ...refundRules, retained];

void test('both old CHECKs and 39 original triggers must be present before 0181 and neither CHECK may survive', () => {
  const fingerprint = staging0181Catalog(oldCatalog, step, 'before');
  assert.equal(staging0181Catalog(newCatalog, step, 'after'), fingerprint);
  for (const invalid of [
    oldCatalog.slice(1), oldCatalog.toSpliced(1, 1), [...oldCatalog, checks[0]],
    [...oldCatalog, triggers[0]], [...checks, ...triggers.slice(4)], newCatalog,
  ]) {
    assert.throws(() => staging0181Catalog(invalid, step, 'before'), /0181/);
  }
  for (const invalid of [
    ...checks.map(check => [...newCatalog, check]), newCatalog.slice(1), [...newCatalog, triggers[0]],
    [original[0], ...newCatalog.toSpliced(4, 1)],
  ]) {
    assert.throws(() => staging0181Catalog(invalid, step, 'after'), /0181/);
  }
  assert.notEqual(staging0181Catalog([...triggers, ...refundRules], step, 'after'), fingerprint);
});

void test('0181 cannot move the pricing check forward or swap the two refund guards', () => {
  for (const order of [[1, 4, 3, 2], [1, 3, 2, 4]]) {
    const changed = newCatalog.map(row => row[2] === 'refunds' && row[4] === 'UPDATE'
      ? row.toSpliced(5, 1, order[Number(row[5]) - 1]) : row);
    assert.throws(() => staging0181Catalog(changed, step, 'after'), /pricing trigger order/);
  }
});

void test('0181 hashes every row, keeps duplicates and NULLs and refuses incomplete or misdirected reads', () => {
  const tables = [['table', 'orders', 'BASE TABLE'], ['table', 'other', 'BASE TABLE'],
    ['column', 'orders', 'id'], ['column', 'orders', 'total'], ['column', 'other', 'id'],
    ['table', 'visible', 'VIEW'], ['column', 'visible', 'id']];
  const snapshot = (rows: string[], count = rows.length, origin = target) =>
    staging0181Data((sql: string) => {
      assert.match(sql, /^START TRANSACTION READ ONLY;/);
      assert.match(sql, /ROLLBACK;$/);
      assert.match(sql, /IF\(\x60total\x60 IS NULL,'-',SHA2\(CAST\(\x60total\x60 AS BINARY\),256\)\)/);
      assert.doesNotMatch(sql, /visible|INSERT|UPDATE|DELETE|ALTER/);
      return [origin, 'orders\t' + count, ...rows, 'other\t0'].join('\n');
    }, target, tables);
  const data = snapshot([target, before, before]);
  assert.equal(data.tables, 2);
  assert.equal(data.rows, 3);
  assert.deepEqual(data, snapshot([before, before, target]));
  assert.notDeepEqual(data, snapshot([target, target, before]));
  assert.notDeepEqual(data, snapshot([target, before]));
  assert.throws(() => snapshot([before], 2), /hashes/);
  assert.throws(() => snapshot(['abc']), /hashes/);
  assert.throws(() => snapshot([target], 1, before), /Target changed/);
  assert.throws(() => staging0181Data(() => '', target, [...tables, ['column', 'orders', 'bad\x60name']]), /Unsupported/);
});
