import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { FORM_REGISTRY, IMPLEMENTED_FORM_ADAPTERS, PROGRAMMATIC_FORM_SITES } from '../lib/forms/registry';
import { collectFormSites, scanFormSites } from './helpers/form-policy';

const root = resolve(import.meta.dirname, '..');

void test('fixed product options and runtime controls use their real save routes without generic answer storage', async () => {
  const sites = await collectFormSites(root);
  for (const [path, ids, route, audience] of [
    ['components/seller/colour-size-choices.tsx', ['seller.product-options', 'seller.product-options'], '/api/seller/product-intakes/workspace', 'seller'],
    ['components/seller/guided-product-offers.tsx', ['seller.product-options', 'seller.product-options'], '/api/seller/product-intakes/workspace', 'seller'],
    ['components/admin/product-packed-weight.tsx', ['staff.product-packed-weight'], '/api/admin/products/:id/packed-weight', 'super_admin'],
    ['components/admin/runtime-controls.tsx', ['staff.maintenance-window', 'staff.automatic-logout'], '/api/admin/runtime-controls', 'super_admin'],
  ] as const) {
    assert.deepEqual(sites.filter(site => site.path === path).map(site => site.formId), ids);
    for (const id of ids) {
      const definition = FORM_REGISTRY[id];
      assert.equal(definition.route, route);
      assert.equal(definition.audience, audience);
      assert.equal(definition.capabilities.answerBehavior, 'none');
      assert.deepEqual(definition.capabilities.customFieldTypes, []);
      assert.equal(IMPLEMENTED_FORM_ADAPTERS[id].route, route);
    }
  }
});

