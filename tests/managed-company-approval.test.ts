import { getSellerReadiness } from '../lib/sellers/readiness';
import { getSellerOnboardingChecklist } from '../lib/sellers/onboarding-checklist';
import { getPublicOfferSet } from '../lib/products/public-offers';
import { addOfferCartLine } from '../lib/cart/offer-cart';
import { getCart } from '../lib/db/repositories/cart';
import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateManagedSaleLinkedAmounts } from '../lib/managed-makers/settlement';
import {
  activateManagedMakerLive,
  managedLiveEligibilityGuards,
  readManagedLiveEligibility,
} from '../lib/managed-commerce/live-activation';
import {
  recoverManagedClearanceEvidence,
  uploadManagedClearanceEvidence,
} from '../lib/managed-commerce/live-clearance-evidence';
import { recoverManagedLiveCommand } from '../lib/managed-commerce/live-commands';
import { acceptLiveCurrentTerms } from './helpers/live-maker-current-proof-fixture';
import {
  addSecondIndividual,
  companyApprovalFixture,
} from './helpers/company-approval-fixture';

type Fixture = Awaited<ReturnType<typeof companyApprovalFixture>>;
async function uploadCompanyReview(f: Fixture, attempt = 'company-document') {
  const { companyReview, scope } = await f.review();
  const scopeDigest = companyReview.scopeDigest;
  assert.ok(
    scopeDigest,
    companyReview.unavailable ??
      'The company must have its own document scope.',
  );
  assert.notEqual(scopeDigest, scope.materialScopeDigest);
  const ctx = f.ctx(attempt),
    target = { sellerId: f.sellerId, materialScopeDigest: scopeDigest };
  const saved = await uploadManagedClearanceEvidence(
    f.db,
    f.bucket,
    ctx,
    target,
    f.externalFile(),
  );
  assert.deepEqual(
    await recoverManagedClearanceEvidence(f.db, f.bucket, ctx, target),
    saved,
  );
  const review = await f.review();
  assert.deepEqual(
    review.companyReview.uploads.map((upload) => upload.id),
    [saved.id],
  );
  assert.deepEqual(
    review.uploads,
    [],
    'The company review cannot be selected as a shop-specific report.',
  );
  const now = Date.now();
  return {
    scopeDigest,
    evidenceId: saved.id,
    issuer: 'Fictional external professional',
    externalReference: 'FICTIONAL-COMPANY-1200',
    issuedAt: now - 120000,
    effectiveFrom: now - 60000,
    validUntil: now + 86400000,
    eligibility:
      'Fictional individual makers whose tax position, entitlement and transfer at purchase have been checked.',
    externalAuthenticityConfirmed: true,
    individualModelConfirmed: true,
    invoiceIssuerConfirmed: true,
    reason:
      'The fictional review covers company sales, invoices, transfer at purchase and the 12% and 88% split.',
  };
}

async function makerChecks(f: Fixture, sellerId: string) {
  const { scope, companyReview } = await f.review(sellerId);
  assert.ok(companyReview.approval);
  return {
    scopeDigest: scope.materialScopeDigest,
    approvalId: companyReview.approval.id,
    supplierRegistrationTaxAssessmentConfirmed: true,
    ownershipConfirmed: true,
    payoutBeneficiaryConfirmed: true,
    reason:
      'Checked the registration and tax basis, the agreed transfer of ownership and risk at sale, and the named payee for ' +
      sellerId +
      '.',
  };
}

async function enableOneShop(f: Fixture, sellerId: string) {
  const r = await f.review(sellerId);
  assert.equal(r.readyForActivation, true, JSON.stringify(r.blockers));
  assert.ok(r.clearance);
  assert.equal(r.enabled, false, 'A separate activation is required.');
  await activateManagedMakerLive(
    f.db,
    f.ctx('activate-' + sellerId, String(r.participationVersion)),
    {
      sellerId,
      clearanceId: r.clearance.id,
      readinessDigest: r.readinessDigest,
      reason:
        'Enable orders only for this individually checked fictional shop.',
    },
  );
  const current = await readManagedLiveEligibility(f.db, sellerId, Date.now());
  assert.equal(current.enabled, true, JSON.stringify(current.blockers));
  assert.ok(current.proof);
  assert.equal(current.proof.beneficiaryReference, null);
  assert.doesNotMatch(
    JSON.stringify(current),
    /FICTIONAL-COMPANY-1200|private\/managed-clearance|Fictional external professional/,
  );
  return current.proof;
}

