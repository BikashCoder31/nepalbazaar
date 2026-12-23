import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test, { type TestContext } from 'node:test';
import { createBusinessSettingDraft, publishBusinessSettingDraft } from '../lib/db/repositories/business-settings';
import { saveProductWorkspace } from '../lib/products/intake-workspace';
import { uploadProductIntakeMedia } from '../lib/products/intake-media';
import { listingAiUsage, listingAiConfig } from '../lib/products/listing-ai';
import { reserveListingAi } from '../lib/products/listing-ai-usage';
import { sharp } from '../lib/reviews/image-processor';
import { completeVersionFixture } from './helpers/complete-version-fixture';

declare global {
  var listingTestDb: D1Database;
  var listingTestMedia: R2Bucket | undefined;
  var listingTestOwner: { userId: string; sellerId: string; authSubject: string } | null;
}
registerHooks({
  resolve(specifier, context, next) {
    const code = specifier === 'cloudflare:workers'
      ? 'export const env={get DB(){return globalThis.listingTestDb},get MEDIA(){return globalThis.listingTestMedia}}'
      : specifier === '@/lib/auth/seller-center'
        ? `export class SellerCenterAuthorizationError extends Error {status=401}
           export async function requireSellerCenterApi(){
             if(!globalThis.listingTestOwner)throw new SellerCenterAuthorizationError('Sign in');
             return globalThis.listingTestOwner;
           }` : null;
    return code ? { url: 'data:text/javascript,' + encodeURIComponent(code), shortCircuit: true } : next(specifier, context);
  },
});

const owner = { userId: 'registered-owner', sellerId: 'registered', authSubject: 'registered-owner' };
const url = 'http://localhost:3018/api/seller/product-intakes/listing-ai';
const notes = 'Blue clay mug. One mug. Hand wash. Price NPR 450. Stock 6.';
const fields = {
  nameEn: 'Blue clay mug', descriptionEn: 'Blue clay mug. Hand wash.', unitContents: 'One mug',
  materials: 'clay', colour: 'Blue', careInstructions: 'Hand wash', category: 'Pottery',
};
function provider(data: object = fields) {
  return Response.json({ status: 'completed', output: [
    { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: JSON.stringify(data) }] },
  ] });
}

async function setup(t: TestContext, enabled = true) {
  const f = await completeVersionFixture();
  t.after(() => f.dispose());
  globalThis.listingTestDb = f.db;
  globalThis.listingTestOwner = owner;
  globalThis.listingTestMedia = undefined;
  const previous = process.env;
  process.env = { ...previous, APP_ORIGIN: new URL(url).origin, APP_ALLOWED_ORIGINS: '',
    HASTABAZAAR_LISTING_AI_API_KEY: 'fake-listing-key', HASTABAZAAR_LISTING_AI_MODEL: 'fake-listing-model',
    HASTABAZAAR_SUPPORT_AI_API_KEY: 'fake-help-key', HASTABAZAAR_SUPPORT_AI_MODEL: 'fake-help-model' };
  t.after(() => { process.env = previous; });
  const calls: string[] = [];
  const mock = { reply: async () => provider() };
  t.mock.method(globalThis, 'fetch', async (target: string, request: RequestInit) => {
    assert.equal(typeof request.body, 'string');
    calls.push(request.body as string);
    assert.equal(target, 'https://api.openai.com/v1/responses');
    return mock.reply();
  });
  const route = await import('../app/api/seller/product-intakes/listing-ai/route');
  f.sqlite.exec(`DELETE FROM seller_restrictions WHERE seller_id='registered';
    INSERT INTO categories(id,slug,name_en,is_active,sort_order,created_at,updated_at)
      VALUES ('cup-kind','pottery','Pottery',1,1,1,1),('hidden-kind','old','Old hidden category',0,2,1,1)`);
  const ctx = { actorId: owner.userId, requestId: 'create-ai-draft', expectedRevision: null, now: f.now };
  const input = { sellerId: owner.sellerId, draftId: null, categoryId: null, answers: { nameEn: 'Untouched title' },
    offers: { axes: [], offers: [] }, mediaIds: [], privateReview: { note: 'DO NOT SHARE', licenceReference: 'PRIVATE-LICENCE' } };
  const saved = await saveProductWorkspace(f.db, ctx, input);
  const ref = { draftId: saved.id, versionId: saved.versionId, expectedRevision: String(saved.revision) };
  let tick = Date.now() - 10_000;
  async function publish(key: 'seller_listing_ai_enabled' | 'seller_listing_ai_daily_shop_limit' |
    'seller_listing_ai_daily_limit' | 'support_ai_replies_enabled', value: number | boolean) {
    const common = { actorId: 'reviewer', reason: 'Check the fictional AI request settings', now: ++tick };
    const draft = await createBusinessSettingDraft(f.db, { ...common, key, value, requestId: crypto.randomUUID() });
    await publishBusinessSettingDraft(f.db, { ...common, id: draft.id, expectedRevision: draft.revision,
      effectiveFrom: tick, requestId: crypto.randomUUID() });
    return draft.id;
  }
  const enable = () => publish('seller_listing_ai_enabled', true);
  const settingVersion = enabled ? await enable() : null;
  const post = (data: object, headers = {}) => route.POST(new Request(url, {
    method: 'POST', headers: { origin: new URL(url).origin, 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ ...ref, requestId: crypto.randomUUID(), ...data }),
  }));
  const suggest = (extra: object = {}, headers = {}) => post({ action: 'suggest', notes, ...extra }, headers);
  const check = (extra: object = {}) => post({ action: 'check', settingVersion, ...extra });
  const available = async () => (await route.GET(new Request(url))).json();
  return { ...f, input, ref, ctx, saved, calls, mock, publish, enable, settingVersion, suggest, check, available };
}