void test('the reviewed source inventory includes fixed security controls beside native commission, incentive, queue and COD controls', async () => {
  const sites = await collectFormSites(root);
  const reviewedSites = [
    { path: 'app/account-access-denied/page.tsx', ordinal: 1, formId: 'identity.logout' },
    { path: 'app/admin/order-emails/page.tsx', ordinal: 1, formId: 'staff.order-email-filter' },
    { path: 'app/admin/orders/page.tsx', ordinal: 1, formId: 'staff.order-queue-filter' },
    { path: 'app/admin/referrals/page.tsx', ordinal: 1, formId: 'staff.referral-report-filter' },
    { path: 'app/admin/sellers/page.tsx', ordinal: 1, formId: 'staff.seller-registry-filter' },
    { path: 'app/auth/link-google/page.tsx', ordinal: 1, formId: 'system.google-link' },
    { path: 'app/seller-access-denied/page.tsx', ordinal: 1, formId: 'identity.logout' },
    { path: 'app/staff-access-denied/page.tsx', ordinal: 1, formId: 'identity.logout' },
    { path: 'components/account/account-navigation.tsx', ordinal: 1, formId: 'identity.logout' },
    { path: 'components/account/rewards-panel.tsx', ordinal: 1, formId: 'account.daily-reward' },
    { path: 'components/account/rewards-panel.tsx', ordinal: 2, formId: 'account.points-redemption' },
    { path: 'components/admin/account-recovery-assistance.tsx', ordinal: 1, formId: 'system.assisted-recovery-request' },
    { path: 'components/admin/admin-navigation.tsx', ordinal: 1, formId: 'identity.logout' },
    { path: 'components/admin/fee-waiver-manager.tsx', ordinal: 1, formId: 'staff.fee-waivers' },
    { path: 'components/admin/first-cod-confirmation.tsx', ordinal: 1, formId: 'staff.first-cod-confirmation' },
    { path: 'components/admin/loyalty-manager.tsx', ordinal: 1, formId: 'staff.loyalty-settings' },
    { path: 'components/admin/platform-service-fee-refund.tsx', ordinal: 1, formId: 'system.platform-service-fee-refund' },
    { path: 'components/admin/promo-code-manager.tsx', ordinal: 1, formId: 'staff.promo-code' },
    { path: 'components/admin/protected-review-form.tsx', ordinal: 1, formIds: ['staff.seller-bank-review','staff.protected-change-permission','staff.protected-identity-review','staff.protected-change-disposition'] },
    { path: 'components/admin/seller-checklist-request.tsx', ordinal: 1, formId: 'staff.seller-checklist-request' },
    { path: 'components/auth/assisted-recovery-form.tsx', ordinal: 1, formId: 'system.assisted-recovery-complete' },
    { path: 'components/security/backup-transfer-workspace.tsx', ordinal: 1, formId: 'system.backup-export' },
    { path: 'components/security/backup-transfer-workspace.tsx', ordinal: 2, formId: 'system.backup-key-recovery' },
    { path: 'components/security/backup-transfer-workspace.tsx', ordinal: 3, formId: 'system.backup-inspect' },
    { path: 'components/security/security-workspace.tsx', ordinal: 1, formId: 'system.security-password-bootstrap' },
    { path: 'components/security/security-workspace.tsx', ordinal: 2, formIds: ['system.seller-mfa-verify', 'system.security-mfa-verify'] },
    { path: 'components/security/security-workspace.tsx', ordinal: 3, formIds: ['system.seller-mfa-setup', 'system.security-mfa-setup'] },
    { path: 'components/security/security-workspace.tsx', ordinal: 4, formIds: ['system.seller-mfa-activation', 'system.security-mfa-activation'] },
    { path: 'components/security/security-workspace.tsx', ordinal: 5, formIds: ['system.seller-recovery-codes', 'system.security-recovery-codes'] },
    { path: 'components/security/security-workspace.tsx', ordinal: 6, formIds: ['system.seller-mfa-disable', 'system.security-mfa-disable'] },
    { path: 'components/seller/bank-details-form.tsx', ordinal: 1, formId: 'seller.bank-details' },
    { path: 'components/seller/seller-navigation.tsx', ordinal: 1, formId: 'identity.logout' },
    { path: 'components/seller/seller-products-description.tsx', ordinal: 1, formId: 'seller.products-description' },
    { path: 'components/seller/seller-registration-intake-form.tsx', ordinal: 1, formId: 'seller.application' },
    { path: 'components/support/support-assistant.tsx', ordinal: 1, formId: 'system.support-assistant' },
  ] as const;
  const reviewedPaths = new Set<string>(reviewedSites.map((site) => site.path));
  assert.deepEqual(sites.filter((site) => reviewedPaths.has(site.path))
    .map(({ path, ordinal, formIds }) => ({ path, ordinal, formIds })),
    reviewedSites.map(site => ({ path: site.path, ordinal: site.ordinal,
      formIds: 'formIds' in site ? [...site.formIds] : [site.formId] })));
  for (const site of reviewedSites) {
    for (const formId of 'formIds' in site ? site.formIds : [site.formId]) {
    const definition = FORM_REGISTRY[formId];
    assert.equal(definition.adapterId, formId);
    assert.deepEqual(IMPLEMENTED_FORM_ADAPTERS[definition.adapterId], {
      formId, route: definition.route, mode: definition.mode,
    });
    }
  }
  const workspacePaths = new Set(['components/admin/accounting-workspace.tsx','components/admin/commission-report.tsx','components/admin/commission-settings.tsx','components/admin/incentive-reports.tsx']);
  const workspaceSites = sites.filter(site=>workspacePaths.has(site.path));
  assert.deepEqual(workspaceSites.map(site=>({path:site.path,ids:site.formIds})),[
    {path:'components/admin/accounting-workspace.tsx',ids:['staff.accounting-report-filter']},
    {path:'components/admin/commission-report.tsx',ids:['staff.commission-report-filter']},
    {path:'components/admin/commission-settings.tsx',ids:['staff.commission-schedule']},
    {path:'components/admin/commission-settings.tsx',ids:['staff.commission-cancel']},
    {path:'components/admin/incentive-reports.tsx',ids:['staff.loyalty-report-filter','staff.promo-report-filter']},
  ]);
  const originalSites = sites.filter((site) => !reviewedPaths.has(site.path)&&!workspacePaths.has(site.path));
  for(const path of ['components/admin/managed-settlement-controls.tsx','components/seller/managed-terms-acceptance.tsx','components/seller/registered-transition-form.tsx'])
    assert.ok(originalSites.some(site=>site.path===path),`Reviewed company-store form is inventoried: ${path}`);
  // Historical sizes are lower bounds. Every additional rendered site still
  // passes the exhaustive adapter scan below; growth is not an exception.
  assert.ok(originalSites.length >= 87);
  assert.ok(new Set(originalSites.map((site) => site.path)).size >= 68);
  assert.equal(sites.length, originalSites.length + reviewedSites.length + workspaceSites.length);
  assert.deepEqual(await scanFormSites(root), []);
});

