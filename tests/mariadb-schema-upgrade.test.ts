import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as runner from '../scripts/deployment/mariadb-schema-upgrade.mjs';
const { applySchema, checkpointSql, clientProtocol, migrationSteps, verifiedSql } = runner;

const digest = (digit: string) => digit.repeat(64);
const before = { target: digest('1'), schema: digest('2') };
const after = { target: before.target, schema: digest('3') };
const steps = [
  { id: '59', sql: 'first file' },
  { id: '60', sql: 'second file' },
];
type MigrationStep = { id: string; checkpoint?: boolean };

void test('profile media keeps its seller foreign-key index while the replacement is installed', () => {
  const sql = readFileSync(new URL('../deployment/babal/mariadb-public-profile-revisions.sql', import.meta.url), 'utf8');
  const replacement = sql.indexOf('CREATE INDEX seller_profile_media_history ON seller_profile_media(seller_id,kind,uploaded_at,id)');
  const oldIndex = sql.indexOf('DROP INDEX idx_seller_profile_media_kind ON seller_profile_media');
  assert.ok(replacement >= 0 && oldIndex > replacement, 'Create the seller_id index before dropping the old key');
});

function exercise(options: { fail?: boolean; mismatch?: boolean; failVerify?: boolean;
  expectedTarget?: string; hosted?: boolean } = {}) {
  const writes: string[] = [];
  const journal: { event: string; id?: string }[] = [];
  const run = () => applySchema({
    steps,
    approval: {
      target: options.expectedTarget ?? before.target,
      before: before.schema,
      ...(options.hosted ? { after: { '59': after.schema, '60': after.schema } } : {}),
    },
    hosted: options.hosted ?? false,
    inspect: () => writes.length ? (options.mismatch ? before : after) : before,
    execute: (step: { id: string }) => {
      writes.push(step.id);
      if (options.fail) throw new Error('MariaDB rejected the file');
    },
    record: (row: { event: string; id?: string }) => journal.push(row),
    verify: () => {
      if (options.failVerify) throw new Error('Backfill verification failed');
    },
  });
  return { run, writes, journal };
}

