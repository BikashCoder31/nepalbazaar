// Fresh seller and customer accounts through a paid managed order. All records,
// email codes and uploads stay in memory. No external transfers or deliveries.
import './helpers/seller-registration-runtime';
import test from 'node:test';
import assert from 'node:assert/strict';
import { incentiveReportDatabase } from './helpers/incentive-report-database';
import { seedCheckoutBuyer } from './helpers/checkout-contact';
import { passivePdfFixture } from './helpers/passive-pdf';
import {
  registrationScopeOrigin,
  registrationAddressFixture,
} from './helpers/seller-registration-scope-fixture';
import { localPreviewBindings } from '../lib/staging/local-preview-bindings';
import { requireDatabase } from '../lib/db/d1';
import {
  createBusinessSettingDraft,
  publishBusinessSettingDraft,
} from '../lib/db/repositories/business-settings';
import { getBusinessSettingDefinition } from '../lib/configuration/definitions';
import { startSellerRegistration } from '../lib/db/repositories/seller-commercial-access';
import { getManagedMakerApplicationTerms } from '../lib/db/repositories/managed-maker-details';
import { MANAGED_SUPPLIER_AGREEMENT_VERSION } from '../lib/sellers/managed-identity';
import { readRegistration } from '../lib/sellers/registration-store';
import {
  getSellerApplicationForReview,
  reviewSellerApplication,
  getSellerParticipationProfile,
} from '../lib/db/repositories/seller-applications';
import { readSellerApplicationSubmission } from '../lib/admin/seller-application-review';
import { verifySellerDocument } from '../lib/sellers/document-review';
import { getSellerReadiness } from '../lib/sellers/readiness';

import sharpImport from 'sharp';
import type { SharpConstructor } from '../node_modules/sharp/dist/index.d.mts';
import {
  publicationCategory,
  publicationSnapshot,
} from './helpers/product-publication-fixture';
import { publishCategoryContract } from '../lib/products/category-contracts';
import {
  saveProductWorkspace,
  submitProductIntake,
} from '../lib/products/intake-workspace';
import { uploadProductIntakeMedia } from '../lib/products/intake-media';
import {
  getProductPublicationReview,
  reviewProductPublication,
} from '../lib/products/publication';
import { getProductAvailability } from '../lib/products/availability';
import { getOfferStock } from '../lib/products/offer-inventory';
import { getPublicOfferSet } from '../lib/products/public-offers';
import {
  getManagedLiveActivationReview,
  activateManagedMakerLive,
} from '../lib/managed-commerce/live-activation';
import { uploadManagedClearanceEvidence } from '../lib/managed-commerce/live-clearance-evidence';
import { reviewManagedClearance } from '../lib/managed-commerce/live-clearance';
import { addOfferCartLine } from '../lib/cart/offer-cart';
import {
  installOrderAutomationTables,
  connectTestCourier,
  planTestPickup,
  payByTestQr,
  collectByTestCourier,
} from './helpers/automatic-order-fixture';
import {
  createCodOrder,
  createFonepayOrder,
  getOrderReceipt,
} from '../lib/db/repositories/orders';
import {
  getFirstCodReview,
  confirmFirstCodReview,
} from '../lib/orders/first-cod-review';
import {
  saveFormDraft,
  publishFormDraft,
} from '../lib/db/repositories/form-catalog';
import { transitionCompanyPreparation } from '../lib/db/repositories/fulfillment';
import {
  prepareSellerParcels,
  listParcels,
  operateParcel,
  listAdminOrderParcels,
} from '../lib/operations/parcels';
import { readSellerOrderQueue } from '../app/seller/orders/order-queue';
import { readOwnedLiveManagedInvoices } from '../lib/managed-commerce/live-billing';
import { getSellerEarnings } from '../lib/seller/earnings';
import {
  getLiveManagedPayoutPreview,
  prepareLiveManagedPayout,
  releaseLiveManagedEligibility,
} from '../lib/managed-commerce/live-payout-operations';
import { companyDetails } from '../lib/content/company-details';
import {
  saveCompanyAccountDraft,
  submitCompanyAccountForReview,
  verifyCompanyAccount,
  publishCompanyReceivingAccount,
} from '../lib/payments/company-accounts';
import { recordRefundFundingStatement } from '../lib/payments/refund-funding';
import {fonepaySettlement,matchFonepayReceipt} from '../lib/payments/fonepay-settlement';
import { recordBankReceipt } from '../lib/payments/manual-receipts';
import { reconcileCodReceipt } from '../lib/payments/cod-reconciliation';
import {
  sellerBankState,
  submitSellerBankDetails,
  reviewSellerBankDetails,
} from '../lib/sellers/bank-details';
import {
  preparePayoutTransfer,
  approvePayoutTransfer,
  startPayoutTransfer,
  recordPayoutTransferOutcome,
} from '../lib/payments/payout-transfers';
import { resolveRuntimeEnvironment } from '../lib/staging/environment';
import { getPayoutFinanceWorkspace } from '../lib/payments/payout-workspace';
import { getPublishedProductBySlug } from '../lib/db/repositories/products';
import { getSellerCenterAccess } from '../lib/db/repositories/seller-center-access';
import { getLiveManagedInvoiceDocument } from '../lib/db/repositories/live-managed-documents';
import { readCustomerOrderParcels } from '../lib/orders/customer-parcels';
import { parcelCashLeft } from '../lib/orders/customer-parcel-state';
import { listNotifications } from '../lib/db/repositories/operations';
import {
  getHostedIdentity,
  hostedSessionHash,
  readHostedSession,
  isRegistrationSession,
  verifyPassword,
} from '../lib/auth/hosted-session';
import {
  requestContactVerification,
  verifyContactVerification,
  saveMissingCheckoutPhone,
} from '../lib/auth/contact-verification';
const admin = 'reviewer';
const ownerEmail = 'clay-owner@local.hastabazaar.test',
  buyerEmail = 'clay-buyer@local.hastabazaar.test';
const legalName = 'Fictional Clay Maker';
const day = 86400000;
const command = (
  requestId: string,
  expectedRevision: string | null = null,
  actorId = admin,
) => ({ requestId, expectedRevision, actorId, now: Date.now() });
const pdf = (label: string) =>
  new File([passivePdfFixture('LOCAL TEST ' + label)], label + '.pdf', {
    type: 'application/pdf',
  });

function memoryFiles() {
  const files = new Map<
    string,
    { bytes: ArrayBuffer; customMetadata: Record<string, string> }
  >();
  return {
    async put(
      key: string,
      data: BodyInit,
      options: { customMetadata?: Record<string, string> } = {},
    ) {
      files.set(key, {
        bytes: await new Response(data).arrayBuffer(),
        customMetadata: options.customMetadata ?? {},
      });
      return { key };
    },
    async head(key: string) {
      const f = files.get(key);
      return f
        ? { size: f.bytes.byteLength, customMetadata: f.customMetadata }
        : null;
    },
    async get(key: string) {
      const f = files.get(key);
      return f
        ? {
            size: f.bytes.byteLength,
            body: new Blob([f.bytes]).stream(),
            arrayBuffer: async () => f.bytes,
            customMetadata: f.customMetadata,
          }
        : null;
    },
  } as unknown as R2Bucket;
}

