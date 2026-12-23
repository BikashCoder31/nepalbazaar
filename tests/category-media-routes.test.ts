import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import sharp from 'sharp';
import type { SharpConstructor } from '../node_modules/sharp/dist/index.d.mts';
import { can, type PermissionSubject } from '../lib/marketplace/permissions';
import { categoryMediaDb, declareOccasionImageFixtureStorage } from './helpers/category-media-db';

const globals = globalThis as typeof globalThis & {
  categoryRouteDb: D1Database;
  categoryRouteBucket: R2Bucket;
  categoryRouteActor: (PermissionSubject & { id: string }) | null;
  categoryRouteCan: typeof can;
};
globals.categoryRouteCan = can;
registerHooks({ resolve(specifier, context, nextResolve) {
  const stubs: Record<string, string> = {
    'cloudflare:workers': 'export const env={get DB(){return globalThis.categoryRouteDb},get MEDIA(){return globalThis.categoryRouteBucket}}',
    '@/lib/auth/staff': 'export class StaffAuthorizationError extends Error{constructor(message,status){super(message);this.status=status}};export async function requireStaffApi(permission){const actor=globalThis.categoryRouteActor;if(!actor)throw new StaffAuthorizationError("Authentication required",401);if(!globalThis.categoryRouteCan(actor,permission))throw new StaffAuthorizationError("Staff permission required",403);return actor}',
  };
  return stubs[specifier] ? { url: `data:text/javascript,${encodeURIComponent(stubs[specifier])}`, shortCircuit: true } : nextResolve(specifier, context);
} });

async function fixture() {
  const f = await categoryMediaDb();
  for (const id of ['staff-one', 'staff-two']) {
    await f.db.prepare("INSERT INTO users(id,email,display_name,status,created_at,updated_at) VALUES (?,?,'Fictional staff','active',1,1)").bind(id, `${id}@example.invalid`).run();
    await f.db.prepare("INSERT INTO user_roles(user_id,role,assigned_at) VALUES (?,'super_admin',1)").bind(id).run();
  }
  await f.db.prepare("INSERT INTO categories(id,slug,name_en,is_active,sort_order,created_at,updated_at) VALUES ('food','food','Food',1,1,1,1)").run();
  await f.db.prepare(`INSERT INTO form_config_versions(id,form_id,version,status,config_json,reason,created_by,created_at,updated_by,updated_at,published_by,published_at,last_request_id)
    VALUES ('catalog-v1','staff.catalog',1,'published','{"formId":"staff.catalog","fields":[]}','Fixture configuration','staff-one',1,'staff-one',1,'staff-one',1,'fixture-config')`).run();
  const objects = new Map<string, Uint8Array>();
  const gets: string[] = [];
  const bucket = {
    async put(key: string, bytes: Uint8Array) { objects.set(key, new Uint8Array(bytes)); },
    async delete(key: string) { objects.delete(key); },
    async get(key: string) { gets.push(key); const bytes = objects.get(key); return bytes ? { body: new Blob([new Uint8Array(bytes)]).stream(), httpEtag: '"fixture"' } : null; },
  } as unknown as R2Bucket;
  globals.categoryRouteDb = f.db;
  globals.categoryRouteBucket = bucket;
  globals.categoryRouteActor = { id: 'staff-one', role: 'super_admin' };
  return { ...f, objects, gets };
}

async function imageFile(colour = '#ba4128') {
  const bytes = await (sharp as SharpConstructor)({ create: { width: 80, height: 60, channels: 3, background: colour } }).png().toBuffer();
  return new File([new Uint8Array(bytes)], 'fictional-category.png', { type: 'image/png' });
}

async function upload(file: File, requestId: string, origin = 'https://category.test') {
  const { POST } = await import('../app/api/admin/catalog/category-media/route');
  const form = new FormData(); form.set('file', file); form.set('requestId', requestId);
  return POST(new Request('https://category.test/api/admin/catalog/category-media', { method: 'POST', headers: { Origin: origin }, body: form }));
}

