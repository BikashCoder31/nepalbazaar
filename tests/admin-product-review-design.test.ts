import test from 'node:test';
import assert from 'node:assert/strict';
import { readReviewList } from '../app/admin/products/review-list';
import { getAdminWorkSummary } from '../lib/db/repositories/admin-workspace';
import { readProductPreview } from '../app/admin/products/preview/[id]/preview-data';
import {
  productPublicationFixture,
  publicationSnapshot,
} from './helpers/product-publication-fixture';
import {
  getProductPublicationReview,
  reviewProductPublication,
} from '../lib/products/publication';
import { reviewPriceReference } from '../lib/products/price-references';
import { physicalOfferIdentity } from '../lib/products/offer-contracts';
import {
  submittedChoicePrice,
  verifiedPrice,
  choiceLabel,
} from '../lib/products/review-choices';
import { VARIANT_PRICING_CAPABILITY } from '../lib/products/variant-pricing';
import { getPublicOfferSet } from '../lib/products/public-offers';
import { saveProductWorkspace } from '../lib/products/intake-workspace';

void test('a colour, size and custom pack retain the same stock, seller price, additions and verified savings across review and the shop', async () => {
  const matrix = publicationSnapshot().offers;
  matrix.axes = [
    {
      id: 'colour',
      label: 'Colour',
      values: [
        { id: 'blue', label: 'Blue' },
        { id: 'green', label: 'Green' },
      ],
    },
    {
      id: 'size',
      label: 'Size',
      values: [
        { id: 'small', label: 'Small' },
        { id: 'large', label: 'Large' },
      ],
    },
    {
      id: 'style',
      label: 'Finish',
      values: [
        { id: 'matte', label: 'Matte' },
        { id: 'shiny', label: 'Glossy' },
      ],
    },
  ];
  const first = matrix.offers[0];
  first.price = '300';
  first.selection = { colour: 'blue', size: 'small', style: 'matte' };
  matrix.offers.push({
    ...first,
    id: 'green-cup',
    selection: { colour: 'green', size: 'large', style: 'shiny' },
    price: '850',
    compareAt: '1200',
    unitsPerOffer: '2',
    stockIntent: '3',
    sku: 'GREEN',
    stockFamilyKey: 'green',
    mediaId: 'green-image',
  });
  const f = await productPublicationFixture(
    '500',
    Date.now() - 10000,
    true,
    matrix,
    ['green-image'],
  );
  try {
    const base = await getProductPublicationReview(
      f.db,
      'reviewer',
      f.sent.caseId,
    );
    assert.deepEqual(
      submittedChoicePrice(
        first,
        base.candidate.snapshot.answers,
        base.presentation.variantPricing,
      ),
      { seller: 30000, added: 0, buyer: 30000 },
    );
    Object.assign(f.db, { [VARIANT_PRICING_CAPABILITY]: true });
    await saveProductWorkspace(
      f.db,
      {
        ...f.ctx,
        requestId: 'private-changes',
        expectedRevision: String(f.attached.revision),
        now: f.now + 4,
      },
      {
        ...f.input,
        answers: { ...f.input.answers, nameEn: 'Not shared title' },
      },
    );
    const pending = await readReviewList(
      f.db,
      'reviewer',
      1,
      false,
      'registered',
    );
    const row = pending.rows.find((item) => item.product.id === base.productId);
    assert.equal(row?.submission?.reported, 2);
    assert.equal(row?.submission?.title, 'Fictional new cup');
    assert.equal(row?.submission?.price, 34000);
    assert.equal(row?.submission?.range, true);
    assert.equal(row?.submission?.maximum, 93000);
    assert.equal(
      (await readReviewList(f.db, 'reviewer', 1, false, 'other')).rows.length,
      0,
    );
    await assert.rejects(readReviewList(f.db, 'registered-owner', 1, false));
    const second = matrix.offers[1];
    assert.equal(
      choiceLabel(second, matrix.axes),
      'Colour · Green · Size · Large · Finish · Glossy · Pack of 2 · GREEN',
    );
    await reviewPriceReference(
      f.db,
      {
        actorId: 'reviewer',
        requestId: 'green-reference',
        expectedRevision: String(base.offerRevision),
        now: f.now + 5,
      },
      {
        productId: base.productId,
        versionId: base.candidate.offerVersionId,
        offerId: second.id,
        decision: 'approved',
        evidence: {
          kind: 'external_offer',
          reference: 'Retained price for green pair',
          sellerId: 'registered',
          offerId: second.id,
          physicalIdentity: physicalOfferIdentity(second),
          originalPaisa: 120000,
          offeredFrom: f.now - 50000,
          offeredTo: f.now - 5000,
          checkedSameSellerOffer: true,
        },
        reason: 'This price matches the exact pack from the same shop.',
      },
    );
    const review = await getProductPublicationReview(
      f.db,
      'reviewer',
      f.sent.caseId,
    );
    const [blue, green] = review.candidate.snapshot.offers.offers;
    assert.equal(review.presentation.discountHistory.length, 1);
    assert.equal(review.presentation.discountHistory[0].offerId, green.id);
    assert.equal(review.presentation.discountHistory[0].start, f.now - 50000);
    assert.equal(verifiedPrice(blue, review.priceReferences), null);
    assert.equal(verifiedPrice(green, review.priceReferences), 120000);
    assert.equal(
      verifiedPrice({ ...green, price: '850.01' }, review.priceReferences),
      null,
    );
    assert.deepEqual(
      submittedChoicePrice(
        green,
        review.candidate.snapshot.answers,
        review.presentation.variantPricing,
      ),
      { seller: 85000, added: 8000, buyer: 93000 },
    );
    const preview = await readProductPreview(
      f.db,
      'reviewer',
      f.sent.caseId,
      'publication',
    );
    const prices = (
      rows?: readonly {
        pricePaisa: number;
        compareAtPricePaisa: number | null;
      }[],
    ) => rows?.map((row) => [row.pricePaisa, row.compareAtPricePaisa]);
    assert.deepEqual(prices(preview?.product.offerSet?.offers), [
      [34000, null],
      [93000, 120000],
    ]);
    await reviewProductPublication(
      f.db,
      {
        actorId: 'reviewer',
        requestId: 'release-green',
        expectedRevision: String(review.revision),
        now: f.now + 6,
      },
      {
        caseId: f.sent.caseId,
        versionId: review.candidate.versionId,
        expectedCaseRevision: String(review.caseRevision),
        action: 'approve_and_publish',
        checks: {
          sameItem: true,
          accurateCover: true,
          eligibilityEvidence: [],
        },
        omitDiscountOfferIds: ['cup'],
        reason: 'Checked both packs, colours and seller prices.',
      },
    );
    const published = await getPublicOfferSet(f.db, review.productId);
    assert.deepEqual(
      prices(published?.offers),
      prices(preview?.product.offerSet?.offers),
    );
    const live = await readReviewList(f.db, 'reviewer', 1, true, 'registered');
    assert.equal(live.rows[0]?.submission?.choices, 2);
    assert.equal(live.rows[0]?.submission?.price, 34000);
    const history = await getProductPublicationReview(
      f.db,
      'reviewer',
      f.sent.caseId,
    );
    assert.equal(
      history.presentation.history[0]?.action,
      'approve_and_publish',
    );
    assert.equal(history.candidate.snapshot.offers.offers[0].compareAt, '500');
    assert.equal(history.current?.offers[0].compareAt, '');
    f.sqlite.exec(
      `UPDATE staff_permission_profiles SET permissions_json='["product.publish"]' WHERE user_id='delegate'`,
    );
    const publisher = await getProductPublicationReview(
      f.db,
      'delegate',
      f.sent.caseId,
    );
    assert.deepEqual(publisher.presentation.discountHistory, []);
    assert.deepEqual(publisher.presentation.history, []);
    assert.ok(
      !JSON.stringify(publisher).includes('This price matches the exact pack'),
    );
  } finally {
    f.dispose();
  }
});