async function localShopSetup(db: D1Database) {
  // The test terms were published with more than 15 days of notice.
  const now = Date.now() - 17 * day;

  await seedCheckoutBuyer(
    db,
    admin,
    admin + '@local.hastabazaar.test',
    '9866666663',
    now,
  );
  await db
    .prepare(
      "INSERT INTO user_roles(user_id,role,assigned_at) VALUES(?,'super_admin',?)",
    )
    .bind(admin, now)
    .run();
  for (const [key, value] of [
    [
      'managed_maker_company_account',
      {
        ...getBusinessSettingDefinition('managed_maker_company_account')
          .defaultValue,
        storeName: 'Test Company',
      },
    ],
    ['independent_seller_commission_bps', 1200],
    ['managed_sale_linked_platform_retention_bps', 1200],
    ['managed_maker_program_mode', 'activation_enabled'],
    ['managed_maker_active_model', 'managed_sale_linked_percentage_v1'],
    ['platform_service_fee_policy', { enabled: false, amountPaisa: 1000 }],
    ['seller_delivery_hold_days', 7],
  ] as const) {
    const reason = 'Match the local shop rules in the isolated order test.';
    const draft = await createBusinessSettingDraft(db, {
      key,
      value,
      actorId: admin,
      reason,
      requestId: 'draft-' + key,
      now,
    });
    await publishBusinessSettingDraft(db, {
      id: draft.id,
      actorId: admin,
      expectedRevision: 1,
      effectiveFrom: now + 16 * day,
      reason,
      requestId: 'publish-' + key,
      now,
      simulationAllowed: true,
    });
  }
}

async function freshAccount(
  db: D1Database,
  display: string,
  email: string,
  phone: string,
) {
  const { POST } = await import('../app/api/auth/register/route');
  const data = new FormData(),
    password = crypto.randomUUID();
  for (const [key, value] of Object.entries({
    display_name: display,
    email,
    password,
    confirm_password: password,
    formVersion: '1',
    requestId: crypto.randomUUID(),
    return_to: '/account',
  }))
    data.set(key, value);
  const response = await POST(
    new Request(registrationScopeOrigin + '/api/auth/register', {
      method: 'POST',
      body: data,
      headers: { origin: registrationScopeOrigin },
    }),
  );
  assert.equal(response.status, 303, await response.text());
  assert.equal(response.headers.get('Location'), '/register?verify=1&return_to=%2Fauth%2Fcontinue');
  const session = new Headers({
    cookie: response.headers.get('Set-Cookie')!.split(';')[0],
  });
  const initial = await readHostedSession(db, session);
  assert.ok(initial);
  const actor = {
    userId: initial.accountId,
    authSubject: initial.userId,
    sessionHash: hostedSessionHash(session),
    registrationSession: isRegistrationSession(session),
  };
  let code = '';
  const challenge = await requestContactVerification(
    db,
    actor,
    'email',
    async (message) => {
      assert.equal(message.contact, email);
      code = message.code;
    },
  );
  assert.ok(challenge.token && code);
  const result = await verifyContactVerification(
    db,
    actor,
    'email',
    challenge.token,
    code,
  );
  assert.equal(actor.registrationSession,true);
  assert.equal(result.sessionToken,undefined);
  assert.ok(!result.choosePassword);
  const saved=await db.prepare('SELECT password_hash AS hash,password_salt AS salt FROM user_credentials WHERE user_id=?')
    .bind(actor.userId).first<{hash:string;salt:string}>();
  assert.ok(saved && await verifyPassword(password,saved.hash,saved.salt));
  const refreshed = session;
  const verified = await readHostedSession(db, refreshed);
  assert.ok(verified?.mailboxVerified);
  const status = await saveMissingCheckoutPhone(
    db,
    { ...actor, sessionHash: hostedSessionHash(refreshed) },
    phone,
  );
  assert.equal(status.emailVerified, true);
  assert.equal(status.phoneVerified, false);
  const identity = await getHostedIdentity(db, refreshed);
  assert.equal(identity?.mailboxVerified, true);
  return { ...verified, ...identity };
}

async function prepareSignup(
  f: Awaited<ReturnType<typeof incentiveReportDatabase>>,
  db: D1Database,
  bucket: R2Bucket,
) {
  // The hosted login tables are separate from the marketplace migrations.
  globalThis.registrationScopeDb = db;
  globalThis.registrationScopeBucket = bucket;
  f.sqlite.exec(`
      CREATE TABLE user_credentials(user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id),password_hash TEXT NOT NULL,password_salt TEXT NOT NULL,password_version INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
      CREATE TABLE user_sessions(token_hash TEXT PRIMARY KEY NOT NULL,user_id TEXT NOT NULL REFERENCES users(id),expires_at INTEGER NOT NULL,created_at INTEGER NOT NULL,last_seen_at INTEGER NOT NULL);
      CREATE TABLE email_login_challenges(token_hash TEXT PRIMARY KEY NOT NULL,code_hash TEXT NOT NULL,user_id TEXT NOT NULL REFERENCES users(id),attempts INTEGER NOT NULL DEFAULT 0,expires_at INTEGER NOT NULL,created_at INTEGER NOT NULL,consumed_at INTEGER);
    `);
  const formId = 'identity.register',
    actorRole = 'super_admin';
  const draft = await saveFormDraft(db, {
    formId,
    actorId: admin,
    actorRole,
    expectedPublishedVersion: 0,
    config: { formId, fields: [] },
    reason: 'Use the current sign-up form in the test.',
    requestId: 'account-form-draft',
    now: Date.now(),
  });
  await publishFormDraft(db, {
    formId,
    actorId: admin,
    actorRole,
    draftId: draft.id,
    expectedDraftRevision: draft.revision,
    expectedPublishedVersion: 0,
    reason: 'Publish the isolated sign-up form.',
    requestId: 'account-form-publish',
    now: Date.now(),
  });
}

async function registerAccounts(
  f: Awaited<ReturnType<typeof incentiveReportDatabase>>,
  db: D1Database,
  bucket: R2Bucket,
) {
  await prepareSignup(f, db, bucket);
  const sellerAccount = await freshAccount(
    db,
    legalName,
    ownerEmail,
    '9866666662',
  );
  const buyerAccount = await freshAccount(
    db,
    'Fictional Cup Buyer',
    buyerEmail,
    '9811111111',
  );

  return {
    owner: sellerAccount.accountId,
    ownerSubject: sellerAccount.userId,
    buyer: buyerAccount.accountId,
    buyerSubject: buyerAccount.userId,
  };
}
type Accounts = Awaited<ReturnType<typeof registerAccounts>>;

