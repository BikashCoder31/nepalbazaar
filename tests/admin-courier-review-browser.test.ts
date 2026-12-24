import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { incomingParcelFixture } from './helpers/incoming-parcel-fixture';
import { stubFixtureLink } from './helpers/browser-fixture-link';
import { recordBankReceipt } from '../lib/payments/manual-receipts';
import { readCourierCashWorkspace } from '../lib/payments/manual-payment-workspace';

const origin = 'https://courier-review.fixture.test';
declare global {
  var courierReviewActor: string;
  var courierReviewDb: D1Database;
}

registerHooks({ resolve(specifier, context, next) {
  const mock: Record<string, string> = {
    'cloudflare:workers': `export const env={get DB(){return globalThis.courierReviewDb},APP_ORIGIN:'${origin}',HASTABAZAAR_RUNTIME_ENV:'test'}`,
    '@/app/auth': 'export async function getAuthenticatedUser(){return {userId:globalThis.courierReviewActor,email:"reviewer@local.hastabazaar.test",fullName:"Fictional reviewer",mailboxVerified:true}};export const requireAuthenticatedUser=getAuthenticatedUser;',
    'next/navigation': 'export function redirect(path){throw Error(path)}',
  };
  return mock[specifier] ? { url: 'data:text/javascript,' + encodeURIComponent(mock[specifier]), shortCircuit: true } : next(specifier, context);
} });

for (const operator of ['reviewer','cash-only']) void test(operator + ' keyboard review of a courier bank match keeps the original amount, verifies proof and saves exactly once', { timeout: 90_000 }, async t => {
  const fixture = await incomingParcelFixture();
  t.after(fixture.dispose);
  assert.ok(fixture.sqlite.prepare('PRAGMA database_list').all().every(row => row.file === ''));
  globalThis.courierReviewActor = operator;
  if (operator === 'cash-only') {
    fixture.sqlite.prepare("INSERT INTO users(id,auth_subject,email,display_name,status,created_at,updated_at) VALUES(?,?,'cash@local.hastabazaar.test','Courier clerk','active',1,1)").run(operator, operator);
    fixture.sqlite.prepare("INSERT INTO user_roles(user_id,role,assigned_at) VALUES(?,'admin',1)").run(operator);
    fixture.sqlite.prepare("INSERT INTO staff_permission_profiles(user_id,permissions_json,version,updated_by,updated_at) VALUES(?,?,1,'reviewer',1)").run(operator, JSON.stringify(['job.cash']));
  }
  const upgrade = readFileSync(new URL('../drizzle/0181_single_super_admin_reviews.sql', import.meta.url), 'utf8');
  fixture.sqlite.exec(upgrade.slice(upgrade.indexOf('DROP TRIGGER cod_receipt_allocation_cap;'), upgrade.indexOf('DROP TRIGGER managed_clearance_upload_source;')));
  fixture.sqlite.prepare('UPDATE users SET auth_subject=? WHERE id=?').run(operator, operator);
  globalThis.courierReviewDb = fixture.db;
  const amount = fixture.order.grandTotalPaisa;
  const receipt = await recordBankReceipt(fixture.db, {
    actorId: operator, requestId: 'courier-original-credit', now: Date.now(), expectedRevision: null,
  }, {
    accountVersionId: fixture.accountVersionId, transactionIdentity: 'FICTIONAL-ORIGINAL-BANK-CREDIT',
    bankAt: fixture.now, amountMinor: amount, currency: 'NPR', payerUserId: null,
    payerReference: 'Original courier remittance', evidenceReference: 'FICTIONAL-BANK-PROOF',
    completedCreditConfirmed: true, conflictUserIds: [], reason: 'Checked the completed courier credit in the isolated statement fixture.',
  });
  const cash = await readCourierCashWorkspace(fixture.db, operator);
  const api = await import('../app/api/admin/payments/route');
  assert.equal(cash.totals.remainingPaisa, amount);
  const bundle = await build({
    stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: `
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import {CourierCashWorkspace} from './components/admin/cod-courier-cash';
      createRoot(document.querySelector('main')).render(<CourierCashWorkspace cash={${JSON.stringify(cash)}} actorId="${operator}" superAdmin incomingHref="/admin/payments?view=incoming"/>);
    ` },
    platform: 'browser', bundle: true, format: 'iife', write: false, define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{ name: 'framework', setup(builder) {
      stubFixtureLink(builder);
      builder.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: 'router', namespace: 'framework' }));
      builder.onLoad({ filter: /.*/, namespace: 'framework' }, () => ({
        contents: 'const router = {refresh(){}}; export const useRouter=()=>router;',
      }));
    } }],
  });
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 845 } });
  page.setDefaultTimeout(8000);
  const failures: string[] = [];
  page.on('pageerror', event => failures.push(event.message));
  let posts = 0;
  await page.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<main></main>' });
    if (url.pathname !== '/api/admin/payments') return route.abort();
    const post = req.method() === 'POST';
    if (post) posts++;
    const request = new Request(req.url(), { headers: req.headers(), method: req.method(), body: req.postData() });
    const response = post ? await api.POST(request) : await api.GET(request);
    const body = await response.text();
    if (!response.ok) failures.push(body);
    return route.fulfill({ status: response.status, contentType: 'application/json', body });
  });
  await page.goto(origin);
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await page.getByRole('checkbox', { name: 'Match ' + fixture.order.orderNumber }).check();
  const review = page.getByRole('button', { name: 'Review payment' });
  await page.getByLabel('Amount received in our bank').fill('0.01');
  await page.getByLabel('Courier’s statement or bank reference').fill('REFERENCE-FROM-STATEMENT');
  await page.getByLabel('Verified bank credit').selectOption(receipt.id);
  await page.locator('p').getByText('FICTIONAL-ORIGINAL-BANK-CREDIT', { exact: true }).waitFor();
  await page.getByLabel('How this credit matches the parcel').fill('Checked the company bank statement and matched this parcel.');
  assert.ok(await review.isDisabled());
  await page.getByLabel('Amount received in our bank').fill(String(amount / 100));
  await review.press('Enter');
  const dialog = page.getByRole('dialog');
  await dialog.getByText(fixture.order.orderNumber, { exact: false }).first().waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(posts, 0);
  await review.click();
  await dialog.getByRole('button', { name: 'Save match for ' + fixture.order.orderNumber }).press('Enter');
  await page.getByText(/original operation was recorded/i).waitFor().catch(error => {
    throw new Error(failures.join('; ') || String(error));
  });
  assert.equal(posts, 1);
  const after = await readCourierCashWorkspace(fixture.db, operator);
  assert.equal(after.totals.remainingPaisa, 0);
  assert.equal(after.totals.matchedBankPaisa, amount);
  assert.equal(after.parcels.length, 0);
  assert.deepEqual(after.recentMatches.map(row => [row.orderId, row.parcelId, row.amountPaisa]), [
    [fixture.orderId, fixture.jobId, amount],
  ]);
  fixture.sqlite.prepare('UPDATE orders SET customer_id=? WHERE id=?').run(operator, fixture.orderId);
  assert.deepEqual((await readCourierCashWorkspace(fixture.db, operator)).recentMatches, []);
  assert.deepEqual(failures, []);
});
