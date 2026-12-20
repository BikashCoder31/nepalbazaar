import assert from 'node:assert/strict';
import test from 'node:test';
import { getSellerCenterAccess } from '../lib/db/repositories/seller-center-access';
import { startSellerRegistration } from '../lib/db/repositories/seller-commercial-access';
import { assertSellerWorkspaceViewer } from '../lib/seller/workspace-tasks';
import { readSellerWorkspaceLink, sellerWorkspaceLink } from '../lib/sellers/workspace-link';
import { completeVersionFixture } from './helpers/complete-version-fixture';

const dashboard = { href: '/seller', label: 'Seller dashboard' };
const application = { href: '/seller', label: 'View seller application' };
const draft = { href: '/seller/registration', label: 'Continue seller application' };

void test('storefront navigation uses one indexed owner read, no guest query and no seller details in the link', async t => {
  const f = await completeVersionFixture();
  t.after(() => f.dispose());
  const statements: string[] = [];
  const db = { prepare(sql: string) { statements.push(sql); return f.db.prepare(sql); } } as D1Database;
  assert.equal(await readSellerWorkspaceLink(db, null), null);
  assert.equal(await readSellerWorkspaceLink(db, undefined), null);
  assert.equal(statements.length, 0);
  assert.equal(await readSellerWorkspaceLink(db, 'customer'), null);
  assert.equal(statements.length, 1);
  const plan = f.sqlite.prepare('EXPLAIN QUERY PLAN ' + statements[0]).all('customer').map(row => row.detail).join('\n');
  assert.match(plan, /SEARCH audit_logs USING INDEX idx_audit_logs_(subject|actor)/);
  assert.doesNotMatch(plan, /SCAN audit_logs/);
  for (const subject of ['missing', 'delegate', 'reviewer', 'applicant'])
    assert.equal(await readSellerWorkspaceLink(db, subject), null);
  await startSellerRegistration(f.db, { userId: 'applicant', requestId: 'open-application', now: f.now });
  assert.deepEqual(await readSellerWorkspaceLink(db, 'applicant'), draft);
  const owner = await getSellerCenterAccess(db, 'registered-owner');
  assert.ok(owner);
  assert.doesNotMatch(statements.at(-1)!, /seller_participation_profiles/, 'Access checks do not load menu data');
  assert.match(statements[0], /seller_participation_profiles/);
  const reads = statements.length;
  assert.deepEqual(sellerWorkspaceLink(owner), dashboard);
  assert.equal(statements.length, reads);
  assert.deepEqual(await readSellerWorkspaceLink(db, 'registered-owner'), dashboard);
  assert.equal(statements.length, reads + 1);
  await assertSellerWorkspaceViewer(db, owner.userId, 'registered', owner.authSubject);
  f.sqlite.exec("UPDATE user_roles SET role='customer' WHERE user_id='registered-owner' AND role='seller'");
  assert.deepEqual(await readSellerWorkspaceLink(db, 'registered-owner'), application);
  f.sqlite.exec("UPDATE users SET status='disabled' WHERE id='registered-owner'");
  assert.equal(await readSellerWorkspaceLink(db, 'registered-owner'), null);
});

void test('approved managed makers can return from shopping without acquiring seller permissions', async t => {
  const f = await completeVersionFixture();
  t.after(() => f.dispose());
  const subject = 'maker-login';
  f.sqlite.prepare('UPDATE users SET auth_subject=? WHERE id=?').run(subject, f.roles.maker);
  assert.equal(await readSellerWorkspaceLink(f.db, f.roles.maker), null, 'an internal user ID is not a login subject');
  assert.deepEqual(await readSellerWorkspaceLink(f.db, subject), application);
  f.sqlite.exec("UPDATE seller_profiles SET status='under_review' WHERE id='maker'");
  for (const stage of ['under_review', 'approved_for_activation', 'active', 'suspended']) {
    f.sqlite.prepare("UPDATE seller_participation_profiles SET application_stage=? WHERE seller_id='maker'").run(stage);
    const expected = stage === 'active' || stage === 'approved_for_activation' ? dashboard : application;
    assert.deepEqual(await readSellerWorkspaceLink(f.db, subject), expected);
    assert.equal((await getSellerCenterAccess(f.db, subject))?.approvedSeller, false);
    await assertSellerWorkspaceViewer(f.db, f.roles.maker, 'maker', subject);
  }
  assert.equal(f.sqlite.prepare("SELECT 1 FROM user_roles WHERE user_id=? AND role='seller'").get(f.roles.maker), undefined);
});