async function registerShop(
  db: D1Database,
  bucket: R2Bucket,
  { owner, ownerSubject }: Pick<Accounts, 'owner' | 'ownerSubject'>,
  shop: string,
  applicant = { email: ownerEmail, phone: '9866666662', pan: '123456789', name: legalName },
) {
  globalThis.registrationScopeIdentity = {
    userId: ownerSubject,
    email: applicant.email,
    mailboxVerified: true,
  };
  assert.equal(await readRegistration(db, owner), null);
  await startSellerRegistration(db, {
    userId: owner,
    requestId: crypto.randomUUID(),
    now: Date.now(),
  });
  const { POST } = await import('../app/api/seller-registrations/route');
  const terms = await getManagedMakerApplicationTerms(
    db,
    Date.now(),
    MANAGED_SUPPLIER_AGREEMENT_VERSION,
  );
  const form = new FormData();
  for (const [key, value] of Object.entries({
    ...registrationAddressFixture,
    requestId: crypto.randomUUID(),
    formVersion: '1',
    email: applicant.email,
    legalName: applicant.name,
    tradingName: shop,
    phone: applicant.phone,
    ward: '2',
    locality: 'Sample Lane',
    publicCity: 'Kathmandu',
    applicantType: 'individual',
    hasBusinessTaxRegistration: 'no',
    governmentIdType: 'citizenship',
    governmentIdDescription: 'TEST-CLAY-SAMPLE',
    personalPan: applicant.pan,
    applicationAcknowledgement: 'yes',
    managedAgreementAccepted: 'yes',
    managedAgreementContext: terms.context,
    managedAgreementVersion: terms.version,
  }))
    form.set(key, value);
  for (const key of ['representativeIdentity', 'personalPanCertificate'])
    form.set(key, pdf(key));
  const post = () =>
    POST(
      new Request(registrationScopeOrigin + '/api/seller-registrations', {
        method: 'POST',
        headers: { origin: registrationScopeOrigin },
        body: form,
      }),
    );
  const response = await post();
  const result = (await response.json()) as {
    applicationReference: string;
    missing: string[];
  };
  assert.equal(response.status, 201, JSON.stringify(result));
  assert.deepEqual(result.missing, []);
  assert.equal(
    ((await (await post()).json()) as typeof result).applicationReference,
    result.applicationReference,
  );
  const saved = await readRegistration(db, owner);
  assert.ok(saved?.ready);
  const { sellerId } = saved;
  const stage = async () =>
    (await getSellerParticipationProfile(db, sellerId))?.applicationStage;
  assert.equal(await stage(), 'submitted');
  const application = await getSellerApplicationForReview(db, sellerId, admin);
  assert.ok(application);
  const review = await readSellerApplicationSubmission(
    db,
    application,
    admin,
    Date.now(),
  );
  assert.equal(review.tradingName, shop);
  assert.equal(review.email, applicant.email);
  assert.equal(review.agreementAccepted, true);
  assert.equal(review.applicationConfirmed, true);
  assert.equal(review.pickupAddress, registrationAddressFixture.pickupAddress);
  assert.equal(review.returnAddress, registrationAddressFixture.returnAddress);
  assert.equal(review.missing.length, 2);
  for (const message of review.missing)
    assert.match(message, /awaiting review/i);
  assert.equal(Object.keys(saved.documents).length, 2);
  const reviewShop = (action: 'start_review' | 'approve_for_activation') =>
    reviewSellerApplication(db, {
      sellerId,
      actorId: admin,
      action,
      reason: 'Checked the new shop, agreement and test evidence.',
      requestId: 'application-' + action + '-' + sellerId,
      now: Date.now(),
    });
  await reviewShop('start_review');
  assert.equal(await stage(), 'under_review');
  for (const document of Object.values(saved.documents)) {
    assert.equal(
      (await bucket.head(document.objectKey))?.size,
      document.sizeBytes,
    );
    await verifySellerDocument(db, {
      sellerId,
      documentId: document.id,
      actorId: admin,
      reason: 'Reviewed this uploaded fictional shop document.',
      commandId: 'verify-' + document.id,
      now: Date.now(),
    });
  }
  const checked = await getSellerApplicationForReview(db, sellerId, admin);
  assert.ok(checked);
  assert.deepEqual(
    (await readSellerApplicationSubmission(db, checked, admin, Date.now()))
      .missing,
    [],
  );
  await reviewShop('approve_for_activation');
  assert.equal(await stage(), 'approved_for_activation');
  assert.equal(
    (await getSellerReadiness(db, sellerId, Date.now())).newOrders,
    false,
  );
  return { sellerId, reference: result.applicationReference };
}

const counts = { green: 7, black: 4, white: 1, yellow: 5, blue: 3 };
const selected = 'cup-yellow';
async function publishCups(
  db: D1Database,
  bucket: R2Bucket,
  sellerId: string,
  owner: string,
  product: string,
) {
  const maker = (requestId: string, revision?: number) =>
    command(requestId, revision === undefined ? null : String(revision), owner);

  await db
    .prepare(
      "INSERT INTO categories(id,slug,name_en,is_active,sort_order,created_at,updated_at) VALUES('cups','cups','Cups',1,0,1,1)",
    )
    .run();
  await publishCategoryContract(db, command('cup-category'), {
    categoryId: 'cups',
    contract: publicationCategory.contract,
    reason: 'Review the facts required to sell a cup.',
  });
  const draft = await saveProductWorkspace(db, maker('start-cup-draft'), {
    draftId: null,
    sellerId,
    categoryId: null,
    answers: {},
    offers: { axes: [], offers: [] },
    mediaIds: [],
    privateReview: {},
  });
  const sharp = sharpImport as SharpConstructor;
  const image = new Uint8Array(
    await sharp({
      create: { width: 160, height: 120, channels: 3, background: '#ca7' },
    })
      .png()
      .toBuffer(),
  );
  const upload = await uploadProductIntakeMedia(
    db,
    bucket,
    maker('new-cup-photo'),
    {
      draftId: draft.id,
      file: new File([image], 'cup-test.png', { type: 'image/png' }),
    },
  );
  assert.equal(upload.state, 'ready');
  const source = publicationSnapshot();
  const [base] = source.offers.offers;
  const input = {
    ...source,
    draftId: draft.id,
    sellerId,
    formContext: null,
    mediaIds: [upload.id],
    answers: {
      ...source.answers,
      nameEn: product,
      price: '2500',
      inventoryQuantity: '20',
      preparationDays: '2',
    },
    offers: {
      axes: [
        {
          id: 'colour',
          label: 'Colour',
          values: Object.keys(counts).map((id) => ({ id, label: id })),
        },
      ],
      offers: Object.entries(counts).map(([colour, n]) => ({
        ...base,
        id: 'cup-' + colour,
        sku: 'CUP-' + colour,
        stockFamilyKey: 'cup-' + colour,
        mediaId: upload.id,
        selection: { colour },
        price: '2500',
        stockIntent: String(n),
        browseOnly: false,
      })),
    },
  };
  const saved = await saveProductWorkspace(
    db,
    maker('save-cups', draft.revision),
    input,
  );
  const sent = await submitProductIntake(
    db,
    maker('submit-cups', saved.revision),
    {
      draftId: draft.id,
      versionId: saved.versionId,
      intent: 'review',
      note: '',
      confirmInitialStock: true,
    },
  );
  const review = await getProductPublicationReview(db, admin, sent.caseId);
  const productId = review.productId;
  assert.ok(!(await getPublicOfferSet(db, productId))?.orderable);
  const decision = {
    caseId: sent.caseId,
    versionId: review.candidate.versionId,
    expectedCaseRevision: String(review.caseRevision),
    action: 'approve_and_publish' as const,
    reason: 'Review and approve the test cups and all five colours.',
    checks: { sameItem: true, accurateCover: true, eligibilityEvidence: [] },
  };
  await assert.rejects(
    reviewProductPublication(
      db,
      maker('self-review-cups', review.revision),
      decision,
    ),
    { status: 403 },
  );
  await reviewProductPublication(
    db,
    command('publish-cups', String(review.revision)),
    decision,
  );
  assert.equal(
    (await getProductAvailability(db, owner, productId)).startingCounts,
    undefined,
  );
  for (const [colour, n] of Object.entries(counts)) {
    const stock = await getOfferStock(db, 'cup-' + colour);
    assert.equal(stock?.available, n);
    assert.equal(stock?.needsReconfirmation, 0);
  }
  assert.equal((await getPublicOfferSet(db, productId))?.orderable, false);
  return productId;
}

