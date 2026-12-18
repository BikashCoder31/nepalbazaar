import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { chmod, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createLocalEnvironment } from '../scripts/start-local.mjs';
import { loadFonepaySigningKey, readFonepayPilotConfig, readMerchant } from '../lib/payments/fonepay-checkout-config';
import { createFonepayCheckoutClient, FonepayCheckoutError } from '../lib/payments/fonepay-checkout-v2';
import { fictionalFonepayQr } from './helpers/fictional-fonepay-qr';

const origin = 'https://thirdparty-merchantapi.fonepay.com';
const path = '/api/merchant/third-party/v2';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const terminalId = '1234567890123456';
const referenceLabel = 'HBTEST789';
const order = { amountPaisa: 1245, billId: 'HB-TEST-789', referenceLabel };
const qr = fictionalFonepayQr(terminalId, '12.45', referenceLabel);
const success = {
  prn: referenceLabel,
  merchantCode: terminalId,
  paymentStatus: 'success',
  fonepayTraceId: 3301232,
  requestedAmount: '12.45',
  totalTransactionAmount: '12.45',
};

function fixture(respond: (endpoint: string) => Response, accessToken: unknown = 'fictional-token') {
  const requests: string[] = [];
  const client = createFonepayCheckoutClient({ username: 'fictional-user', password: 'fictional-password', terminalId, privateKey }, async (url, init) => {
    const endpoint = url.toString().replace(`${origin}${path}`, '');
    const headers = new Headers(init?.headers);
    const raw = init?.body;
    const body = typeof raw === 'string' ? JSON.parse(raw) : undefined;
    assert.equal(url.toString(), `${origin}${path}${endpoint}`);
    assert.equal(init?.redirect, 'error');
    requests.push(endpoint);
    switch (endpoint) {
      case '/login':
        assert.equal(headers.get('authorization'), 'Basic ' + Buffer.from('fictional-user:fictional-password').toString('base64'));
        assert.deepEqual(body, { username: 'fictional-user', password: 'fictional-password' });
        break;
      case '/generate-intent-qr':
        assert.deepEqual(body, { amount: 12.45, billId: order.billId, terminalId, paymentMode: 'QR', referenceLabel, qrType: 'INTENT_QR' });
        break;
      case '/thirdPartyDynamicQrGetStatus':
        assert.deepEqual(body, { terminalId, referenceLabel });
        break;
      case '/banks/list':
        assert.equal(init?.method, 'GET');
        assert.equal(headers.get('paymentmode'), 'INTENT');
        assert.equal(headers.has('mobileno'), false);
        assert.equal(raw, undefined);
        break;
      default:
        assert.fail(`Unexpected test endpoint ${endpoint}`);
    }
    if (endpoint !== '/login') assert.equal(headers.get('authorization'), 'Bearer fictional-token');
    if (endpoint !== '/banks/list') {
      assert.equal(init?.method, 'POST');
      assert.equal(headers.get('content-type'), 'application/json');
      assert.equal(typeof raw, 'string');
      assert.equal(verify('RSA-SHA256', Buffer.from(raw), publicKey, Buffer.from(headers.get('signature') ?? '', 'base64')), true);
    }
    return endpoint === '/login'
      ? Response.json({ accessToken, tokenType: 'Bearer', expiresIn: 60 })
      : respond(endpoint);
  });
  return { client, requests };
}

void test('accepts the documented Bearer prefix once across QR generation and payment checks', async () => {
  const { client, requests } = fixture(endpoint => endpoint === '/generate-intent-qr'
    ? Response.json({ status: 'Success', prn: referenceLabel, qrString: qr, qrDisplayName: 'Fictional merchant' })
    : Response.json(success), 'Bearer fictional-token');
  assert.equal((await client.generateQr(order)).qrString, qr);
  assert.deepEqual(await client.getStatus(order), { status: 'success', traceId: '3301232' });
  assert.deepEqual(requests, ['/login', '/generate-intent-qr', '/thirdPartyDynamicQrGetStatus']);
});

