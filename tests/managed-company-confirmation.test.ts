import assert from 'node:assert/strict';
import test from 'node:test';
import { getPublicOfferSet } from '../lib/products/public-offers';
import {
  managedLiveEligibilityGuards,
  readManagedLiveEligibility,
} from '../lib/managed-commerce/live-activation';
import {
  readManagedClearanceEvidence,
  uploadManagedClearanceEvidence,
} from '../lib/managed-commerce/live-clearance-evidence';
import {
  companyApproved,
  companySubject,
  individualTerms,
} from '../lib/managed-commerce/live-company-policy';
import { commandReceipt } from '../lib/workflows/contracts';
import {
  MANAGED_LIVE_FORM_ID,
  recoverManagedLiveCommand,
  runManagedLiveCommand,
} from '../lib/managed-commerce/live-commands';
import {
  addSecondIndividual,
  companyApprovalFixture,
} from './helpers/company-approval-fixture';

type Fixture = Awaited<ReturnType<typeof companyApprovalFixture>>;

async function onFile(f: Fixture) {
  const { companyReview } = await f.review();
  assert.ok(companyReview.scopeDigest);
  const now = Date.now();
  return {
    scopeDigest: companyReview.scopeDigest,
    issuer: 'Fictional business reviewer',
    externalReference: 'FICTIONAL-OFFSITE-42',
    issuedAt: now - 120000,
    effectiveFrom: now - 60000,
    validUntil: now + 86400000,
    eligibility:
      'Individual makers covered by the fictional tax and ownership review.',
    reason:
      'The completed external review is retained in the fictional company archive.',
    originalOnFileConfirmed: true,
    externalAuthenticityConfirmed: true,
    individualModelConfirmed: true,
    invoiceIssuerConfirmed: true,
  };
}

async function shopChecks(f: Fixture, seller = f.sellerId) {
  const { companyReview, scope } = await f.review(seller);
  assert.ok(companyReview.approval);
  return {
    scopeDigest: scope.materialScopeDigest,
    approvalId: companyReview.approval.id,
    supplierRegistrationTaxAssessmentConfirmed: true,
    ownershipConfirmed: true,
    payoutBeneficiaryConfirmed: true,
    reason:
      'Checked this fictional maker’s tax status, transfer at purchase and entitlement.',
  };
}

void test('only a Super Admin can confirm a completed review and the two sources cannot be mixed', async () => {
  const f = await companyApprovalFixture();
  try {
    const input = await onFile(f);
    const approve = (
      key: string,
      body: Record<string, unknown>,
      actor = 'reviewer',
    ) => f.run(f.sellerId, 'approve_company', key, body, actor);
    await assert.rejects(approve('maker-confirm', input, f.ownerId), {
      status: 403,
    });
    for (const key of Object.keys(input)) {
      const missing: Record<string, unknown> = { ...input };
      delete missing[key];
      await assert.rejects(approve('missing-' + key, missing), { status: 400 });
    }
    const invalid = [
      { originalOnFileConfirmed: false },
      { originalOnFileConfirmed: 'true' },
      { externalAuthenticityConfirmed: false },
      { individualModelConfirmed: false },
      { invoiceIssuerConfirmed: false },
      { evidenceId: 'clearance-file-' + '0'.repeat(64) },
      { evidenceId: null },
      { confirmedBy: 'another-admin' },
      { confirmedAt: Date.now() - 10000 },
      { reviewSource: 'uploaded_review' },
      { issuer: ' ' },
      { externalReference: ' ' },
      { eligibility: 'OK' },
      { validUntil: Date.now() - 1 },
      { validUntil: Number.MAX_SAFE_INTEGER },
      { issuedAt: Date.now() + 60000 },
    ];
    for (const [n, change] of invalid.entries()) {
      await assert.rejects(
        approve('bad-source-' + n, { ...input, ...change }),
        { status: 400 },
      );
    }
    const review = await f.review();
    assert.equal(review.companyReview.approval, null);
    assert.equal(review.readyForActivation, false);
    assert.equal(f.objects.size, 0);
  } finally {
    f.dispose();
  }
});