async function openShop(db: D1Database, bucket: R2Bucket, sellerId: string) {
  const review = () => getManagedLiveActivationReview(db, admin, sellerId);
  const first = await review(),
    plan = first.localInvoicePlan;
  assert.ok(plan);
  assert.equal(first.readyForActivation, false);
  const scopeDigest = first.scope.materialScopeDigest;
  const file = await uploadManagedClearanceEvidence(
    db,
    bucket,
    command('store-clearance'),
    { sellerId, materialScopeDigest: scopeDigest },
    pdf('business-clearance'),
  );
  const now = Date.now();
  const clearance = await reviewManagedClearance(
    db,
    command('approve-clearance'),
    {
      sellerId,
      scopeDigest,
      evidenceIds: [file.id],
      financialScopeId: plan.id,
      issuerScopeDigest: plan.issuerScopeDigest,
      issuerModel: 'company_commercial_invoice_v1',
      issuer: 'Fictional Test Office',
      externalReference: 'TEST-CLEARANCE-CLAY',
      issuedAt: now - 120000,
      effectiveFrom: now - 60000,
      validUntil: now + 30 * day,
      externalAuthenticityConfirmed: true,
      supplierRegistrationTaxAssessmentConfirmed: true,
      invoiceIssuerConfirmed: true,
      payoutBeneficiaryConfirmed: true,
      reason:
        'Review the fictional supplier, tax, identity and invoice evidence.',
    },
  );
  const ready = await review();
  assert.equal(ready.readyForActivation, true, JSON.stringify(ready.blockers));
  await activateManagedMakerLive(
    db,
    command('enable-shop', String(ready.participationVersion)),
    {
      sellerId,
      readinessDigest: ready.readinessDigest,
      clearanceId: clearance.id,
      reason: 'The shop passed its separate checks for taking orders.',
    },
  );
  const state = await getSellerReadiness(db, sellerId, Date.now());
  assert.equal(state.newOrders, true);
  assert.equal(state.payouts, false);
  assert.equal(state.bankStatus, 'missing');
  return plan.seriesPrefix;
}

type Journey = 'manual' | 'automatic-cod' | 'automatic-fonepay';
async function buyCups(
  db: D1Database,
  productId: string,
  prefix: string,
  { buyer, buyerSubject, owner }: Accounts,
  product: string,
  path: Journey,
) {
  const prepaid = path === 'automatic-fonepay';
  const quantity = prepaid ? 1 : 2;
  const target = {
    buyerId: buyer,
    productId,
    terminalId: '1234567890123456',
    maxAmountPaisa: 265000,
    publicCheckout:true,
    autoRelease: true,
  };
  const offers = await getPublicOfferSet(db, productId);
  const choice = offers?.offers.find((row) => row.id === selected);
  assert.ok(offers && choice?.orderable);
  assert.equal(choice.pricePaisa, 250000);
  const cart = crypto.randomUUID(),
    token = crypto.randomUUID();
  await addOfferCartLine(
    db,
    cart,
    {
      productId,
      offerId: selected,
      versionId: offers.versionId,
      publicVersionId: offers.publicVersionId,
      pricePaisa: choice.pricePaisa,
      quantity,
      requestId: crypto.randomUUID(),
    },
    Date.now(),
  );
  const phone = '9811111111';
  const input = {
    customerAuthSubject: buyerSubject,
    customerEmail: buyerEmail,
    customerPhone: phone,
    locale: 'en-NP' as const,
    termsAccepted: true as const,
    idempotencyKey: crypto.randomUUID(),
    address: {
      recipientName: 'Fictional Cup Buyer',
      phone,
      province: 'Bagmati',
      district: 'Kathmandu',
      municipality: 'Kathmandu',
      locality: 'Sample Lane',
    },
  };
  const place = prepaid
    ? createFonepayOrder.bind(null, target)
    : createCodOrder;
  const checkout = () =>
    place(db, cart, token, input, Date.now(), buyer, undefined, 'email_only');
  const { orderNumber } = await checkout();
  if (path !== 'manual') await planTestPickup(db,orderNumber);
  assert.equal((await checkout()).orderNumber, orderNumber);
  const receipt = await getOrderReceipt(db, orderNumber, null, buyer);
  assert.ok(receipt);
  assert.equal(receipt.items.length, 1);
  assert.equal(receipt.items[0].productName, product);
  assert.equal(receipt.items[0].quantity, quantity);
  assert.equal(receipt.itemSubtotalPaisa, quantity * 250000);
  assert.equal(receipt.buyerPlatformFeePaisa, 0);
  assert.equal(receipt.deliveryChargePaisa, 15000);
  assert.equal(
    receipt.grandTotalPaisa,
    receipt.itemSubtotalPaisa + receipt.deliveryChargePaisa,
  );
  assert.equal(await getOrderReceipt(db, orderNumber, null, owner), null);
  const order = await db
    .prepare('SELECT id FROM orders WHERE order_number=?')
    .bind(orderNumber)
    .first<{ id: string }>();
  assert.ok(order);
  const orderId = order.id;
  const [invoice] = await readOwnedLiveManagedInvoices(db, {
    orderId,
    customerId: buyer,
  });
  assert.equal(invoice.invoiceNumber, prefix + '-01');
  assert.equal(invoice.snapshot.items[0].orderItemId, receipt.items[0].id);
  const stock = await getOfferStock(db, selected);
  assert.equal(stock?.available, 5 - quantity);
  assert.equal(stock?.reserved, quantity);
  let paymentReference: string | undefined;
  if (prepaid) {
    paymentReference = await payByTestQr(db, target, orderNumber);
  } else {
    const first = await getFirstCodReview(db, orderId);
    assert.equal(first?.status, 'pending');
    assert.equal(
      (await getFirstCodReview(db, orderId))?.totalPaisa,
      receipt.grandTotalPaisa,
    );
    await confirmFirstCodReview(db, {
      orderId,
      actorId: admin,
      reason: 'Confirm the first cash order with the test buyer.',
      requestId: 'confirm-first-cod',
      now: Date.now(),
    });
  }
  return {
    orderId,
    orderNumber,
    paymentReference,
    path,
    quantity,
    cash: prepaid ? 0 : receipt.grandTotalPaisa,
    invoice: invoice.invoiceNumber,
    subtotal: receipt.itemSubtotalPaisa,
    delivery: receipt.deliveryChargePaisa,
    total: receipt.grandTotalPaisa,
  };
}