void test('the public contact source declares both live variant adapters and footer separately', async () => {
  const sites = await collectFormSites(root);
  const contact = sites.find((site) => site.path === 'components/layout/customer-contact-form.tsx');
  const footer = sites.find((site) => site.path === 'components/layout/footer-feedback-form.tsx');
  assert.deepEqual(contact?.formIds, ['public.feedback', 'public.contact']);
  assert.deepEqual(footer?.formIds, ['public.footer-feedback']);
  for (const id of [...(contact?.formIds ?? []), ...(footer?.formIds ?? [])]) {
    assert.equal(FORM_REGISTRY[id].adapterId, id);
  }
});

void test('a new JSX form cannot inherit a pre-existing exception', async () => {
  const fixture = await mkdtemp(join(tmpdir(), 'form-policy-'));
  try {
    await mkdir(join(fixture, 'components'), { recursive: true });
    await writeFile(join(fixture, 'components', 'new-form.tsx'), 'export const NewForm = () => <form><input name="new" /></form>;');
    const violations = await scanFormSites(fixture);
    assert.equal(violations.length, 1);
    assert.match(violations[0].reason, /unregistered/i);
  } finally {
    await rm(fixture, { recursive: true, force: true });
  }
});

void test('a formerly frozen path cannot hide a new unregistered form', async () => {
  const fixture = await mkdtemp(join(tmpdir(), 'form-policy-'));
  try {
    const path = 'components/seller/seller-profile-form.tsx';
    const original = await readFile(join(root, path), 'utf8');
    assert.match(original, /data-form-id="seller.profile"/);
    const replacement = original + '\nexport const Unapproved = () => <form><input name="unapproved" /></form>;';
    await mkdir(join(fixture, 'components', 'seller'), { recursive: true });
    await writeFile(join(fixture, path), replacement);
    const violations = await scanFormSites(fixture);
    assert.ok(violations.some((violation) => violation.path === path && /unregistered/i.test(violation.reason)));
  } finally {
    await rm(fixture, { recursive: true, force: true });
  }
});

void test('registry definitions require a server adapter and capability explanation', async () => {
  const broken = {
    ...FORM_REGISTRY,
    'future.unexplained': {
      id: 'future.unexplained', audience: 'customer', mode: 'collection', route: '/api/future',
      baseFields: [], capabilities: { explanation: '', customFieldTypes: [], answerBehavior: 'record' }, adapterId: '',
    },
  } as typeof FORM_REGISTRY;
  const violations = await scanFormSites(root, broken);
  assert.ok(violations.some((violation) => violation.reason.includes('future.unexplained') && violation.reason.includes('adapter')));
  const noExplanation = {
    ...FORM_REGISTRY,
    'future.unexplained': { ...FORM_REGISTRY['account.profile'], id: 'future.unexplained', capabilities: { ...FORM_REGISTRY['account.profile'].capabilities, explanation: '' } },
  };
  assert.ok((await scanFormSites(root, noExplanation)).some((violation) => violation.reason.includes('future.unexplained')));
});