void test('two NPR 220 bills have distinct QRs and cannot confirm one another', async () => {
  const first = { amountPaisa: 22_000, billId: 'TEST-A', referenceLabel: 'TESTREF1' };
  const next = { amountPaisa: 22_000, billId: 'TEST-B', referenceLabel: 'TESTREF2' };
  const qrFor = (bill: typeof first) => fictionalFonepayQr(terminalId, '220.00', bill.referenceLabel);
  let stale = false;
  const client = createFonepayCheckoutClient({
    username: 'fixture', password: 'fixture', terminalId, privateKey,
  }, async (url, init) => {
    if (url.endsWith('/login')) return Response.json({ accessToken: 'fixture', tokenType: 'Bearer', expiresIn: 60 });
    assert.ok(typeof init.body === 'string');
    const body = JSON.parse(init.body);
    const bill = body.referenceLabel === first.referenceLabel ? first : next;
    assert.equal(body.referenceLabel, bill.referenceLabel);
    if (url.endsWith('/generate-intent-qr')) {
      assert.equal(body.amount, 220);
      assert.equal(body.billId, bill.billId);
      return Response.json({ status: 'Success', prn: bill.referenceLabel,
        qrString: qrFor(stale ? first : bill), qrDisplayName: 'Fictional merchant' });
    }
    assert.ok(url.endsWith('/thirdPartyDynamicQrGetStatus'));
    return Response.json({ ...success, requestedAmount: '220.00', totalTransactionAmount: '220.00',
      prn: first.referenceLabel });
  });
  const original = await client.generateQr(first);
  const replacement = await client.generateQr(next);
  assert.notEqual(original.qrString, replacement.qrString);
  stale = true;
  await assert.rejects(client.generateQr(next), { code: 'invalid_evidence' });
  await assert.rejects(client.getStatus(next), { code: 'invalid_evidence' });
});

void test('rejects malformed login responses before sending an authenticated request', async () => {
  for (const value of [null, 123, '', 'Bearer ', 'Bearer  fictional-token', 'Bearer Bearer fictional-token',
    'Bearer fictional-token\n', 'Bearer fictional-token\r\nOther: header', 'Basic fictional-token',
    'Bearer ' + 'a'.repeat(8193)]) {
    const { client, requests } = fixture(() => Response.json(success), value);
    await assert.rejects(client.getStatus(order), { code: 'invalid_evidence' });
    assert.deepEqual(requests, ['/login']);
  }
});

void test('signs the exact v2 JSON body, uses the confirmed endpoints and reuses an unexpired token', async () => {
  const { client, requests } = fixture(endpoint => {
    if (endpoint === '/generate-intent-qr') return Response.json({ status: 'Success', prn: referenceLabel, qrString: qr, qrDisplayName: 'Fictional merchant', terminalId: 501 });
    if (endpoint === '/banks/list') return Response.json({ bankDetails: [{ bankName: 'Fictional bank', bankCode: 'FBANK', intentScheme: 'FBANK://payment' }] });
    return Response.json(success);
  });
  assert.deepEqual(await client.generateQr(order), { qrString: qr, displayName: 'Fictional merchant' });
  assert.deepEqual(await client.listBanks(), [{ name: 'Fictional bank', code: 'FBANK', intentScheme: 'FBANK://payment' }]);
  assert.deepEqual(await client.getStatus(order), { status: 'success', traceId: '3301232' });
  assert.deepEqual(await client.getStatus(order), { status: 'success', traceId: '3301232' });
  assert.deepEqual(requests, ['/login', '/generate-intent-qr', '/banks/list', '/thirdPartyDynamicQrGetStatus', '/thirdPartyDynamicQrGetStatus']);
});

void test('the bank directory accepts payment paths with trailing slashes and omits unrelated app links', async () => {
  const directory = (intentScheme: string) => fixture(() => Response.json({
    bankDetails: [{ bankName: 'Fictional bank', bankCode: 'FBANK', intentScheme }],
  })).client.listBanks();
  const bank = { name: 'Fictional bank', code: 'FBANK' };
  assert.deepEqual(await directory('FBANK://payment/'), [{...bank, intentScheme:'FBANK://payment/'}]);
  assert.deepEqual(await directory('BankApp://payment/'), [bank]);
  for (const malformed of ['https://other.example/', 'FBANK://payment?extra', 'FBANK://payment/anything', '']) {
    await assert.rejects(directory(malformed), {code:'invalid_evidence'});
  }
});

void test('a matching no-record timeout is inconclusive and never proof of a failed or successful payment', async () => {
  const timeout = { ...success, paymentStatus: 'timeout', paymentMessage: 'Data not found.', fonepayTraceId: null };
  const check = (change: Record<string,unknown>) => fixture(() => Response.json({ ...timeout, ...change })).client.getStatus(order);
  assert.deepEqual(await check({}), { status:'pending', noRecord:true });
  for (const change of [
    { merchantCode:'OTHER' }, { prn:'OTHER' }, { requestedAmount:'12.44' }, { totalTransactionAmount:'0' },
    { fonepayTraceId:765 }, { fonepayTraceId:undefined }, { paymentMessage:'Transaction failed' }, { paymentStatus:'expired' },
  ]) await assert.rejects(check(change), {code:'invalid_evidence'});
});