async function deliver(
  db: D1Database,
  buyer: string,
  sellerId: string,
  {
    orderId,
    orderNumber,
    total,
    path,
    cash,
  }: Awaited<ReturnType<typeof buyCups>>,
  expected: number,
) {
  const formId = 'staff.order-fulfillment',
    actorRole = 'super_admin';
  const draft = await saveFormDraft(db, {
    formId,
    actorId: admin,
    actorRole,
    expectedPublishedVersion: 0,
    config: { formId, fields: [] },
    reason: 'Use the company preparation form for this test.',
    requestId: 'prep-draft',
    now: Date.now(),
  });
  const form = await publishFormDraft(db, {
    formId,
    actorId: admin,
    actorRole,
    draftId: draft.id,
    expectedDraftRevision: draft.revision,
    expectedPublishedVersion: 0,
    reason: 'Publish the isolated company preparation form.',
    requestId: 'prep-publish',
    now: Date.now(),
  });
  const status = async () =>
    (await getOrderReceipt(db, orderNumber, null, buyer))?.status;
  const sellerOrder = async () =>
    (await readSellerOrderQueue(db, sellerId)).find(
      (row) => row.id === orderId,
    );
  assert.equal((await sellerOrder())?.orderNumber, orderNumber);
  assert.equal(await status(), 'confirmed');
  const stages: string[] = ['confirmed'];
  for (const action of ['start_packing', 'ready_for_pickup'] as const) {
    const requestId = 'prep-' + action;
    const prep = {
      orderId,
      sellerId,
      actorId: admin,
      action,
      note: 'Pack the cups for the test order.',
      requestId,
      now: Date.now(),
      form: {
        requestId,
        versionId: form.id,
        answers: { formId, version: form.version, answers: [] },
      },
    };
    if (action === 'ready_for_pickup' && path !== 'manual') {
      for (const invalid of [undefined, 49, 550.5, 30001]) {
        await assert.rejects(
          transitionCompanyPreparation(db, {
            ...prep,
            packedParcelWeightGrams: invalid,
          }),
          /weight/,
        );
        assert.equal(await status(), 'packing');
      }
      const ready = {
        ...prep,
        packedParcelWeightGrams: 550,
        automaticPickup: true,
      };
      await transitionCompanyPreparation(db, ready);
      await transitionCompanyPreparation(db, ready);
      await assert.rejects(
        transitionCompanyPreparation(db, {
          ...ready,
          packedParcelWeightGrams: 650,
        }),
        /different company preparation/,
      );
    } else await transitionCompanyPreparation(db, prep);
    stages.push(String(await status()));
  }
  const parcel = async () => (await listParcels(db, orderId))[0];
  if (path !== 'manual') {
    await collectByTestCourier(db, orderId, sellerId, cash, status, stages);
  } else {
    await prepareSellerParcels(db, {
      orderId,
      actorId: admin,
      requestId: 'make-cup-parcel',
      now: Date.now(),
    });
    for (const action of [
      'assign',
      'dispatch',
      'deliver',
      'collect',
    ] as const) {
      const p = await parcel();
      assert.equal(p.codDuePaisa, total);
      await operateParcel(db, {
        jobId: p.id,
        actorId: admin,
        action,
        version: p.version,
        note: 'Record the local parcel handover and cash on delivery.',
        requestId: 'parcel-' + action,
        now: Date.now(),
        ...(action === 'assign'
          ? {
              method: 'courier',
              courierName: 'Test Cup Courier',
              trackingCode: 'TEST-CUPS-01',
            }
          : {}),
        ...(action === 'collect'
          ? { amountPaisa: total, reference: 'TEST-CUPS-CUSTOMER-PAID' }
          : {}),
      });
      if (action === 'dispatch' || action === 'deliver')
        stages.push(String(await status()));
      if (action === 'deliver') {
        assert.notEqual(
          (await getOrderReceipt(db, orderNumber, null, buyer))?.paymentStatus,
          'paid',
        );
        assert.equal(
          (await getLiveManagedPayoutPreview(db, sellerId)).amountPaisa,
          0,
        );
      }
    }
  }
  const receipt = await getOrderReceipt(db, orderNumber, null, buyer);
  assert.equal(receipt?.status, 'delivered');
  assert.equal(receipt.paymentStatus, 'paid');
  assert.ok(receipt.deliveredAt);
  assert.equal(receipt.grandTotalPaisa, total);
  const item = (await sellerOrder())?.items[0];
  assert.equal(item?.status, 'delivered');
  assert.equal(item.expectedPaisa, expected);
  const held = (await getSellerEarnings(db, sellerId)).managed!.summary;
  assert.equal(held.heldPaisa, expected);
  assert.equal(held.paidPaisa, 0);
  const p = await parcel();
  assert.equal(p.collectedPaisa, cash);
  assert.equal(p.remittedPaisa, 0);
  return {
    jobId: p.id,
    tracking: p.trackingCode,
    cash,
    stages,
    deliveredAt: receipt.deliveredAt,
    held: held.heldPaisa,
    holdUntil: held.nextHoldUntil,
  };
}

async function companyAccount(db: D1Database) {
  const { versionId } = await saveCompanyAccountDraft(
    db,
    command('company-account-draft'),
    {
      accountId: null,
      basedOnVersionId: null,
      details: {
        holder: companyDetails.legalName,
        bank: 'Fictional Test Bank',
        branch: 'Test Branch',
        accountNumber: 'TEST-CLAY-IN-OUT',
        currency: 'NPR',
        purpose: 'both',
      },
      evidenceReference: 'LOCAL-TEST-COMPANY-ACCOUNT',
      conflictUserIds: [],
      reason: 'Review the fictional shop test account.',
    },
  );
  await submitCompanyAccountForReview(
    db,
    command('company-account-submit', '0'),
    { versionId, reason: 'Submit the test bank ownership record.' },
  );
  await verifyCompanyAccount(db, command('verify-company-bank', '1'), {
    versionId,
    ownershipConfirmed: true,
    currencyConfirmed: true,
    verificationReference: 'TEST-COMPANY-OWNERSHIP-CHECKED',
    reason: 'Verify the fictional company account and currency.',
  });
  await publishCompanyReceivingAccount(
    db,
    command('accept-test-receipts', '2'),
    {
      versionId,
      expectedReceivingRevision: 0,
      reason: 'Accept the courier receipt on this test account.',
    },
  );
  return versionId;
}