async function saved(body: Record<string, unknown>) {
  const { POST } = await import('../app/api/admin/catalog/route');
  return POST(new Request('https://category.test/api/admin/catalog', { method: 'POST', headers: { 'content-type': 'application/json', Origin: 'https://category.test' },
    body: JSON.stringify({ kind: 'category', id: 'food', slug: 'food', nameEn: 'Food', nameNe: 'Food', sortOrder: 1, isActive: true, formVersion: 1, customAnswers: [], ...body }) }));
}

async function publicImage(id: string, headers?: Record<string, string>) {
  const { GET } = await import('../app/api/categories/image/[id]/route');
  return GET(new Request(`https://category.test/api/categories/image/${id}`, { headers }), { params: Promise.resolve({ id }) });
}

void test('occasion image routes guard missing storage and publish only a saved active occasion image', async () => {
  const f = await fixture();
  try {
    const { POST } = await import('../app/api/admin/catalog/occasion-media/route');
    const { GET: preview } = await import('../app/api/admin/catalog/occasion-media/[id]/route');
    const { GET: published } = await import('../app/api/occasions/image/[id]/route');
    const send = async () => {
      const form = new FormData();
      form.set('file', await imageFile());
      form.set('requestId', 'occasion-upload');
      return POST(new Request('https://category.test/api/admin/catalog/occasion-media', {
        method: 'POST', headers: { Origin: 'https://category.test' }, body: form,
      }));
    };
    const get = (handler: typeof published, id: string) => handler(new Request('https://category.test/image'), { params: Promise.resolve({ id }) });
    const unavailable = await send();
    assert.equal(unavailable.status, 400);
    assert.match(await unavailable.text(), /after the database update/);
    assert.equal((await get(published, 'missing')).status, 404);
    assert.equal(f.objects.size, 0);

    declareOccasionImageFixtureStorage(f.sqlite);
    const result = await send();
    assert.equal(result.status, 201);
    const imageId = (await result.json() as { media: { id: string } }).media.id;
    assert.equal((await get(preview, imageId)).status, 200);
    assert.equal((await get(published, imageId)).status, 404);
    assert.equal((await publicImage(imageId)).status, 404);
    assert.equal(f.objects.has(`private/occasion-images/${imageId}`), true);

    const created = await saved({ kind: 'occasion', id: undefined, slug: 'review-occasion', nameEn: 'Review occasion', nameNe: 'उपहार',
      idempotencyKey: 'create-occasion', imageId, expectedImageId: null });
    assert.equal(created.status, 201);
    const { id } = await created.json() as { id: string };
    const imageResponse = await get(published, imageId);
    assert.equal(imageResponse.status, 200);
    assert.equal(imageResponse.headers.get('content-type'), 'image/webp');
    assert.equal((await saved({ kind: 'occasion', id, slug: 'review-occasion', idempotencyKey: 'remove-occasion-image',
      imageId: null, expectedImageId: imageId })).status, 201);
    assert.equal((await get(published, imageId)).status, 404);
    assert.equal(f.sqlite.prepare("SELECT actor_id AS actor FROM audit_logs WHERE action='catalog.occasion.image_uploaded'").get()?.actor, 'staff-one');
  } finally { f.dispose(); }
});

