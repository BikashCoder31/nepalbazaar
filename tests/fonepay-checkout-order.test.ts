import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import './helpers/public-checkout-runtime';
import { publicCheckoutFixture } from './helpers/public-checkout-fixture';
import { fictionalFonepayQr } from './helpers/fictional-fonepay-qr';
import { readCustomerOrderList, selectCustomerOrders } from '../lib/orders/customer-order-list';
import { checkFonepayPayment, readFonepayIntent, readFonepayOrderProof } from '../lib/payments/fonepay-checkout-orders';
import { createFonepayCheckoutClient } from '../lib/payments/fonepay-checkout-v2';

const schema = readFileSync(new URL('../drizzle/0173_fonepay_checkout.sql', import.meta.url), 'utf8');
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const terminalId = '1234567890123456';

for (const scenario of ['pilot','paid','dispute','wrong amount','public','paused'] as const)
void test('Fonepay checkout · '+scenario+' · preserves one order and releases only verified, unblocked payments', async () => {
  const f = await publicCheckoutFixture();
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'hastabazaar-fonepay-order-')));
  const keyPath = join(directory, 'fictional.encrypted.pem');
  const originalFetch = globalThis.fetch;
  const environment = {
    NODE_ENV: 'production', APP_ORIGIN: 'https://hastabazaar.com', HASTABAZAAR_RUNTIME_ENV: 'production',
    FONEPAY_AUTO_RELEASE: scenario === 'pilot' ? 'off' : 'on',
    FONEPAY_CHECKOUT_MODE: 'restricted', FONEPAY_CHECKOUT_TEST_BUYER_ID: 'customer', FONEPAY_CHECKOUT_TEST_PRODUCT_ID: f.productId,
    FONEPAY_CHECKOUT_MAX_PAISA: String(f.body.reviewedQuote.payablePaisa), FONEPAY_USERNAME: 'fictional', FONEPAY_PASSWORD: 'fictional',
    FONEPAY_TERMINAL_ID: terminalId, FONEPAY_PRIVATE_KEY_PATH: keyPath, FONEPAY_PRIVATE_KEY_PASSPHRASE: 'fictional',
  };
  const saved = new Map(Object.keys(environment).map(key => [key, process.env[key]]));
  try {
    await writeFile(keyPath, privateKey.export({ format: 'pem', type: 'pkcs8', cipher: 'aes-256-cbc', passphrase: 'fictional' }), { mode: 0o600 });
    if (!f.sqlite.prepare("SELECT 1 FROM sqlite_master WHERE name='fonepay_checkout_intents'").get()) f.sqlite.exec(schema);
    globalThis.publicCheckoutDb = f.db;
    globalThis.publicCheckoutActor = { userId: 'customer', authSubject: 'customer', email: 'customer@local.hastabazaar.test' };
    globalThis.publicCheckoutEnvironment = 'production';
    Object.assign(process.env, environment);
    const { POST } = await import('../app/api/checkout/route');
    const target = { buyerId: 'customer', productId: f.productId, terminalId, maxAmountPaisa: f.body.reviewedQuote.payablePaisa };
    const place = () => {
      const request = f.request({ ...f.body, paymentMethod: 'fonepay' });
      const headers = new Headers(request.headers);
      headers.set('origin', 'https://hastabazaar.com');
      headers.set('X-Hastabazaar-Actor', 'customer');
      return POST(new Request('https://hastabazaar.com/api/checkout', { method: 'POST', headers, body: request.body, duplex: 'half' } as RequestInit));
    };
    process.env.FONEPAY_CHECKOUT_TEST_PRODUCT_ID = 'other-product';
    assert.equal((await place()).status, 503);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM fonepay_checkout_intents').get()?.n, 0);
    const publicOrder = scenario==='public'||scenario==='paused';
    const releases=publicOrder || scenario==='paid';
    if(publicOrder){
      delete process.env.FONEPAY_CHECKOUT_TEST_BUYER_ID;
      delete process.env.FONEPAY_CHECKOUT_TEST_PRODUCT_ID;
      process.env.FONEPAY_CHECKOUT_MODE='public';
    }else process.env.FONEPAY_CHECKOUT_TEST_PRODUCT_ID = f.productId;
    const created = await place();
    const body = await created.json() as { orderNumber: string; grandTotalPaisa: number };
    assert.equal(created.status, 201, JSON.stringify(body));
    assert.equal(body.grandTotalPaisa, target.maxAmountPaisa);
    assert.deepEqual(await (await place()).json(), body);
    const original = await readFonepayIntent(f.db, target, body.orderNumber);
    assert.ok(original);
    assert.equal(await readFonepayIntent(f.db, { ...target, buyerId: 'someone-else' }, body.orderNumber), null);
    assert.equal(original.orderStatus, 'pending_payment');
    assert.equal(original.paymentStatus, 'pending');
    const orders = await readCustomerOrderList(f.db, { id: 'customer', authSubject: 'customer' });
    const pendingOrder = selectCustomerOrders(orders, 'active', body.orderNumber).find(order => order.orderNumber === body.orderNumber);
    assert.equal(pendingOrder?.fonepay, true);
    const paymentCount = () => f.sqlite.prepare('SELECT COUNT(*) AS n FROM payments WHERE order_id=?').get(original.orderId)?.n;
    assert.equal(paymentCount(), 1);

    const amount = (body.grandTotalPaisa / 100).toFixed(2);
    let status = 'pending';
    let paidAmount = amount;
    let qrRequests = 0;
    const fixtureTransport = async (url: string) => {
      assert.ok(url.startsWith('https://thirdparty-merchantapi.fonepay.com/api/merchant/third-party/v2/'));
      if (url.endsWith('/login')) return Response.json({ accessToken: 'fictional', tokenType: 'Bearer', expiresIn: 3600 });
      if (url.endsWith('/generate-intent-qr')) {
        qrRequests++;
        const qrString = fictionalFonepayQr(terminalId, amount, original.referenceLabel);
        return Response.json({ qrString, status: 'Success', prn: original.referenceLabel, qrDisplayName: 'Fictional company' });
      }
      assert.ok(url.endsWith('/thirdPartyDynamicQrGetStatus'));
      if (status==='unavailable') return new Response(null,{status:503});
      return Response.json({ prn: original.referenceLabel, merchantCode: terminalId, fonepayTraceId: 12345,
        paymentStatus: status, requestedAmount: amount, totalTransactionAmount: paidAmount });
    };
    const client = createFonepayCheckoutClient({ username: 'fictional', password: 'fictional', terminalId, privateKey }, fixtureTransport);
    globalThis.fetch = async (input) => {
      assert.ok(typeof input === 'string');
      return fixtureTransport(input);
    };
    const paymentApi = await import('../app/api/account/fonepay/[orderNumber]/route');
    const post = (action: 'qr' | 'status', origin = 'https://hastabazaar.com', accept = 'text/html') => paymentApi.POST(
      new Request('https://hastabazaar.com/api/account/fonepay/' + body.orderNumber, { method: 'POST',
        headers: { origin, accept }, body: new URLSearchParams({ action }) }), { params: Promise.resolve({ orderNumber: body.orderNumber }) });
    assert.equal((await post('qr', 'https://staging.hastabazaar.com')).status, 403);
    assert.equal((await post('qr')).status, 303);
    assert.equal((await post('qr')).status, 303);
    assert.equal(qrRequests, 1);
    assert.match((await post('status')).headers.get('location') ?? '', /notice=pending$/);
    if (scenario==='paid') {
      const poll=async()=> (await post('status',undefined,'application/json')).json();
      status='unavailable';
      assert.deepEqual(await poll(),{status:'unavailable'});
      assert.equal((await readFonepayIntent(f.db,target,body.orderNumber))?.qrBlockedAt,null);
      status='pending';
      assert.deepEqual(await poll(),{status:'pending'});
    }
    if (scenario==='paused') {
      process.env.FONEPAY_CHECKOUT_MODE='off';
      assert.equal((await post('qr')).status,400);
    }
    status = 'success';
    if (scenario!=='pilot') {
      const {env}=await import('cloudflare:workers');
      const secret='isolated-scheduled-payment-fixture-only';
      Object.assign(env,{ORDER_EMAIL_JOB_SECRET:secret});
      const job=await import('../app/api/jobs/order-automation/route');
      const run=(auth:string)=>job.POST(new Request('http://localhost:3018/api/jobs/order-automation',{
        method:'POST',headers:{authorization:'Bearer '+auth},
      }));
      assert.equal((await run('incorrect')).status,401);
      if(scenario==='dispute') {
        f.sqlite.prepare(`INSERT INTO order_fulfillment_holds(id,order_item_id,reason,source_type,source_id,prevents_preparation,prevents_handoff,started_at,review_due_at)
          SELECT 'dispute',id,'payment_dispute','test','test',1,1,1,1 FROM order_items WHERE order_id=?`).run(original.orderId);
      }
      if(scenario==='wrong amount') {
        paidAmount=((body.grandTotalPaisa-1)/100).toFixed(2);
        assert.equal((await run(secret)).status,503);
        assert.equal((await readFonepayIntent(f.db,target,body.orderNumber))?.orderPaymentStatus,'pending');
        paidAmount=amount;
        await post('status');
      }
      assert.equal((await run(secret)).status,200);
      assert.equal((await run(secret)).status,200);
      const saved=await readFonepayIntent(f.db,target,body.orderNumber);
      assert.equal(saved?.orderPaymentStatus,'paid');
      assert.equal(saved?.orderStatus,releases?'confirmed':'placed');
      assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM order_fulfillment_holds WHERE ended_at IS NULL').get()?.n,
        releases?0:scenario==='dispute'?2:1);
      assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM audit_logs WHERE action='payment.fonepay_released'").get()?.n,releases?1:0);
      assert.equal(paymentCount(),1);
      return;
    }
    paidAmount = ((body.grandTotalPaisa - 1) / 100).toFixed(2);
    assert.match((await post('status')).headers.get('location') ?? '', /notice=verify$/);
    assert.equal((await readFonepayIntent(f.db, target, body.orderNumber))?.orderPaymentStatus, 'pending');
    assert.equal((await readFonepayIntent(f.db, target, body.orderNumber))?.qrPayload, null);
    await post('qr');
    assert.equal(qrRequests, 1);
    assert.equal(paymentCount(), 1);

    paidAmount = amount;
    // The fixture has one SQLite connection. Serialize transaction entry as D1
    // does while allowing both checks to receive provider responses concurrently.
    let transaction = Promise.resolve();
    const database = {
      prepare: f.db.prepare.bind(f.db),
      batch(statements: D1PreparedStatement[]) {
        const next = transaction.then(() => f.db.batch(statements));
        transaction = next.then(() => undefined, () => undefined);
        return next;
      },
    } as D1Database;
    const refresh = () => checkFonepayPayment(database, target, body.orderNumber, client);
    const [paid, duplicate] = await Promise.all([refresh(), refresh()]);
    assert.deepEqual(paid, { status: 'paid', amountPaisa: body.grandTotalPaisa, orderNumber: body.orderNumber, referenceLabel: original.referenceLabel, traceId: '12345' });
    assert.deepEqual(duplicate, paid);
    assert.deepEqual(await refresh(), paid);
    assert.equal(paymentCount(), 1);
    assert.deepEqual(await readFonepayOrderProof(f.db, original.orderId), { id: original.paymentId, amountPaisa: body.grandTotalPaisa,
      paymentStatus: 'captured', paymentCount: 1, referenceLabel: original.referenceLabel, traceId: '12345' });
    assert.equal(f.sqlite.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE subject_id=? AND action='payment.fonepay_captured'").get(original.orderId)?.n, 1);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM order_response_portions WHERE order_id=?').get(original.orderId)?.n, 0);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM manual_payment_windows WHERE order_id=?').get(original.orderId)?.n, 0);
    assert.equal(f.sqlite.prepare(`SELECT COUNT(*) AS n FROM order_fulfillment_holds WHERE source_id=?
      AND source_type='fonepay_pilot' AND prevents_handoff=1 AND ended_at IS NULL`).get(original.orderId)?.n, 1);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    globalThis.publicCheckoutActor = null;
    globalThis.publicCheckoutEnvironment = undefined;
    f.dispose();
    await rm(directory, { recursive: true, force: true });
  }
});