async function matchCourierPayment(
  db: D1Database,
  owner: string,
  accountVersionId: string,
  orderId: string,
  jobId: string,
  total: number,
) {
  const current = async () =>
    (await listAdminOrderParcels(db, orderId)).find((row) => row.id === jobId)!;
  const parcel = await current();
  assert.equal(parcel.remainingPaisa, total);
  await operateParcel(db, {
    jobId,
    actorId: admin,
    action: 'propose_remittance',
    version: parcel.version,
    requestId: 'courier-report',
    now: Date.now(),
    note: 'The test courier reports sending all cash collected.',
    amountPaisa: total,
    reference: 'TEST-COURIER-REMITTED',
  });
  const report = await db
    .prepare(
      "SELECT id,status FROM parcel_cash_records WHERE shipping_job_id=? AND kind='remittance'",
    )
    .bind(jobId)
    .first<{ id: string; status: string }>();
  assert.equal(report?.status, 'pending');
  const reported = await current();
  assert.equal(reported.actualCashPaisa, 0);
  assert.equal(reported.remainingPaisa, total);
  const now = Date.now();
  const receipt = await recordBankReceipt(
    db,
    command('company-courier-credit'),
    {
      accountVersionId,
      transactionIdentity: 'TEST-COURIER-INCOMING-CREDIT',
      bankAt: now,
      amountMinor: total,
      currency: 'NPR',
      payerReference: 'Fictional Test Cup Courier',
      payerUserId: null,
      evidenceReference: 'TEST-COMPANY-CREDIT-CONFIRMED',
      completedCreditConfirmed: true,
      conflictUserIds: [],
      reason:
        'Check the simulated bank credit independently of the courier report.',
    },
  );
  const ctx = command('match-test-receipt', String(reported.version));
  const input = {
    jobId,
    receiptId: receipt.id,
    expectedReceiptRevision: 0,
    amountPaisa: total,
    cashRecordId: report.id,
    deductions: [],
    evidenceReference: 'TEST-RECEIPT-CUP-PARCEL',
    reason: 'Match the entire fictional payment to the same parcel.',
  };
  await assert.rejects(
    reconcileCodReceipt(db, { ...ctx, actorId: owner }, input),
    { status: 403 },
  );
  await reconcileCodReceipt(db, ctx, input);
  await reconcileCodReceipt(db, ctx, input);
  const settled = await current();
  assert.equal(settled.actualCashPaisa, total);
  assert.equal(settled.approvedDeductionsPaisa, 0);
  assert.equal(settled.remainingPaisa, 0);
  return {
    receiptId: receipt.id,
    received: settled.actualCashPaisa,
    remaining: settled.remainingPaisa,
  };
}

async function checkSellerBank(
  db: D1Database,
  owner: string,
  bucket: R2Bucket,
  sellerId: string,
  expected: number,
) {
  const preview = () => getLiveManagedPayoutPreview(db, sellerId);
  const blocked = async (id: string) => {
    const state = await preview();
    assert.equal(state.amountPaisa, 0);
    assert.equal(state.balancePaisa, expected);
    await assert.rejects(
      prepareLiveManagedPayout(db, command(id), {
        sellerId,
        scheduledFor: Date.now(),
        expectedAmountPaisa: expected,
        expectedSnapshot: state.snapshotDigest,
        reason: 'Verify an unconfirmed account cannot receive payment.',
      }),
      /bank|beneficiary|payout|receiving/i,
    );
  };
  await blocked('no-seller-bank');
  const state = await sellerBankState(db, sellerId);
  assert.equal(state.status, 'missing');
  const id = crypto.randomUUID(),
    file = pdf('bank-proof'),
    objectKey = 'private/seller-documents/' + sellerId + '/' + id;
  await bucket.put(objectKey, await file.arrayBuffer(), {
    httpMetadata: { contentType: file.type },
  });
  await submitSellerBankDetails(db, {
    sellerId,
    actorId: owner,
    revision: state.revision,
    now: Date.now(),
    details: {
      payoutBeneficiary: legalName,
      bankName: 'Fictional Seller Bank',
      bankBranch: 'Fictional Branch',
      bankAccountNumber: 'TEST-CLAY-PAYEE',
    },
    document: {
      id,
      kind: 'bank_verification',
      objectKey,
      originalName: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
    },
  });
  const pending = await sellerBankState(db, sellerId);
  assert.equal(pending.status, 'pending');
  await blocked('unverified-seller-bank');
  await reviewSellerBankDetails(db, {
    sellerId,
    actorId: admin,
    revision: pending.revision,
    reference: 'TEST-SELLER-OWNER-VERIFIED',
    reason: 'Check that this test account belongs to the approved shop owner.',
    ownershipBasis: 'same_person',
    identityEvidenceConfirmed: true,
    releaseBankHold: true,
    commandId: 'verify-test-clay-bank',
    now: Date.now(),
  });
  const verified = await sellerBankState(db, sellerId);
  assert.ok(verified.reference);
  const ready = await preview();
  assert.equal(ready.amountPaisa, expected);
  assert.equal(ready.receivingReference, verified.reference);
  assert.equal(
    (await getSellerReadiness(db, sellerId, Date.now())).payouts,
    true,
  );
  return ready;
}

async function paySeller(
  db: D1Database,
  sellerId: string,
  accountVersionId: string,
  ready: Awaited<ReturnType<typeof checkSellerBank>>,
  expected: number,
) {
  const summary = async () =>
    (await getSellerEarnings(db, sellerId)).managed!.summary;
  const ctx = command('pay-new-shop');
  const input = {
    sellerId,
    scheduledFor: Date.now(),
    expectedAmountPaisa: expected,
    expectedSnapshot: ready.snapshotDigest,
    reason: 'Pay the cleared amount for the delivered cups.',
  };
  const payout = await prepareLiveManagedPayout(db, ctx, input);
  assert.deepEqual(await prepareLiveManagedPayout(db, ctx, input), payout);
  const reserved = await summary();
  assert.equal(reserved.reservedPaisa, expected);
  assert.equal(reserved.paidPaisa, 0);
  const transfer = {
    model: 'managed' as const,
    payoutId: payout.id,
    accountVersionId,
    reason: 'Use the reviewed company and seller test accounts.',
  };
  await assert.rejects(
    preparePayoutTransfer(db, command('without-company-funds'), transfer),
    /available company funds/,
  );
  await recordRefundFundingStatement(db, command('check-test-funds'), {
    accountVersionId,
    statementIdentity: 'TEST-FUNDING-CLAY',
    asOf: Date.now() - 1000,
    cashPaisa: 2000000,
    restrictedPaisa: 1000000,
    evidenceReference: 'TEST-COMPANY-FUNDING-STATEMENT',
    restrictionsReference: 'TEST-RESTRICTED-FUNDS-EXCLUDED',
    availableFundsConfirmed: true,
    reason:
      'Check the simulated company balance and leave restricted funds untouched.',
  });
  const packet = await preparePayoutTransfer(
    db,
    command('cup-transfer-prepare'),
    transfer,
  );
  const packetId = packet.id;
  await approvePayoutTransfer(db, command('cup-transfer-approved', '0'), {
    packetId,
    reason: 'Approve the verified test amount and destination.',
  });
  assert.equal((await summary()).paidPaisa, 0);
  await startPayoutTransfer(db, command('cup-transfer-start', '1'), {
    packetId,
    reason: 'Record a single simulated instruction for the test shop.',
  });
  assert.equal((await summary()).paidPaisa, 0);
  const finish = command('cup-transfer-paid', '2'),
    outcome = {
      packetId,
      outcome: 'paid' as const,
      amountPaisa: expected,
      bankAt: finish.now,
      transactionIdentity: 'TEST-CLAY-TRANSFER-OUT',
      evidenceReference: 'TEST-CLAY-DEBIT-CONFIRMED',
      completedTransferConfirmed: true,
      exactBeneficiaryConfirmed: true,
      reason:
        'Check the simulated transfer against the exact destination and amount.',
    };
  await assert.rejects(
    recordPayoutTransferOutcome(
      db,
      { ...finish, requestId: 'wrong-amount' },
      { ...outcome, amountPaisa: expected + 1 },
    ),
    /full bank debit/,
  );
  await recordPayoutTransferOutcome(db, finish, outcome);
  await recordPayoutTransferOutcome(db, finish, outcome);
  const paid = await summary();
  assert.equal(paid.paidPaisa, expected);
  assert.equal(paid.balancePaisa, 0);
  assert.equal(paid.reservedPaisa, 0);
  assert.equal(paid.payablePaisa, 0);
  assert.equal(
    (await getLiveManagedPayoutPreview(db, sellerId)).amountPaisa,
    0,
  );
  return {
    payoutId: payout.id,
    packetId,
    paid: paid.paidPaisa,
    remaining: paid.balancePaisa,
  };
}

