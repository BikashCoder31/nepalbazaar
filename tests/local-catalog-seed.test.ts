import test from 'node:test';
import assert from 'node:assert/strict';
import {
  accounts,
  products,
  seedEnvironment,
} from '../scripts/staging/seed-local-catalog.mjs';

void test('catalog seed refuses hosted, live and redirected contexts before opening storage', () => {
  for (const env of [
    { NODE_ENV: 'production' },
    { APP_ORIGIN: 'https://example.org' },
    { HASTABAZAAR_RUNTIME_ENV: 'test' },
    { DB_HOST: 'remote' },
    { HASTABAZAAR_MAIL_MODE: 'smtp' },
    { HASTABAZAAR_PAYMENT_MODE: 'live' },
    { HASTABAZAAR_STAGING_ROOT: '/tmp/elsewhere' },
  ]) {
    assert.throws(() => seedEnvironment(env));
  }
});

void test('local fixtures have distinct fictional identities and complete addresses', () => {
  assert.equal(accounts.length, 8);
  for (const key of ['email', 'phone'] as const)
    assert.equal(new Set(accounts.map((a) => a[key])).size, 8);
  for (const a of accounts) {
    assert.match(a.email, /^lt-[\w-]+@local\.hastabazaar\.test$/);
    assert.match(a.phone, /^98000\d{5}$/);
    for (const line of [a.pickupAddress, a.returnAddress]) {
      assert.match(line, /Lane, Ward [23]/);
      for (const field of [a.province, a.district, a.municipality])
        assert.ok(field && line.includes(field));
    }
  }
});

void test('fictional catalog covers price boundaries, orderability and independent options', () => {
  assert.equal(products.length, 36);
  const keys = products.flatMap((p) => p.skus);
  assert.equal(new Set(keys).size, 39);
  for (const key of keys) assert.match(key, /^LT-\d{3}(?:-[AB])?$/);
  for (const p of products)
    assert.ok(p.description.endsWith('\nLocal test item.'));
  assert.equal(products.filter((p) => p.madeToOrder).length, 2);
  assert.equal(products.filter((p) => p.state === 'available').length, 31);
  assert.equal(new Set(products.map((p) => p.category)).size, 8);
  for (const price of [150, 399, 400, 12000])
    assert.ok(products.some((p) => p.price === price && p.returnable));
  assert.ok(products.some((p) => p.price === 200 && !p.returnable));
});

void test('all addresses pass the current seller registration rule', async () => {
  const { registrationAddressIssue } =
    await import('../lib/sellers/registration-address');
  for (const a of accounts)
    assert.equal(
      registrationAddressIssue((k) => a[k]),
      undefined,
      a.key,
    );
});

void test('a rate-limited request waits for the full window before retrying', async () => {
  const { retryDelay } =
    await import('../scripts/staging/seed-local-catalog.mjs');
  assert.ok(retryDelay('48', 0) >= 48000);
  assert.ok(retryDelay('Thu, 01 Jan 1970 00:02:00 GMT', 1000) >= 119000);
  assert.ok(retryDelay(null, 0) >= 3600000);
});

void test('the client refuses off-site URLs and never follows redirects', async () => {
  const { localClient } =
    await import('../scripts/staging/seed-local-catalog.mjs');
  const calls: string[] = [];
  const client = localClient(async (url: URL, opts: RequestInit) => {
    calls.push(url.href);
    assert.equal(opts.redirect, 'manual');
    return new Response(null, {
      status: 307,
      headers: { Location: 'https://example.org' },
    });
  });
  await assert.rejects(client('//example.org/api'));
  await assert.rejects(client('/admin'));
  assert.deepEqual(calls, ['http://localhost:3018/admin']);
});

void test('occasions have product links without seasonal records and COD request IDs are stable', async () => {
  const { occasions, expected, orders, requestKey } =
    await import('../scripts/staging/seed-local-catalog.mjs');
  assert.equal(occasions.length, 5);
  for (const name of occasions)
    assert.ok(
      products.some((p) => p.state === 'available' && p.occasion === name),
    );
  assert.equal(expected.occasion_discovery, 0);
  assert.equal(expected.delivery_assignments, 0);
  const keys = orders.map((o) => requestKey(o.key));
  assert.deepEqual(
    keys,
    orders.map((o) => requestKey(o.key)),
  );
  assert.equal(new Set(keys).size, 9);
  for (const key of keys)
    assert.match(
      key,
      /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-a[\da-f]{3}-[\da-f]{12}$/,
    );
});

void test('a saved applicant signs in and a new applicant registers through the account continuation', async () => {
  const { authenticateApplicant } =
    await import('../scripts/staging/seed-local-catalog.mjs');
  for (const exists of [true, false]) {
    const calls: string[] = [];
    await authenticateApplicant(
      async (path: string, body: URLSearchParams) => {
        calls.push(path);
        assert.equal(body.has('confirm_password'), !exists);
        return '/auth/continue';
      },
      accounts[0],
      'fictional-test-value',
      exists,
      1,
    );
    assert.deepEqual(calls, [
      exists ? '/api/auth/login' : '/api/auth/register',
    ]);
  }
});
