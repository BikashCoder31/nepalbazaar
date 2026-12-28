import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { addOfferCartLine } from '../lib/cart/offer-cart';
import { getCheckoutPolicyContext } from '../lib/checkout/policy-context';
import { ReviewedCheckoutChangedError } from '../lib/checkout/reviewed-quote';
import {
  getDeliveryEstimate,
  type CheckoutInput,
} from '../lib/checkout/validation';
import {
  createBusinessSettingDraft,
  publishBusinessSettingDraft,
} from '../lib/db/repositories/business-settings';
import { getCart } from '../lib/db/repositories/cart';
import { quoteCustomerServiceFee } from '../lib/db/repositories/customer-service-fees';
import { getDeliveryRates } from '../lib/db/repositories/delivery-rates';
import { createCodOrder } from '../lib/db/repositories/orders';
import { getPublishedProductBySlug } from '../lib/db/repositories/products';
import { getManagedLiveActivationReview } from '../lib/managed-commerce/live-activation';
import { readOwnedLiveManagedInvoices } from '../lib/managed-commerce/live-billing';
import {
  MANAGED_LIVE_FORM_ID,
  runManagedLiveCommand,
} from '../lib/managed-commerce/live-commands';
import { publishCategoryContract } from '../lib/products/category-contracts';
import {
  saveProductWorkspace,
  submitProductIntake,
} from '../lib/products/intake-workspace';
import { getPublicOfferSet } from '../lib/products/public-offers';
import {
  getProductPublicationReview,
  reviewProductPublication,
} from '../lib/products/publication';
import { VARIANT_PRICING_CAPABILITY } from '../lib/products/variant-pricing';
import {
  packedWeightSchemaAvailable,
  readPackedParcelPrefill,
} from '../lib/shipping/packed-weight-storage';
import { seedCheckoutBuyer } from './helpers/checkout-contact';
import { acceptLiveCurrentTerms } from './helpers/live-maker-current-proof-fixture';
import { liveMakerFixture } from './helpers/live-maker-fixture';
import {
  publicationCategory,
  publicationSnapshot,
} from './helpers/product-publication-fixture';

type Fixture = Awaited<ReturnType<typeof liveMakerFixture>>;
const items = [
  {
    id: 'flower',
    price: '300',
    stock: '20',
    returns: 'no',
    customer: 31500,
    grams: 250,
    origin: 'Nepal',
  },
  {
    id: 'bear',
    price: '250',
    stock: '25',
    returns: 'yes',
    customer: 29000,
    grams: 50,
    origin: 'Nepal ',
  },
] as const;

async function publish(f: Fixture, item: (typeof items)[number]) {
  const { id, price, stock } = item;
  const mediaId = id + '-photo';
  const seller = (action: string, revision?: number) => ({
    ...f.ctx(
      id + '-' + action,
      revision === undefined ? null : String(revision),
    ),
    actorId: f.ownerId,
  });
  const source = publicationSnapshot();
  source.categoryId = 'crochet';
  Object.assign(source.answers, {
    nameEn: 'Fictional crochet ' + id + ' keyring',
    descriptionEn: 'One handmade crochet keyring.',
    unitContents: 'One keyring',
    price,
    inventoryQuantity: stock,
    preparationDays: '2',
    returnEligible: item.returns,
    countryOfOrigin: item.origin,
  });
  Object.assign(source.offers.offers[0], {
    id,
    sku: id.toUpperCase(),
    stockFamilyKey: id,
    mediaId,
    price,
    stockIntent: stock,
    browseOnly: false,
  });
  const input = {
    ...source,
    packedWeightGrams: item.grams,
    formContext: null,
    draftId: null,
    sellerId: f.sellerId,
    mediaIds: [],
  };
  const draft = await saveProductWorkspace(f.db, seller('draft'), input);
  f.sqlite
    .prepare(`INSERT INTO product_intake_media(
      id,draft_id,owner_id,request_id,object_key,mime_type,size_bytes,original_name,
      content_digest,state,created_at,completed_at)
    VALUES(?,?,?,?,?,'image/png',100,?,?,'ready',1,1)`)
    .run(
      mediaId,
      draft.id,
      f.ownerId,
      mediaId,
      'private/' + id + '.png',
      id + '.png',
      id + '-digest',
    );
  const saved = await saveProductWorkspace(
    f.db,
    seller('attach', draft.revision),
    {
      ...input,
      draftId: draft.id,
      mediaIds: [mediaId],
    },
  );
  const sent = await submitProductIntake(f.db, seller('send', saved.revision), {
    draftId: draft.id,
    versionId: saved.versionId,
    intent: 'review',
    note: '',
    confirmInitialStock: true,
  });
  const review = await getProductPublicationReview(
    f.db,
    'reviewer',
    sent.caseId,
  );
  await reviewProductPublication(
    f.db,
    f.ctx(id + '-publish', String(review.revision)),
    {
      caseId: sent.caseId,
      versionId: review.candidate.versionId,
      expectedCaseRevision: String(review.caseRevision),
      action: 'approve_and_publish',
      reason: 'Check the fictional crochet keyring and its photo.',
      checks: { sameItem: true, accurateCover: true, eligibilityEvidence: [] },
    },
  );
  const slug = f.sqlite
    .prepare('SELECT slug FROM products WHERE id=?')
    .get(review.productId)!.slug;
  return { ...item, slug: String(slug), productId: review.productId };
}

