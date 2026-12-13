import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { NextRequest } from 'vinext/shims/server';
import type { NextRequest as AppRequest } from 'next/server';
import { adminSections } from '../components/admin/admin-sections';
import { getHostedIdentity } from '../lib/auth/hosted-session';
import { maintenanceResponse } from '../lib/operations/maintenance-response';
import { readMaintenanceWindow, readStaffIdleControl } from '../lib/operations/runtime-controls';
import { totpAtCounter } from '../lib/security/crypto';
import { MfaService } from '../lib/security/mfa';
import { SecurityStore } from '../lib/security/store';
import { securityDatabase } from './helpers/security-database';

declare global {
  var runtimeControlTestDb: D1Database | undefined;
  var runtimeControlTestActor: { id: string; role: string };
}
registerHooks({ resolve(specifier, context, next) {
  if (specifier === 'next/server') return next('vinext/shims/server', context);
  if (specifier === 'cloudflare:workers') return {
    url: 'data:text/javascript,export const env={get DB(){return globalThis.runtimeControlTestDb}}',
    shortCircuit: true,
  };
  if (specifier === '@/lib/auth/staff') return {
    url: 'data:text/javascript,' + encodeURIComponent(`
      export class StaffAuthorizationError extends Error { constructor(message,status){super(message);this.status=status;} }
      export function requireStaffApi(_,intent){
        const actor=globalThis.runtimeControlTestActor;
        if(intent.intendedActorId!==actor.id)throw new StaffAuthorizationError("Account changed",403);
        return actor;
      }`),
    shortCircuit: true,
  };
  return next(specifier, context);
}});

const origin = 'http://localhost:3018';
function request(path: string, init?: ConstructorParameters<typeof NextRequest>[1]) {
  return new NextRequest(origin + path, init) as unknown as AppRequest;
}
function fixture() {
  const f = securityDatabase();
  f.sqlite.exec(`CREATE TABLE staff_permission_profiles (user_id TEXT PRIMARY KEY,permissions_json TEXT);
    CREATE TABLE staff_permission_guards (id TEXT PRIMARY KEY,valid INTEGER CHECK(valid=1));
    CREATE TABLE audit_logs (id TEXT PRIMARY KEY,actor_id TEXT,action TEXT,subject_type TEXT,
      subject_id TEXT,reason TEXT,previous_json TEXT,next_json TEXT,created_at INTEGER);
    INSERT INTO users VALUES ('owner','owner','owner@example.test','Owner','active',0),
      ('operator','operator','admin@example.test','Operator','active',0);
    INSERT INTO user_roles VALUES ('owner','super_admin'),('operator','admin');`);
  globalThis.runtimeControlTestDb = f.db;
  globalThis.runtimeControlTestActor = { id: 'owner', role: 'super_admin' };
  return f;
}

function write(body: Record<string, unknown>, actor = 'owner', source = origin) {
  return request('/api/admin/runtime-controls', {
    method: 'POST',
    headers: { 'x-hastabazaar-actor': actor, 'content-type': 'application/json', origin: source },
    body: JSON.stringify(body),
  });
}

void test('Super Admin schedules, starts and ends maintenance while operations and sign-in stay available', async () => {
  const f = fixture();
  try {
    const { POST } = await import('../app/api/admin/runtime-controls/route');
    const { middleware } = await import('../middleware');
    const schedule = { action: 'schedule', revision: null, startsAt: Date.now() + 60_000, minutes: 20 };
    globalThis.runtimeControlTestActor = { id: 'operator', role: 'admin' };
    assert.equal((await POST(write(schedule, 'operator'))).status, 403);
    globalThis.runtimeControlTestActor = { id: 'owner', role: 'super_admin' };
    assert.equal((await POST(write(schedule, 'owner', 'https://example.invalid'))).status, 403);
    assert.equal((await POST(write({ ...schedule, minutes: 0 }))).status, 400);
    assert.equal((await POST(write(schedule))).status, 200);
    const scheduled = await readMaintenanceWindow(f.db);
    assert.ok(scheduled.value);
    assert.equal(await maintenanceResponse(f.db, request('/'), '/', scheduled.value.startsAt - 1), null);
    assert.equal((await maintenanceResponse(f.db, request('/'), '/', scheduled.value.startsAt))?.status, 503);
    assert.equal(await maintenanceResponse(f.db, request('/'), '/', scheduled.value.endsAt), null);

    assert.equal((await POST(write({ ...schedule, startsAt: null, revision: scheduled.revision }))).status, 200);
    const active = await readMaintenanceWindow(f.db);
    const storefront = await middleware(request('/shop', { headers: { accept: 'text/html' } }));
    assert.equal(storefront.status, 503);
    assert.equal(storefront.headers.get('cache-control'), 'no-store');
    assert.ok(Number(storefront.headers.get('retry-after')) > 0);
    assert.match(await storefront.text(), /Hastabazaar is being updated/);
    assert.equal((await middleware(request('/seller/products'))).status, 503);
    const checkout = await middleware(request('/api/checkout', { method: 'POST' }));
    assert.equal(checkout.status, 503);
    assert.deepEqual(await checkout.json(), { error: 'Shopping and Seller Studio will reopen when the maintenance window ends.',
      code: 'MAINTENANCE', endsAt: active.value?.endsAt });
    for (const path of ['/login', '/security', '/health', '/api/security/status', '/admin/runtime-controls', '/api/admin/runtime-controls', '/api/jobs/order-emails', '/api/webhooks/ncm/delivery']) {
      assert.equal((await middleware(request(path))).headers.get('x-middleware-next'), '1', path);
    }
    assert.equal((await POST(write({ action: 'end', revision: scheduled.revision }))).status, 409);
    assert.equal((await POST(write({ action: 'end', revision: active.revision }))).status, 200);
    assert.equal((await middleware(request('/shop'))).headers.get('x-middleware-next'), '1');
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS count FROM audit_logs').get()?.count, 3);
    assert.ok(adminSections('super_admin').some(section => section.tabs.some(tab => tab.href === '/admin/runtime-controls')));
    assert.ok(adminSections('admin').every(section => section.tabs.every(tab => tab.href !== '/admin/runtime-controls')));
  } finally {
    globalThis.runtimeControlTestDb = undefined;
    f.dispose();
  }
});