void test('a future site cannot borrow a pending adapter', async () => {
  const fixture = await mkdtemp(join(tmpdir(), 'form-policy-'));
  try {
    const pendingId = 'future.pending-fixture';
    const pendingRegistry = {
      ...FORM_REGISTRY,
      [pendingId]: {
        ...FORM_REGISTRY['seller.payout-request'],
        id: pendingId,
        route: '/api/future/pending-fixture',
        adapterId: `pending:${pendingId}`,
        capabilities: { ...FORM_REGISTRY['seller.payout-request'].capabilities,
          explanation: 'Synthetic pending adapter for the policy fixture.' },
      },
    };
    await mkdir(join(fixture, 'components'), { recursive: true });
    await writeFile(join(fixture, 'components', 'new-form.tsx'), `export const NewForm = () => <form data-form-id="${pendingId}"><input name="name" /></form>;`);
    assert.ok((await scanFormSites(fixture, pendingRegistry)).some((violation) =>
      violation.path === 'components/new-form.tsx' && violation.reason.includes('pending adapter')));
  } finally {
    await rm(fixture, { recursive: true, force: true });
  }
});

void test('a future query form with an invented nonpending adapter is rejected', async () => {
  const fixture = await mkdtemp(join(tmpdir(), 'form-policy-'));
  try {
    await mkdir(join(fixture, 'app', 'shop'), { recursive: true });
    await writeFile(join(fixture, 'app', 'shop', 'page.tsx'), 'export default function Shop() { return <form data-form-id="future.price-filter"><input name="min" /></form>; }');
    const invented = {
      ...FORM_REGISTRY,
      'future.price-filter': {
        ...FORM_REGISTRY['catalog.filters'],
        id: 'future.price-filter',
        adapterId: 'invented-price-filter',
        capabilities: { ...FORM_REGISTRY['catalog.filters'].capabilities, explanation: 'Filter by price in server results.' },
      },
    };
    const violations = await scanFormSites(fixture, invented);
    assert.ok(violations.some((violation) => violation.path === 'app/shop/page.tsx' && /adapter/i.test(violation.reason)));
  } finally {
    await rm(fixture, { recursive: true, force: true });
  }
});

void test('seller case responses are rendered forms and remaining click-driven sites stay audited', async () => {
  const caseResponse = (await collectFormSites(root)).find((site) => site.path === 'components/seller/case-response-form.tsx');
  assert.deepEqual(caseResponse?.formIds, ['seller.case-return-response', 'seller.case-complaint-response']);
  for (const site of PROGRAMMATIC_FORM_SITES) {
    assert.ok(site.explanation.length > 0);
    for (const id of site.formIds) assert.ok(FORM_REGISTRY[id], `${id} missing from registry`);
  }
});

void test('one rendered site may have separate receiving adapters for conditional modes', () => {
  assert.equal(FORM_REGISTRY['commerce.gift-card-redeem'].route, '/api/account/gift-cards');
  assert.equal(FORM_REGISTRY['commerce.gift-card-issue'].route, '/api/admin/gift-cards');
  assert.equal(FORM_REGISTRY['shipping.console-action-seller'].route, '/api/seller/shipping/:id');
  assert.equal(FORM_REGISTRY['shipping.console-action-staff'].route, '/api/admin/shipping/:id');
});

void test('programmatic actions name their actual primary receiving routes', () => {
  const expected = [
    ['commerce.order-cancellation', '/orders/:number/cancel'],
    ['staff.return-case-action', '/api/admin/returns/:id/review'],
    ['staff.seller-review-action', '/api/admin/seller-applications/:id/review'],
  ] as const;
  assert.deepEqual(
    expected.map(([id]) => [id, FORM_REGISTRY[id].route]),
    expected.map(([id, route]) => [id, route]),
  );
});