void test('review prices show no invented amount while pricing is unavailable and keep fractional amounts', () => {
  const choice = publicationSnapshot().offers.offers[0];
  assert.deepEqual(submittedChoicePrice(choice, {}, null), {
    seller: 80000,
    added: null,
    buyer: null,
  });
  assert.deepEqual(
    submittedChoicePrice(
      { ...choice, price: '999.50' },
      { returnEligible: 'no' },
      true,
    ),
    { seller: 99950, added: 5000, buyer: 104950 },
  );
});

void test('rejecting a candidate closes the review while keeping the submitted facts and reason accessible', async () => {
  const f = await productPublicationFixture();
  try {
    const review = await getProductPublicationReview(
      f.db,
      'reviewer',
      f.sent.caseId,
    );
    const reason = 'Different products were combined in one submission.';
    const waiting = async (actorId = 'reviewer') =>
      (await getAdminWorkSummary(f.db, 'super_admin', undefined, actorId)).products;
    const before = await waiting();
    assert.ok(before > 0);
    assert.ok((await waiting('registered-owner')) < before);
    await reviewProductPublication(
      f.db,
      {
        actorId: 'reviewer',
        requestId: 'closed-product',
        expectedRevision: String(review.revision),
        now: f.now + 6,
      },
      {
        caseId: f.sent.caseId,
        versionId: review.candidate.versionId,
        expectedCaseRevision: String(review.caseRevision),
        action: 'reject',
        checks: null,
        reason,
      },
    );
    const closed = await readReviewList(
      f.db,
      'reviewer',
      1,
      false,
      'registered',
    );
    const item = closed.rows.find(
      ({ product }) => product.id === review.productId,
    );
    assert.equal(item?.submission?.state, 'resolved');
    assert.equal(await waiting(), before - 1);
    assert.equal(item?.submission?.title, 'Fictional new cup');
    assert.equal(item?.submission?.decidedAt, f.now + 6);
    assert.equal(item?.submission?.dueAt, null);
    const prior = await getProductPublicationReview(
      f.db,
      'reviewer',
      item!.submission!.caseId,
    );
    assert.equal(prior.presentation.history[0]?.action, 'reject');
    assert.equal(prior.presentation.history[0]?.reason, reason);
    assert.equal(prior.pendingVersionId, null);
    assert.equal(prior.currentVersionId, null);
  } finally {
    f.dispose();
  }
});
