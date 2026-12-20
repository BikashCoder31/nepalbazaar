import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test, { type TestContext } from 'node:test';
import { listManagedTaxonomy, saveTaxonomy } from '../lib/db/repositories/catalog-admin';
import { listActiveCategories, listPublicDiscoveryCategories } from '../lib/db/repositories/products';
import {
  basicCategoryChecksEnabled, evaluateCategoryReadiness, getCategoryDetailGroups,
  publishCategoryContract, saveProductIntakeDraft,
} from '../lib/products/category-contracts';
import { completeVersionFixture } from './helpers/complete-version-fixture';

// Only the session and worker binding are simulated. The routes still run all
// form checks, staff database guards, version writes and command receipts.
const globals = globalThis as typeof globalThis & {
  basicChecksDb: D1Database;
  basicChecksActor: { id: string; role: 'admin' | 'super_admin' };
};
registerHooks({ resolve(specifier, context, next) {
  const stubs: Record<string, string> = {
    'cloudflare:workers': 'export const env={get DB(){return globalThis.basicChecksDb}}',
    '@/lib/auth/staff': `export class StaffAuthorizationError extends Error {}
      export async function requireStaffApi(permission) {
        if (permission !== 'catalog.manage') throw Error('Expected catalog.manage');
        return globalThis.basicChecksActor;
      }`,
  };
  return stubs[specifier] ? { url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]), shortCircuit: true }
    : next(specifier, context);
} });

const origin = 'https://categories.local.hastabazaar.test';
const superAdmin = { id: 'reviewer', role: 'super_admin' } as const;
const delegate = { id: 'delegate', role: 'admin' } as const;
const reason = 'Use the usual checks for current and future categories with no extra rules.';
const basic = { recommendedGroups: [], publicationRules: [], orderingRules: [], eligibilityRequirements: [], labels: {} };

