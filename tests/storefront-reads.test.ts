import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { readStorefrontSections } from '../lib/catalog/storefront-reads';
import { listSavedProductIds, setWishlistItem } from '../lib/db/repositories/customers';
import { publishedOfferFixture } from './helpers/public-offer-fixture';

void test('a render starts only two sections at once and preserves order across different completion times', async () => {
  let active = 0;
  let peak = 0;
  const finished: number[] = [];
  const reads = Array.from({ length: 11 }, (_, index) => async () => {
    peak = Math.max(peak, ++active);
    if (!index) await setImmediate();
    await setImmediate();
    finished.push(index);
    active--;
    return index;
  });
  assert.deepEqual(await readStorefrontSections(reads), reads.map((_, index) => index));
  assert.equal(finished[0], 1);
  assert.equal(peak, 2);
  assert.equal(active, 0);
  assert.deepEqual(await readStorefrontSections([]), []);
});

void test('failed sections stop pending work and leave the next render independent', async () => {
  let started = false;
  await assert.rejects(readStorefrontSections([
    async () => { throw new Error('section unavailable'); },
    () => setImmediate(),
    async () => { started = true; },
  ]), /section unavailable/);
  assert.deepEqual(await readStorefrontSections([async () => 'new render']), ['new render']);
  await setImmediate();
  assert.equal(started, false);
});

void test('homepage hearts use one scoped read and respect product visibility and the current customer', async () => {
  const f = await publishedOfferFixture();
  try {
    const { db, productId } = f;
    await setWishlistItem(db, { userId: 'customer', productId, saved: true, now: Date.now() });
    let queries = 0;
    const measured = { prepare(sql: string) {
      queries++;
      return db.prepare(sql);
    } } as D1Database;
    assert.deepEqual(await listSavedProductIds(measured, 'customer', []), []);
    assert.deepEqual(await listSavedProductIds(measured, '', [productId]), []);
    await assert.rejects(listSavedProductIds(measured, 'customer', Array.from({length: 25}, (_, i) => String(i))), RangeError);
    assert.equal(queries, 0);
    assert.deepEqual(await listSavedProductIds(measured, 'customer', [productId, '', productId, 'other']), [productId]);
    assert.equal(queries, 1);
    assert.deepEqual(await listSavedProductIds(db, 'foreign', [productId]), []);
    assert.deepEqual(await listSavedProductIds(db, 'customer', ['other']), []);
    f.sqlite.prepare(`INSERT INTO product_deletions(product_id,deleted_by,deleted_at,request_id)
      VALUES(?, 'reviewer', ?, 'withdraw-fixture')`).run(productId, Date.now());
    assert.deepEqual(await listSavedProductIds(db, 'customer', [productId]), []);
  } finally {
    f.dispose();
  }
});
