import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { createHostedSessionForUser } from '../lib/auth/hosted-session';
import type { AccountSecurityEmailBindings } from '../lib/email/account-security';
import { totpAtCounter } from '../lib/security/crypto';
import { securityDatabase } from './helpers/security-database';

const origin = 'https://staging.example.test';
const email = 'owner@example.test';
const fixture = securityDatabase({ accountHistory: true });
let initialized = false;
let unavailable = false;
let delivered = '';
const mail: NonNullable<AccountSecurityEmailBindings['EMAIL']> = {
  configured: true,
  async send(message) {
    if (unavailable) throw new Error('Private transport error');
    assert.equal(message.to, email);
    const code = message.text.match(/\b\d{6}\b/)?.[0];
    assert.ok(code && message.html.includes(code));
    assert.ok([message.html, message.text].every(part => part.includes('10 minutes')));
    assert.ok(!message.subject.includes(code));
    delivered = code;
  },
};
const bindings = {
  DB: fixture.db, EMAIL: mail, APP_ORIGIN: origin,
  HASTABAZAAR_RUNTIME_ENV: 'production',
  HASTABAZAAR_SECURITY_KEY: Buffer.from(randomBytes(32)).toString('base64url'),
  SECURITY_POLICY: {
    async read() { return initialized; },
    async mark() { initialized = true; },
  },
};
Object.assign(globalThis, { firstPasswordFixture: bindings });
registerHooks({ resolve(specifier, parent, next) {
  if (specifier !== 'cloudflare:workers') return next(specifier, parent);
  return { url: 'data:text/javascript,export const env=globalThis.firstPasswordFixture', shortCircuit: true };
} });

void test('hosted first password uses both email formats, then requires authenticator and recovery confirmation', async () => {
  const { db, sqlite } = fixture;
  try {
    const { handleSecurityAction, securityStatus } = await import('../lib/security/controller');
    sqlite.prepare('INSERT INTO users VALUES (?,?,?,?,?,?)').run('owner', 'owner', email, 'Test owner', 'active', 1);
    sqlite.prepare('INSERT INTO user_roles VALUES (?,?)').run('owner', 'super_admin');
    sqlite.prepare('INSERT INTO account_email_verifications VALUES (?,?,?)').run('owner', email, Date.now());
    const cookies = new Map([['hastabazaar_session', await createHostedSessionForUser(db, 'owner')]]);
    const headers = () => ({
      origin, host: new URL(origin).host, 'content-type': 'application/json',
      cookie: Array.from(cookies, ([k, v]) => k + '=' + v).join('; '),
    });
    async function post(action: 'bootstrap' | 'setup' | 'confirm', body: object, expected = 200) {
      const request = new Request(origin + '/api/security/' + action, {
        method: 'POST', headers: headers(), body: JSON.stringify(body),
      });
      const response = await handleSecurityAction(request, action);
      assert.equal(response.status, expected, action);
      if (expected !== 200) assert.equal(response.headers.has('set-cookie'), false);
      for (const raw of response.headers.getSetCookie()) {
        const [name, value] = raw.split(';')[0].split('=');
        if (value) cookies.set(name, value);
        else cookies.delete(name);
      }
      return await response.json() as Record<string, unknown>;
    }
    unavailable = true;
    const failed = await post('bootstrap', { action: 'request' }, 503);
    assert.equal(failed.code, 'EMAIL_DELIVERY_FAILED');
    assert.ok(!JSON.stringify(failed).includes('Private transport error'));
    assert.equal(sqlite.prepare('SELECT count(*) n FROM user_credentials').get()!.n, 0);
    unavailable = false;
    const sent = await post('bootstrap', { action: 'request' });
    assert.equal(sent.localSimulation, false);
    assert.ok(delivered && !JSON.stringify(sent).includes(delivered) && !('code' in sent));
    const password = Buffer.from(randomBytes(24)).toString('hex');
    await post('bootstrap', { action: 'complete', code: delivered, password, confirmation: password });
    assert.ok(!cookies.has('hastabazaar_security_bootstrap'));
    const setup = await post('setup', { password });
    const { setupId, manualKey } = setup;
    assert.ok(typeof manualKey === 'string' && typeof setupId === 'string');
    const code = totpAtCounter(manualKey, Math.floor(Date.now() / 30_000));
    const checked = await post('confirm', { password, setupId, code });
    assert.ok(Array.isArray(checked.recoveryCodes) && checked.recoveryCodes.length === 10);
    assert.equal(initialized, false);
    await post('confirm', { password, setupId, acknowledge: true });
    assert.equal(initialized, true);
    const status = await securityStatus(new Request(origin + '/api/security/status', { headers: headers() }));
    const data = await status.json() as Record<string, unknown>;
    assert.equal(data.needsPassword, false);
    assert.equal(data.status, 'active');
    assert.equal(data.sessionVerified, true);
    await post('bootstrap', { action: 'request' }, 409);
  } finally {
    fixture.dispose();
    Reflect.deleteProperty(globalThis, 'firstPasswordFixture');
  }
});
