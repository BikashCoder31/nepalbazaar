import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { chooseLane, plan } from '../scripts/release-plan.mjs';

void test('first deployment and any database change use careful review', () => {
  assert.equal(plan('auto', ''), 'database');
  assert.throws(() => plan('code', ''), /database/);
  assert.throws(() => plan('hotfix', ''), /database/);
  assert.throws(() => plan('auto', 'main'), /full deployed/);
  for (const path of ['drizzle/meta/index.json', 'deployment/babal/release-manifest.json', 'db/schema.ts',
    'lib/operations/check-parity-contract.json', 'scripts/generate-mariadb-schema.mjs', 'fix.SQL', '.github/workflows/verify-release.yml']) {
    assert.equal(chooseLane('auto', true, ['app/page.tsx', path]), 'database');
    for (const request of ['code', 'hotfix']) assert.throws(() => chooseLane(request, true, [path], true), /database/);
  }
  assert.equal(chooseLane('database', true, ['app/page.tsx']), 'database');
  assert.throws(() => chooseLane('unreviewed', true, []), /Unknown/);
});

void test('compare to production across commits and detect a renamed SQL file', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'release-plan-'));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgSign=false', ...args], { cwd, encoding: 'utf8' }).trim();
  const save = () => { git('add', '--all'); git('commit', '-qm', 'fixture'); };
  git('init', '--quiet');
  writeFileSync(join(cwd, 'one.sql'), '-- fixture');
  save();
  const live = git('rev-parse', 'HEAD');
  writeFileSync(join(cwd, 'page.tsx'), 'export default 1');
  save();
  assert.equal(plan('auto', live, cwd), 'code');
  assert.equal(plan('hotfix', live, cwd), 'hotfix');
  writeFileSync(join(cwd, 'page.tsx'), 'export default 2');
  save();
  assert.throws(() => plan('hotfix', live, cwd), /focused/);
  renameSync(join(cwd, 'one.sql'), join(cwd, 'notes.txt'));
  save();
  assert.equal(plan('auto', live, cwd), 'database');
  assert.throws(() => plan('code', live, cwd), /database/);
});
