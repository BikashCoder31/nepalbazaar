import assert from 'node:assert/strict';
import { once } from 'node:events';
import { realpath } from 'node:fs/promises';
import { createServer } from 'node:net';
import { basename, dirname, resolve } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import mysql, { type RowDataPacket } from 'mysql2/promise';
import { assertLoopbackOrigin, safeChildEnvironment, withOwnedProcesses } from '../scripts/testing/verify-packaged-browser-gates.mjs';
import { stagingNativeFixture } from './helpers/staging-native-fixture';

void test('the packaged Help endpoint answers and respects provider pauses on MariaDB', {
  skip: process.env.HASTABAZAAR_CURRENT_ARTIFACT_NATIVE !== '1',
}, async t => {
  const fixture = await stagingNativeFixture();
  const root = await realpath(process.env.HASTABAZAAR_HELP_PACKAGE!);
  assert.equal(dirname(dirname(root)), resolve('.test-artifacts/t35'));
  assert.match(basename(dirname(root)), /^current-artifact-native-\d+$/);
  assert.equal(basename(root), 'package');
  const db = await mysql.createConnection(fixture);
  t.after(() => db.end());
  const [[count]] = await db.query<RowDataPacket[]>('SELECT COUNT(*) AS n FROM users');
  assert.equal(Number(count.n), 0, 'Help requires its own empty fixture');
  await db.query("INSERT INTO users(id,email,display_name,created_at,updated_at) VALUES ('help-owner','help@example.invalid','Help fixture',1,1)");

  const listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const address = listener.address();
  await new Promise<void>((done, reject) => listener.close(error => error ? reject(error) : done()));
  assert.ok(address && typeof address === 'object');
  const origin = assertLoopbackOrigin(`http://127.0.0.1:${address.port}`);
  const provider = new URL('./helpers/support-ai-offline.mjs', import.meta.url).href;
  await withOwnedProcesses(async owner => {
    const app = owner.start(process.execPath, ['--import', provider, 'app.cjs'], { cwd: root, env: {
      ...safeChildEnvironment(process.env), HOST: fixture.host, PORT: String(address.port),
      NODE_ENV: 'production', HASTABAZAAR_RUNTIME_ENV: 'production', APP_ORIGIN: origin,
      DB_HOST: fixture.host, DB_PORT: String(fixture.port), DB_NAME: fixture.database,
      DB_USER: fixture.user, DB_PASSWORD: fixture.password, EMAIL_DELIVERY_CONFIGURED: 'false',
      HASTABAZAAR_SUPPORT_AI_API_KEY: 'offline-help-fixture', HASTABAZAAR_SUPPORT_AI_MODEL: 'offline-help-model',
    } });
    const bound = () => app.output.includes(`[vinext] Production server running at ${origin}`);
    for (let i = 0; i < 150 && !bound(); i++) {
      assert.ok(!app.error && app.process.exitCode === null, 'Packaged Help server exited');
      await delay(200);
    }
    assert.ok(bound(), 'The packaged Help server must own its loopback address');
    const help = async (question?: string) => {
      const response = await fetch(origin + '/api/support/ai-replies', {
        redirect: 'error', signal: AbortSignal.timeout(10000),
        headers: { origin, 'Content-Type': 'application/json' },
        ...(question ? { method: 'POST', body: JSON.stringify({ question }) } : {}),
      });
      assert.equal(response.status, 200);
      assert.match(response.headers.get('cache-control') ?? '', /no-store/);
      return response.json();
    };
    assert.deepEqual(await help(), { available: false });
    assert.deepEqual(await help('Delivery charges?'), { status: 'off' });
    await db.query(`INSERT INTO business_setting_versions
      (id,setting_key,version,value_json,status,change_control,effective_from,reason,created_by,created_at,last_request_id)
      VALUES ('help-1','support_ai_replies_enabled',1,'true','published','simple',1,'Fixture only','help-owner',1,'help-request')`);
    assert.deepEqual(await help(), { available: true });
    assert.deepEqual(await help('Track my order for shopper@example.invalid'), { status: 'fallback' });
    const question = 'Where do I see delivery charges?';
    assert.deepEqual(await help(question), { status: 'answered', answer: 'Check the delivery charge at checkout.' });
    assert.deepEqual(await help(question), { status: 'limited' });
    assert.deepEqual(await help(), { available: false });
    assert.deepEqual(await help(question), { status: 'limited' });

    // Expire only this fictional pause so the next 429 must update the same row.
    const pause = 'support-ai-provider:help-1';
    await db.execute('UPDATE request_rate_limits SET expires_at=1 WHERE `key`=?', [pause]);
    assert.deepEqual(await help(), { available: true });
    assert.deepEqual(await help(question), { status: 'limited' });
    const [[row]] = await db.execute<RowDataPacket[]>('SELECT expires_at FROM request_rate_limits WHERE `key`=?', [pause]);
    assert.equal(Number(row.expires_at), Number.MAX_SAFE_INTEGER);
  });
});
