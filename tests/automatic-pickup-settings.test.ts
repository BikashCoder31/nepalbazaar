import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { automaticPickupView, pickupRevisionForReady } from '../lib/delivery/pickup-policy';
import { ACTOR_INTENT_HEADER } from '../lib/http/actor-intent';
import { ncmRateFixture } from './helpers/ncm-rate-fixture';

async function setup(t: TestContext) {
  const { db, sqlite } = await ncmRateFixture(t);
  const { env } = await import('cloudflare:workers');
  Reflect.deleteProperty(env, 'NCM_AUTO_BOOK_STAFF_ID');
  Reflect.set(env, 'HB_NCM_WEIGHT_TARIFF', JSON.stringify({includedGrams:1000, extraBpsPerKg:5000, maxGrams:9000}));
  t.after(() => { Reflect.deleteProperty(env, 'HB_NCM_WEIGHT_TARIFF'); });
  const { POST } = await import('../app/api/admin/delivery-partners/ncm/route');
  const origin = 'https://public-checkout.test';
  const actor = 'reviewer';
  sqlite.prepare("UPDATE users SET auth_subject=? WHERE id=?").run(actor, actor);
  globalThis.publicCheckoutActor = {userId:actor, authSubject:actor, email:'reviewer@local.hastabazaar.test'};
  const view = () => automaticPickupView(db, env, 'ncm');
  const submit = (body: unknown, intent = actor, site = origin) => POST(new Request(
    origin + '/api/admin/delivery-partners/ncm', { method:'POST', body:JSON.stringify(body),
      headers:{'content-type':'application/json', origin:site, ...(intent ? {[ACTOR_INTENT_HEADER]:intent} : {})} }));
  const enable = {action:'automatic-pickup', partnerId:'ncm', enabled:true, expectedRevision:null, requestId:'enable'};
  const history = () => sqlite.prepare("SELECT actor_id,command_result_json FROM audit_logs WHERE action='ncm.automatic_pickup' ORDER BY rowid").all();
  return { db, env, sqlite, view, submit, enable, history };
}

void test('only a signed-in Super Admin can change pickup, with an exact request and current switch', async t => {
  const { submit, view, enable, sqlite, history } = await setup(t);
  assert.deepEqual(await view(), {enabled:false, revision:null, blockedReason:null});
  assert.equal((await submit(enable, 'reviewer', 'https://elsewhere.test')).status, 403);
  assert.equal((await submit(enable, 'other')).status, 403);
  assert.equal((await submit(enable, '')).status, 403);
  for (const body of [{ ...enable, actorId:'reviewer' }, { ...enable, enabled:'true' },
    { ...enable, expectedRevision:undefined }, { ...enable, expectedRevision:0 }])
    assert.equal((await submit(body)).status, 400);
  sqlite.exec("UPDATE user_roles SET role='admin' WHERE user_id='reviewer' AND role='super_admin'");
  assert.equal((await submit(enable)).status, 403);
  assert.deepEqual(history(), []);
  assert.equal((await view()).enabled, false);
});

void test('a lost reply or old browser tab cannot reverse a later decision, even if NCM disconnects', async t => {
  const { submit, view, enable, db, env, sqlite, history } = await setup(t);
  const response = await submit(enable);
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const state = await view();
  assert.equal(state.enabled, true);
  assert.ok(state.revision);
  assert.equal(await pickupRevisionForReady(db, env), state.revision);
  assert.deepEqual(await response.json(), { ok:true, pickup:state });
  assert.deepEqual(await (await submit(enable)).json(), { ok:true, pickup:state });
  assert.equal((await submit({...enable, requestId:'stale'})).status, 409);
  sqlite.exec("UPDATE ncm_partner_settings SET connected_at=NULL WHERE partner_id='ncm'");
  assert.ok((await view()).blockedReason);
  assert.equal(await pickupRevisionForReady(db, env), undefined);
  const off = {...enable, requestId:'disable', expectedRevision:state.revision, enabled:false};
  assert.equal((await submit(off)).status, 200);
  const stopped = await view();
  assert.equal(stopped.enabled, false);
  assert.notEqual(stopped.revision, state.revision);
  assert.deepEqual(await (await submit(enable)).json(), { ok:true, pickup:stopped });
  assert.equal((await submit({...enable, requestId:'old-tab', expectedRevision:state.revision})).status, 409);
  assert.deepEqual(history().map(row => [row.actor_id, JSON.parse(String(row.command_result_json))]), [
    ['reviewer', {enabled:true, revision:state.revision, previousRevision:null}],
    ['reviewer', {enabled:false, revision:stopped.revision, previousRevision:state.revision}],
  ]);
  assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM ncm_bookings').get()?.n, 0);
});

void test('an untested courier, missing tariff or competing pickup job cannot authorize a booking', async t => {
  const { submit, enable, sqlite, db, env, view, history } = await setup(t);
  for (const overrides of [{NCM_API_TOKEN:'other'}, {NCM_AUTO_BOOK_STAFF_ID:'reviewer'},
    {HB_NCM_WEIGHT_TARIFF:'{}'}, {NCM_DEMO_API_TOKEN:'demo'}]) {
    const state = await automaticPickupView(db, {...env, ...overrides}, 'ncm');
    assert.ok(state.blockedReason);
  }
  sqlite.exec("UPDATE ncm_partner_settings SET delivery_type='Branch2Door'");
  assert.ok((await view()).blockedReason);
  assert.equal((await submit(enable)).status, 409);
  assert.deepEqual(history(), []);
});