void test('the saved inactivity window applies to the owner and leaves the absolute and other staff limits in effect', async () => {
  const f = fixture();
  try {
    const { POST } = await import('../app/api/admin/runtime-controls/route');
    const now = Date.now();
    for (const user of ['owner', 'operator']) {
      const hash = createHash('sha256').update(user).digest('hex');
      f.sqlite.prepare('INSERT INTO user_sessions VALUES (?,?,?,?,?)')
        .run(hash, user, now + 30 * 86_400_000, now, now);
    }
    assert.equal((await POST(write({ action: 'idle', revision: null, minutes: 60, userId: 'operator' }))).status, 400);
    assert.equal((await POST(write({ action: 'idle', revision: null, minutes: 60 }))).status, 200);
    const owner = new Headers({ cookie: 'hastabazaar_session=owner' });
    const operator = new Headers({ cookie: 'hastabazaar_session=operator' });
    assert.equal((await readStaffIdleControl(f.db, 'owner')).value, 60);
    assert.equal((await getHostedIdentity(f.db, owner, now + 50 * 60_000, { activity: false }))?.userId, 'owner');
    assert.equal(await getHostedIdentity(f.db, owner, now + 60 * 60_000, { activity: false }), null);
    assert.equal(await getHostedIdentity(f.db, operator, now + 30 * 60_000, { activity: false }), null);
    f.sqlite.prepare("UPDATE user_sessions SET last_seen_at=? WHERE user_id='owner'").run(now + 8 * 3_600_000 - 1000);
    assert.equal(await getHostedIdentity(f.db, owner, now + 8 * 3_600_000, { activity: false }), null);
  } finally {
    globalThis.runtimeControlTestDb = undefined;
    f.dispose();
  }
});

void test('the personal timeout also applies after two-step verification', async () => {
  const f = fixture();
  try {
    const { POST } = await import('../app/api/admin/runtime-controls/route');
    const now = Date.now();
    const key = Buffer.from(randomBytes(32)).toString('base64url');
    const sessionHash = createHash('sha256').update('verified-owner').digest('hex');
    f.sqlite.prepare('INSERT INTO user_sessions VALUES (?,?,?,?,?)').run(sessionHash, 'owner', now + 8 * 3_600_000, now, now);
    const store = new SecurityStore(f.db, key);
    await store.initialize(['owner'], now);
    const mfa = new MfaService(store);
    const setup = await mfa.beginSetup({ userId: 'owner', sessionHash, now });
    await mfa.confirmSetup({ userId: 'owner', sessionHash, setupId: setup.setupId,
      code: totpAtCounter(setup.secret, Math.floor(now / 30_000)), now });
    await mfa.activateSetup({ userId: 'owner', sessionHash, setupId: setup.setupId,
      recoverySaved: true, passwordVerifiedAt: now, now });
    assert.equal((await POST(write({ action: 'idle', revision: null, minutes: 15 }))).status, 200);
    const headers = new Headers({ cookie: 'hastabazaar_session=verified-owner' });
    const options = { securityKey: key, activity: false };
    assert.ok(await getHostedIdentity(f.db, headers, now + 15 * 60_000 - 1, options));
    assert.equal(await getHostedIdentity(f.db, headers, now + 15 * 60_000, options), null);
  } finally {
    globalThis.runtimeControlTestDb = undefined;
    f.dispose();
  }
});
