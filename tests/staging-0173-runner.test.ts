import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as runner from '../scripts/deployment/mariadb-schema-upgrade.mjs';

const hash = (digit: string) => digit.repeat(64);
const target = hash('a');
const coreRelease = 'hastabazaar-release-ci-123-1';
const pricingRelease = 'hastabazaar-release-ci-456-1';
const journal = (phase: string, release: string, id: string, before: string, after: string) => [
  { event: 'phase', phase, release, target },
  { event: 'started', id, before },
  { event: 'finished', id, after, elapsedMs: 1 },
  { event: 'complete', after },
];
const [coreHeader, coreStart, coreFinish, coreComplete] = journal('core', coreRelease, '63', hash('1'), hash('2'));
const dataCheck = { event: 'data-check', id: '63', mismatches: 0 };
const core = [coreHeader, coreStart, dataCheck, coreFinish, coreComplete];
const owner = journal('owner', coreRelease, '0164', hash('2'), hash('3'));
const pricing = journal('pricing', pricingRelease, 'pricing-1', hash('3'), hash('4'));
const history = {
  target, before: hash('4'), coreRelease, pricingRelease, core, owner, pricing,
  stepIds: { core: ['63'], owner: ['0164'], pricing: ['pricing-1'] },
};

const priorScopes = ['core', 'pricing', ...Array.from({ length: 9 }, (_, i) => String(164 + i).padStart(4, '0'))];
const priorReport = priorScopes.map(scope => `${scope}\ttable\t\t1\t1\t0\t0`).join('\n') + '\ncore\tcolumn\t\t1\t1\t0\t0';
const absentTable = '0173\ttable\t\t1\t0\t1\t0\n0173\tcolumn\t\t1\t0\t1\t0';
const absentDetail = '0173\ttable\tfonepay_checkout_intents\tNULL\tNULL\t1\t0';
const absentColumn = '0173\tcolumn\tfonepay_checkout_intents.order_id\tNULL\tNULL\t1\t0';
const preReport = [priorReport, absentTable, absentDetail, absentColumn].join('\n');
const fullReport = `${priorReport}\n0173\ttable\t\t1\t1\t0\t0\n0173\tcolumn\t\t1\t1\t0\t0`;
const inventory = [
  ...priorScopes.map(scope => [scope, 'table', 'fixture_table']),
  ['core', 'column', 'fixture_table.id'],
  ['0173', 'table', 'fonepay_checkout_intents'],
  ['0173', 'column', 'fonepay_checkout_intents.order_id'],
];

void test('0173 requires an unbroken chain of completed core, earlier owner and pricing journals', () => {
  assert.doesNotThrow(() => runner.assertStaging0173PriorHistory(history));
  for (const incorrect of [
    { before: hash('9') },
    { target: hash('b') },
    { coreRelease: pricingRelease },
    { owner: owner.slice(0, -1) },
    { pricing: [pricing[0], { ...pricing[1], before: hash('2') }, ...pricing.slice(2)] },
    { owner: [owner[0], { ...owner[1], id: '0173' }, ...owner.slice(2)] },
    { core: core.toSpliced(2, 1) },
    { core: core.toSpliced(2, 1, { ...dataCheck, mismatches: 1 }) },
  ]) {
    assert.throws(() => runner.assertStaging0173PriorHistory({ ...history, ...incorrect }), /prior staging journal chain/);
  }
});

void test('0173 rejects a malformed hosted after fingerprint before opening a database connection', () => {
  const root = mkdtempSync(join(tmpdir(), 'hb-0173-approval-test-'));
  try {
    const packageDir = join(root, 'deployment', 'babal');
    mkdirSync(packageDir, { recursive: true });
    const sourceRoot = fileURLToPath(new URL('../', import.meta.url));
    const runnerPath = join(sourceRoot, 'scripts', 'deployment', 'mariadb-schema-upgrade.mjs');
    const manifest = JSON.parse(readFileSync(join(sourceRoot, 'deployment', 'babal', 'release-manifest.json'), 'utf8'));
    const position = manifest.ownerAppliedMigrations.findIndex((migration: { d1: { path: string } }) =>
      migration.d1.path === 'drizzle/0173_fonepay_checkout.sql');
    assert.ok(position >= 0);
    manifest.ownerAppliedMigrations = manifest.ownerAppliedMigrations.slice(0, position + 1);
    manifest.release = 'hastabazaar-release-fixture-0173';
    const manifestBytes = JSON.stringify(manifest);
    const sha256 = (input: string) => createHash('sha256').update(input).digest('hex');
    writeFileSync(join(packageDir, 'release-manifest.json'), manifestBytes);
    const receipt = join(root, 'backup-receipt.json');
    const approval = join(root, 'approval.json');
    const receiptBytes = JSON.stringify({ fixture: 'approved staging backup' });
    writeFileSync(receipt, receiptBytes, { mode: 0o600 });
    writeFileSync(approval, JSON.stringify({
      release: manifest.release, phase: 'owner-staging-0173', environment: 'staging',
      target, before: history.before, writersPaused: true, backupSha256: sha256(receiptBytes),
      after: { '0173': [hash('b')] },
    }), { mode: 0o600 });
    const result = spawnSync(process.execPath, [
      runnerPath, 'apply-staging-0173', '--target=staging', '--package-root=' + root,
      '--manifest-sha256=' + sha256(manifestBytes), '--owner-root=' + sourceRoot,
      '--credentials=' + join(root, 'missing-maintenance.cnf'),
      '--read-only-credentials=' + join(root, 'missing-metadata.cnf'),
      '--backup-receipt=' + receipt, '--approval=' + approval,
    ], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Hosted staging 0173 requires the reviewed after fingerprint/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test('0173 requires a completely absent migration before apply and a complete report after apply', () => {
  assert.doesNotThrow(() => runner.assertStaging0173SchemaReport(preReport, 'before', inventory));
  assert.doesNotThrow(() => runner.assertStaging0173SchemaReport(fullReport, 'after', inventory));
  for (const rejected of [
    priorReport,
    fullReport,
    [priorReport, absentTable].join('\n'),
    [preReport, absentDetail].join('\n'),
    preReport.replace('fonepay_checkout_intents.order_id', 'fonepay_checkout_intents.wrong_id'),
    preReport.replace('\ncore\tcolumn\t\t1\t1\t0\t0', ''),
    preReport.replace('core\ttable\t\t1\t1\t0\t0', 'core\ttable\t\t1\t0\t0\t1'),
  ]) {
    assert.throws(() => runner.assertStaging0173SchemaReport(rejected, 'before', inventory), /staging schema report/);
  }
  assert.throws(() => runner.assertStaging0173SchemaReport(preReport, 'after', inventory), /staging schema report/);
});

void test('0173 rejects production and refuses a shared credential file even with staging selected', () => {
  const runnerPath = fileURLToPath(new URL('../scripts/deployment/mariadb-schema-upgrade.mjs', import.meta.url));
  for (const [targetOption, reviewer] of [
    ['--target=production', '/missing/reviewer.cnf'],
    ['--target=staging', '/missing/shared.cnf'],
  ]) {
    const result = spawnSync(process.execPath, [
      runnerPath, 'apply-staging-0173', targetOption, '--manifest-sha256=' + hash('0'),
      '--credentials=/missing/shared.cnf', '--read-only-credentials=' + reviewer,
    ], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Staging 0173 requires a staging or rehearsal target/);
  }
});
