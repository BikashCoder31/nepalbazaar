import assert from 'node:assert/strict';
import test from 'node:test';
import { getPublishedProductBySlug, listPublishedProducts } from '../lib/db/repositories/products';
import { getProductPublicationReview, reviewProductPublication } from '../lib/products/publication';
import { productPublicationFixture } from './helpers/product-publication-fixture';
import { readyRegisteredSeller } from './helpers/ready-registered-seller';

async function withPublishedOrigin(countryOfOrigin: string, legacy = false) {
  const f = await productPublicationFixture('', Date.now() - 60_000, true, undefined, [], { countryOfOrigin });
  try {
    await readyRegisteredSeller(f, true);
    const review = await getProductPublicationReview(f.db, 'reviewer', f.sent.caseId);
    const id = review.productId;
    if (legacy) {
      f.sqlite.prepare(`INSERT INTO product_legacy_observations
        (product_id, draft_id, source_fingerprint, observed_json, created_by, created_at)
        VALUES (?, ?, ?, ?, 'registered-owner', ?)`).run(id, f.attached.id, 'a'.repeat(64),
        JSON.stringify({ product: { id, seller_id: 'registered', country_of_origin: countryOfOrigin } }), f.now);
    }
    await reviewProductPublication(f.db, {
      actorId: 'reviewer', requestId: 'publish-origin', expectedRevision: String(review.revision), now: f.now + 8,
    }, {
      caseId: f.sent.caseId, versionId: review.candidate.versionId, expectedCaseRevision: String(review.caseRevision),
      action: 'approve_and_publish', reason: 'Review the fictional cup and publish its submitted details.',
      checks: { sameItem: true, accurateCover: true, eligibilityEvidence: [] },
    });
    const stored = () => f.sqlite.prepare('SELECT * FROM products WHERE id=?').get(id)!;
    const slug = String(stored().slug);
    async function check(expected: string) {
      const before = stored();
      const detail = await getPublishedProductBySlug(f.db, slug);
      const list = await listPublishedProducts(f.db, { productIds: [id] });
      assert.equal(list.length, 1);
      for (const result of [detail, list[0]]) {
        assert.ok(result);
        assert.equal(result.originDisclosure, expected);
        assert.equal('mayUsePublishedOrigin' in result, false);
        assert.equal('originEvidenceReference' in result, false);
        assert.doesNotMatch(JSON.stringify(result), /private-proof/);
      }
      assert.deepEqual(stored(), before);
    }
    return { ...f, id, stored, check };
  } catch (error) {
    f.dispose();
    throw error;
  }
}

void test('only the current published declaration can restore an older missing label on the shop and product pages', async t => {
  const f = await withPublishedOrigin(' Nepal ');
  t.after(() => f.dispose());
  assert.equal(f.stored().origin_evidence_status, 'seller_declared');
  await f.check('Nepal (seller declared)');
  f.sqlite.prepare("UPDATE products SET origin_evidence_status='unverified' WHERE id=?").run(f.id);
  await f.check('Nepal (seller declared)');
  f.sqlite.prepare("UPDATE products SET country_of_origin='India' WHERE id=?").run(f.id);
  await f.check('Not yet confirmed');
  f.sqlite.prepare(`UPDATE products SET country_of_origin='Nepal', origin_evidence_status='verified',
    origin_evidence_reference='private-proof' WHERE id=?`).run(f.id);
  await f.check('Nepal');
});

void test('an unchanged legacy default is not a declaration, even when it was copied into a reviewed workspace', async t => {
  const f = await withPublishedOrigin('NP', true);
  t.after(() => f.dispose());
  assert.equal(f.stored().origin_evidence_status, 'unverified');
  await f.check('Not yet confirmed');
});