void test('selection preserves 137 as a checkpoint, excludes 139, and keeps the owner batch separate', () => {
  const manifest = {
    migrations: Array.from({ length: 142 }, () => ({ usage: 'additive-maintenance' })),
    ownerAppliedMigrations: Array.from({ length: 9 }, (_, i) => ({
      usage: 'owner-applied', d1: { path: `drizzle/0${164 + i}_name.sql` },
    })),
  };
  const core: MigrationStep[] = migrationSteps(manifest, 'core');
  assert.equal(core.filter(step => !step.checkpoint).length, 82);
  assert.deepEqual(core.slice(-6).map(step => [step.id, !!step.checkpoint]), [
    ['136', false], ['137', true], ['138', false], ['140', false], ['141', false], ['142', false],
  ]);
  const owner: MigrationStep[] = migrationSteps(manifest, 'owner');
  assert.deepEqual(owner.map(step => step.id),
    ['0164', '0165', '0166', '0167', '0168', '0169', '0170', '0171', '0172']);
  const fonepay = { usage: 'owner-applied', requiresWriterPause: true,
    path: 'deployment/babal/mariadb-fonepay-checkout.sql', d1: { path: 'drizzle/0173_fonepay_checkout.sql' } };
  const ownerAppliedMigrations = [...manifest.ownerAppliedMigrations, fonepay];
  assert.equal(migrationSteps({ ...manifest, ownerAppliedMigrations }, 'owner').at(-1)?.id, '0173');
  assert.throws(() => migrationSteps({ ...manifest, ownerAppliedMigrations: [...ownerAppliedMigrations.slice(0, -1),
    { ...fonepay, requiresWriterPause: false }] }, 'owner'), /Fonepay migration/);
  const conflicts = { usage: 'owner-applied', requiresWriterPause: true,
    path: 'deployment/babal/mariadb-single-super-admin-conflict-decisions.sql',
    d1: { path: 'drizzle/0174_single_super_admin_conflict_decisions.sql' } };
  assert.deepEqual(migrationSteps({ ...manifest, ownerAppliedMigrations: [...ownerAppliedMigrations, conflicts] },
    'owner').slice(-2).map((step: MigrationStep) => step.id), ['0173', '0174']);
  assert.throws(() => migrationSteps({ ...manifest, ownerAppliedMigrations: [...ownerAppliedMigrations,
    { ...conflicts, requiresWriterPause: false }] }, 'owner'), /0174/);
  const cutoff = { usage: 'owner-applied', requiresWriterPause: true,
    path: 'deployment/babal/mariadb-manual-bank-transfer-cutoff.sql',
    d1: { path: 'drizzle/0175_manual_bank_transfer_cutoff.sql' } };
  assert.deepEqual(migrationSteps({ ...manifest, ownerAppliedMigrations: [...ownerAppliedMigrations, conflicts, cutoff] },
    'owner').slice(-3).map((step: MigrationStep) => step.id), ['0173', '0174', '0175']);
  assert.throws(() => migrationSteps({ ...manifest, ownerAppliedMigrations: [...ownerAppliedMigrations, conflicts,
    { ...cutoff, requiresWriterPause: false }] }, 'owner'), /0175/);
  const deferral = { usage: 'owner-applied', requiresWriterPause: true,
    path: 'deployment/babal/mariadb-managed-order-bank-deferral.sql',
    d1: { path: 'drizzle/0177_managed_order_bank_deferral.sql' } };
  const prior = [...ownerAppliedMigrations, conflicts, cutoff];
  assert.deepEqual(migrationSteps({ ...manifest, ownerAppliedMigrations: [...prior, deferral] },
    'owner').slice(-2).map((step: MigrationStep) => step.id), ['0175', '0177']);
  assert.throws(() => migrationSteps({ ...manifest, ownerAppliedMigrations: [...prior,
    { ...deferral, requiresWriterPause: false }] }, 'owner'), /0177/);
  manifest.ownerAppliedMigrations.reverse();
  assert.throws(() => migrationSteps(manifest, 'owner'), /order/i);
});

void test('the staff review rule is owner applied only after 0180 and requires paused writers', () => {
  const manifest = JSON.parse(readFileSync(new URL('../deployment/babal/release-manifest.json', import.meta.url), 'utf8'));
  const steps = migrationSteps(manifest, 'owner');
  assert.deepEqual(steps.slice(-2).map((step: MigrationStep) => step.id), ['0180','0181']);
  for (const index of [15,16]) {
    for (const patch of [{requiresWriterPause:false},{path:'unexpected.sql'},{d1:{path:'unexpected.sql'}}]){
      const entries = [...manifest.ownerAppliedMigrations];
      entries[index] = {...entries[index], ...patch};
      assert.throws(() => migrationSteps({...manifest,ownerAppliedMigrations:entries}, 'owner'), /0180|0181/);
    }
  }
});

void test('the replacement key upgrade follows the original permit and requires paused writers', () => {
  const manifest = JSON.parse(readFileSync(new URL('../deployment/babal/release-manifest.json', import.meta.url), 'utf8'));
  const ownerAppliedMigrations = manifest.ownerAppliedMigrations.slice(0, 16);
  assert.deepEqual(migrationSteps({ ...manifest, ownerAppliedMigrations }, 'owner')
    .slice(-2).map((step: MigrationStep) => step.id), ['0179', '0180']);
  assert.equal(migrationSteps({ ...manifest, ownerAppliedMigrations: ownerAppliedMigrations.slice(0, 15) },
    'owner').at(-1)?.id, '0179');
  for (const index of [14, 15]) {
    const entries = [...ownerAppliedMigrations];
    entries[index] = { ...entries[index], requiresWriterPause: false };
    assert.throws(() => migrationSteps({ ...manifest, ownerAppliedMigrations: entries }, 'owner'), /0179|0180/);
  }
});