async function shopReview(f: Fixture, sellerId: string, evidenceId: string) {
  const { scope, financial } = await f.review(sellerId);
  assert.ok(financial);
  return {
    scopeDigest: scope.materialScopeDigest,
    evidenceIds: [evidenceId],
    financialScopeId: financial.id,
    issuerModel: financial.issuerModel,
    issuerScopeDigest: financial.issuerScopeDigest,
    issuer: 'Fictional shop reviewer',
    externalReference: 'FICTIONAL-SINGLE-SHOP',
    issuedAt: Date.now() - 120000,
    effectiveFrom: Date.now() - 60000,
    validUntil: null,
    externalAuthenticityConfirmed: true,
    supplierRegistrationTaxAssessmentConfirmed: true,
    invoiceIssuerConfirmed: true,
    payoutBeneficiaryConfirmed: true,
    reason:
      'Check this fictional shop under its own independently supplied clearance.',
  };
}

void test('one company review serves two individually cleared makers, with separate activation and a common withdrawal', async () => {
  const f = await companyApprovalFixture();
  try {
    const first = f.sellerId,
      second = await addSecondIndividual(f);
    const input = await uploadCompanyReview(f);
    const approve = () =>
      f.run(first, 'approve_company', 'company-approve', input);
    const saved = await approve();
    assert.deepEqual(await approve(), saved);
    await assert.rejects(
      f.run(first, 'approve_company', 'duplicate-company-approval', input),
    );
    assert.equal(
      await recoverManagedLiveCommand(
        f.db,
        'reviewer',
        second,
        'company-approve',
      ),
      null,
    );
    assert.deepEqual(
      await recoverManagedLiveCommand(
        f.db,
        'reviewer',
        first,
        'company-approve',
      ),
      saved,
    );
    assert.equal(f.objects.size, 1);
    const readiness = await getSellerReadiness(f.db, first, Date.now());
    const { steps } = await getSellerOnboardingChecklist(f.db, {
      sellerId: first,
      ownerId: f.ownerId,
      stage: readiness.stage,
      readiness,
      viewer: { kind: 'seller' },
    });
    const orders = steps.find((step) => step.id === 'orders');
    assert.match(
      orders?.detail ?? '',
      /Hastabazaar still needs to confirm that the business and tax review covers this shop/,
    );
    assert.notEqual(orders?.action?.actor, 'seller');
    const a = await makerChecks(f, first),
      b = await makerChecks(f, second);
    assert.equal(a.approvalId, b.approvalId);
    assert.notEqual(a.scopeDigest, b.scopeDigest);
    for (const id of [first, second]) {
      const r = await f.review(id);
      assert.equal(r.clearance, null);
      assert.equal(r.readyForActivation, false);
      assert.equal(r.enabled, false);
      assert.equal(r.scope.numberReviewed, true);
      assert.equal(r.scope.acceptedTerms?.retentionBps, 1200);
      const split = calculateManagedSaleLinkedAmounts({
        eligibleBasePaisa: 30000,
        platformRetentionBps: r.scope.acceptedTerms.retentionBps,
      });
      assert.equal(split.platformRetainedPaisa, 3600);
      assert.equal(split.makerEntitlementPaisa, 26400);
    }
    await assert.rejects(f.run(second, 'apply_company', 'wrong-maker', a));
    const apply = () => f.run(first, 'apply_company', 'company-apply-first', a);
    const applied = await apply();
    assert.deepEqual(await apply(), applied);
    assert.deepEqual(
      await recoverManagedLiveCommand(
        f.db,
        'reviewer',
        first,
        'company-apply-first',
      ),
      applied,
    );
    assert.equal(
      (await getPublicOfferSet(f.db, f.productId))?.orderable,
      false,
    );
    const proofA = await enableOneShop(f, first);
    const offers = await getPublicOfferSet(f.db, f.productId);
    assert.ok(offers?.orderable);
    const offer = offers.offers.find((o) => o.id === f.offerId);
    assert.ok(offer?.orderable);
    const cartToken = 'company-review-fictional-cart';
    await addOfferCartLine(
      f.db,
      cartToken,
      {
        productId: f.productId,
        offerId: f.offerId,
        versionId: offers.versionId,
        publicVersionId: offers.publicVersionId,
        pricePaisa: offer.pricePaisa,
        quantity: 1,
        requestId: 'company-review-add',
      },
      Date.now(),
    );
    const cart = await getCart(f.db, cartToken);
    assert.equal(cart.items.length, 1);
    assert.equal(cart.hasUnavailableItems, false);
    const retained = f.sqlite
      .prepare(
        'SELECT evidence_ids_json,scope_json FROM managed_live_clearances WHERE id=?',
      )
      .get(proofA.clearanceId)!;
    const record = JSON.parse(String(retained.scope_json));
    assert.equal(record.companyApprovalId, a.approvalId);
    assert.equal(record.ownershipConfirmed, true);
    assert.equal(record.terms.ownsUntilPurchase, 'maker');
    assert.equal(record.terms.sellerAndInvoiceIssuer, 'company');
    assert.equal(record.terms.companyBps, 1200);
    assert.equal(record.terms.makerBps, 8800);
    const [copy] = JSON.parse(String(retained.evidence_ids_json)) as string[];
    assert.ok(copy && copy !== input.evidenceId);
    assert.deepEqual(
      f.objects.get('private/managed-clearance-evidence/' + copy)?.bytes,
      f.objects.get('private/managed-clearance-evidence/' + input.evidenceId)
        ?.bytes,
    );
    assert.deepEqual((await f.review(first)).uploads, []);
    const secondReview = await f.review(second);
    assert.equal(secondReview.clearance, null);
    const ownerStatus = f.sqlite.prepare(
      'UPDATE users SET status=? WHERE id=?',
    );
    ownerStatus.run('disabled', secondReview.scope.ownerId);
    assert.ok((await f.review(second)).companyReview.sellerBlockers.length > 0);
    await assert.rejects(
      f.run(second, 'apply_company', 'disabled-second-maker', b),
    );
    assert.equal((await f.review(first)).enabled, true);
    ownerStatus.run('active', secondReview.scope.ownerId);
    await f.run(second, 'apply_company', 'company-apply-second', b);
    const proofB = await enableOneShop(f, second);
    assert.notEqual(proofA.activationDecisionId, proofB.activationDecisionId);
    assert.notEqual(proofA.clearanceId, proofB.clearanceId);
    assert.notEqual(
      proofA.acceptedManagedDetailId,
      proofB.acceptedManagedDetailId,
    );
    assert.equal(proofA.financialScopeId, proofB.financialScopeId);
    assert.equal((await f.review(second)).companyReview.linkedShops, 2);
    const guarded = await Promise.all(
      [proofA, proofB].map((proof) =>
        managedLiveEligibilityGuards(f.db, proof, Date.now()),
      ),
    );
    const revoke = {
      approvalId: b.approvalId,
      withdrawalConfirmed: true,
      reason: 'The fictional company review has been withdrawn for all makers.',
    };
    await assert.rejects(
      f.run(second, 'revoke_company', 'unconfirmed-withdrawal', {
        ...revoke,
        withdrawalConfirmed: false,
      }),
    );
    for (const checks of guarded) await f.db.batch(checks);
    const withdraw = () =>
      f.run(second, 'revoke_company', 'company-withdraw', revoke);
    const withdrawn = await withdraw();
    assert.deepEqual(await withdraw(), withdrawn);
    assert.equal(
      (await getPublicOfferSet(f.db, f.productId))?.orderable,
      false,
    );
    assert.equal((await getCart(f.db, cartToken)).hasUnavailableItems, true);
    for (const checks of guarded)
      await assert.rejects(
        f.db.batch(checks),
        'A checkout already in progress must recheck withdrawal at commit.',
      );
    for (const id of [first, second]) {
      const current = await readManagedLiveEligibility(f.db, id, Date.now());
      assert.equal(current.enabled, false);
      assert.equal(current.proof, null);
      assert.equal((await f.review(id)).companyReview.approval, null);
    }
    await assert.rejects(f.run(second, 'apply_company', 'stale-company', b));
    await assert.rejects(
      f.run(
        first,
        'review_clearance',
        'repurpose-retained-copy',
        await shopReview(f, first, copy),
      ),
    );
    assert.equal(
      f.sqlite
        .prepare('SELECT COUNT(*) n FROM managed_live_activation_decisions')
        .get()!.n,
      2,
    );
    assert.equal(
      f.sqlite.prepare('SELECT COUNT(*) n FROM managed_live_clearances').get()!
        .n,
      2,
    );
    assert.equal(
      f.sqlite
        .prepare('SELECT next_number FROM managed_live_invoice_series')
        .get()!.next_number,
      1,
    );
  } finally {
    f.dispose();
  }
});

