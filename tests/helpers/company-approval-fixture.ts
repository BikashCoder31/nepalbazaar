import assert from 'node:assert/strict';
import {
  createBusinessSettingDraft,
  publishBusinessSettingDraft,
} from '../../lib/db/repositories/business-settings';
import { getManagedMakerApplicationTerms } from '../../lib/db/repositories/managed-maker-details';
import {
  createCurrentSellerApplication,
  reviewSellerApplication,
} from '../../lib/db/repositories/seller-applications';
import { getManagedLiveActivationReview } from '../../lib/managed-commerce/live-activation';
import {
  MANAGED_LIVE_FORM_ID,
  runManagedLiveCommand,
} from '../../lib/managed-commerce/live-commands';
import {
  saveProductWorkspace,
  submitProductIntake,
} from '../../lib/products/intake-workspace';
import {
  getProductPublicationReview,
  reviewProductPublication,
} from '../../lib/products/publication';
import { MANAGED_SUPPLIER_AGREEMENT_VERSION } from '../../lib/sellers/managed-identity';
import { readMakerNumberEvidence } from '../../lib/sellers/managed-id-review';
import { parseCurrentSellerApplication } from '../../lib/sellers/onboarding';
import { acceptLiveCurrentTerms } from './live-maker-current-proof-fixture';
import { publishedLiveMakerFixture } from './live-maker-offer-fixture';
import { managedIdentityFields } from './managed-identity-fixture';
import { publicationSnapshot } from './product-publication-fixture';

/** Two independent v2 signups, verified ID numbers, no PAN files or bank accounts. */
export async function companyApprovalFixture() {
  const f = await publishedLiveMakerFixture(true, {
    includePersonalPan: false,
    numberOnly: true,
    initialOffer: { price: '300', stockIntent: '20' },
  });
  try {
    assert.ok(
      f.sqlite
        .prepare('PRAGMA database_list')
        .all()
        .every((row) => row.file === ''),
    );
    const review = (sellerId = f.sellerId, now = Date.now()) =>
      getManagedLiveActivationReview(f.db, 'reviewer', sellerId, now);
    const run = (
      sellerId: string,
      action: string,
      requestId: string,
      input: Record<string, unknown>,
      actorId = 'reviewer',
      expectedRevision: string | null = null,
    ) =>
      runManagedLiveCommand(
        f.db,
        actorId,
        sellerId,
        {
          sourceFormId: MANAGED_LIVE_FORM_ID,
          action,
          requestId,
          expectedRevision,
          input,
        },
        f.bucket,
      );
    async function changeFee(value: number, tag = String(value)) {
      const now = Date.now(),
        actorId = 'reviewer',
        reason =
          'Change the sale-linked rate only for the fictional company in memory.';
      const draft = await createBusinessSettingDraft(f.db, {
        key: 'managed_sale_linked_platform_retention_bps',
        value,
        actorId,
        reason,
        requestId: 'company-fee-' + tag,
        now,
      });
      await publishBusinessSettingDraft(f.db, {
        id: draft.id,
        actorId,
        expectedRevision: 1,
        effectiveFrom: now,
        reason,
        requestId: 'company-publish-' + tag,
        now,
      });
    }
    await changeFee(1200);
    await acceptLiveCurrentTerms(f, 'company-accept-1200');
    const { scope } = await review();
    assert.equal(scope.acceptedTerms?.retentionBps, 1200);
    await run(f.sellerId, 'financial_scope', 'company-financial', {
      companyScopeDigest: scope.companyScopeDigest,
      issuerModel: 'company_commercial_invoice_v1',
      taxMode: 'PAN',
      seriesPrefix: 'HB',
      seriesVersion: 'FICTIONAL-HB-V1',
      openingNumber: 1,
      evidenceReference: 'FICTIONAL-IN-MEMORY-SERIES',
      reason:
        'Use one isolated series for both shops without issuing invoices.',
    });
    return { ...f, review, run, changeFee };
  } catch (error) {
    f.dispose();
    throw error;
  }
}