void test('staging-only 0174 and 0175 commands refuse the production target before opening a connection', () => {
  const runner = fileURLToPath(new URL('../scripts/deployment/mariadb-schema-upgrade.mjs', import.meta.url));
  for (const step of ['0174', '0175']) {
    const result = spawnSync(process.execPath, [runner, 'apply-staging-' + step, '--target=production',
      '--manifest-sha256=' + digest('1'), '--credentials=/missing/maintenance.cnf',
      '--read-only-credentials=/missing/metadata.cnf'], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, new RegExp('Staging ' + step + ' requires a staging or rehearsal target'));
  }
});

void test('0174 requires writer-paused 0173 evidence joined to the original staging chain', () => {
  const target = digest('1');
  const coreRelease = 'hastabazaar-release-ci-1-1';
  const pricingRelease = 'hastabazaar-release-ci-2-1';
  const owner0173Release = 'hastabazaar-release-ci-3-1';
  const phase = (name: string, release: string, previous: string, next: string, id: string) => [
    { event: 'phase', phase: name, release, target },
    { event: 'started', id, before: digest(previous) },
    ...(id === '0173' ? [{ event: 'data-check', id, mismatches: 0 }] : []),
    { event: 'finished', id, after: digest(next), elapsedMs: 20 },
    { event: 'complete', after: digest(next) },
  ];
  const history = {
    target, before: digest('6'), coreRelease, pricingRelease, owner0173Release,
    core: phase('core', coreRelease, '2', '3', '59'),
    owner: phase('owner', coreRelease, '3', '4', '0164'),
    pricing: phase('pricing', pricingRelease, '4', '5', 'pricing-1'),
    owner0173: phase('owner-staging-0173', owner0173Release, '5', '6', '0173'),
    stepIds: { core: ['59'], owner: ['0164'], pricing: ['pricing-1'] },
  };
  assert.doesNotThrow(() => runner.assertStaging0174PriorHistory(history));
  const owner0174Release = 'hastabazaar-release-ci-4-1';
  const owner0174 = phase('owner-staging-0174', owner0174Release, '6', '7', '0174');
  owner0174.splice(2, 0, { event: 'schema-check', id: '0174', mismatches: 0 } as typeof owner0174[number]);
  const cutoffHistory = { ...history, before: digest('7'), owner0174Release, owner0174 };
  assert.doesNotThrow(() => runner.assertStaging0175PriorHistory(cutoffHistory));
  assert.throws(() => runner.assertStaging0175PriorHistory({ ...cutoffHistory, owner0174: owner0174.toSpliced(2, 1) }),
    /prior staging journal chain/);
  for (const owner0173 of [
    [],
    history.owner0173.toSpliced(2, 1),
    history.owner0173.toSpliced(1, 1, { event: 'started', id: '0173', before: digest('4') }),
    phase('owner-staging-0173', pricingRelease, '5', '6', '0173'),
    phase('owner-staging-0173', owner0173Release, '5', '7', '0173'),
  ]) {
    assert.throws(() => runner.assertStaging0174PriorHistory({ ...history, owner0173 }), /prior staging journal chain/);
  }
});