async function openShop(f: Fixture) {
  const { db, sellerId } = f;
  const now = Date.now();
  const actorId = 'reviewer';
  const reason = 'Use the 12 percent company rate for this isolated checkout.';
  const draft = await createBusinessSettingDraft(db, {
    key: 'managed_sale_linked_platform_retention_bps',
    value: 1200,
    actorId,
    reason,
    requestId: 'draft-twelve',
    now,
  });
  await publishBusinessSettingDraft(db, {
    id: draft.id,
    actorId,
    expectedRevision: 1,
    effectiveFrom: now,
    reason,
    requestId: 'publish-twelve',
    now,
  });
  await acceptLiveCurrentTerms(f);
  const review = () => getManagedLiveActivationReview(db, actorId, sellerId);
  const run = (
    action: string,
    input: Record<string, unknown>,
    expectedRevision: string | null = null,
  ) =>
    runManagedLiveCommand(
      db,
      actorId,
      sellerId,
      {
        sourceFormId: MANAGED_LIVE_FORM_ID,
        action,
        input,
        requestId: 'test-' + action,
        expectedRevision,
      },
      f.bucket,
    );
  const { scope } = await review();
  assert.ok(
    scope.numberReviewed &&
      !scope.beneficiary &&
      !scope.seller.taxRegistrationNumber,
  );
  await run('financial_scope', {
    companyScopeDigest: scope.companyScopeDigest,
    issuerModel: 'company_commercial_invoice_v1',
    taxMode: 'PAN',
    seriesPrefix: 'HB',
    seriesVersion: 'FICTIONAL-HB-V1',
    openingNumber: 1,
    evidenceReference: 'FICTIONAL-IN-MEMORY-SERIES',
    reason: 'Test numbering only in this isolated database.',
  });
  const { companyReview } = await review();
  await run('approve_company', {
    scopeDigest: companyReview.scopeDigest,
    issuer: 'Fictional external adviser',
    externalReference: 'FICTIONAL-ON-FILE-ORDER',
    issuedAt: now - 90000,
    effectiveFrom: now - 60000,
    validUntil: null,
    originalOnFileConfirmed: true,
    externalAuthenticityConfirmed: true,
    individualModelConfirmed: true,
    invoiceIssuerConfirmed: true,
    eligibility:
      'Individual makers covered by this fictional business and tax review.',
    reason: 'The original is kept on file by the fictional company.',
  });
  assert.equal(f.objects.size, 0);
  const checked = await review();
  assert.ok(
    !checked.enabled &&
      checked.companyReview.approval?.reviewSource ===
        'super_admin_confirmation',
  );
  await run('apply_company', {
    scopeDigest: checked.scope.materialScopeDigest,
    approvalId: checked.companyReview.approval.id,
    supplierRegistrationTaxAssessmentConfirmed: true,
    ownershipConfirmed: true,
    payoutBeneficiaryConfirmed: true,
    reason:
      'Checked the maker’s identity, taxes, ownership, transfer of risk and payee.',
  });
  const ready = await review();
  assert.ok(ready.readyForActivation && !ready.enabled && ready.clearance);
  await run(
    'activate',
    {
      readinessDigest: ready.readinessDigest,
      clearanceId: ready.clearance.id,
      reason: 'Enable this fictional maker after the shop checks.',
    },
    String(ready.participationVersion),
  );
  assert.ok((await review()).enabled);
  return ready.clearance.id;
}