void test('withdrawal during a second shop check prevents its commit and preserves an unrelated shop review', async () => {
  const f = await companyApprovalFixture();
  try {
    const first = f.sellerId,
      second = await addSecondIndividual(f);
    const company = await uploadCompanyReview(f);
    await f.run(first, 'approve_company', 'company-open-ended', {
      ...company,
      validUntil: null,
    });
    const separate = await uploadManagedClearanceEvidence(
      f.db,
      f.bucket,
      f.ctx('separate-file'),
      {
        sellerId: first,
        materialScopeDigest: (await f.review(first)).scope.materialScopeDigest,
      },
      f.externalFile(),
    );
    await f.run(
      first,
      'review_clearance',
      'separate-review',
      await shopReview(f, first, separate.id),
    );
    const existing = await enableOneShop(f, first);
    const checks = await makerChecks(f, second);
    const put = f.bucket.put.bind(f.bucket);
    let withdrawn = false;
    Object.assign(f.bucket, {
      async put(...args: Parameters<typeof put>) {
        await f.run(first, 'revoke_company', 'withdraw-during-copy', {
          approvalId: checks.approvalId,
          withdrawalConfirmed: true,
          reason:
            'The external company report was withdrawn during this shop check.',
        });
        withdrawn = true;
        return put(...args);
      },
    });
    await assert.rejects(
      f.run(second, 'apply_company', 'apply-during-withdrawal', checks),
    );
    assert.equal(withdrawn, true);
    assert.equal((await f.review(second)).clearance, null);
    assert.equal(
      f.sqlite
        .prepare(
          'SELECT COUNT(*) n FROM managed_live_clearances WHERE seller_id=?',
        )
        .get(second)!.n,
      0,
    );
    assert.equal(
      (await readManagedLiveEligibility(f.db, first, Date.now())).proof
        ?.activationDecisionId,
      existing.activationDecisionId,
    );
  } finally {
    f.dispose();
  }
});