void test('0174 permits just the verified replacement triggers to differ before apply', () => {
  const prior = ['core', 'pricing', ...Array.from({ length: 10 }, (_, index) => String(164 + index).padStart(4, '0'))];
  const trigger = 'managed_payouts.managed_live_payout_independent_actor';
  const inventory = [...prior.map(scope => [scope, 'table', 'prior_table']), ['0174', 'trigger-exact', trigger]];
  const priorReport = prior.map(scope => scope + '\t' + ['table', '', '1', '1', '0', '0'].join('\t')).join('\n');
  const pre = priorReport + '\n0174\ttrigger-exact\t\t1\t0\t1\t0\n0174\ttrigger-exact\t' + trigger + '\tNULL\tNULL\t1\t0';
  const post = priorReport + '\n0174\ttrigger-exact\t\t1\t1\t0\t0';
  assert.doesNotThrow(() => runner.assertStaging0174SchemaReport(pre, 'before', inventory));
  assert.doesNotThrow(() => runner.assertStaging0174SchemaReport(post, 'after', inventory));
  for (const output of [pre.replace(trigger, 'managed_payouts.other_trigger'), pre.replace(/1\t0$/, '0\t1'),
    pre.replace('0173\ttable\t\t1\t1\t0\t0', '0173\ttable\t\t1\t0\t1\t0'), post]) {
    assert.throws(() => runner.assertStaging0174SchemaReport(output, 'before', inventory), /staging schema report/);
  }
  assert.throws(() => runner.assertStaging0174SchemaReport(pre, 'after', inventory), /staging schema report/);
  assert.throws(() => runner.assertStaging0174SchemaReport(pre.replaceAll('trigger-exact', 'trigger'), 'before',
    inventory.map(row => row.map(value => value === 'trigger-exact' ? 'trigger' : value))), /staging schema report/);
  assert.throws(() => runner.assertStaging0174SchemaReport(post.replace('trigger-exact\t\t1\t1', 'trigger-exact\t\t2\t2'),
    'after', [...inventory, ['0174', 'trigger-exact', trigger]]), /staging schema report/);
});

const new0175Triggers = [
  'manual_payment_allocations.manual_allocation_buyer_deadline',
  'manual_payment_replacements.manual_payment_replacement_immutable',
  'manual_payment_replacements.manual_payment_replacement_retained',
  'manual_payment_windows.manual_window_strict_cutoff_immutable',
];
const prior0175Scopes = ['core', 'pricing', ...Array.from({ length: 11 }, (_, i) => String(164 + i).padStart(4, '0'))];
const prior0175Inventory = prior0175Scopes.map(scope => scope === '0174'
  ? [scope, 'trigger-exact', 'orders.prior_trigger'] : [scope, 'table', 'prior_table']);
const prior0175Report = prior0175Inventory
  .map(([scope, kind]) => [scope, kind, '', '1', '1', '0', '0'].join('\t'));
const before0175Report = [...prior0175Report,
  ['0175', 'column', '', '1', '0', '1', '0'].join('\t'),
  ['0175', 'column', 'manual_payment_windows.strict_cutoff_at', 'NULL', 'NULL', '1', '0'].join('\t'),
  ['0175', 'trigger-exact', '', '4', '0', '0', '4'].join('\t'),
  ...new0175Triggers.map(name => ['0175', 'trigger-exact', name, 'NULL', 'NULL', '0', '1'].join('\t')),
].join('\n');
const inventory0175 = [...prior0175Inventory, ['0175', 'column', 'manual_payment_windows.strict_cutoff_at'],
  ...new0175Triggers.map(name => ['0175', 'trigger-exact', name])];

function staging0175Fixture() {
  const database = 'hb_schema_rehearsal_0175';
  const target = digest('1');
  const original = [['table', 'orders'], ['trigger', 'prior_trigger', 'orders', 'BEFORE', 'INSERT', 1, 'BEGIN END']];
  const catalog = (rows: unknown[][] = original) =>
    rows.map(row => Buffer.from(JSON.stringify(row)).toString('hex').toUpperCase())
      .sort((left, right) => left < right ? -1 : left > right ? 1 : 0).join('\n');
  const observedQueries: string[] = [];
  const client = (rows: unknown[][] = original, output = before0175Report, candidateTarget = target) => (sql: string) => {
    if (sql.startsWith('SELECT DATABASE(),')) return [database, candidateTarget, '10.11.20-MariaDB', '1', '1'].join('\t');
    assert.match(sql, /^START TRANSACTION READ ONLY;/);
    assert.match(sql, /ROLLBACK;$/);
    const isReport = sql.includes('-- Report from the pinned release manifest');
    observedQueries.push(isReport ? 'report' : 'catalog');
    return candidateTarget + '\n' + (isReport ? output : catalog(rows));
  };
  const approval = { target, before: createHash('sha256').update(catalog()).digest('hex') };
  const inputs = { approval, database, reviewer: client(), maintenance: client(),
    report: { inventory: inventory0175, sql: '-- Report from the pinned release manifest\nSELECT 1;' } };
  return { approval, catalog, client, inputs, observedQueries, original };
}