void test('one confirmed individual shop sells two fixed keyrings in one checkout with one invoice and the 12/88 split', async () => {
  const f = await liveMakerFixture(true, false, true);
  try {
    const { db, sqlite } = f;
    assert.ok(
      sqlite
        .prepare('PRAGMA database_list')
        .all()
        .every((row) => row.file === ''),
    );
    if (!(await packedWeightSchemaAvailable(db))) {
      sqlite.exec(
        readFileSync('drizzle/0168_packed_parcel_weight.sql', 'utf8'),
      );
    }
    Object.assign(db, { [VARIANT_PRICING_CAPABILITY]: true });
    sqlite.exec(
      "INSERT INTO categories(id,slug,name_en,is_active,sort_order,created_at,updated_at) VALUES('crochet','fictional-crochet','Crochet',1,0,1,1)",
    );
    await publishCategoryContract(db, f.ctx('crochet-policy'), {
      categoryId: 'crochet',
      contract: publicationCategory.contract,
      reason: 'Check the fictional crochet category.',
    });
    const products = [];
    for (const item of items) {
      const product = await publish(f, item);
      products.push(product);
      assert.equal(
        (await getPublicOfferSet(db, product.productId))?.orderable,
        false,
      );
    }
    const clearance = await openShop(f);
    const buyer = 'fictional-keyring-buyer',
      cartToken = 'fixed-keyring-cart';
    const input: CheckoutInput = {
      customerAuthSubject: buyer,
      customerEmail: buyer + '@local.hastabazaar.test',
      customerPhone: '9811111111',
      locale: 'en-NP',
      termsAccepted: true,
      idempotencyKey: crypto.randomUUID(),
      address: {
        recipientName: 'Fictional buyer',
        phone: '9811111111',
        province: 'Bagmati',
        district: 'Kathmandu',
        municipality: 'Kathmandu',
        locality: 'Fictional delivery location',
      },
    };
    await seedCheckoutBuyer(
      db,
      buyer,
      input.customerEmail,
      input.customerPhone,
    );
    const displayedOrigins = [];
    for (const item of products) {
      const product = await getPublishedProductBySlug(db, item.slug);
      assert.ok(product?.purchasable && product.offerSet?.orderable);
      assert.equal(product.sellerId, f.sellerId);
      displayedOrigins.push(product.originDisclosure);
      const { offers, axes, versionId, publicVersionId } = product.offerSet;
      assert.deepEqual(axes, []);
      assert.equal(offers.length, 1);
      const [offer] = offers;
      assert.ok(offer.orderable);
      assert.deepEqual(offer.selection, []);
      assert.equal(offer.packedWeightGrams, item.grams);
      assert.equal(offer.pricePaisa, item.customer);
      assert.equal(offer.available, Number(item.stock));
      await addOfferCartLine(
        db,
        cartToken,
        {
          productId: product.id,
          offerId: offer.id,
          versionId,
          publicVersionId,
          pricePaisa: offer.pricePaisa,
          quantity: 1,
          requestId: 'add-fictional-keyring-' + item.id,
        },
        Date.now(),
      );
    }
    const cart = await getCart(db, cartToken);
    assert.equal(cart.items.length, 2);
    assert.equal(cart.hasUnavailableItems, false);
    assert.equal(cart.itemSubtotalPaisa, 60500);
    for (const item of products) {
      const line = cart.items.find((row) => row.offerId === item.id);
      assert.equal(line?.selectedOffer?.packedWeightGrams, item.grams);
    }
    const { snapshot: serviceFee } = await quoteCustomerServiceFee(
      db,
      Date.now(),
    );
    const delivery = getDeliveryEstimate(
      input.address.district,
      cart.items.map((line) => line.preparationDays),
      await getDeliveryRates(db),
    );
    assert.ok(delivery);
    input.reviewedQuote = {
      lines: cart.items.map((line) => {
        const {
          id,
          sellerId,
          pricePaisa,
          quantity,
          offerId,
          offerVersionId,
          publicVersionId,
          revision,
        } = line;
        const pricingRuleVersion = line.selectedOffer?.pricingRuleVersion;
        assert.ok(
          pricingRuleVersion && offerId && offerVersionId && publicVersionId,
        );
        assert.ok(pricePaisa !== null && typeof revision === 'number');
        return {
          id,
          sellerId,
          pricePaisa,
          quantity,
          offerId,
          offerVersionId,
          publicVersionId,
          revision,
          pricingRuleVersion,
        };
      }),
      deliveryPaisa: delivery.chargePaisa,
      serviceFee,
      walletPaisa: 0,
      referralPaisa: 0,
      promoPaisa: 0,
      payablePaisa:
        cart.itemSubtotalPaisa + delivery.chargePaisa + serviceFee.chargedPaisa,
      policyContext: await getCheckoutPolicyContext(),
      referralCampaign: null,
    };
    const submit = (checkout = input) =>
      createCodOrder(
        db,
        cartToken,
        'fictional-checkout-hash',
        checkout,
        Date.now(),
        buyer,
      );
    const stale = structuredClone(input.reviewedQuote);
    stale.lines[0].pricePaisa -= 100;
    stale.payablePaisa -= 100;
    await assert.rejects(
      submit({ ...input, reviewedQuote: stale }),
      ReviewedCheckoutChangedError,
    );
    assert.equal(
      sqlite
        .prepare('SELECT COUNT(*) n FROM orders WHERE customer_id=?')
        .get(buyer)!.n,
      0,
    );
    const order = await submit();
    assert.deepEqual(await submit(), order);
    assert.equal(order.grandTotalPaisa, input.reviewedQuote.payablePaisa);
    const rows = sqlite
      .prepare('SELECT id,order_number FROM orders WHERE customer_id=?')
      .all(buyer);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].order_number, order.orderNumber);
    const orderId = String(rows[0].id);
    assert.equal(await readPackedParcelPrefill(db, orderId, f.sellerId), 300);
    const sales = sqlite
      .prepare(`SELECT s.platform_retention_bps,s.eligible_base_paisa,
      s.platform_retained_paisa,s.maker_entitlement_paisa,s.live_clearance_id
      FROM managed_commercial_snapshots s JOIN order_items i ON i.id=s.order_item_id
      WHERE i.order_id=? ORDER BY s.eligible_base_paisa DESC`)
      .all(orderId);
    assert.deepEqual(
      sales.map((row) => Object.values(row)),
      [
        [1200, 30000, 3600, 26400, clearance],
        [1200, 25000, 3000, 22000, clearance],
      ],
    );
    for (const item of products) {
      const offers = await getPublicOfferSet(db, item.productId);
      assert.equal(offers?.offers[0].available, Number(item.stock) - 1);
    }
    const invoices = await readOwnedLiveManagedInvoices(db, {
      orderId,
      customerId: buyer,
    });
    assert.equal(invoices.length, 1);
    assert.equal(
      sqlite
        .prepare('SELECT last_number FROM shop_invoice_counter WHERE id=1')
        .get()!.last_number,
      1,
      'The rejected quote and the checkout retry must not consume another invoice number.',
    );
    assert.equal(invoices[0].snapshot.issuer.kind, 'company');
    assert.equal(invoices[0].snapshot.shop.id, f.sellerId);
    assert.equal(invoices[0].snapshot.goodsPaisa, 60500);
    assert.equal(invoices[0].snapshot.items.length, 2);
    assert.equal(invoices[0].snapshot.totalPaisa, order.grandTotalPaisa);
    assert.doesNotMatch(
      JSON.stringify(invoices),
      /FICTIONAL-ON-FILE|company-confirmation-|originalOnFileConfirmed|Fictional external adviser/,
    );
    assert.deepEqual(displayedOrigins, [
      'Nepal (seller declared)',
      'Nepal (seller declared)',
    ]);
  } finally {
    f.dispose();
  }
});
