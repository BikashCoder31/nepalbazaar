import './helpers/public-checkout-runtime';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import tailwind from '@tailwindcss/postcss';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import postcss from 'postcss';
import { checkoutCartHash, checkoutPath } from '../lib/cart/checkout-scope';
import { getCart } from '../lib/db/repositories/cart';
import { getContactVerificationStatus } from '../lib/auth/contact-verification';
import { safeSignInReturnPath } from '../lib/auth/sign-in-destination';
import { readCheckoutPaymentCapabilities } from '../lib/checkout/payment-capabilities';
import { saveCustomerAddress, listCustomerAddresses } from '../lib/db/repositories/customers';
import { stubFixtureImage, stubFixtureLink } from './helpers/browser-fixture-link';
import { openCheckoutPayment } from './helpers/checkout-step-navigation';
import { ncmRateFixture } from './helpers/ncm-rate-fixture';

void test('Buy now returns from sign-in, prices only one shop and recovers an interrupted order on phone and desktop', async t => {
  // This fixture has two shops in the saved cart. Its courier only accepts
  // mocked rate and branch reads. Browser requests are intercepted below.
  const f = await ncmRateFixture(t);
  const actor = globalThis.publicCheckoutActor!;
  const origin = 'https://public-checkout.test';
  const cart = await import('../app/api/cart/route');
  const checkout = await import('../app/api/checkout/route');
  const delivery = await import('../app/api/checkout/ncm-quote/route');
  const contacts = await import('../app/api/account/contact-verification/route');
  const forms = await import('../app/api/forms/[formId]/route');
  const saved = await getCart(f.db, f.cartHash);
  const medium = saved.items.find(item => item.offerId === 'medium')!;
  await saveCustomerAddress(f.db, { userId: actor.userId, input: { ...f.body.address, label: 'Home', isDefault: true },
    requestId: crypto.randomUUID(), now: Date.now() });
  const buyNow = crypto.randomUUID();
  const checkoutUrl = checkoutPath('/checkout', buyNow);
  const start = await cart.POST(new Request(origin + '/api/cart', {
    method: 'POST', headers: f.request().headers,
    body: JSON.stringify({ productId: medium.productId, pricePaisa: medium.pricePaisa, quantity: 2, offerId: medium.offerId,
      versionId: medium.offerVersionId, publicVersionId: medium.publicVersionId, requestId: buyNow, buyNow }),
  }));
  assert.equal(start.status, 200, await start.text());
  const cartScope = await checkoutCartHash(f.token, new Request(origin + checkoutUrl));
  assert.ok(cartScope);
  const boot = async () => {
    const customer = globalThis.publicCheckoutActor;
    return {
      buyNow, cartScope, policyContext: f.policyContext, ncmQuotesEnabled: true, serviceFee: f.serviceFee, deliveryRates: f.rates,
      paymentCapabilities: await readCheckoutPaymentCapabilities(f.db, { cartHash: cartScope, customerId: customer?.userId }),
      ...(customer ? { customerId: customer.userId, customerEmail: customer.email, customerPhone: f.body.customerPhone,
        contactStatus: await getContactVerificationStatus(f.db, customer),
        savedAddresses: await listCustomerAddresses(f.db, customer.userId) } : {}),
    };
  };
  const code = await build({
    stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import { CheckoutForm } from './components/commerce/checkout-form';
      createRoot(document.querySelector('main')).render(<CheckoutForm {...window.props} />);
    ` },
    bundle: true, write: false, platform: 'browser', format: 'iife', define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{ name: 'checkout-framework', setup(b) {
      stubFixtureLink(b);
      stubFixtureImage(b);
      b.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: 'navigation', namespace: 'fixture' }));
      b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: 'export function useRouter(){return{refresh(){}}}' }));
    }}],
  });
  const globals = await readFile('app/globals.css', 'utf8');
  const css = await postcss([tailwind()]).process(globals.replace("@import 'tailwindcss';",
    "@import 'tailwindcss' source(none);\n@source '../components/commerce';\n@source '../components/account';\n@source '../components/ui';"),
    { from: 'app/globals.css' });
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(10000);
  const errors: string[] = [];
  const orders: string[] = [];
  let dropReference = true;
  globalThis.publicCheckoutActor = null;
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: code.outputFiles[0].text });
    if (url.pathname === '/login') {
      const destination = safeSignInReturnPath(url.searchParams.get('return_to') ?? '');
      assert.equal(destination, checkoutUrl);
      globalThis.publicCheckoutActor = actor;
      // A 302 from an intercepted request sends Chromium to real DNS for the
      // next hop. Start a new navigation so the entire return stays isolated.
      return route.fulfill({ contentType: 'text/html',
        body: `<!doctype html><script>location.replace(${JSON.stringify(destination)})</script>` });
    }
    if (url.pathname === '/checkout') {
      assert.equal(url.pathname + url.search, checkoutUrl);
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html><meta charset="utf-8"><style>${css.css}</style>
        <main></main><script>window.props=${JSON.stringify(await boot()).replaceAll('<', '\\u003c')}</script><script src="/app.js"></script>` });
    }
    if (url.pathname.startsWith('/orders/')) return route.fulfill({ contentType: 'text/html', body: 'Order complete' });
    const request = new Request(url, { method: req.method(), body: req.postData(), headers: { ...req.headers(),
      origin, cookie: 'hastabazaar_cart=' + f.token, 'content-type': 'application/json' } });
    let response: Response;
    if (url.pathname === '/api/account/contact-verification') response = await contacts.GET(request);
    else if (url.pathname.startsWith('/api/forms/')) {
      response = await forms.GET(request, { params: Promise.resolve({ formId: decodeURIComponent(url.pathname.slice('/api/forms/'.length)) }) });
    } else if (url.pathname === '/api/cart') {
      // Simulate an intermediary dropping the checkout query once.
      response = await cart.GET(dropReference ? new Request(origin + url.pathname, { headers: request.headers }) : request);
      dropReference = false;
    }
    else if (url.pathname === '/api/checkout/ncm-quote') response = await delivery.POST(request);
    else if (url.pathname === '/api/checkout') {
      orders.push(req.postData()!);
      response = await checkout.POST(request);
      if (orders.length === 1 && response.status === 201) return route.abort();
    } else return route.abort();
    return route.fulfill({ status: response.status, contentType: 'application/json', body: await response.text() });
  });
  await page.goto(origin + checkoutUrl);
  await page.getByRole('alert').filter({ hasText: 'match this checkout' }).waitFor();
  assert.equal(await page.locator('aside').count(), 0);
  await page.getByRole('button', { name: 'Try loading again' }).click();
  const summary = page.getByRole('region', { name: 'Buy now' });
  await summary.getByText(/2 × .*Medium/).waitFor();
  await summary.getByText(/already have 1/).waitFor();
  assert.equal(await summary.getByRole('link', { name: 'View choice' }).getAttribute('href'), '/products/' + medium.slug + '?offer=medium');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.getByRole('link', { name: 'Sign in to continue' }).click();
  await page.waitForURL(origin + checkoutUrl);
  await openCheckoutPayment(page);
  await page.locator('aside').getByText('Delivery NPR 170', { exact: true }).waitFor();
  assert.equal(await page.locator('aside li').count(), 1);
  assert.deepEqual(f.requests, ['POKHARA']);
  await page.getByRole('checkbox').last().check();
  const lost = page.waitForEvent('requestfailed', req => req.url() === origin + checkoutPath('/api/checkout', buyNow));
  await page.getByRole('button', { name: 'Place order' }).click();
  await lost;
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.reload();
  await openCheckoutPayment(page);
  await page.getByRole('checkbox').last().check();
  await page.getByRole('button', { name: 'Try the same order again' }).click();
  await page.waitForURL('**/orders/**');
  assert.equal(orders.length, 2);
  assert.equal(orders[0], orders[1]);
  assert.deepEqual((await getCart(f.db, f.cartHash)).items.map(i => [i.id, i.quantity]), saved.items.map(i => [i.id, i.quantity]));
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM orders WHERE delivery_charge_paisa=17000 AND grand_total_paisa=177000').get()!.n, 1);
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM order_delivery_shipment_allocations').get()!.n, 1);
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM ncm_bookings').get()!.n, 0);
  assert.deepEqual(errors, []);
});