void test('listing help defaults off independently of Help and requires a complete server configuration', async t => {
  const f = await setup(t, false);
  await f.publish('support_ai_replies_enabled', true);
  assert.deepEqual(await f.available(), { available: false });
  assert.equal((await f.suggest()).status, 409);
  await f.enable();
  assert.deepEqual(await f.available(), { available: true });
  delete process.env.HASTABAZAAR_LISTING_AI_API_KEY;
  assert.equal(listingAiConfig(), null);
  assert.equal((await f.suggest()).status, 503);
  delete process.env.HASTABAZAAR_LISTING_AI_MODEL;
  assert.deepEqual(listingAiConfig(), { apiKey: 'fake-help-key', model: 'fake-help-model' });
  assert.equal(f.calls.length, 0);
});

void test('seller-only route rejects cross-site calls, private data, forbidden actions, stale drafts and inactive roles', async t => {
  const f = await setup(t);
  assert.equal((await f.suggest({}, { origin: 'https://other.test' })).status, 403);
  assert.equal((await f.suggest({}, { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await f.suggest({}, { 'X-Hastabazaar-Actor': 'another-account' })).status, 403);
  assert.equal((await f.suggest({}, { 'Content-Type': 'text/plain' })).status, 415);
  for (const value of [' ', 'x'.repeat(1001), 'seller@test.invalid', 'https://test.invalid', 'Call 98-0000-0001',
    '९८०००००००१', 'My bank account details', 'Private note for staff']) {
    assert.equal((await f.suggest({ notes: value })).status, 400);
  }
  for (const extra of [{ action: 'approve' }, { sellerId: 'maker' }, { privateReview: {} }, { includeCover: true },
    { coverId: 'photo' }, { coverUrl: 'https://test.invalid' }, { categoryId: 'hidden-kind' }]) {
    assert.equal((await f.suggest(extra)).status, 400);
  }
  assert.equal((await f.suggest({ versionId: 'other' })).status, 409);
  assert.equal((await f.suggest({ expectedRevision: '99' })).status, 409);
  assert.equal((await f.check({ categoryId: 'hidden-kind' })).status, 409);
  globalThis.listingTestOwner = null;
  assert.equal((await f.suggest()).status, 401);
  globalThis.listingTestOwner = { userId: 'maker-user', sellerId: 'maker', authSubject: 'maker-user' };
  assert.equal((await f.suggest()).status, 403);
  globalThis.listingTestOwner = owner;
  f.sqlite.exec("DELETE FROM user_roles WHERE user_id='registered-owner'");
  assert.equal((await f.suggest()).status, 403);
  assert.equal((await f.check()).status, 403);
  assert.equal(f.calls.length, 0);
  assert.deepEqual(await listingAiUsage(f.db), { requests: 0, errors: 0, shopLimit: 10, totalLimit: 100 });
});

void test('only seller notes go in the user message and applying suggestions rechecks the live switch and category', async t => {
  const f = await setup(t);
  const answer = await f.suggest();
  assert.equal(answer.status, 200, await answer.clone().text());
  assert.equal(answer.headers.get('cache-control'), 'no-store');
  const { category: _category, ...textFields } = fields;
  assert.deepEqual(await answer.json(), { settingVersion: f.settingVersion, suggestions: {
    ...textFields, price: '450', inventoryQuantity: '6', categoryId: 'cup-kind',
  } });
  const payload = JSON.parse(f.calls[0]);
  assert.equal(payload.store, false);
  assert.equal(payload.max_output_tokens, 600);
  assert.equal(payload.text.format.strict, true);
  assert.equal(payload.model, 'fake-listing-model');
  assert.deepEqual(payload.input, [{ role: 'user', content: [{ type: 'input_text', text: notes }] }]);
  assert.doesNotMatch(JSON.stringify(payload), /Untouched title|DO NOT SHARE|PRIVATE-LICENCE|registered-owner|Old hidden category|cup-kind/);
  assert.deepEqual(await (await f.check({ categoryId: 'cup-kind' })).json(), { ok: true });
  f.sqlite.exec("UPDATE categories SET is_active=0 WHERE id='cup-kind'");
  assert.equal((await f.check({ categoryId: 'cup-kind' })).status, 409);
  await f.publish('seller_listing_ai_enabled', false);
  assert.equal((await f.check()).status, 409);
  await f.enable();
  assert.equal((await f.check()).status, 409);
  assert.equal(f.calls.length, 1);
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM product_intake_workspace_versions').get()?.n, 1);
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM product_intake_cases').get()?.n, 0);
  assert.doesNotMatch(JSON.stringify(f.sqlite.prepare('SELECT * FROM request_rate_limits').all()), /registered|clay mug|fake-listing/);
});

void test('a cover needs fresh consent and must be the first attached photo, resized and stripped of metadata', async t => {
  const f = await setup(t);
  const store = new Map<string, { bytes: ArrayBuffer; customMetadata: Record<string, string> }>();
  const reads: string[] = [];
  const bucket = {
    async head(key: string) {
      const file = store.get(key);
      return file && { size: file.bytes.byteLength, customMetadata: file.customMetadata };
    },
    async put(key: string, bytes: ArrayBuffer, options: { customMetadata: Record<string, string> }) {
      store.set(key, { bytes, customMetadata: options.customMetadata });
    },
    async get(key: string) {
      reads.push(key);
      const file = store.get(key)!;
      return { size: file.bytes.byteLength, body: new Blob([file.bytes]).stream(), customMetadata: file.customMetadata };
    },
  } as unknown as R2Bucket;
  globalThis.listingTestMedia = bucket;
  const source = await sharp({ create: { width: 1024, height: 768, channels: 3, background: '#2372ad' } })
    .withExif({ IFD0: { Artist: 'PRIVATE PHOTOGRAPHER' } }).jpeg().toBuffer();
  assert.ok((await sharp(source).metadata()).exif);
  const upload = (requestId: string) => uploadProductIntakeMedia(f.db, bucket, { ...f.ctx, requestId }, {
    draftId: f.saved.id, file: new File([new Uint8Array(source)], 'private-file-name.jpg', { type: 'image/jpeg' }),
  });
  const first = await upload('listing-first-image');
  const second = await upload('listing-second-image');
  const saved = await saveProductWorkspace(f.db, { ...f.ctx, requestId: 'attached-photos', expectedRevision: f.ref.expectedRevision },
    { ...f.input, draftId: f.saved.id, mediaIds: [second.id, first.id] });
  const reference = { versionId: saved.versionId, expectedRevision: String(saved.revision) };
  assert.equal((await f.suggest({ ...reference, coverId: first.id, includeCover: true })).status, 409);
  assert.equal((await f.suggest({ ...reference, coverId: second.id })).status, 400);
  assert.equal(reads.length, 0);
  const response = await f.suggest({ ...reference, coverId: second.id, includeCover: true });
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal((await f.suggest(reference)).status, 200);
  assert.equal(reads.length, 1);
  assert.equal(f.calls.length, 2);
  assert.doesNotMatch(f.calls[0], /private-file-name|PRIVATE PHOTOGRAPHER|private\/product-intakes/);
  const items = JSON.parse(f.calls[0]).input[0].content;
  assert.equal(items.length, 2);
  assert.equal(items[1].detail, 'low');
  assert.match(items[1].image_url, /^data:image\/jpeg;base64,/);
  const clean = Buffer.from(items[1].image_url.split(',')[1], 'base64');
  const info = await sharp(clean).metadata();
  assert.equal(info.exif, undefined);
  assert.equal(info.width, 512);
  assert.equal(info.height, 384);
  assert.equal(JSON.parse(f.calls[1]).input[0].content.length, 1);
});

void test('duplicates, shop and total caps reserve once across retries and reset at Nepal midnight', async t => {
  const f = await setup(t);
  await f.publish('seller_listing_ai_daily_shop_limit', 1);
  await f.publish('seller_listing_ai_daily_limit', 2);
  let finish!: (value: Response) => void;
  let started!: () => void;
  const sent = new Promise<void>(resolve => { started = resolve; });
  f.mock.reply = () => new Promise<Response>(resolve => { finish = resolve; started(); });
  const requestId = 'repeated-request-id';
  const first = f.suggest({ requestId });
  await sent;
  assert.equal((await f.suggest({ requestId })).status, 409);
  assert.equal((await f.suggest()).status, 429);
  finish(provider());
  assert.equal((await first).status, 200);
  assert.equal(f.calls.length, 1);
  assert.deepEqual(await listingAiUsage(f.db), { requests: 1, errors: 0, shopLimit: 1, totalLimit: 2 });
  await reserveListingAi(f.db, 'second-shop', requestId, Date.now(), []);
  await assert.rejects(reserveListingAi(f.db, 'third-shop', requestId, Date.now(), []), { status: 429 });
  assert.equal((await listingAiUsage(f.db)).requests, 2);
  const midnight = Date.parse('2099-05-13T00:00:00+05:45');
  await reserveListingAi(f.db, 'shop', 'request-one', midnight - 1, []);
  assert.equal((await listingAiUsage(f.db, midnight - 1)).requests, 1);
  assert.equal((await listingAiUsage(f.db, midnight)).requests, 0);
  await reserveListingAi(f.db, 'shop', 'request-two', midnight, []);
  assert.equal((await listingAiUsage(f.db, midnight)).requests, 1);
});

void test('an interrupted provider consumes a bounded attempt, unsupported fields and invented facts never reach the seller', async t => {
  const f = await setup(t);
  for (const reply of [
    async () => { throw new Error('Private transport details'); },
    async () => Response.json({ error: 'Private provider details' }, { status: 429 }),
    async () => provider({ ...fields, price: '95', packedWeightGrams: '200', publish: true }),
    async () => Response.json({ status: 'incomplete' }),
  ]) {
    f.mock.reply = reply;
    const response = await f.suggest();
    assert.equal(response.status, 503);
    assert.doesNotMatch(await response.text(), /Private|packedWeight|publish/);
  }
  f.mock.reply = async () => provider({ ...fields, materials: 'silver', descriptionEn: 'Pure gold, 8 kg',
    category: 'Old hidden category' });
  const answer = await f.suggest({ notes: notes + ' Old price NPR 500. Stock 2.' });
  assert.deepEqual(await answer.json(), { settingVersion: f.settingVersion, suggestions: {
    nameEn: 'Blue clay mug', colour: 'Blue', unitContents: 'One mug', careInstructions: 'Hand wash',
  } });
  assert.deepEqual(await listingAiUsage(f.db), { requests: 5, errors: 4, shopLimit: 10, totalLimit: 100 });
});

void test('changes before dispatch or during a provider call discard the result and cannot mutate the saved draft', async t => {
  const f = await setup(t);
  f.setBeforeBatch(async () => { await f.publish('seller_listing_ai_enabled', false); });
  assert.equal((await f.suggest()).ok, false);
  assert.equal(f.calls.length, 0);
  assert.equal((await listingAiUsage(f.db)).requests, 0);
  await f.enable();
  f.mock.reply = async () => {
    await f.publish('seller_listing_ai_enabled', false);
    return provider();
  };
  assert.equal((await f.suggest()).status, 409);
  await f.enable();
  f.mock.reply = async () => {
    await saveProductWorkspace(f.db, { ...f.ctx, requestId: 'another-tab-save', expectedRevision: f.ref.expectedRevision },
      { ...f.input, draftId: f.saved.id, answers: { nameEn: 'A newer title' } });
    return provider();
  };
  assert.equal((await f.suggest()).status, 409);
  const draft = f.sqlite.prepare('SELECT answers_json FROM product_intake_drafts WHERE id=?').get(f.saved.id);
  assert.deepEqual(JSON.parse(String(draft?.answers_json)), { nameEn: 'A newer title' });
});
