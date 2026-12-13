import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { saveFormDraft, publishFormDraft } from '../../lib/db/repositories/form-catalog';
import { connectTestCourier, installOrderAutomationTables } from './automatic-order-fixture';
import { ncmDemoCheckoutFixture, reviewedRoutes } from './ncm-demo-checkout-fixture';

// Share the two-shop cart, but use the normal connected partner and its own rate API.
export async function ncmRateFixture(t: TestContext) {
  const f = await ncmDemoCheckoutFixture(t);
  globalThis.publicCheckoutNcmDemoToken = undefined;
  globalThis.publicCheckoutNcmDemoPickupBranches = undefined;
  const { env } = await import('cloudflare:workers');
  const options = {
    NCM_API_BASE_URL: 'http://127.0.0.1:3120',
    NCM_API_TOKEN: 'fixture-token',
    NCM_AUTO_BOOK_STAFF_ID: 'reviewer',
  };
  Object.assign(env, options);
  t.after(() => { for (const key of Object.keys(options)) Reflect.deleteProperty(env, key); });
  installOrderAutomationTables(f.sqlite);
  for (const formId of ['commerce.promo-quote', 'staff.parcel-control']) {
    const current = f.sqlite.prepare("SELECT MAX(version) n FROM form_config_versions WHERE form_id=? AND status='published'").get(formId);
    if (current?.n) continue;
    const settings = { formId, actorId: 'reviewer', actorRole: 'super_admin' as const, expectedPublishedVersion: 0,
      reason: 'Use the published form for this isolated delivery check.', now: Date.now() };
    const draft = await saveFormDraft(f.db, { ...settings, config: {formId,fields:[]}, requestId: 'rates-form-' + formId });
    await publishFormDraft(f.db, { ...settings, draftId: draft.id, expectedDraftRevision: draft.revision, requestId: 'rates-publish-' + formId });
  }
  await connectTestCourier(f.db, 'registered');
  f.sqlite.exec(`UPDATE seller_profiles SET support_phone='9811111123' WHERE id IN ('registered','secondary');
    UPDATE ncm_partner_settings SET assigned_branches_json='["POKHARA","BIRGUNJ"]',
      branches_json='[{"name":"TINKUNE","district":"Kathmandu","areas":["Kathmandu"]}]';
    UPDATE ncm_pickup_branches SET branch='POKHARA';
    INSERT INTO ncm_pickup_branches SELECT id,'ncm',updated_at,'BIRGUNJ',1 FROM seller_operational_addresses
      WHERE seller_id='secondary' AND purpose='pickup';`);
  const charges = new Map([['POKHARA','170.00'],['BIRGUNJ','210.00']]);
  const requests: string[] = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    assert.equal(url.origin, options.NCM_API_BASE_URL);
    assert.equal(init?.method, 'GET');
    assert.equal(init?.body, undefined);
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Token fixture-token');
    if (url.pathname === '/api/v2/vendor/assigned-branches') return Response.json([...charges.keys()]);
    assert.equal(url.pathname, '/api/v1/shipping-rate');
    const branch = url.searchParams.get('creation')!;
    assert.deepEqual([...url.searchParams], [['creation',branch],['destination','TINKUNE'],['type','Pickup/Collect']]);
    requests.push(branch);
    const charge = charges.get(branch);
    return charge ? Response.json({charge}) : new Response('', {status:503});
  };
  const { ncmDemoQuotes: _demo, ...review } = f.body.reviewedQuote;
  const body = { ...f.body, reviewedQuote: { ...review, ncmQuotes: reviewedRoutes } };
  const preview = () => new Request('https://public-checkout.test/api/checkout/ncm-quote', {
    method: 'POST', headers: f.request().headers, body: JSON.stringify(f.body.address),
  });
  return { ...f, body, charges, requests, preview, options };
}