void test('only reports success for exact reference, terminal, NPR amounts, and a transaction trace', async () => {
  for (const incorrect of [
    { totalTransactionAmount: '12.44' }, { requestedAmount: '12.46' }, { totalTransactionAmount: '12.450' },
    { prn: 'WRONG' }, { merchantCode: '9999999999999999' }, { fonepayTraceId: 0 }, { fonepayTraceId: undefined },
    { paymentStatus: 'unknown' },
  ]) {
    const { client } = fixture(() => Response.json({ ...success, ...incorrect }));
    await assert.rejects(client.getStatus(order), { code: 'invalid_evidence' });
  }
  for (const status of ['pending', 'failed'] as const) {
    const { client } = fixture(() => Response.json({ ...success, paymentStatus: status, fonepayTraceId: null, totalTransactionAmount: null }));
    assert.deepEqual(await client.getStatus(order), { status });
  }
});

void test('refuses wrong QR evidence and sends a duplicate reference request only once', async () => {
  for (const incorrect of [{ prn: 'DIFFERENT' }, { qrString: fictionalFonepayQr(terminalId, '12.46', referenceLabel) },
    { qrString: fictionalFonepayQr(terminalId, '12.45', 'MISMATCH1') },
    { qrString: fictionalFonepayQr('9999999999999999', '12.45', referenceLabel) },
    { qrString: qr.replace('524', '840') }, { qrString: qr.slice(0, -4) + '0000' }]) {
    const { client } = fixture(() => Response.json({ status: 'Success', prn: referenceLabel, qrString: qr, qrDisplayName: 'Fictional merchant', ...incorrect }));
    await assert.rejects(client.generateQr(order), { code: 'invalid_evidence' });
  }
  const { client, requests } = fixture(() => Response.json({ message: 'Duplicate reference label', status: 409 }, { status: 409 }));
  await assert.rejects(client.generateQr(order), (error: unknown) => error instanceof FonepayCheckoutError && error.code === 'duplicate_reference');
  assert.deepEqual(requests, ['/login', '/generate-intent-qr']);
});