void test('on-file approval records the acting admin, requires a shop check and activation, and stops orders on expiry or withdrawal', async () => {
  const f = await companyApprovalFixture();
  try {
    const seller = f.sellerId;
    const input = await onFile(f);
    const before = Date.now();
    // Saving an on-file confirmation does not need a document bucket.
    const approve = () =>
      runManagedLiveCommand(f.db, 'reviewer', seller, {
        sourceFormId: MANAGED_LIVE_FORM_ID,
        action: 'approve_company',
        requestId: 'confirm-on-file',
        expectedRevision: null,
        input,
      });
    const saved = await approve();
    assert.deepEqual(await approve(), saved);
    assert.deepEqual(
      await recoverManagedLiveCommand(
        f.db,
        'reviewer',
        seller,
        'confirm-on-file',
      ),
      saved,
    );
    await assert.rejects(
      f.run(seller, 'approve_company', 'confirm-on-file', {
        ...input,
        externalReference: 'DIFFERENT-REPORT',
      }),
    );
    const checked = await f.review();
    const { approval } = checked.companyReview;
    assert.ok(approval?.reviewSource === 'super_admin_confirmation');
    assert.equal(approval.originalOnFileConfirmed, true);
    assert.equal(approval.confirmedBy, 'reviewer');
    assert.ok(
      approval.confirmedAt &&
        approval.confirmedAt >= before &&
        approval.confirmedAt <= Date.now(),
    );
    assert.equal(approval.externalReference, input.externalReference);
    assert.equal(approval.evidenceId, null);
    assert.equal(f.objects.size, 0);
    assert.equal(checked.clearance, null);
    assert.equal(checked.readyForActivation, false);
    const checks = await shopChecks(f);
    for (const key of [
      'ownershipConfirmed',
      'supplierRegistrationTaxAssessmentConfirmed',
      'payoutBeneficiaryConfirmed',
    ]) {
      await assert.rejects(
        f.run(seller, 'apply_company', 'unchecked-' + key, {
          ...checks,
          [key]: false,
        }),
      );
    }
    const apply = () => f.run(seller, 'apply_company', 'apply-on-file', checks);
    const applied = await apply();
    assert.deepEqual(await apply(), applied);
    const ready = await f.review();
    assert.ok(ready.readyForActivation && ready.clearance);
    assert.equal(ready.enabled, false);
    assert.equal(
      (await getPublicOfferSet(f.db, f.productId))?.orderable,
      false,
    );
    assert.deepEqual(ready.uploads, []);
    assert.deepEqual(ready.companyReview.uploads, []);
    assert.equal(ready.evidence.length, 1);
    const row = f.sqlite
      .prepare('SELECT scope_json FROM managed_live_clearances WHERE id=?')
      .get(ready.clearance.id)!;
    const retained = JSON.parse(String(row.scope_json));
    assert.equal(retained.companyApprovalId, approval.id);
    assert.equal(retained.reviewSource, approval.reviewSource);
    assert.equal(retained.originalOnFileConfirmed, true);
    assert.equal(retained.confirmedBy, approval.confirmedBy);
    assert.equal(retained.confirmedAt, approval.confirmedAt);
    const [receipt] = JSON.parse(ready.evidence[0].evidenceIds) as string[];
    assert.match(receipt, /^company-confirmation-/);
    assert.equal(f.objects.size, 1);
    const audit = f.sqlite
      .prepare(`SELECT action FROM audit_logs WHERE subject_id=? AND action IN (
        'managed_maker.live.evidence_saved', 'managed_maker.live.company_file_retained',
        'managed_maker.live.company_confirmation_retained')`)
      .all(seller);
    assert.deepEqual(
      audit.map((row) => row.action),
      ['managed_maker.live.company_confirmation_retained'],
    );
    await assert.rejects(
      readManagedClearanceEvidence(f.db, f.bucket, f.ownerId, receipt),
      { status: 403 },
    );
    const stored = await readManagedClearanceEvidence(
      f.db,
      f.bucket,
      'reviewer',
      receipt,
    );
    assert.match(
      stored.headers.get('Cache-Control') ?? '',
      /private.*no-store/,
    );
    assert.match(
      stored.headers.get('Content-Disposition') ?? '',
      /confirmation/i,
    );
    await f.run(
      seller,
      'activate',
      'open-on-file',
      {
        readinessDigest: ready.readinessDigest,
        clearanceId: ready.clearance.id,
        reason: 'Open only this checked fictional shop.',
      },
      'reviewer',
      String(ready.participationVersion),
    );
    const active = await readManagedLiveEligibility(f.db, seller, Date.now());
    assert.ok(active.enabled && active.proof);
    assert.equal(active.proof.beneficiaryReference, null);
    const offers = await getPublicOfferSet(f.db, f.productId);
    assert.ok(offers?.orderable);
    const offer = offers.offers.find((row) => row.id === f.offerId);
    assert.ok(offer?.orderable && offer.available > 0);
    assert.doesNotMatch(
      JSON.stringify([active, offers]),
      /FICTIONAL-OFFSITE-42|company-confirmation-|Fictional business reviewer/,
    );
    assert.equal(
      (await readManagedLiveEligibility(f.db, seller, input.validUntil))
        .enabled,
      false,
    );
    const commitChecks = await managedLiveEligibilityGuards(
      f.db,
      active.proof,
      Date.now(),
    );
    await f.db.batch(commitChecks);
    await f.run(seller, 'revoke_company', 'withdraw-on-file', {
      approvalId: approval.id,
      withdrawalConfirmed: true,
      reason: 'The external reviewer withdrew the fictional opinion.',
    });
    await assert.rejects(f.db.batch(commitChecks));
    assert.equal(
      (await getPublicOfferSet(f.db, f.productId))?.orderable,
      false,
    );
    const withdrawn = await f.review();
    assert.equal(withdrawn.companyReview.approval, null);
    assert.deepEqual(withdrawn.companyReview.uploads, []);
    assert.deepEqual(withdrawn.evidence, [
      { ...ready.evidence[0], state: 'revoked', revision: 1 },
    ]);
    const { originalOnFileConfirmed, ...documentInput } = input;
    assert.ok(originalOnFileConfirmed);
    await assert.rejects(
      f.run(seller, 'approve_company', 'mislabel-receipt', {
        ...documentInput,
        evidenceId: receipt,
      }),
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

void test('a lost storage reply can be retried without replacing the confirmation or clearing another shop', async () => {
  const f = await companyApprovalFixture();
  try {
    const second = await addSecondIndividual(f);
    await f.run(f.sellerId, 'approve_company', 'shared-confirmation', {
      ...(await onFile(f)),
      issuer: 'काल्पनिक परीक्षण संस्था',
      validUntil: null,
    });
    const firstChecks = await shopChecks(f);
    const secondChecks = await shopChecks(f, second);
    assert.equal(firstChecks.approvalId, secondChecks.approvalId);
    await assert.rejects(
      f.run(second, 'apply_company', 'wrong-shop', firstChecks),
    );
    const put = f.bucket.put.bind(f.bucket);
    Object.assign(f.bucket, {
      async put(...args: Parameters<typeof put>) {
        await put(...args);
        throw new Error('Fictional storage response lost');
      },
    });
    const retry = () =>
      f.run(second, 'apply_company', 'second-retry', secondChecks);
    await assert.rejects(retry());
    assert.equal((await f.review(second)).clearance, null);
    assert.equal(f.objects.size, 1);
    const [key, original] = [...f.objects.entries()][0];
    Object.assign(f.bucket, { put });
    await retry();
    assert.equal(f.objects.size, 1);
    assert.equal(f.objects.get(key), original);
    assert.equal((await f.review(second)).readyForActivation, true);
    assert.equal((await f.review()).clearance, null);
    await f.run(f.sellerId, 'apply_company', 'first-shop', firstChecks);
    assert.equal(f.objects.size, 2);
    assert.equal((await f.review()).companyReview.linkedShops, 2);
  } finally {
    f.dispose();
  }
});

void test('a pre-change company approval still uses its original uploaded file and same invoice series', async () => {
  const f = await companyApprovalFixture();
  try {
    const { sellerId } = f;
    const { financial } = await f.review();
    assert.ok(financial);
    const { originalOnFileConfirmed, reason, ...fields } = await onFile(f);
    assert.ok(originalOnFileConfirmed);
    const source = await uploadManagedClearanceEvidence(
      f.db,
      f.bucket,
      f.ctx('old-company-document'),
      { sellerId, materialScopeDigest: fields.scopeDigest },
      f.externalFile(),
    );
    const input = { ...fields, evidenceId: source.id };
    // Recreate the historical command shape in memory. Older receipts have no
    // reviewSource field, and remain immutable after the upgrade.
    const ctx = f.ctx('old-company-approval');
    const previous = await commandReceipt(
      f.db,
      ctx,
      {
        action: companyApproved,
        subjectType: companySubject,
        subjectId: fields.scopeDigest,
        auditReason: reason,
      },
      { sellerId, input: { ...input, reason } },
    );
    assert.ok(!previous.replayed);
    const id = crypto.randomUUID();
    await f.db.batch([
      previous.insert({
        ...input,
        id,
        sourceSellerId: sellerId,
        financialScopeId: financial.id,
        issuerScopeDigest: financial.issuerScopeDigest,
        terms: individualTerms,
      }),
    ]);
    const series = () =>
      f.sqlite.prepare('SELECT * FROM managed_live_invoice_series').all();
    const before = series();
    assert.equal(before.length, 1);
    assert.deepEqual(
      await f.run(sellerId, 'approve_company', ctx.requestId, {
        ...input,
        reason,
      }),
      { id },
    );
    await f.run(
      sellerId,
      'apply_company',
      'apply-historical-document',
      await shopChecks(f),
    );
    const current = await f.review();
    assert.ok(current.readyForActivation);
    assert.equal(current.companyReview.approval?.evidenceId, source.id);
    assert.equal(current.financial?.id, financial.id);
    assert.deepEqual(series(), before);
    const [copy] = JSON.parse(current.evidence[0].evidenceIds) as string[];
    assert.match(copy, /^company-copy-/);
    const original = f.objects.get(
      'private/managed-clearance-evidence/' + source.id,
    );
    assert.ok(original);
    assert.deepEqual(
      f.objects.get('private/managed-clearance-evidence/' + copy)?.bytes,
      original.bytes,
    );
    assert.equal(f.objects.size, 2);
  } finally {
    f.dispose();
  }
});