function request(path: string, body: unknown, method: 'POST' | 'DELETE' = 'POST', from = origin) {
  const url = origin + '/api/admin/' + path;
  const options = { headers: { origin: from, 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
  return new Request(url, { method, ...options });
}

async function fixture(t: TestContext) {
  const f = await completeVersionFixture();
  t.after(() => f.dispose());
  globals.basicChecksDb = f.db;
  globals.basicChecksActor = superAdmin;
  f.sqlite.exec(`UPDATE staff_permission_profiles SET permissions_json='["catalog.manage"]' WHERE user_id='delegate';
    INSERT INTO form_config_versions(id,form_id,version,status,config_json,reason,created_by,created_at,updated_by,updated_at,published_by,published_at,last_request_id)
    VALUES('catalog-v1','staff.catalog',1,'published','{"formId":"staff.catalog","fields":[]}','Test catalogue','reviewer',1,'reviewer',1,'reviewer',1,'catalog-config');`);
  const catalog = await import('../app/api/admin/catalog/route');
  const policies = await import('../app/api/admin/category-contracts/route');
  const form = { kind: 'category', formVersion: 1, customAnswers: [] };
  const fallback = f.sqlite.prepare("SELECT id FROM categories WHERE slug='others'").get()?.id;
  assert.ok(typeof fallback === 'string');
  const post = (body: unknown, from = origin) => policies.POST(request('category-contracts', body, 'POST', from));
  const category = async (slug: string, extra: Record<string, unknown> = {}) => {
    const response = await catalog.POST(request('catalog', {
      ...form, slug, nameEn: 'Fictional ' + slug, nameNe: '', isActive: true, sortOrder: 40,
      idempotencyKey: 'create-' + slug, ...extra,
    }));
    const result = await response.json() as { id: string; error?: string };
    assert.equal(response.status, 201, result.error);
    assert.ok(result.id);
    return result.id;
  };
  const remove = (id: string) => catalog.DELETE(request('catalog', { ...form, id, idempotencyKey: 'remove-' + id }, 'DELETE'));
  const mail = () => f.sqlite.prepare(`SELECT id FROM notification_messages WHERE channel='email'
    UNION ALL SELECT id FROM order_email_jobs UNION ALL SELECT id FROM email_delivery_attempts ORDER BY id`).all();
  const versions = () => f.sqlite.prepare('SELECT * FROM category_template_versions ORDER BY id').all();
  const model = (id: string) => getCategoryDetailGroups(f.db, id);
  return { ...f, fallback, post, category, remove, mail, versions, model };
}

function setup(categoryIds: string[], requestId = 'approve-basic-checks') {
  return { action: 'apply_basic', categoryIds, reason, requestId };
}

void test('only a Super Admin can apply the exact missing set once, including hidden categories and preserving special rules', async t => {
  const f = await fixture(t);
  globals.basicChecksActor = delegate;
  const active = await f.category('pottery');
  const hidden = await f.category('woven', { isActive: false });
  const removed = await f.category('retired');
  assert.equal((await f.model(active)).status, 'unmapped');
  globals.basicChecksActor = superAdmin;
  assert.equal((await f.remove(removed)).status, 200);
  const custom = { ...basic, publicationRules: [{ field: 'materials', reason: 'Identify the actual materials.' }],
    eligibilityRequirements: ['maker_evidence'], labels: { materials: 'Materials used' } };
  await publishCategoryContract(f.db, { actorId: 'reviewer', requestId: 'special-policy', expectedRevision: null, now: f.now },
    { categoryId: f.fallback, contract: custom, reason: 'Keep specific safety checks for this category.' });
  const previous = await f.model(f.fallback);
  const originalMail = f.mail();
  const initial = f.versions();
  const body = setup([hidden, active]);
  globals.basicChecksActor = delegate;
  assert.equal((await f.post(body)).status, 403);
  globals.basicChecksActor = { id: delegate.id, role: 'super_admin' };
  assert.equal((await f.post(body)).status, 403, 'The database role must match the session');
  globals.basicChecksActor = superAdmin;
  assert.equal((await f.post(body, 'https://foreign.test')).status, 403);
  assert.equal((await f.post({ ...body, contract: custom })).status, 400);
  assert.equal((await f.post(setup([active, active]))).status, 400);
  for (const ids of [[active], [active, removed], [active, hidden, f.fallback]]) {
    assert.equal((await f.post(setup(ids))).status, 409);
  }
  assert.equal(await basicCategoryChecksEnabled(f.db), false);
  assert.deepEqual(f.versions(), initial);

  f.sqlite.prepare(`INSERT INTO products(id,seller_id,category_id,slug,sku,name_en,description_en,price_paisa,inventory_quantity,
    producer,country_of_origin,materials,status,created_at,updated_at)
    VALUES('cup','registered',?,'cup','CUP-1','Cup','Fictional clay cup',12550,2,'Maker','NP','Clay','submitted',1,1)`).run(active);
  await saveProductIntakeDraft(f.db, { actorId: 'registered-owner', requestId: 'existing-intake', expectedRevision: null, now: f.now },
    { sellerId: 'registered', categoryId: active, draftId: null, answers: { nameEn: 'Fictional cup' } });
  const protectedRows = () => ['categories', 'products', 'product_intake_drafts', 'product_intake_versions',
    'seller_profiles', 'seller_restrictions'].map(table => f.sqlite.prepare('SELECT * FROM ' + table + ' ORDER BY 1').all());
  const before = protectedRows();
  const applied = await f.post(body);
  assert.equal(applied.status, 200);
  assert.deepEqual(await applied.json(), { applied: 2, future: true });
  assert.equal(await basicCategoryChecksEnabled(f.db), true);
  const after = f.versions();
  assert.equal(after.length, initial.length + 2);
  const replay = await f.post(body);
  assert.equal(replay.status, 200);
  assert.deepEqual(await replay.json(), { applied: 2, future: true });
  assert.equal((await f.post({ ...body, reason: 'A different explanation must not reuse this request.' })).status, 409);
  assert.deepEqual(f.versions(), after);
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM audit_logs WHERE request_id=?').get(body.requestId)?.n, 1);
  assert.deepEqual(await f.model(f.fallback), previous);
  assert.equal((await f.model(removed)).versionId, null);
  const disabled = await f.model(hidden);
  assert.equal(disabled.status, 'disabled');
  assert.deepEqual(disabled.contract, basic);
  assert.deepEqual(protectedRows(), before);
  assert.deepEqual(f.mail(), originalMail);
  const enabled = await f.model(active);
  assert.equal(enabled.status, 'available');
  assert.deepEqual(enabled.contract, basic);
  assert.equal(enabled.revision, 0);
  const missing = evaluateCategoryReadiness(enabled, {});
  assert.ok(missing.publication.some(issue => issue.field === 'price'));
  assert.ok(missing.publication.some(issue => issue.field === 'coverImage'));
  assert.ok(missing.ordering.some(issue => issue.field === 'inventoryQuantity'));
  const managed = (await listManagedTaxonomy(f.db)).categories;
  assert.ok(managed.some(row => row.id === hidden));
  assert.ok(!managed.some(row => row.id === removed));
  for (const choices of [await listActiveCategories(f.db), await listPublicDiscoveryCategories(f.db)]) {
    assert.ok(choices.some(row => row.id === active));
    assert.ok(!choices.some(row => row.id === hidden || row.id === removed));
  }
});

void test('a change between review and commit cancels the entire setup, including future authorization', async t => {
  const f = await fixture(t);
  globals.basicChecksActor = delegate;
  const current = await f.category('ceramics');
  globals.basicChecksActor = superAdmin;
  const body = setup([current, f.fallback]);
  f.setBeforeBatch(() => {
    f.sqlite.prepare("UPDATE categories SET name_en='Edited',updated_at=updated_at+1 WHERE id=?").run(current);
  });
  assert.equal((await f.post(body)).status, 409);
  assert.deepEqual(f.versions(), []);
  assert.equal(await basicCategoryChecksEnabled(f.db), false);
  f.setBeforeBatch(() => {
    f.sqlite.exec("INSERT INTO categories(id,slug,name_en,is_active,sort_order,created_at,updated_at) VALUES('late','late','Late',0,90,1,1)");
  });
  assert.equal((await f.post(body)).status, 409);
  assert.deepEqual(f.versions(), []);
  assert.equal(await basicCategoryChecksEnabled(f.db), false);
  const updated = setup([current, f.fallback, 'late'], 'reviewed-after-change');
  f.setBeforeBatch(() => {
    f.sqlite.exec("UPDATE users SET status='disabled' WHERE id='reviewer'");
  });
  assert.equal((await f.post(updated)).status, 409);
  assert.deepEqual(f.versions(), []);
  assert.equal(await basicCategoryChecksEnabled(f.db), false);
  f.sqlite.exec("UPDATE users SET status='active' WHERE id='reviewer'");
  assert.equal((await f.post(updated)).status, 200);
});

void test('new catalogue entries get basic checks on Super Admin creation or after standing approval, without duplicate versions or mail', async t => {
  const f = await fixture(t);
  const originalMail = f.mail();
  const parent = await f.category('gifts');
  const child = await f.category('baskets', { parentId: parent, expectedParentId: null });
  assert.equal((await f.model(child)).parentId, parent);
  assert.deepEqual((await f.model(child)).contract, basic);
  assert.deepEqual((await f.model(parent)).contract, basic);
  assert.equal(await f.category('gifts'), parent);
  assert.equal(await basicCategoryChecksEnabled(f.db), false);
  globals.basicChecksActor = delegate;
  const earlier = await f.category('cups');
  assert.equal((await f.model(earlier)).status, 'unmapped');
  globals.basicChecksActor = superAdmin;
  assert.equal((await f.post(setup([earlier, f.fallback]))).status, 200);
  globals.basicChecksActor = delegate;
  const untrusted = { contract: { labels: { materials: 'Ignored' } } };
  const later = await f.category('plates', untrusted);
  assert.deepEqual((await f.model(later)).contract, basic);
  assert.equal(await f.category('plates', untrusted), later);
  assert.equal(await f.category('cups'), earlier);
  assert.equal(await f.category('plates', { id: later, nameEn: 'Updated plates', idempotencyKey: 'rename-plates' }), later);
  assert.equal((await f.model(later)).name, 'Updated plates');
  assert.equal((await f.model(later)).revision, 0);
  assert.equal(f.versions().length, 5);
  const legacy = await saveTaxonomy(f.db, { kind: 'category', actorId: 'reviewer', requestId: 'unverified-legacy', now: f.now,
    input: { slug: 'legacy', nameEn: 'Legacy', isActive: true, sortOrder: 99 } });
  assert.equal((await f.model(legacy)).status, 'unmapped');
  assert.deepEqual(f.mail(), originalMail);
});

void test('a fully reviewed catalogue can enable future checks without replacing a single existing version', async t => {
  const f = await fixture(t);
  await publishCategoryContract(f.db, { actorId: 'reviewer', requestId: 'existing-policy', expectedRevision: null, now: f.now },
    { categoryId: f.fallback, contract: basic, reason: 'These products need only the usual checks.' });
  const existing = f.versions();
  const originalMail = f.mail();
  assert.equal(await basicCategoryChecksEnabled(f.db), false);
  const applied = await f.post(setup([]));
  assert.equal(applied.status, 200);
  assert.deepEqual(await applied.json(), { applied: 0, future: true });
  assert.deepEqual(f.versions(), existing);
  assert.equal(await basicCategoryChecksEnabled(f.db), true);
  globals.basicChecksActor = delegate;
  const id = await f.category('future-hidden', { isActive: false });
  const hidden = await f.model(id);
  assert.equal(hidden.status, 'disabled');
  assert.deepEqual(hidden.contract, basic);
  assert.deepEqual(f.mail(), originalMail);
});