void test('security inventory names existing native receiving handlers and retains conditional confirmation and download steps', async () => {
  const security = [
    ['system.security-password-bootstrap', 'bootstrap'],
    ['system.security-mfa-verify', 'verify'],
    ['system.security-mfa-setup', 'setup'],
    ['system.security-mfa-activation', 'confirm'],
    ['system.security-recovery-codes', 'recovery'],
    ['system.security-mfa-disable', 'disable'],
  ] as const;
  for (const [id, action] of security) {
    assert.equal(FORM_REGISTRY[id]?.route, `/api/security/${action}`, id);
    const receivingRoute = await readFile(resolve(root, `app/api/security/${action}/route.ts`), 'utf8');
    assert.match(receivingRoute, /export function POST\(/);
    assert.ok(receivingRoute.replace(/\s/g,'').includes(`handleSecurityAction(request,'${action}')`));
  }
  const backupRoutes = [
    ['system.backup-export', '/api/admin/backup-transfer', 'createBackup'],
    ['system.backup-key-recovery', '/api/admin/backup-transfer', 'createBackup'],
    ['system.backup-inspect', '/api/admin/backup-transfer/inspect', 'inspectBackup'],
  ] as const;
  for (const [id, route, handler] of backupRoutes) {
    assert.equal(FORM_REGISTRY[id]?.route, route, id);
    const receivingRoute = await readFile(resolve(root, `app${route}/route.ts`), 'utf8');
    assert.ok(receivingRoute.includes(`${handler} as POST`));
  }
  assert.match(FORM_REGISTRY['system.security-mfa-setup'].capabilities.explanation, /\/api\/security\/confirm/);
  assert.match(FORM_REGISTRY['system.security-mfa-activation'].capabilities.explanation, /local acknowledgement/i);
  for (const id of ['system.backup-export', 'system.backup-key-recovery']) {
    assert.match(FORM_REGISTRY[id].capabilities.explanation, /\/api\/admin\/backup-transfer\/download/);
  }
  for (const path of ['components/security/security-workspace.tsx', 'components/security/backup-transfer-workspace.tsx', 'lib/security/controller.ts', 'lib/portability/service.ts']) {
    const source = await readFile(resolve(root, path), 'utf8');
    assert.doesNotMatch(source, /(?:from\s*['"][^'"]*(?:\/forms\/|\/components\/forms)|\b(?:customAnswers|formVersion|form_answer_sets|form_answer_values)\b)/,
      `${path} must keep secrets outside generic form configuration and answer storage`);
  }
});

void test('return-case capability explains its conditional receiving actions', () => {
  assert.match(FORM_REGISTRY['staff.return-case-action'].capabilities.explanation, /high-value.*operations/i);
});

void test('a new JSX form in a .jsx file is subject to the same policy', async () => {
  const fixture = await mkdtemp(join(tmpdir(), 'form-policy-'));
  try {
    await mkdir(join(fixture, 'app'), { recursive: true });
    await writeFile(join(fixture, 'app', 'page.jsx'), 'export default function Page() { return <form><input name="term" /></form>; }');
    assert.equal((await scanFormSites(fixture)).length, 1);
  } finally {
    await rm(fixture, { recursive: true, force: true });
  }
});

void test('JSX parsing ignores text and comments that merely contain form markup', async () => {
  const fixture = await mkdtemp(join(tmpdir(), 'form-policy-'));
  try {
    await mkdir(join(fixture, 'app'), { recursive: true });
    await writeFile(join(fixture, 'app', 'page.tsx'), 'const prose = "<form></form>"; // <form>\nexport default function Page() { return <p>Not a form</p>; }');
    assert.deepEqual(await collectFormSites(fixture), []);
  } finally {
    await rm(fixture, { recursive: true, force: true });
  }
});