async function buyerRecords(
  db: D1Database,
  { owner, buyer }: Accounts,
  {
    orderId,
    orderNumber,
    invoice,
    cash,
    path,
  }: Awaited<ReturnType<typeof buyCups>>,
) {
  const receipt = await getOrderReceipt(db, orderNumber, null, buyer);
  assert.ok(receipt);
  assert.equal(receipt.paymentStatus, 'paid');
  const invoices = receipt.documents.filter(
    (row) => row.kind === 'commercial_invoice',
  );
  assert.equal(invoices.length, 1);
  assert.equal(
    receipt.documents.filter((row) => row.kind === 'payment_receipt').length,
    1,
  );
  const lookup = {
    orderNumber,
    invoiceId: invoices[0].id,
    receiptTokenHash: null,
  };
  assert.equal(
    await getLiveManagedInvoiceDocument(db, { ...lookup, customerId: owner }),
    null,
  );
  const document = await getLiveManagedInvoiceDocument(db, {
    ...lookup,
    customerId: buyer,
  });
  assert.ok(document);
  assert.equal(document.invoiceNumber, invoice);
  assert.equal(document.group.goodsPaisa, receipt.itemSubtotalPaisa);
  assert.equal(document.group.deliveryPaisa, receipt.deliveryChargePaisa);
  const parcels = await readCustomerOrderParcels(db, [orderId], {
    withItems: true,
    withCash: true,
  });
  const card = parcels.get(orderId)?.[0];
  assert.ok(card);
  assert.equal(card.status, 'delivered');
  assert.equal(
    card.trackingReference,
    path === 'manual' ? 'TEST-CUPS-01' : '747',
  );
  assert.equal(card.collectedPaisa, path === 'automatic-fonepay' ? null : cash);
  if (path === 'automatic-fonepay') assert.equal(card.codPaisa, null);
  assert.equal(parcelCashLeft(card), 0);
  const notices = await listNotifications(db, buyer, 100, 'customer');
  assert.ok(
    notices.some(
      (row) => row.orderNumber === orderNumber || row.relatedId === orderId,
    ),
  );
}

void test('numbered QA accounts can register together. Only verified invitees get staff permissions', async () => {
  const { createStaffInvitation } = await import('../lib/db/repositories/staff');
  const { getStaffUser } = await import('../lib/auth/staff');
  const f = await incentiveReportDatabase();
  try {
    const db = f.db, bucket = memoryFiles();
    await localShopSetup(db);
    await prepareSignup(f, db, bucket);
    const users = new Set<string>(), shops = new Set<string>();
    for (const [index, label] of ['Birch', 'Willow', 'Cedar'].entries()) {
      for (const role of ['customer', 'seller', 'admin'] as const) {
        const email = 'qa-staging+' + role + '-' + (index + 1) + '@hastabazaar.com';
        const name = 'Fictional ' + label + ' ' + role;
        const phone = '981200000' + users.size;
        const session = await freshAccount(db, name, email, phone);
        const identity = {userId: session.userId, email, mailboxVerified: session.mailboxVerified};
        globalThis.registrationScopeIdentity = identity;
        assert.equal(await getStaffUser(), null, 'an email tag gives no access');
        users.add(session.accountId);
        if (role === 'seller') {
          const shop = await registerShop(db, bucket, {owner:session.accountId, ownerSubject:session.userId},
            label + ' Test Ceramics', {email, name, phone, pan:'12345678' + (index + 1)});
          shops.add(shop.sellerId);
        } else if (role === 'admin') {
          const permissions = [index === 1 ? 'support.manage' : 'product.review'];
          await createStaffInvitation(db, {email, role, permissions, invitedBy:admin, now:Date.now()});
          globalThis.registrationScopeIdentity = {...identity, mailboxVerified:false};
          assert.equal(await getStaffUser(), null);
          globalThis.registrationScopeIdentity = identity;
          const staff = await getStaffUser();
          assert.equal(staff?.role, 'admin');
          assert.equal(staff?.id, session.accountId);
          assert.deepEqual(staff?.permissions, permissions);
        } else {
          assert.equal(await readRegistration(db, session.accountId), null);
        }
      }
    }
    assert.equal(users.size, 9);
    assert.equal(shops.size, 3);
    assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM staff_invitations WHERE status='accepted' AND role='admin'").get()?.n, 3);
  } finally {
    globalThis.registrationScopeIdentity = null;
    f.dispose();
  }
});