void test('0175 preflight accepts exactly four proven trigger absences and the ordinary expected schema differences', () => {
  const fixture = staging0175Fixture();
  runner.verifyStaging0175Preflight(fixture.inputs);
  assert.deepEqual(fixture.observedQueries, ['catalog', 'catalog', 'report']);
});

void test('0175 preflight rejects a present trigger, hidden catalog definitions, drift, and wrong database identity', () => {
  const fixture = staging0175Fixture();
  const existing = [...fixture.original,
    ['trigger', 'manual_allocation_buyer_deadline', 'orders', 'BEFORE', 'INSERT', 2, 'BEGIN END']];
  const hidden = [fixture.original[0], [...fixture.original[1].slice(0, 6), null]];
  const regressions = [
    { ...fixture.inputs, maintenance: fixture.client(existing), reviewer: fixture.client(existing),
      approval: { ...fixture.approval, before: createHash('sha256').update(fixture.catalog(existing)).digest('hex') } },
    { ...fixture.inputs, reviewer: fixture.client(hidden) },
    { ...fixture.inputs, maintenance: fixture.client([...fixture.original, ['table', 'new_table']]) },
    { ...fixture.inputs, maintenance: fixture.client(fixture.original, before0175Report, digest('3')) },
  ];
  for (const inputs of regressions) {
    assert.throws(() => runner.verifyStaging0175Preflight(inputs), /absent|fingerprint|visible/);
  }
  assert.ok(!fixture.observedQueries.includes('report'));
});

void test('0175 preflight rejects unexpected, already-matching, duplicate, or missing report details', () => {
  const fixture = staging0175Fixture();
  const firstTrigger = new0175Triggers[0];
  const lastTrigger = new0175Triggers.at(-1)!;
  const otherObject = 'manual_payment_allocations.other_trigger';
  for (const output of [
    before0175Report.replace('0174\ttrigger-exact\t\t1\t1\t0\t0', '0174\ttrigger-exact\t\t1\t0\t0\t1'),
    before0175Report.replace('0175\tcolumn\t\t1\t0\t1\t0', '0175\tcolumn\t\t1\t0\t0\t1'),
    before0175Report.replace(firstTrigger, otherObject),
    before0175Report.replace(firstTrigger, lastTrigger),
    before0175Report.replace(new RegExp('\\n[^\\n]*' + lastTrigger + '[^\\n]*$'), ''),
    before0175Report.replace('4\t0\t0\t4', '4\t1\t0\t3'),
  ]) {
    assert.throws(() => runner.verifyStaging0175Preflight({ ...fixture.inputs,
      reviewer: fixture.client(fixture.original, output) }), /staging schema report/i);
  }
});

void test('retained convergence runs before CHECK parity and keeps the reviewed position numbers', () => {
  const original = Array.from({ length: 142 }, () => ({ usage: 'additive-maintenance', path: '' }));
  original[139].path = 'deployment/babal/mariadb-check-parity.sql';
  const convergence = { usage: 'additive-maintenance', path: 'deployment/babal/mariadb-retained-schema-convergence.sql' };
  const revised = original.toSpliced(139, 0, convergence);
  const core: MigrationStep[] = migrationSteps({ migrations: revised }, 'core');
  assert.deepEqual(core.slice(-5).map(step => step.id), ['138', '139a', '140', '141', '142']);
  assert.throws(() => migrationSteps({ migrations: original.toSpliced(138, 0, convergence) }, 'core'), /position/i);
});