export async function addSecondIndividual(
  f: Awaited<ReturnType<typeof companyApprovalFixture>>,
) {
  const sellerId = 'second-maker',
    userId = 'second-owner',
    now = Date.now(),
    email = 'second@local.hastabazaar.test';
  f.sqlite
    .prepare(`INSERT INTO users(id,auth_subject,email,display_name,phone,status,created_at,updated_at)
  VALUES(?,?,?,'Second Fictional Maker','9800000003','active',1,1)`)
    .run(userId, userId, email);
  f.sqlite
    .prepare(
      "INSERT INTO user_roles(user_id,role,assigned_at) VALUES(?,'customer',1)",
    )
    .run(userId);
  f.sqlite
    .prepare(
      'INSERT INTO account_email_verifications(user_id,email,verified_at) VALUES(?,?,1)',
    )
    .run(userId, email);
  const terms = await getManagedMakerApplicationTerms(
    f.db,
    now,
    MANAGED_SUPPLIER_AGREEMENT_VERSION,
  );
  const form = new FormData();
  for (const [key, value] of Object.entries({
    ...managedIdentityFields(),
    hasBusinessTaxRegistration: 'no',
    applicantType: 'individual',
    legalName: 'Second Fictional Maker',
    tradingName: 'Second Fictional Studio',
    email,
    phone: '9800000003',
    province: 'Bagmati',
    district: 'Kathmandu',
    municipality: 'Kathmandu',
    locality: 'Second workshop',
    applicationAcknowledgement: 'yes',
    acceptedTerms: 'yes',
    governmentIdDescription: 'FICTIONAL-ID-43',
    managedAgreementVersion: MANAGED_SUPPLIER_AGREEMENT_VERSION,
    managedAgreementContext: terms.context,
    pickupAddress: 'Second workshop Kathmandu',
    returnAddress: 'Second returns Kathmandu',
  }))
    form.set(key, value);
  const parsed = parseCurrentSellerApplication(form);
  assert.ok(parsed.input, parsed.errors.join(', '));
  await createCurrentSellerApplication(f.db, {
    sellerId,
    userId,
    existingAccount: true,
    applicationReference: 'FICTIONAL-SECOND-APP',
    input: parsed.input,
    documents: [],
    now,
  });
  const number = await readMakerNumberEvidence(f.db, sellerId, Date.now());
  assert.ok(number && !number.reviewed && !number.documentId);
  for (const action of ['start_review', 'approve_for_activation'] as const) {
    await reviewSellerApplication(f.db, {
      sellerId,
      actorId: 'reviewer',
      action,
      ...(action === 'approve_for_activation'
        ? { managedIdentityDetailId: number.detailId }
        : {}),
      reason: 'Independently check this second maker and government ID number.',
      requestId: 'second-' + action,
      now: Date.now(),
    });
  }
  const source = publicationSnapshot();
  Object.assign(source.answers, {
    nameEn: 'Second fictional cup',
    preparationDays: '2',
  });
  Object.assign(source.offers.offers[0], {
    id: 'second-cup',
    stockFamilyKey: 'second-cup',
    sku: 'SECOND-CUP',
    mediaId: 'second-photo',
    browseOnly: false,
  });
  const input = {
    ...source,
    formContext: null,
    draftId: null,
    sellerId,
    mediaIds: [],
  };
  const owner = (
    requestId: string,
    expectedRevision: string | null = null,
  ) => ({ ...f.ctx(requestId, expectedRevision), actorId: userId });
  const draft = await saveProductWorkspace(f.db, owner('second-draft'), input);
  f.sqlite
    .prepare(`INSERT INTO product_intake_media(id,draft_id,owner_id,request_id,object_key,mime_type,size_bytes,original_name,content_digest,state,created_at,completed_at)
  VALUES('second-photo',?,?,'second-media','private/second-cup.png','image/png',100,'second-cup.png','second-digest','ready',1,1)`)
    .run(draft.id, userId);
  const attached = await saveProductWorkspace(
    f.db,
    owner('second-attach', String(draft.revision)),
    { ...input, draftId: draft.id, mediaIds: ['second-photo'] },
  );
  const sent = await submitProductIntake(
    f.db,
    owner('second-submit', String(attached.revision)),
    {
      draftId: draft.id,
      versionId: attached.versionId,
      intent: 'review',
      note: '',
      confirmInitialStock: true,
    },
  );
  const candidate = await getProductPublicationReview(
    f.db,
    'reviewer',
    sent.caseId,
  );
  await reviewProductPublication(
    f.db,
    f.ctx('second-publish', String(candidate.revision)),
    {
      caseId: sent.caseId,
      versionId: candidate.candidate.versionId,
      expectedCaseRevision: String(candidate.caseRevision),
      action: 'approve_and_publish',
      reason: 'Review and publish only the second fictional cup.',
      checks: { sameItem: true, accurateCover: true, eligibilityEvidence: [] },
    },
  );
  return sellerId;
}