void test('category upload enforces staff permission, trusted origin, bounded raster content and exact replay', async () => {
  const f = await fixture();
  try {
    const file = await imageFile();
    globals.categoryRouteActor = null;
    assert.equal((await upload(file, 'upload-no-auth')).status, 401);
    for (const role of ['customer', 'seller'] as const) {
      globals.categoryRouteActor = { id: 'staff-one', role };
      assert.equal((await upload(file, `upload-${role}`)).status, 403);
    }
    globals.categoryRouteActor = { id: 'staff-one', role: 'admin', permissions: [] };
    assert.equal((await upload(file, 'upload-revoked-admin')).status, 403);
    globals.categoryRouteActor = { id: 'staff-one', role: 'super_admin' };
    assert.equal((await upload(file, 'upload-cross-site', 'https://external.invalid')).status, 403);
    assert.equal((await upload(new File(['<svg/>'], 'fixture.svg', { type: 'image/svg+xml' }), 'upload-svg')).status, 400);
    assert.equal((await upload(new File([await file.arrayBuffer()], 'wrong.jpg', { type: 'image/jpeg' }), 'upload-mime-mismatch')).status, 400);
    assert.equal((await upload(new File([new Uint8Array(8 * 1024 * 1024 + 1)], 'large.png', { type: 'image/png' }), 'upload-large')).status, 400);
    assert.equal(f.objects.size, 0);
    const first = await upload(file, 'upload-valid');
    assert.equal(first.status, 201);
    const result = await first.json() as { media: { id: string } };
    assert.match(result.media.id, /^[0-9a-f-]{36}$/);
    const replay = await upload(file, 'upload-valid');
    assert.equal(replay.status, 201);
    assert.equal((await replay.json() as { media: { id: string } }).media.id, result.media.id);
    assert.equal((await upload(await imageFile('#103456'), 'upload-valid')).status, 400);
    assert.equal(f.objects.size, 1);
    const metadata = await (sharp as SharpConstructor)([...f.objects.values()][0]).metadata();
    assert.equal(metadata.format, 'webp');
    assert.equal((await f.db.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action='catalog.category.image_uploaded'").first<{ count: number }>())?.count, 1);
  } finally { f.dispose(); }
});

void test('category image remains private until saved, supports legacy saves and revokes removed or inactive public access', async () => {
  const f = await fixture();
  try {
    const first = await upload(await imageFile(), 'upload-first');
    assert.equal(first.status, 201);
    const imageId = (await first.json() as { media: { id: string } }).media.id;
    assert.equal((await publicImage(imageId)).status, 404);
    assert.equal(f.gets.length, 0, 'Unattached upload must not touch public storage.');
    const { GET: preview } = await import('../app/api/admin/catalog/category-media/[id]/route');
    assert.equal((await preview(new Request('https://category.test/preview'), { params: Promise.resolve({ id: imageId }) })).status, 200);
    globals.categoryRouteActor = { id: 'staff-two', role: 'super_admin' };
    assert.equal((await preview(new Request('https://category.test/preview'), { params: Promise.resolve({ id: imageId }) })).status, 404);
    assert.equal((await saved({ idempotencyKey: 'foreign-attach', imageId, expectedImageId: null })).status, 409);
    globals.categoryRouteActor = { id: 'staff-one', role: 'super_admin' };
    assert.equal((await saved({ idempotencyKey: 'attach-one', imageId, expectedImageId: null })).status, 201);
    assert.equal((await saved({ idempotencyKey: 'legacy-edit', nameEn: 'Food selection' })).status, 201);
    assert.equal((await publicImage(imageId)).status, 200);
    const response = await publicImage(imageId);
    assert.equal(response.headers.get('Content-Type'), 'image/webp');
    assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    const image = await publicImage(imageId, { Accept: 'image/webp,image/*' });
    assert.equal(image.status, 200);
    assert.equal(image.headers.get('Cache-Control'), 'private, max-age=0, must-revalidate');
    assert.equal(image.headers.get('CDN-Cache-Control'), 'no-store');
    const tag = image.headers.get('ETag');
    assert.ok(tag);
    const conditional = { Accept: 'image/webp,image/*', 'If-None-Match': 'W/' + tag };
    const hit = await publicImage(imageId, conditional);
    assert.equal(hit.status, 304);
    assert.equal(hit.body, null);
    assert.equal(hit.headers.get('ETag'), tag);
    assert.equal(hit.headers.get('Cache-Control'), image.headers.get('Cache-Control'));
    const adminPreview = await preview(new Request('https://category.test/preview', { headers: conditional }), { params: Promise.resolve({ id: imageId }) });
    assert.equal(adminPreview.status, 200);
    assert.equal(adminPreview.headers.get('Cache-Control'), 'no-store');
    assert.equal((await saved({ idempotencyKey: 'retire-category', isActive: false })).status, 201);
    assert.equal((await publicImage(imageId)).status, 404);
    const retired = await publicImage(imageId, conditional);
    assert.equal(retired.status, 404);
    assert.equal(retired.headers.get('Cache-Control'), 'no-store');
    assert.equal((await saved({ idempotencyKey: 'reactivate-category', isActive: true })).status, 201);
    const second = await upload(await imageFile('#203040'), 'upload-second');
    const nextId = (await second.json() as { media: { id: string } }).media.id;
    assert.equal((await saved({ idempotencyKey: 'replace-image', imageId: nextId, expectedImageId: imageId })).status, 201);
    assert.equal((await publicImage(imageId)).status, 404);
    assert.equal((await publicImage(imageId, conditional)).status, 404);
    assert.equal((await publicImage(nextId)).status, 200);
    assert.equal((await saved({ idempotencyKey: 'stale-remove', imageId: null, expectedImageId: imageId })).status, 409);
    assert.equal((await saved({ idempotencyKey: 'remove-image', imageId: null, expectedImageId: nextId })).status, 201);
    assert.equal((await publicImage(nextId)).status, 404);
    assert.equal(f.objects.size, 2, 'Retain previous assets for audited history.');
  } finally { f.dispose(); }
});

void test('category image upload cleans storage when the guarded database transaction fails', async () => {
  const f = await fixture();
  try {
    f.db.batch = async () => { throw new Error('Simulated storage failure'); };
    assert.equal((await upload(await imageFile(), 'upload-db-failure')).status, 500);
    assert.equal(f.objects.size, 0);
    assert.equal((await f.db.prepare('SELECT COUNT(*) AS count FROM category_media').first<{ count: number }>())?.count, 0);
  } finally { f.dispose(); }
});

void test('category upload rechecks current authority inside the transaction and removes the pending object on revocation', async () => {
  const f = await fixture();
  try {
    const originalBatch = f.db.batch.bind(f.db);
    f.db.batch = async (statements) => {
      await f.db.prepare("UPDATE users SET status='disabled' WHERE id='staff-one'").run();
      return originalBatch(statements);
    };
    assert.equal((await upload(await imageFile(), 'upload-authority-race')).status, 500);
    assert.equal(f.objects.size, 0);
    assert.equal((await f.db.prepare('SELECT COUNT(*) AS count FROM category_media').first<{ count: number }>())?.count, 0);
    assert.equal((await f.db.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action='catalog.category.image_uploaded'").first<{ count: number }>())?.count, 0);
  } finally { f.dispose(); }
});

void test('new category can atomically claim its pending uploaded image with the existing catalogue form', async () => {
  const f = await fixture();
  try {
    const uploaded = await upload(await imageFile(), 'upload-new-category');
    const imageId = (await uploaded.json() as { media: { id: string } }).media.id;
    const result = await saved({ id: undefined, slug: 'fictional-category', nameEn: 'Fictional category', idempotencyKey: 'create-with-image', imageId, expectedImageId: null });
    assert.equal(result.status, 201);
    const id = (await result.json() as { id: string }).id;
    assert.equal((await f.db.prepare('SELECT category_id AS categoryId FROM category_media WHERE id=?').bind(imageId).first<{ categoryId: string }>())?.categoryId, id);
    assert.equal((await publicImage(imageId)).status, 200);
    assert.equal((await f.db.prepare("SELECT COUNT(*) AS count FROM form_answer_sets WHERE request_id='create-with-image'").first<{ count: number }>())?.count, 1);
  } finally { f.dispose(); }
});

void test('image assignment honors current catalogue form version and required custom answers', async () => {
  const f = await fixture();
  try {
    const uploaded = await upload(await imageFile(), 'upload-required-review');
    const imageId = (await uploaded.json() as { media: { id: string } }).media.id;
    const config = JSON.stringify({ formId: 'staff.catalog', fields: [{ id: 'review_note', key: 'review_note', label: 'Review note', type: 'short_text', required: true, order: 0, status: 'active' }] });
    await f.db.prepare(`INSERT INTO form_config_versions(id,form_id,version,status,config_json,reason,created_by,created_at,updated_by,updated_at,published_by,published_at,last_request_id)
      VALUES ('catalog-v2','staff.catalog',2,'published',?,'Required review fixture','staff-one',2,'staff-one',2,'staff-one',2,'fixture-config-v2')`).bind(config).run();
    assert.equal((await saved({ idempotencyKey: 'stale-form-image', imageId, expectedImageId: null })).status, 409);
    assert.equal((await saved({ idempotencyKey: 'missing-review-image', formVersion: 2, imageId, expectedImageId: null })).status, 400);
    assert.equal((await publicImage(imageId)).status, 404);
    assert.equal((await saved({ idempotencyKey: 'reviewed-image', formVersion: 2, customAnswers: [{ fieldId: 'review_note', value: 'Fictional visual review' }], imageId, expectedImageId: null })).status, 201);
    const stored = await f.db.prepare('SELECT config_version_id AS versionId,answers_json AS answers FROM form_answer_sets WHERE request_id=?').bind('reviewed-image').first<{ versionId: string; answers: string }>();
    assert.equal(stored?.versionId, 'catalog-v2');
    assert.match(stored!.answers, /Fictional visual review/);
  } finally { f.dispose(); }
});

for (const width of [390,1366]) void test('catalog image, name and visibility edits update seller and shop choices at width ' + width, {
  skip: !process.env.CHROME_PATH, timeout: 180_000,
}, async () => {
  const { build } = await import('esbuild');
  const { chromium } = await import('playwright');
  const { stubFixtureImage, stubFixtureLink } = await import('./helpers/browser-fixture-link');
  const { listManagedTaxonomy } = await import('../lib/db/repositories/catalog-admin');
  const { listActiveCategories, listActiveOccasions, listPublicDiscoveryCategories } = await import('../lib/db/repositories/products');
  const { readDiscoveryOccasions } = await import('../lib/catalog/taxonomy-discovery');
  const { POST } = await import('../app/api/admin/catalog/route');
  const policy = await import('../app/api/admin/category-contracts/route');
  const {basicCategoryChecksEnabled,getCategoryDetailGroups,publishCategoryContract} = await import('../lib/products/category-contracts');
  const {basicCategoryChecks} = await import('../lib/products/category-fields');
  const uploads = {
    category: await import('../app/api/admin/catalog/category-media/route'),
    occasion: await import('../app/api/admin/catalog/occasion-media/route'),
  };
  const f = await fixture();
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  try {
    declareOccasionImageFixtureStorage(f.sqlite);
    f.sqlite.exec("INSERT INTO occasions(id,slug,name_en,is_active,sort_order,created_at,updated_at) VALUES ('gift','festival','Festival',1,10,1,1)");
    f.sqlite.exec("INSERT INTO categories(id,slug,name_en,is_active,sort_order,created_at,updated_at) VALUES ('hidden','hidden','Hidden baskets',0,40,1,1),('reviewed','reviewed','Reviewed goods',1,55,1,1)");
    const preserved={...basicCategoryChecks(),eligibilityRequirements:['origin_evidence'],publicationRules:[{field:'materials',reason:'Buyers need the fabric type.'}]};
    await publishCategoryContract(f.db,{actorId:'staff-one',expectedRevision:null,requestId:'fictional-review-check',now:Date.now()},
      {categoryId:'reviewed',contract:preserved,reason:'A fictional category requiring existing evidence.'});
    const readRows = async () => ({
      ...await listManagedTaxonomy(f.db),
      reviewedCategoryIds:f.sqlite.prepare('SELECT category_id AS id FROM category_template_states').all().map(row=>String(row.id)),
      basicChecksEnabled:await basicCategoryChecksEnabled(f.db),
    });
    const requests:string[]=[];
    let dropFirstSuccess=true;
    const bundle = await build({
      stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: `
        import React from 'react';
        import {createRoot} from 'react-dom/client';
        import {CatalogManager} from './components/admin/catalog-manager';
        const root=createRoot(document.getElementById('root'));
        window.render = data => root.render(<CatalogManager canManageParents {...data}/>);
      ` },
      bundle: true, write: false, platform: 'browser', format: 'iife',
      define: { 'process.env.NODE_ENV': '"production"' },
      plugins: [{name:'catalog-client', setup(builder) {
        stubFixtureImage(builder);
        stubFixtureLink(builder);
        builder.onResolve({filter:/^next\/navigation$/},() => ({path:'nav',namespace:'catalog'}));
        builder.onResolve({filter:/^@\/components\/forms\/form-config-client$/},() => ({path:'config',namespace:'catalog'}));
        builder.onLoad({filter:/.*/,namespace:'catalog'}, ({path}) => ({ contents: path === 'nav'
          ? 'export function useRouter(){return {refresh:async()=>window.render(await (await fetch("/rows")).json())}}'
          : 'export function usePublishedFormConfig(formId){return {canSubmit:true,config:{formId,version:1,fields:[]}}}' }));
      }}],
    });
    const page = await browser.newPage({viewport:{width,height:844}});
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', async route => {
      const request = route.request();
      const {pathname} = new URL(request.url());
      if(pathname === '/') return route.fulfill({contentType:'text/html',body:'<div id="root"></div>'});
      if(pathname === '/rows') return route.fulfill({json:await readRows()});
      if(request.method() !== 'POST') return route.abort();
      const bulk=pathname==='/api/admin/category-contracts';
      if(bulk)requests.push(request.postData()!);
      const target = bulk ? policy.POST : pathname === '/api/admin/catalog' ? POST
        : pathname === '/api/admin/catalog/category-media' ? uploads.category.POST
        : pathname === '/api/admin/catalog/occasion-media' ? uploads.occasion.POST : null;
      if (!target) return route.abort();
      const response = await target(new Request(request.url(), {method:'POST', headers:{
        origin:'https://category.test','content-type':request.headers()['content-type'],
      },body:new Uint8Array(request.postDataBuffer()!)}));
      if(bulk&&response.ok&&dropFirstSuccess){
        dropFirstSuccess=false;
        return route.fulfill({status:503,json:{error:'Fictional lost response'}});
      }
      await route.fulfill({status:response.status,contentType:'application/json',body:await response.text()});
    });
    await page.goto('https://category.test/');
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    const initial = await readRows();
    const mount=(data:typeof initial & {canManageParents?:boolean}) =>
      page.evaluate(rows => (window as unknown as {render:(data:typeof rows)=>void}).render(rows),data);
    const bulk=page.locator('#basic-category-checks');
    const reason=bulk.getByLabel('Reason for applying basic checks');
    const review='The basic checks cover all these fictional products.';
    await mount({...initial,canManageParents:false});
    await page.getByRole('button',{name:'Edit Food'}).waitFor();
    assert.equal(await bulk.count(),0);

    // Even if no rows appear missing, future defaults still need authorization.
    // This stale preview must fail as one unit when the server checks the actual list.
    await mount({...initial,reviewedCategoryIds:initial.categories.map(row=>row.id)});
    await bulk.getByText('Use basic checks for all future categories').click();
    await reason.fill(review);
    await bulk.getByRole('button',{name:'Use basic checks for future categories'}).click();
    await bulk.getByRole('button',{name:'Refresh categories'}).waitFor();
    assert.deepEqual(JSON.parse(requests[0]).categoryIds,[]);
    assert.deepEqual((await readRows()).reviewedCategoryIds,initial.reviewedCategoryIds);
    assert.equal(await basicCategoryChecksEnabled(f.db),false);
    await mount(initial);
    await page.getByLabel('Show categories').selectOption('hidden');
    await bulk.getByText(/Review basic checks for/).click();
    await bulk.getByText('Food · Active').waitFor();
    await bulk.getByText('Hidden baskets · Hidden').waitFor();
    await bulk.getByText(/Keeping existing rules/).click();
    await bulk.getByText('Reviewed goods',{exact:true}).waitFor();
    const apply=bulk.getByRole('button',{name:'Apply basic checks to listed and future categories'});
    await reason.fill('too short');
    assert.equal(await apply.isDisabled(),true);
    await reason.fill(review);
    await apply.click();
    await bulk.getByRole('button',{name:'Retry the same request'}).waitFor();
    assert.equal(await reason.isDisabled(),true);
    await bulk.getByText('Hidden baskets · Hidden').waitFor();
    await page.getByRole('tab',{name:/Gift occasions/}).click();
    await page.getByRole('tab',{name:/Categories/}).click();
    await bulk.getByRole('button',{name:'Retry the same request'}).click();
    await bulk.waitFor({state:'detached'});
    await page.getByText('Basic checks are on for all current and future categories. Existing rules stayed in place.').waitFor();
    assert.equal(requests.length,3);
    assert.equal(requests[1],requests[2]);
    const expected=initial.categories.filter(row=>!initial.reviewedCategoryIds.includes(row.id)).map(row=>row.id).sort();
    assert.deepEqual(JSON.parse(requests[1]).categoryIds,expected);
    assert.equal(JSON.parse(requests[1]).reason,review);
    assert.deepEqual((await getCategoryDetailGroups(f.db,'reviewed')).contract,preserved);
    assert.deepEqual((await getCategoryDetailGroups(f.db,'food')).contract,basicCategoryChecks());
    assert.equal((await getCategoryDetailGroups(f.db,'hidden')).status,'disabled');
    assert.equal(await basicCategoryChecksEnabled(f.db),true);
    assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM audit_logs WHERE action='category.basic.enabled'").get()?.n,1);
    await page.getByLabel('Show categories').selectOption('all');
    for(const [kind,original,name] of [['category','Food','Local food'],['occasion','Festival','Gift festival']] as const){
      if(kind === 'occasion') await page.getByRole('tab',{name:/Gift occasions/}).click();
      const button = (name:string) => page.getByRole('button',{name,exact:true});
      const filter = page.getByLabel('Show '+(kind==='category'?'categories':'gift occasions'),{exact:true});
      if(kind==='category'){
        assert.equal(await page.getByRole('link',{name:'Review rules for Food'}).getAttribute('href'),'/admin/catalog?category=food#category-policy');
        assert.equal(await page.getByText('Set up rules',{exact:true}).count(),0);
      }
      const change = (title:string) => button((kind==='category' && title===original ? 'Add image for ' : 'Change image for ')+title);
      await change(original).click();
      const editor = page.getByRole('dialog');
      assert.ok(await button('Save image').isDisabled());
      const file = await imageFile();
      const uploaded = page.waitForResponse(r=>r.url().endsWith(kind+'-media'));
      await editor.locator('input[type=file]').setInputFiles({name:file.name,mimeType:file.type,buffer:Buffer.from(await file.arrayBuffer())});
      const receipt = await uploaded;
      assert.equal(receipt.status(),201);
      const mediaId = (await receipt.json()).media.id;
      const displayed = async () => kind === 'category' ? (await listPublicDiscoveryCategories(f.db))[0] : (await readDiscoveryOccasions(f.db)).entries[0];
      assert.notEqual((await displayed()).imageId,mediaId);
      const save = async (title:string) => {
        const result = page.waitForResponse(r=>r.url().endsWith('/api/admin/catalog'));
        await button(title).click();
        const response = await result;
        assert.equal(response.status(),201,await response.text());
        await editor.waitFor({state:'hidden'});
        await page.waitForFunction(()=>!document.body.textContent?.includes('Refreshing entries'));
      };
      await save('Save image');
      assert.equal((await displayed()).imageId,mediaId);
      await button('Edit '+original).click();
      await editor.getByLabel('English name').fill(name);
      await save('Save entry');
      await change(name).waitFor();
      const choices = kind === 'category' ? await listActiveCategories(f.db) : await listActiveOccasions(f.db);
      assert.equal(choices[0].nameEn,name);
      assert.equal((await displayed()).nameEn,name);
      assert.equal((await displayed()).imageId,mediaId);
      await button('Search filters').click();
      assert.equal(await editor.getByRole('link',{name}).getAttribute('href'),'/shop?'+kind+'='+choices[0].slug);
      await page.keyboard.press('Escape');
      await editor.waitFor({state:'hidden'});
      const setVisible = async (visible:boolean) => {
        await button('Edit '+name).click();
        await editor.getByRole('checkbox',{name:'Show in the shop and seller form'}).setChecked(visible);
        await save('Save entry');
      };
      const sellerChoices = () => kind==='category'?listActiveCategories(f.db):listActiveOccasions(f.db);
      await setVisible(false);
      await filter.selectOption('hidden');
      await page.getByRole('tabpanel').locator('.catalog-entry').filter({hasText:name}).getByText(/Hidden from shop and seller form/).waitFor();
      assert.equal(await page.getByRole('link',{name:'Review rules for '+name}).count(),0);
      const otherIds = choices.slice(1).map(row=>row.id);
      assert.deepEqual((await sellerChoices()).map(row=>row.id),otherIds);
      const shop = kind==='category'?await listPublicDiscoveryCategories(f.db):(await readDiscoveryOccasions(f.db)).entries;
      assert.deepEqual(shop.map(row=>row.id),otherIds);
      for(const preview of ['Seller form','Search filters']){
        await button(preview).click();
        await editor.waitFor();
        assert.equal(await editor.getByText(name,{exact:true}).count(),0);
        assert.equal(await editor.getByRole('listitem').count(),otherIds.length);
        await page.keyboard.press('Escape');
        await editor.waitFor({state:'hidden'});
      }
      await setVisible(true);
      await filter.selectOption('all');
      await change(name).waitFor();
      assert.equal((await sellerChoices())[0].nameEn,name);
      assert.equal((await displayed()).imageId,mediaId);
      await button('Seller form').click();
      await editor.getByText(name,{exact:true}).waitFor();
      await page.keyboard.press('Escape');
      await editor.waitFor({state:'hidden'});
    }
    await page.getByRole('tab',{name:/Categories/}).click();
    await page.getByRole('button',{name:'Add category'}).click();
    const add=page.getByRole('dialog');
    await add.getByLabel('English name').fill('Future textiles');
    await add.getByLabel(/Shop link/).fill('future-textiles');
    await add.getByRole('button',{name:'Save entry'}).click();
    await page.getByRole('link',{name:'Review rules for Future textiles'}).waitFor();
    const created=(await listActiveCategories(f.db)).find(row=>row.slug==='future-textiles');
    assert.ok(created);
    assert.deepEqual((await getCategoryDetailGroups(f.db,created.id)).contract,basicCategoryChecks());
    assert.equal(await bulk.count(),0);
    assert.equal(requests.length,3);
    assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM form_answer_sets WHERE form_id='staff.catalog'").get()?.n,9);
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); f.dispose(); }
});