void test('shop documents, missing assessments, unauthorised actors and damaged evidence cannot give a company or maker approval', async () => {
  const f = await companyApprovalFixture();
  try {
    const seller = f.sellerId,
      input = await uploadCompanyReview(f);
    const { scope } = await f.review();
    const shopFile = await uploadManagedClearanceEvidence(
      f.db,
      f.bucket,
      f.ctx('shop-only'),
      { sellerId: seller, materialScopeDigest: scope.materialScopeDigest },
      f.externalFile(),
    );
    await assert.rejects(
      f.run(seller, 'approve_company', 'shop-document', {
        ...input,
        evidenceId: shopFile.id,
      }),
    );
    await assert.rejects(
      f.run(seller, 'approve_company', 'owner-approval', input, f.ownerId),
      { status: 403 },
    );
    const invalid = [
      { externalAuthenticityConfirmed: false },
      { individualModelConfirmed: false },
      { invoiceIssuerConfirmed: false },
      { scopeDigest: scope.materialScopeDigest },
      { eligibility: 'Yes' },
      { validUntil: Date.now() - 1 },
      { issuedAt: Date.now() + 60000 },
      { retentionBps: 900 },
    ];
    for (const [n, change] of invalid.entries())
      await assert.rejects(
        f.run(seller, 'approve_company', 'bad-company-' + n, {
          ...input,
          ...change,
        }),
      );
    assert.equal((await f.review()).companyReview.approval, null);
    await f.run(seller, 'approve_company', 'original-company', input);
    const checks = await makerChecks(f, seller);
    await assert.rejects(
      f.run(seller, 'apply_company', 'owner-application', checks, f.ownerId),
      { status: 403 },
    );
    const missed = [
      { supplierRegistrationTaxAssessmentConfirmed: false },
      { ownershipConfirmed: false },
      { payoutBeneficiaryConfirmed: false },
      { scopeDigest: input.scopeDigest },
      { reason: 'Yes' },
      { evidenceId: shopFile.id },
      { approvalId: 'wrong-company-approval' },
    ];
    for (const [n, change] of missed.entries())
      await assert.rejects(
        f.run(seller, 'apply_company', 'bad-maker-' + n, {
          ...checks,
          ...change,
        }),
      );
    const key = 'private/managed-clearance-evidence/' + input.evidenceId;
    const original = f.objects.get(key);
    assert.ok(original);
    f.objects.set(key, {
      ...original,
      bytes: new TextEncoder().encode('Different evidence').buffer,
    });
    await assert.rejects(
      f.run(seller, 'apply_company', 'damaged-company-source', checks),
    );
    assert.equal((await f.review()).clearance, null);
    assert.equal(
      f.sqlite
        .prepare('SELECT COUNT(*) n FROM managed_live_activation_decisions')
        .get()!.n,
      0,
    );
  } finally {
    f.dispose();
  }
});

