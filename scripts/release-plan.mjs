import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const instructions = {
  database: 'Rehearse on an isolated database. Check the backup and restore, row counts and paisa totals. Review before using the guarded database runner.',
  code: 'Check the packaged schema and migration hashes against production. Require zero migrations. Test the same package on staging before owner review.',
  hotfix: 'Verify the fix starts at the live revision. Test it on staging, check the backup and rollback plan, then request owner review.',
};

// This is a routing check. It cannot authorize promotion or execute SQL.
export function chooseLane(request, hasProduction, paths, directFix = false) {
  if (!['auto', 'database', 'code', 'hotfix'].includes(request)) throw new Error('Unknown release lane.');
  const database = !hasProduction || paths.some(path =>
    /(?:^|\/)(?:db|drizzle|migrations?|deployment|schema|lib\/operations)(?:\/|$)|\.sql(?:\.|$)|schema|migrat|drizzle\.config|(?:^|\/)scripts\/(?:generate-|release-|build-|package-)|^\.github\/workflows\//i.test(path));
  if (database && (request === 'code' || request === 'hotfix')) {
    throw new Error('This release needs database review.');
  }
  if (request === 'hotfix' && (!directFix || !paths.length)) {
    throw new Error('Start one focused fix directly from the deployed revision.');
  }
  return database || request === 'database' ? 'database' : request === 'hotfix' ? 'hotfix' : 'code';
}

export function plan(request, production, cwd = process.cwd()) {
  if (!production) return chooseLane(request, false, []);
  if (!/^[a-f0-9]{40}$/.test(production)) throw new Error('Set the full deployed Git commit.');
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  git('merge-base', '--is-ancestor', production, 'HEAD');
  // Resolve both sides of renames so a moved or removed migration still gets review.
  const paths = git('diff', '--no-renames', '--name-only', '-z', production, 'HEAD', '--').split('\0').filter(Boolean);
  return chooseLane(request, true, paths, git('show', '-s', '--format=%P', 'HEAD').trim() === production);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const lane = plan(process.env.REQUESTED_LANE || 'auto', process.env.PRODUCTION_COMMIT);
  const summary = 'Release review — ' + lane + '\n\n' + instructions[lane] + '\n';
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'lane=' + lane + '\n');
}
