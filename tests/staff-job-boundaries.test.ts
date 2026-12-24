import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
const origin = 'http://localhost:3018';
declare global {
  var jobBoundaryActor: string;
  var jobBoundaryDb: D1Database;
}

registerHooks({
  resolve(specifier, context, next) {
    const mock: Record<string, string> = {
      'cloudflare:workers': `export const env={get DB(){return globalThis.jobBoundaryDb},APP_ORIGIN:'${origin}',HASTABAZAAR_RUNTIME_ENV:'test'}`,
      '@/app/auth':
        'export async function getAuthenticatedUser(){return {userId:globalThis.jobBoundaryActor,email:globalThis.jobBoundaryActor + "@local.hastabazaar.test",fullName:"Fictional reviewer",mailboxVerified:true}};export const requireAuthenticatedUser=getAuthenticatedUser;',
      'next/navigation': 'export function redirect(path){throw Error(path)}',
    };
    return mock[specifier]
      ? {
          url: 'data:text/javascript,' + encodeURIComponent(mock[specifier]),
          shortCircuit: true,
        }
      : next(specifier, context);
  },
});

import { completeVersionFixture } from './helpers/complete-version-fixture';
import { jobGrants, type StaffJob } from '../lib/marketplace/permissions';
import { listBusinessActivity } from '../lib/db/repositories/business-activity';
// The controls use a missing record or incomplete input. Assigned staff should
// reach validation. Everyone else must be refused before that point.
const example = 'fictional-record';
const routes: Record<Exclude<StaffJob, 'job.reports'>, [string, object?]> = {
  'job.orders': ['shipping/[id]'],
  'job.returns': ['complaints/[id]'],
  'job.support': ['cases/intake'],
  'job.products': ['product-availability'],
  'job.shops': ['sellers/[id]/governance'],
  'job.seller_details': ['sellers/[id]/public-profile'],
  'job.catalog': ['products/[id]/homepage'],
  'job.offers': ['gift-cards'],
  'job.refunds': ['returns/[id]/high-value'],
  'job.payouts': [
    'payout-transfers',
    {
      sourceFormId: 'system.payout-finance',
      action: 'prepare',
      requestId: 'fictional-transfer',
      expectedRevision: null,
      input: {
        reason: 'Check the fictional payout.',
        model: 'registered',
        payoutId: example,
        accountVersionId: example,
      },
    },
  ],
  'job.cash': [
    'payments',
    {
      action: 'reconcile_cod',
      requestId: 'fictional-cash',
      expectedRevision: '0',
      input: {},
    },
  ],
};
void test('the 12 single-job accounts cannot invoke any of the other 11 jobs on the server', async () => {
  const f = await completeVersionFixture(Date.now());
  try {
    let refused = 0;
    globalThis.jobBoundaryDb = f.db;
    const { requireStaffApi } = await import('../lib/auth/staff');
    for (const job of jobGrants) {
      const id = 'review' + jobGrants.indexOf(job);
      globalThis.jobBoundaryActor = id;
      f.sqlite
        .prepare(
          "INSERT INTO users(id,auth_subject,email,display_name,status,created_at,updated_at) VALUES(?,?,?,?,'active',?,?)",
        )
        .run(
          id,
          id,
          id + '@local.hastabazaar.test',
          'Test ' + id,
          f.now,
          f.now,
        );
      f.sqlite
        .prepare(
          "INSERT INTO user_roles(user_id,role,assigned_at) VALUES(?,'admin',?)",
        )
        .run(id, f.now);
      f.sqlite
        .prepare(
          "INSERT INTO staff_permission_profiles(user_id,permissions_json,version,updated_by,updated_at) VALUES(?,?,1,'reviewer',?)",
        )
        .run(id, JSON.stringify([job]), f.now);
      const staff = await requireStaffApi('account.self.manage');
      assert.equal(staff.id, id);
      assert.deepEqual(staff.permissions, [job]);
      for (const action of jobGrants) {
        if (action === 'job.reports') {
          const attempt = listBusinessActivity(f.db, staff, {});
          if (action === job) await attempt;
          else {
            await assert.rejects(attempt, /Ask a Super Admin for Reports/);
            refused++;
          }
          continue;
        }
        const [path, input = {}] = routes[action];
        const mod = await import('../app/api/admin/' + path + '/route');
        const req = new Request(
          origin + '/api/admin/' + path.replace('[id]', example),
          {
            method: 'POST',
            body: JSON.stringify(input),
            headers: {
              origin,
              'content-type': 'application/json',
              'X-Hastabazaar-Actor': id,
            },
          },
        );
        const result = await mod.POST(req, {
          params: Promise.resolve({ id: example }),
        });
        const expected =
          job !== action ? 403 : action === 'job.payouts' ? 409 : 400;
        assert.equal(result.status, expected, job + ' calling ' + path);
        if (job !== action) refused++;
      }
    }
    assert.equal(refused, 132);
  } finally {
    f.dispose();
  }
});