void test('the production pilot requires the canonical runtime and a protected encrypted key', async () => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'hastabazaar-fonepay-test-')));
  try {
    const keyPath = join(directory, 'fictional.encrypted.pem');
    const environment = {
      NODE_ENV: 'production', HASTABAZAAR_RUNTIME_ENV: 'production', APP_ORIGIN: 'https://hastabazaar.com',
      FONEPAY_CHECKOUT_MODE: 'restricted', FONEPAY_CHECKOUT_TEST_BUYER_ID: 'fixture-buyer',
      FONEPAY_CHECKOUT_MAX_PAISA: '1245',
      FONEPAY_CHECKOUT_TEST_PRODUCT_ID: 'fixture-product', FONEPAY_USERNAME: 'fixture-user',
      FONEPAY_PASSWORD: 'fixture-password', FONEPAY_TERMINAL_ID: terminalId,
      FONEPAY_PRIVATE_KEY_PATH: keyPath, FONEPAY_PRIVATE_KEY_PASSPHRASE: 'fixture-key-passphrase',
    };
    const encrypted = privateKey.export({ format: 'pem', type: 'pkcs8', cipher: 'aes-256-cbc', passphrase: 'fixture-key-passphrase' });
    await writeFile(keyPath, encrypted, { mode: 0o600 });
    const config = readFonepayPilotConfig(environment);
    assert.ok(config);
    assert.equal(config.buyerId, 'fixture-buyer');
    assert.equal(config.productId, 'fixture-product');
    assert.equal((await loadFonepaySigningKey(config)).asymmetricKeyType, 'rsa');
    assert.equal(readFonepayPilotConfig({ ...environment, APP_ORIGIN: 'https://staging.hastabazaar.com' }), null);
    assert.equal(readFonepayPilotConfig({ ...environment, HASTABAZAAR_RUNTIME_ENV: 'local_staging' }), null);
    assert.equal(readFonepayPilotConfig({ ...environment, FONEPAY_CHECKOUT_MODE: 'off' }), null);
    assert.equal(readFonepayPilotConfig({ ...environment, FONEPAY_CHECKOUT_TEST_PRODUCT_ID: '' }), null);
    assert.throws(() => createLocalEnvironment({ FONEPAY_PASSWORD: 'fictional' }), /FONEPAY_PASSWORD/);
    await chmod(keyPath, 0o644);
    await assert.rejects(loadFonepaySigningKey(config), { code: 'configuration' });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

void test('staging is a separate restricted window and can only check existing payments after it closes', () => {
  const start = Date.now();
  const env = {
    NODE_ENV:'production', HASTABAZAAR_RUNTIME_ENV:'production', APP_ORIGIN:'https://staging.hastabazaar.com',
    DB_NAME:'hastabaz_staging', DB_HOST:'localhost', DB_PORT:'3306', DB_USER:'hastabaz_stageapp',
    FONEPAY_CHECKOUT_MODE:'staging-restricted', FONEPAY_STAGING_APPROVED_ORIGIN:'https://staging.hastabazaar.com',
    FONEPAY_STAGING_STARTED_AT:String(start), FONEPAY_AUTO_RELEASE:'off', FONEPAY_USERNAME:'fixture',
    FONEPAY_PASSWORD:'fixture', FONEPAY_TERMINAL_ID:terminalId, FONEPAY_PRIVATE_KEY_PATH:join(tmpdir(),'fixture.pem'),
    FONEPAY_PRIVATE_KEY_PASSPHRASE:'fixture', FONEPAY_CHECKOUT_TEST_BUYER_ID:'buyer',
    FONEPAY_CHECKOUT_TEST_PRODUCT_ID:'product', FONEPAY_CHECKOUT_MAX_PAISA:'1245',
  };
  const pilot = readFonepayPilotConfig(env);
  assert.ok(pilot && !pilot.autoRelease && !pilot.publicCheckout && !pilot.paused);
  assert.equal(pilot.stagingUntil, start + 1_800_000);
  for (const bad of [
    {APP_ORIGIN:'https://hastabazaar.com'}, {APP_ALLOWED_ORIGINS:'https://example.test'},
    {FONEPAY_STAGING_APPROVED_ORIGIN:''}, {FONEPAY_STAGING_STARTED_AT:''},
    {FONEPAY_STAGING_STARTED_AT:String(start+86400000)}, {FONEPAY_CHECKOUT_MODE:'public'},
    {FONEPAY_CHECKOUT_MODE:'restricted'}, {FONEPAY_CHECKOUT_MODE:'off'}, {FONEPAY_AUTO_RELEASE:'on'},
    {NODE_ENV:'development'}, {HASTABAZAAR_RUNTIME_ENV:'local_staging'}, {HASTABAZAAR_PAYMENT_MODE:'simulated'},
    {DB_HOST:'remote'}, {DB_PORT:'3307'}, {DB_NAME:'other'}, {DB_USER:'other'}, {NCM_AUTO_BOOK_STAFF_ID:'staff'},
    {NCM_API_BASE_URL:'https://courier.invalid'}, {FONEPAY_CHECKOUT_TEST_BUYER_ID:' '},
    {FONEPAY_CHECKOUT_TEST_PRODUCT_ID:''}, {FONEPAY_CHECKOUT_MAX_PAISA:'99'},
    {FONEPAY_CHECKOUT_MODE:'restricted', APP_ORIGIN:'https://hastabazaar.com'},
  ]) assert.equal(readMerchant({...env,...bad},true),null, Object.keys(bad).join(','));
  for (const change of [{FONEPAY_CHECKOUT_MODE:'staging-status'}, {FONEPAY_STAGING_STARTED_AT:String(start-1_800_001)}]) {
    assert.equal(readMerchant({...env,...change}),null);
    const status = readMerchant({...env,...change},true);
    assert.ok(status?.paused && !status.publicCheckout && !status.autoRelease);
    assert.equal(status.buyerId,env.FONEPAY_CHECKOUT_TEST_BUYER_ID);
    assert.equal(status.productId,env.FONEPAY_CHECKOUT_TEST_PRODUCT_ID);
  }
});

void test('a failed response with conflicting cash, trace or amount cannot authorize another payment', async()=>{
 for(const incorrect of [{requestedAmount:'1.00'}, {fonepayTraceId:79023}, {totalTransactionAmount:'12.45'}]){
   const {client}=fixture(()=>Response.json({...success,paymentStatus:'failed',totalTransactionAmount:null,fonepayTraceId:null,...incorrect}));
   await assert.rejects(client.getStatus(order),(e:unknown)=>e instanceof FonepayCheckoutError && e.code==='invalid_evidence');
 }
});
