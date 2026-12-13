import { registerHooks } from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';
import { commerceOrderFixture } from './helpers/commerce-order-fixture';
import { localInvoiceDatabase } from '../lib/staging/local-invoice-database';
import { checkoutFonepay, paymentClient } from '../lib/payments/fonepay-service';
import { readFonepayIntent, requestFonepayQr } from '../lib/payments/fonepay-checkout-orders';

declare global { var orderJobFixture: Record<string, unknown> }
registerHooks({ resolve(specifier, context, next) {
  if (specifier === 'cloudflare:workers') return {
    url: 'data:text/javascript,export const env=new Proxy({},{get(_target,key){return globalThis.orderJobFixture[key]}})',
    shortCircuit: true,
  };
  return next(specifier, context);
} });

void test('order job authenticates before work, cannot simulate payment and reports partial provider failures', async () => {
  const target = { publicCheckout: true, buyerId: 'checkout-buyer', productId: '', terminalId: 'LOCALHBTEST',
    autoRelease: true, maxAmountPaisa: 999999900 };
  const f = await commerceOrderFixture(true, 3000, false, target);
  const oldMode = process.env.FONEPAY_CHECKOUT_MODE;
  const secret = 'fictional-scheduler-only-0123456789';
  try {
    const db = localInvoiceDatabase(f.database, { HASTABAZAAR_LOCAL_INVOICE_TEST: 'on',
      HASTABAZAAR_RUNTIME_ENV: 'local_staging', APP_ORIGIN: 'http://localhost:3018' });
    const t = checkoutFonepay(db, target.buyerId)!;
    const number = f.placed.orderNumber;
    assert.ok(await requestFonepayQr(db, t, number, await paymentClient(db, t)));
    const { POST } = await import('../app/api/jobs/order-automation/route');
    const run = (token: string) => POST(new Request('http://localhost:3018/api/jobs/order-automation', {
      method: 'POST', headers: { authorization: 'Bearer ' + token },
    }));
    globalThis.orderJobFixture = { ORDER_EMAIL_JOB_SECRET: secret };
    assert.equal((await run('wrong')).status, 401);
    Object.assign(globalThis.orderJobFixture, { DB: f.database, HASTABAZAAR_LOCAL_INVOICE_TEST: 'on',
      HASTABAZAAR_RUNTIME_ENV: 'local_staging', APP_ORIGIN: 'http://localhost:3018' });
    const response = await run(secret);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { ok: true, payments: 'pending', pickup: { booked: 0, review: 0 } });
    assert.equal((await readFonepayIntent(db, t, number))?.traceId, null);
    globalThis.orderJobFixture.NCM_AUTO_BOOK_STAFF_ID = 'fictional-actor';
    const pickupFailure = await run(secret);
    assert.equal(pickupFailure.status, 503);
    assert.deepEqual(await pickupFailure.json(), { ok: false, payments: 'pending', pickup: 'unavailable' });
    globalThis.orderJobFixture = { DB: f.database, ORDER_EMAIL_JOB_SECRET: secret };
    process.env.FONEPAY_CHECKOUT_MODE = 'public';
    const paymentFailure = await run(secret);
    assert.equal(paymentFailure.status, 503);
    assert.deepEqual(await paymentFailure.json(), { ok: false, payments: 'unavailable', pickup: { booked: 0, review: 0 } });
    assert.equal((await readFonepayIntent(db, t, number))?.orderPaymentStatus, 'pending');
  } finally {
    if (oldMode === undefined) delete process.env.FONEPAY_CHECKOUT_MODE;
    else process.env.FONEPAY_CHECKOUT_MODE = oldMode;
    globalThis.orderJobFixture = {};
    await f.dispose();
  }
});
