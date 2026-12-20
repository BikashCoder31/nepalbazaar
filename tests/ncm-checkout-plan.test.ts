import assert from 'node:assert/strict';
import test from 'node:test';
import './helpers/public-checkout-runtime';
import { publicCheckoutFixture } from './helpers/public-checkout-fixture';
import { connectTestCourier, installOrderAutomationTables } from './helpers/automatic-order-fixture';
import { readCheckoutPaymentCapabilities } from '../lib/checkout/payment-capabilities';
import { requireDatabase } from '../lib/db/d1';
import { ncmRateCheckout } from '../lib/delivery/ncm-checkout';
import { checkoutFonepay } from '../lib/payments/fonepay-service';

for (const method of ['cod', 'manual_bank', 'fonepay'] as const) {
  void test('checkout checks the shop branch once and keeps the address private until packing · ' + method, async t => {
    const f = await publicCheckoutFixture({ bank: method === 'manual_bank' });
    const { env } = await import('cloudflare:workers');
    const options = {
      NCM_API_BASE_URL: 'http://127.0.0.1:3120',
      NCM_API_TOKEN: 'fixture-token',
      NCM_AUTO_BOOK_STAFF_ID: 'reviewer',
    };
    const savedRuntime = globalThis.publicCheckoutEnvironment;
    const savedOrigin = Reflect.get(env, 'APP_ORIGIN');
    const savedDb = globalThis.publicCheckoutDb;
    const savedActor = globalThis.publicCheckoutActor;
    t.after(() => {
      for (const key of Object.keys(options)) Reflect.deleteProperty(env, key);
      Object.assign(env, {APP_ORIGIN: savedOrigin});
      Reflect.deleteProperty(env, 'HASTABAZAAR_LOCAL_INVOICE_TEST');
      globalThis.publicCheckoutEnvironment = savedRuntime;
      globalThis.publicCheckoutDb = savedDb;
      globalThis.publicCheckoutActor = savedActor;
      f.dispose();
    });
    const origin = 'http://localhost:3018';
    Object.assign(env, options, { APP_ORIGIN: origin, HASTABAZAAR_LOCAL_INVOICE_TEST: 'on' });
    globalThis.publicCheckoutEnvironment = 'local_staging';
    globalThis.publicCheckoutDb = f.db;
    globalThis.publicCheckoutActor = { userId: 'customer', authSubject: 'customer', email: 'customer@local.hastabazaar.test' };
    const seller = f.cart.items[0].sellerId;
    installOrderAutomationTables(f.sqlite);
    f.sqlite.prepare("UPDATE seller_profiles SET support_phone='9811111101' WHERE id=?").run(seller);
    f.sqlite.prepare(`INSERT INTO seller_operational_addresses(id,seller_id,purpose,province,district,municipality,locality,created_at,updated_at)
      VALUES('pickup',?,'pickup','Bagmati','Kathmandu','Kathmandu','Shop Lane',1,1)
      ON CONFLICT(seller_id,purpose) DO UPDATE SET locality=excluded.locality,updated_at=1`).run(seller);
    await connectTestCourier(f.db, seller);
    const ncm = ncmRateCheckout(env);
    assert.ok(ncm);
    const database = requireDatabase(env as unknown as {DB:D1Database});
    const capabilities = () => readCheckoutPaymentCapabilities(database, {
      cartHash:f.cartHash, customerId:'customer', fonepay:checkoutFonepay(database, 'customer'), ncm,
    });
    const collect = (enabled: boolean) => f.sqlite.prepare("UPDATE delivery_partners SET collects_cod=? WHERE id='ncm'").run(Number(enabled));
    let duringQuote: (() => void) | undefined;
    const calls: unknown[] = [];
    t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
      calls.push([options.method, String(url), options.body]);
      if (url.pathname === '/api/v1/shipping-rate') {
        duringQuote?.();
        return Response.json({charge: '150.00'});
      }
      return Response.json(['KATHMANDU']);
    });
    const { POST } = await import('../app/api/checkout/route');
    const submit = async () => {
      const original = f.request({ ...f.body, paymentMethod: method, reviewedQuote: {
        ...f.body.reviewedQuote, ncmQuotes: [{
          sellerId: seller, originBranch: 'KATHMANDU', destinationBranch: 'KATHMANDU', amountPaisa: 15000,
        }],
      } });
      const request = new Request(origin + '/api/checkout', { method: 'POST', headers: original.headers, body: await original.text() });
      request.headers.set('origin', origin);
      request.headers.set('X-Hastabazaar-Actor', 'customer');
      return POST(request);
    };
    const place = async () => {
      const response = await submit();
      assert.equal(response.status, 201, await response.clone().text());
      const result = await response.text();
      assert.doesNotMatch(result, /Shop Lane|9811111101/);
      return JSON.parse(result).orderNumber;
    };
    assert.equal((await capabilities()).cod, true);
    collect(false);
    const prepaid = await capabilities();
    assert.equal(prepaid.cod, false);
    assert.equal(prepaid.fonepay, true);
    if (method === 'manual_bank') assert.equal(prepaid.manual_bank, true);
    if (method === 'cod') {
      const before = () => f.sqlite.prepare(`SELECT (SELECT COUNT(*) FROM orders) AS orders,
        (SELECT COUNT(*) FROM payments) AS payments, (SELECT COUNT(*) FROM cart_offer_lines) AS lines,
        (SELECT revision FROM offer_stock WHERE offer_id='medium') AS stock`).get();
      const original = before();
      const denied = await submit();
      assert.equal(denied.status, 503);
      assert.match((await denied.json() as {error:string}).error, /cash on delivery/i);
      assert.deepEqual(calls, []);
      collect(true);
      const queries: string[] = [];
      const previewDb = {prepare(sql:string) {
        queries.push(sql);
        return database.prepare(sql);
      }} as D1Database;
      assert.equal(await ncm.canCollectCod(previewDb), true);
      assert.equal(queries.length, 1);
      assert.match(queries[0], /LIMIT 2/i);
      assert.doesNotMatch(queries[0], /branches_json|SELECT \*/i);
      assert.equal(await ncm.canCollectCod({prepare() { throw new Error('Unavailable'); }} as unknown as D1Database), false);
      const mismatch = ncmRateCheckout({...options, HASTABAZAAR_RUNTIME_ENV:'test', NCM_API_TOKEN:'other-fixture'});
      assert.equal(await mismatch?.canCollectCod(database), false);
      f.sqlite.exec('UPDATE ncm_partner_settings SET connected_at=NULL');
      assert.equal(await ncm.canCollectCod(database), false);
      f.sqlite.exec('UPDATE ncm_partner_settings SET connected_at=1');
      // A partner setting may change after the quote starts but before the order batch.
      duringQuote = () => { collect(false); };
      assert.equal((await submit()).status, 409);
      assert.deepEqual(before(), original);
      collect(true);
      duringQuote = () => f.sqlite.exec(`INSERT INTO delivery_partners(id,name,status,booking_mode,collects_cod,created_at,updated_at)
        VALUES('extra',' Nepal Can Move','in_use','api',0,1,1)`);
      assert.equal((await submit()).status, 409);
      assert.deepEqual(before(), original);
      assert.equal((await capabilities()).cod, false);
      f.sqlite.exec("UPDATE delivery_partners SET status='not_in_use' WHERE id='extra'");
      duringQuote = undefined;
      assert.equal((await capabilities()).cod, true);
      assert.equal(calls.length, 2);
    }
    const firstCall = calls.length;
    const orderNumber = await place();
    assert.ok(orderNumber);
    collect(false);
    assert.equal(await place(), orderNumber);
    assert.deepEqual(calls.slice(firstCall), [
      ['GET', options.NCM_API_BASE_URL + '/api/v1/shipping-rate?creation=KATHMANDU&destination=KATHMANDU&type=Pickup%2FCollect', undefined],
      ['GET', options.NCM_API_BASE_URL + '/api/v2/vendor/assigned-branches', undefined],
    ]);
    const plans = f.sqlite.prepare(`SELECT l.next_json FROM audit_logs l JOIN orders o ON l.subject_id=o.id
      WHERE o.order_number=? AND l.action='ncm.pickup_plan'`).all(orderNumber);
    assert.equal(plans.length, 1);
    assert.doesNotMatch(String(plans[0].next_json), /Shop Lane|9811111101/);
    const { pickups } = JSON.parse(String(plans[0].next_json));
    assert.equal(pickups.length, 1);
    assert.equal(pickups[0].sellerId, seller);
    assert.equal(pickups[0].ready, true);
  });
}