void test('retained convergence checks its data before SQL and compares the original values afterward', () => {
  const trace: unknown[] = [];
  const step = { id: '139a' };
  applySchema({
    steps: [step], approval: { target: before.target, before: before.schema }, hosted: false,
    inspect: () => before,
    capture: (current: MigrationStep) => { trace.push('capture', current.id); return ['row digest']; },
    execute: () => trace.push('apply'),
    verify: (current: MigrationStep, previous: unknown) => { trace.push('verify', current.id, previous); },
    record: () => {},
  });
  assert.deepEqual(trace, ['capture', '139a', 'apply', 'verify', '139a', ['row digest']]);
});

void test('companion bytes must match before use', () => {
  assert.throws(() => verifiedSql(Buffer.from('tampered'), digest('0'), '59'), /fingerprint/i);
});

void test('position 137 keeps the original validations and cannot apply the original DDL', () => {
  const source = readFileSync(new URL('../deployment/babal/mariadb-bootstrap-prerequisites.sql', import.meta.url));
  const sql = checkpointSql(source);
  assert.match(sql, /bootstrap_prerequisites_duplicate_refund_type/);
  assert.match(sql, /old_index_count<>0 OR new_index_count<>2/);
  assert.doesNotMatch(sql, /\b(?:ALTER TABLE|PREPARE|EXECUTE|INSERT INTO|DELETE FROM)\b/i);
});

void test('a wrong target stops before the first file', () => {
  const { run, writes } = exercise({ expectedTarget: digest('4') });
  assert.throws(run, /fingerprint/i);
  assert.deepEqual(writes, []);
});

void test('a SQL error leaves an unfinished journal entry and does not run the next file', () => {
  const { run, writes, journal } = exercise({ fail: true });
  assert.throws(run, /MariaDB rejected/);
  assert.deepEqual(writes, ['59']);
  assert.equal(journal.at(-1)?.event, 'started');
});

void test('an unexpected post-file fingerprint stops a hosted apply', () => {
  const { run, writes, journal } = exercise({ hosted: true, mismatch: true });
  assert.throws(run, /fingerprint/i);
  assert.deepEqual(writes, ['59']);
  assert.equal(journal.at(-1)?.event, 'started');
});

void test('matching hosted fingerprints allow the full ordered phase', () => {
  const { run, writes, journal } = exercise({ hosted: true });
  run();
  assert.deepEqual(writes, ['59', '60']);
  assert.equal(journal.at(-1)?.event, 'finished');
});

void test('a data checkpoint failure stops before the next companion', () => {
  const { run, writes, journal } = exercise({ failVerify: true });
  assert.throws(run, /Backfill verification failed/);
  assert.deepEqual(writes, ['59']);
  assert.equal(journal.at(-1)?.event, 'started');
});

void test('connection file cannot override error handling or add startup commands', () => {
  for (const option of ['force=1', 'database=other', 'init-command=SELECT 1', '!include /tmp/another.cnf']) {
    const config = Buffer.from('[client]\nuser=reviewer\nsocket=/var/run/mysqld.sock\n' + option);
    assert.throws(() => clientProtocol(config, 'production'), /connection options/);
  }
  assert.equal(clientProtocol(Buffer.from('[client]\nuser=reviewer\nsocket=/var/run/mysqld.sock'), 'production'), 'SOCKET');
  const remote = Buffer.from('[client]\nuser=reviewer\nhost=mariadb.example.test\n');
  assert.throws(() => clientProtocol(remote, 'rehearsal'), /loopback/);
  assert.throws(() => clientProtocol(remote, 'production'), /TLS/);
});
