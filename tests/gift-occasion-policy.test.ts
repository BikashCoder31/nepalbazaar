import assert from 'node:assert/strict';
import test from 'node:test';
import { taxonomyRemovalAction } from '../lib/catalog/taxonomy';
import { giftOccasionIssue } from '../lib/products/gift-occasion-policy';
import { productEntryExamples, productDetailExample } from '../lib/products/product-entry-examples';
import { addSellerGiftOccasion, listOwnerGiftOccasions, unavailableSellerOccasion } from '../lib/products/seller-gift-occasions';
import { listActiveOccasions } from '../lib/db/repositories/products';
import { saveProductIntakeDraft } from '../lib/products/category-contracts';
import { completeVersionFixture } from './helpers/complete-version-fixture';

void test('category examples cover photos, name, price, and details with a general fallback', () => {
  const clay = productEntryExamples('Pottery & clay');
  assert.match(clay.photos[0], /mug/);
  assert.match(clay.name, /clay mug/);
  assert.equal(clay.price, '450');
  assert.equal(productDetailExample(clay, 'unitContents'), 'e.g. 1 glazed clay mug');
  assert.deepEqual(productEntryExamples('Unmapped sample'), productEntryExamples());
  assert.match(productDetailExample(productEntryExamples('Jewellery'), 'materials') ?? '', /Brass/);
});

void test('the same shop reuses its occasion while other shops and the public await approval', async () => {
  const fixture = await completeVersionFixture();
  try {
    const ctx = { actorId: 'registered-owner', requestId: 'add-farewell', expectedRevision: null, now: fixture.now };
    const created = await addSellerGiftOccasion(fixture.db, ctx, 'registered', 'Farewell gift');
    const repeated = await addSellerGiftOccasion(fixture.db, { ...ctx, requestId: 'find-farewell' }, 'registered', '  farewell gift  ');
    assert.deepEqual(repeated, created);
    assert.deepEqual(await listOwnerGiftOccasions(fixture.db, ctx.actorId), [created]);
    assert.deepEqual(await listOwnerGiftOccasions(fixture.db, 'maker-user'), []);
    assert.equal((await listActiveOccasions(fixture.db)).some(row => row.id === created.id), false);
    assert.equal(await unavailableSellerOccasion(fixture.db, ctx.actorId, [created.id]), false);
    assert.equal(await unavailableSellerOccasion(fixture.db, 'maker-user', [created.id]), true);
    await assert.rejects(addSellerGiftOccasion(fixture.db, { ...ctx, actorId: 'foreign' }, 'registered', 'Farewell gift'), /current seller account/);
    fixture.sqlite.prepare(`INSERT INTO audit_logs
      (id,actor_id,action,subject_type,subject_id,reason,request_id,created_at)
      VALUES ('removed-farewell',? ,?,'occasion',?,'Removed for the fixture','remove-farewell',?)`)
      .run(fixture.roles.superAdmin, taxonomyRemovalAction('occasion'), created.id, fixture.now);
    assert.deepEqual(await listOwnerGiftOccasions(fixture.db, ctx.actorId), []);
    assert.equal(await unavailableSellerOccasion(fixture.db, ctx.actorId, [created.id]), true);
    await assert.rejects(addSellerGiftOccasion(fixture.db, ctx, 'registered', 'Farewell gift'), /different gift occasion/);
    await assert.rejects(saveProductIntakeDraft(fixture.db, { ...ctx, requestId: 'save-five-occasions' }, {
      draftId: null, sellerId: 'registered', categoryId: null, answers: { occasionIds: ['one','two','three','four','five'] },
    }), /up to 4 gift occasions/);
  } finally {
    fixture.dispose();
  }
});

void test('a product can carry zero to four unique occasions', () => {
  assert.equal(giftOccasionIssue([]), null);
  assert.equal(giftOccasionIssue(['one', 'two', 'three', 'four', 'four']), null);
  assert.equal(giftOccasionIssue(['one', 'two', 'three', 'four', 'five']), 'Choose up to 4 gift occasions.');
  assert.match(giftOccasionIssue(['not a valid ID']) ?? '', /valid gift occasions/);
});
