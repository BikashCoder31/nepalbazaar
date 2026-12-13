import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { listSellerApplicationsForReview } from '../lib/db/repositories/seller-applications';
import { sellerReviewLink } from '../components/admin/seller-review-links';
import { deskFilter, deskHref } from '../components/admin/seller-desk-navigation';

void test('dedicated seller task links preserve queue context and role-dependent tools', () => {
  const back = '/admin/sellers?reviewQ=Bag&reviewPage=3#review-task-1';
  for (const [sourceType, target] of [
    ['seller_document', '/admin/seller-documents/ref%202/review'],
    ['document_change', '/admin/seller-document-change-requests/ref%202'],
    ['protected_change', '/admin/seller-protected-changes/ref%202'],
    ['public_profile_correction', '/admin/seller-profile-corrections/ref%202'],
  ] as const) {
    const task = { sourceType, sourceId: 'ref 2' };
    const location = new URL(sellerReviewLink(task, back, true)!.href, 'https://example.test');
    assert.equal(location.pathname, target);
    assert.equal(location.searchParams.get('returnTo'), back);
    assert.equal(Boolean(sellerReviewLink(task, back, false)), sourceType === 'public_profile_correction');
    const unsafe = new URL(sellerReviewLink(task, 'https://outside.example', true)!.href, 'https://example.test');
    assert.equal(unsafe.searchParams.get('returnTo'), '/admin');
  }
  assert.equal(sellerReviewLink({ sourceType: 'seller_application', sourceId: 'shop' }, back, true), null);
  assert.equal(deskFilter('questions'), 'questions');
  assert.match(deskHref('help', 'questions'), /filter=questions/);
});

void test('shop search covers the full application queue and excludes closed records before pagination', async () => {
  const sqlite = new DatabaseSync(':memory:');
  try {
    sqlite.exec(`
      CREATE TABLE audit_logs(id,subject_id,subject_type,action,created_at);
      CREATE TABLE seller_profiles(id TEXT,application_reference,legal_name,trading_name,
        representative_name,support_email,support_phone,district,tax_mode,applicant_type,status,created_at);
      CREATE TABLE seller_participation_profiles(seller_id,participation_route,application_stage);
      CREATE TABLE seller_documents(id,seller_id,uploaded_at);`);
    const db = { prepare(query: string) {
      const statement = sqlite.prepare(query);
      return { bind(...params: SQLInputValue[]) {
        return { all() { return {results: statement.all(...params)}; } };
      }};
    }} as unknown as D1Database;
    const insert = sqlite.prepare('INSERT INTO seller_profiles(id,trading_name,legal_name,application_reference,status,created_at) VALUES(?,?,?,?,?,?)');
    for (let index = 0; index < 26; index++)
      insert.run(String(index), 'Shop ' + index, 'Owner ' + index, 'Ref ' + index, 'submitted', index);
    insert.run('waiting', 'Needle & Thread', 'LLC', 'QA-100%', 'needs_changes', 100);
    insert.run('closed', 'Needle & Thread', 'LLC', 'QA-100%', 'rejected', 101);
    for (const query of ['needle & THREAD', 'llc', '100%']) {
      const result = await listSellerApplicationsForReview(db, 20, 1, false, query);
      assert.deepEqual(result.map(row => row.id), ['waiting']);
      assert.equal(result[0].total, 1);
    }
    assert.equal((await listSellerApplicationsForReview(db, 20, 1, false, 'Shop 0'))[0].id, '0');
    assert.equal((await listSellerApplicationsForReview(db, 20, 2, true, 'Shop')).length, 6);
    assert.equal((await listSellerApplicationsForReview(db, 20, 1, false, "' OR 1=1 --")).length, 0);
  } finally { sqlite.close(); }
});