void test('company expiry and a changed fee stop new orders even after a maker accepts the new rate', async () => {
  const f = await companyApprovalFixture();
  try {
    const seller = f.sellerId,
      input = await uploadCompanyReview(f);
    await f.run(seller, 'approve_company', 'company-expiring', input);
    const checks = await makerChecks(f, seller);
    await f.run(seller, 'apply_company', 'maker-expiring', checks);
    const proof = await enableOneShop(f, seller);
    const expired = await readManagedLiveEligibility(
      f.db,
      seller,
      input.validUntil,
    );
    assert.equal(expired.enabled, false);
    assert.equal(expired.proof, null);
    const guards = await managedLiveEligibilityGuards(f.db, proof, Date.now());
    await f.changeFee(1400);
    await acceptLiveCurrentTerms(f, 'accept-fourteen');
    const changed = await f.review();
    assert.equal(changed.scope.acceptedTerms?.retentionBps, 1400);
    assert.equal(changed.enabled, false);
    assert.equal(changed.readyForActivation, false);
    await assert.rejects(f.db.batch(guards));
    await assert.rejects(
      f.run(seller, 'apply_company', 'stale-fee-reuse', checks),
    );
    await assert.rejects(
      f.run(seller, 'approve_company', 'stale-fee-approval', input),
    );
  } finally {
    f.dispose();
  }
});

void test('a later 12% agreement needs a new decision and identifies the old shop check to withdraw', async () => {
  const f = await companyApprovalFixture();
  try {
    const seller = f.sellerId;
    const original = await uploadCompanyReview(f);
    await f.run(seller, 'approve_company', 'original-approval', original);
    await f.run(
      seller,
      'apply_company',
      'original-application',
      await makerChecks(f, seller),
    );
    const proof = await enableOneShop(f, seller);
    await f.changeFee(1400);
    const changed = await f.review();
    assert.equal(changed.scope.currentOffer.retentionBps, 1400);
    assert.equal(changed.companyReview.approval, null);
    await f.changeFee(1200, 'return-to-twelve');
    await acceptLiveCurrentTerms(f, 'return-accepted');
    const renewed = await f.review();
    assert.equal(renewed.companyReview.approval, null);
    assert.equal(renewed.enabled, false);
    const next = await uploadCompanyReview(f, 'replacement-document');
    await f.run(seller, 'approve_company', 'renewed-approval', next);
    const blocked = await f.review();
    assert.equal(blocked.companyReview.earlierClearanceId, proof.clearanceId);
    assert.match(
      blocked.companyReview.sellerBlockers.join(' '),
      /Business clearance history/,
    );
    const checks = await makerChecks(f, seller);
    await assert.rejects(
      f.run(seller, 'apply_company', 'too-early', checks),
      /withdraw the earlier check/,
    );
    await f.run(
      seller,
      'revoke_clearance',
      'close-previous',
      {
        clearanceId: proof.clearanceId,
        reason: 'Close only this superseded fictional maker review.',
      },
      'reviewer',
      '0',
    );
    await f.run(seller, 'apply_company', 'renewed-application', checks);
    const ready = await f.review();
    assert.equal(ready.enabled, false);
    assert.equal(ready.readyForActivation, true);
  } finally {
    f.dispose();
  }
});
