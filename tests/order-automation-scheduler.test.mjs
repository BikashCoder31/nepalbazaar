import assert from 'node:assert/strict';
import test from 'node:test';
import { runNcmUpdates, runOrderAutomation } from '../scripts/run-order-automation.mjs';

const env = {
  HASTABAZAAR_RUNTIME_ENV: 'production',
  APP_ORIGIN: 'https://hastabazaar.com',
  ORDER_EMAIL_JOB_SECRET: 'fictional-scheduler-test-never-networked',
};

void test('scheduler refuses a local preview, wrong site or missing job secret before any request', async () => {
  let calls = 0;
  for (const override of [
    { HASTABAZAAR_RUNTIME_ENV: 'local_staging' },
    { APP_ORIGIN: 'https://example.invalid' },
    { ORDER_EMAIL_JOB_SECRET: '' },
  ]) {
    await assert.rejects(
      runOrderAutomation({ ...env, ...override }, async () => {
        calls++;
      }),
      /private job settings/,
    );
  }
  assert.equal(calls, 0);
});

void test('one scheduled check accepts only the job summary and keeps unexpected data out of logs', async () => {
  let calls = 0;
  const result = await runOrderAutomation(env, async (url, options) => {
    calls++;
    assert.equal(url, env.APP_ORIGIN + '/api/jobs/order-automation');
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    assert.equal(
      options.headers.authorization,
      'Bearer ' + env.ORDER_EMAIL_JOB_SECRET,
    );
    return Response.json({
      ok: true,
      payments: 'pending',
      pickup: { booked: 1, review: 2 },
      extra: 'private',
    });
  });
  assert.equal(calls, 1);
  assert.deepEqual(result, { payments: 'pending', booked: 1, review: 2 });
});

void test('scheduler rejects redirects, incomplete replies and partial job failures', async () => {
  for (const response of [
    new Response(null, { status: 302 }),
    Response.json({ ok: true }),
    Response.json(
      { ok: false, payments: 'unavailable', pickup: { booked: 0, review: 0 } },
      { status: 503 },
    ),
  ]) {
    await assert.rejects(runOrderAutomation(env, async () => response));
  }
});

void test('the delivery check uses only the protected NCM job and returns counts without private fields', async () => {
  const summary = { checked: 1, processed: 0, deferred: false };
  const reply = { ...summary, ok: true, enabled: true, extra: 'private' };
  const result = await runNcmUpdates(env, async (url, options) => {
    assert.equal(url, env.APP_ORIGIN + '/api/jobs/ncm-updates');
    assert.equal(options.redirect, 'error');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.authorization, 'Bearer ' + env.ORDER_EMAIL_JOB_SECRET);
    return Response.json(reply);
  });
  assert.deepEqual(result, summary);
  for (const overrides of [{ enabled: false }, { ok: false }, { processed: -1 }, { checked: 'private' }, { deferred: null }])
    await assert.rejects(runNcmUpdates(env, async () => Response.json({ ...reply, ...overrides })));
  await assert.rejects(runNcmUpdates({ ...env, APP_ORIGIN: 'http://localhost:3018' }, () => assert.fail()), /private job settings/);
});