for (const [path, shop, product] of [
  ['manual', 'Juniper Clay Studio', 'Juniper tea cup'],
  ['automatic-cod', 'Willow Kiln', 'Willow tea cup'],
  ['automatic-fonepay', 'Marigold Pottery', 'Marigold coffee cup'],
] as const)
  void test(
    path +
      ' · a new shop can sell before bank setup and is paid exactly once after delivery, settlement, hold and bank review',
    async (t) => {
      const expected = path === 'automatic-fonepay' ? 220000 : 440000;
      assert.notEqual(process.env.NODE_ENV, 'production');
      const f = await incentiveReportDatabase();
      try {
        assert.ok(
          f.sqlite
            .prepare('PRAGMA database_list')
            .all()
            .every((row) => row.file === ''),
        );
        const bindings = localPreviewBindings(
          {
            HASTABAZAAR_RUNTIME_ENV: 'local_staging',
            NODE_ENV: 'development',
            APP_ORIGIN: 'http://localhost:3018',
            HASTABAZAAR_MAIL_MODE: 'capture',
            HASTABAZAAR_RECIPIENT_DOMAIN: 'local.hastabazaar.test',
            HASTABAZAAR_PAYMENT_MODE: 'simulated',
            CHECKOUT_CONTACT_POLICY: 'email_only',
          },
          'serve',
        );
        const db = requireDatabase({ ...bindings, DB: f.db }),
          bucket = memoryFiles();
        if (path !== 'manual') installOrderAutomationTables(f.sqlite);
        await localShopSetup(db);
        const accounts = await registerAccounts(f, db, bucket);
        const { owner, buyer, ownerSubject } = accounts;
        t.diagnostic(
          'Two fresh accounts registered, both emails verified, both sessions rotated, both contact phones saved.',
        );
        const { sellerId, reference } = await registerShop(
          db,
          bucket,
          accounts,
          shop,
        );
        t.diagnostic(JSON.stringify({ shop, sellerId, reference }));
        const productId = await publishCups(
          db,
          bucket,
          sellerId,
          owner,
          product,
        );
        const prefix = await openShop(db, bucket, sellerId);
        const offers = await getPublicOfferSet(db, productId);
        assert.ok(offers?.orderable);
        assert.equal(offers.offers.length, 5);
        assert.ok(offers.offers.every((row) => row.orderable));
        t.diagnostic(
          JSON.stringify({
            product,
            productId,
            prefix,
            stock: offers.offers.map((row) => [
              row.id,
              row.available,
              row.pricePaisa,
            ]),
          }),
        );
        const access = await getSellerCenterAccess(db, ownerSubject);
        assert.ok(access);
        assert.equal(access.sellerId, sellerId);
        assert.equal(access.tradingName, shop);
        const slug = String(
          f.sqlite
            .prepare('SELECT slug FROM products WHERE id=?')
            .get(productId)?.slug,
        );
        const listing = await getPublishedProductBySlug(db, slug);
        assert.ok(listing);
        assert.equal(listing.nameEn, product);
        assert.equal(listing.sellerId, sellerId);
        assert.equal(listing.purchasable, true);
        assert.ok(listing.media.length);
        assert.equal(listing.inventoryQuantity, 20);
        if (path !== 'manual') await connectTestCourier(db, sellerId);
        const order = await buyCups(
          db,
          productId,
          prefix,
          accounts,
          product,
          path,
        );
        t.diagnostic(JSON.stringify(order));
        const delivery = await deliver(db, buyer, sellerId, order, expected);
        t.diagnostic(JSON.stringify(delivery));
        assert.deepEqual(delivery.stages, [
          'confirmed',
          'packing',
          'ready_for_pickup',
          'dispatched',
          'delivered',
        ]);
        const finalOffers = await getPublicOfferSet(db, productId);
        for (const [colour, count] of Object.entries(counts)) {
          const offerId = 'cup-' + colour,
            stock = await getOfferStock(db, offerId);
          assert.equal(
            stock?.available,
            count - (offerId === selected ? order.quantity : 0),
          );
          assert.equal(stock?.reserved, 0);
          assert.equal(
            finalOffers?.offers.find((row) => row.id === offerId)?.available,
            stock.available,
          );
        }
        assert.equal(
          (await getPublishedProductBySlug(db, slug))?.inventoryQuantity,
          20 - order.quantity,
        );
        await buyerRecords(db, accounts, order);
        const accountVersionId = await companyAccount(db);
        if (order.paymentReference) {
          const credit = command('company-qr-credit');
          const receipt = await recordBankReceipt(
            db,
            credit,
            {
              accountVersionId,
              transactionIdentity: 'TEST-QR-CREDIT',
              bankAt: credit.now,
              amountMinor: order.total,
              currency: 'NPR',
              payerReference: order.paymentReference,
              payerUserId: null,
              evidenceReference: 'TEST-FONEPAY-TRACE-12345',
              completedCreditConfirmed: true,
              conflictUserIds: [],
              reason:
                'Verify the test Fonepay credit separately on the simulated company bank statement.',
            },
          );
          const before=await fonepaySettlement(db,admin,order.orderId);
          assert.equal(before.settled,false);
          assert.equal(before.credits[0]?.id,receipt.id);
          await matchFonepayReceipt(db,command('match-qr-credit',String(receipt.revision)),{orderId:order.orderId,receiptId:receipt.id,traceId:'12345',confirmed:true});
          assert.equal((await fonepaySettlement(db,admin,order.orderId)).settled,true);
          t.diagnostic(
            JSON.stringify({
              receiptId: receipt.id,
              received: order.total,
              source: 'simulated Fonepay bank credit',
            }),
          );
        } else
          t.diagnostic(
            JSON.stringify(
              await matchCourierPayment(
                db,
                owner,
                accountVersionId,
                order.orderId,
                delivery.jobId,
                order.total,
              ),
            ),
          );
        const holdUntil = delivery.holdUntil;
        assert.ok(holdUntil);
        assert.ok(holdUntil >= delivery.deliveredAt + 7 * day);
        // Keep the application and the in-memory SQLite commit clock together. Preserve all saved dates.
        t.mock.timers.enable({ apis: ['Date'], now: holdUntil - 1 });
        f.sqlite.function('strftime', (format, instant) => {
          assert.equal(instant, 'now');
          const now = Date.now();
          if (format === '%s') return String(Math.floor(now / 1000));
          assert.equal(format, '%f');
          return ((now % 60000) / 1000).toFixed(3).padStart(6, '0');
        });
        const release = (key: string) =>
          releaseLiveManagedEligibility(db, command(key), {
            sellerId,
            reason: 'Review any earnings that finished their delivery hold.',
          });
        assert.equal((await release('one-ms-before')).released, 0);
        t.mock.timers.tick(1);
        assert.equal((await release('at-end-of-hold')).released, 1);
        t.mock.timers.tick(60000);
        const ready = await checkSellerBank(
          db,
          owner,
          bucket,
          sellerId,
          expected,
        );
        const payout = await paySeller(
          db,
          sellerId,
          accountVersionId,
          ready,
          expected,
        );
        t.diagnostic(JSON.stringify(payout));
        const local = resolveRuntimeEnvironment({
          runtimeEnvironment: 'local_staging',
          nodeEnvironment: 'development',
          appOrigin: 'http://localhost:3018',
        });
        const finance = await getPayoutFinanceWorkspace(db, admin, local, {
          packetId: payout.packetId,
        });
        assert.equal(finance.packets.length, 1);
        const [paid] = finance.packets;
        t.diagnostic(
          JSON.stringify({ paidAt: paid.bankAt, stage: paid.state }),
        );
        assert.equal(paid.model, 'managed');
        assert.equal(paid.payoutId, payout.payoutId);
        assert.equal(paid.sellerId, sellerId);
        assert.equal(paid.state, 'paid');
        assert.equal(paid.amountPaisa, expected);
        assert.ok(paid.bankAt && paid.bankAt >= holdUntil);
        assert.equal(
          finance.funding.find((row) => row.versionId === accountVersionId)
            ?.availablePaisa,
          1000000 - expected,
        );
        const row = f.sqlite
          .prepare(
            'SELECT status,amount_paisa,destination_reference FROM managed_payouts WHERE id=? AND seller_id=?',
          )
          .get(payout.payoutId, sellerId);
        assert.equal(row?.status, 'paid');
        assert.equal(row.amount_paisa, expected);
        assert.equal(row.destination_reference, ready.receivingReference);
        assert.equal(
          f.sqlite
            .prepare(
              "SELECT SUM(amount_paisa) n FROM managed_payout_allocations WHERE payout_id=? AND disposition='paid'",
            )
            .get(payout.payoutId)?.n,
          expected,
        );
        for (const table of [
          'seller_profiles',
          'products',
          'orders',
          'payout_transfer_packets',
          'managed_live_invoice_numbers',
          'company_money_receipts',
          'cod_company_receipt_allocations',
          'managed_payouts',
          'company_outgoing_bank_identities',
        ]) {
          assert.equal(
            f.sqlite.prepare('SELECT COUNT(*) n FROM ' + table).get()?.n,
            order.paymentReference &&
              table === 'cod_company_receipt_allocations'
              ? 0
              : 1,
            table,
          );
        }
        await buyerRecords(db, accounts, order);
        assert.equal(
          (await getSellerEarnings(db, sellerId)).managed?.summary
            .nextHoldUntil,
          undefined,
        );
      } finally {
        globalThis.registrationScopeIdentity = null;
        f.dispose();
      }
    },
  );
