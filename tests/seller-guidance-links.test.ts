import './helpers/written-guidance-runtime';
import assert from 'node:assert/strict';
import test from 'node:test';
import {renderToStaticMarkup} from 'react-dom/server';
import {sellerRegistrationScopeFixture} from './helpers/seller-registration-scope-fixture';


void test('public help provides accurate written seller guidance and native task destinations without needing media',async()=>{
 const page=(await import('../app/help/page')).default,html=renderToStaticMarkup(await page());
 assert.match(html,/id="seller-guide"/);
 for(const href of ['/sell/apply','/seller/registration','/seller/products/new','/seller/products/intakes','/seller/requests','/seller/finance'])assert.ok(html.includes('href="'+href+'"'),href);
 for(const href of ['/track','/account/orders','/account/refunds'])assert.ok(html.includes('href="'+href+'"'),href);
 assert.match(html,/Ask Hastabazaar to help finish it/);assert.match(html,/verified/i);assert.match(html,/Request a document change/i);assert.doesNotMatch(html,/\p{Script=Devanagari}|lang="ne"/u);assert.match(html,/Save progress/);
 assert.doesNotMatch(html,/<(?:video|audio)\b/,'Written help remains available without loading deferred media');
});

void test('help search distinguishes the order number from the bank reference needed on reports and updates', async () => {
  const page = (await import('../app/help/page')).default;
  const html = renderToStaticMarkup(await page({ searchParams: Promise.resolve({ q: 'bank receipt' }) }));
  assert.match(html, /id="bank-transfer"/);
  assert.match(html, /Put your order number in the transfer remarks\./);
  assert.match(html, /Each report or update needs your bank reference number and a receipt \(JPG or PNG screenshot, or PDF\)\./);
  assert.match(html, /Notes are optional\. Our team checks that the money arrived/);
});

void test('native started applicant sees written guide outside the actual optional application form',async()=>{
 const f=await sellerRegistrationScopeFixture();try{
  f.select('registration-c');const Page=(await import('../app/sell/apply/page')).default,html=renderToStaticMarkup(await Page());
  const formEnd = html.indexOf('</form>', html.indexOf('data-form-id="seller.application"'));
  assert.ok(formEnd >= 0 && html.indexOf('id="seller-guide"') > formEnd, 'Guide is outside the actual native form');
  assert.match(html, /href="#seller-guide"[^>]*>Written seller guide/);
  assert.match(html,/Submit application/);assert.match(html,/Save progress/);assert.match(html,/No phone code needed/);
  assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM seller_profiles WHERE user_id='registration-c'").get()!.n,0,'Reading guidance does not approve or create a seller');
  assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM account_phone_verifications WHERE user_id='registration-c'").get()!.n,0,'Guide does not introduce phone verification');
 }finally{f.dispose();}
});

void test('native applicant dashboard retains its permitted form and places the written guide before it',async()=>{
 const f=await sellerRegistrationScopeFixture();try{
  f.select('registration-c');const Page=(await import('../app/seller/registration/page')).default,html=renderToStaticMarkup(await Page());
  assert.match(html,/Registration &amp; documents/);assert.match(html,/id="seller-guide"/);assert.ok(html.indexOf('id="seller-guide"')<html.indexOf('<form'));assert.match(html,/Save progress now/);assert.match(html,/Submit application/);
  assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM seller_profiles WHERE user_id='registration-c'").get()!.n,0);
  assert.match(html, /Available later/);
  assert.doesNotMatch(html, /Add bank account|Bank account added and verified/);
 }finally{f.dispose();}
});

void test('Products, Earnings and Shop profile give new applicants distinct guidance and the same route back to the form', async () => {
  const f = await sellerRegistrationScopeFixture();
  try {
    f.select('registration-c');
    const { default: products } = await import('../app/seller/products/page');
    const { default: earnings } = await import('../app/seller/finance/page');
    const { default: profile } = await import('../app/seller/profile/page');
    const listings = renderToStaticMarkup(await products({ searchParams: Promise.resolve({}) }));
    const payments = renderToStaticMarkup(await earnings());
    const shop = renderToStaticMarkup(await profile());
    assert.match(listings, /<h1[^>]*>Products<\/h1>/);
    assert.match(listings, /private.*draft/i);
    assert.doesNotMatch(listings, /bank account/i);
    assert.match(payments, /<h1[^>]*>Earnings<\/h1>/);
    assert.match(payments, /bank account/i);
    assert.doesNotMatch(payments, /product drafts/i);
    assert.match(shop, /<h1[^>]*>Shop profile<\/h1>/);
    for (const page of [listings, payments, shop]) {
      assert.match(page, /href="\/sell\/apply"[^>]*>Continue registration/);
      assert.match(page, /href="\/seller\/registration"[^>]*>View shop checklist/);
      assert.doesNotMatch(page, /Seller Center|Start with what you know/i);
      assert.doesNotMatch(page, /<form\b|href="\/seller\/products\/new"/);
    }
    assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM seller_profiles WHERE user_id='registration-c'").get()?.n, 0);
  } finally { f.dispose(); }
});

void test('Returns and Shipping keep applicants in Seller Studio without opening seller records or actions', async () => {
  const f = await sellerRegistrationScopeFixture();
  try {
    const { default: returnsPage } = await import('../app/seller/cases/page');
    const { default: shippingPage } = await import('../app/seller/shipping/page');
    const { POST: requestPickup } = await import('../app/api/seller/shipping/route');
    const { POST: reply } = await import('../app/api/seller/returns/[id]/response/route');
    const origin = 'https://seller-registration-scope.test';
    const post = (path: string) => new Request(origin + path, {
      method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: '{}',
    });
    const check = async (submitted: boolean) => {
      const returns = renderToStaticMarkup(await returnsPage({ searchParams: Promise.resolve({ case: 'foreign-id' }) }));
      const shipping = renderToStaticMarkup(await shippingPage());
      assert.match(returns, /<h1[^>]*>Returns<\/h1>/);
      assert.match(returns, /return address/i);
      assert.match(shipping, /<h1[^>]*>Shipping<\/h1>/);
      assert.match(shipping, /pickup address/i);
      for (const html of [returns, shipping]) {
        assert.match(html, submitted ? /href="\/seller"[^>]*>Check shop progress/ : /href="\/sell\/apply"[^>]*>Continue registration/);
        assert.match(html, /href="\/seller\/registration"[^>]*>View shop checklist/);
        assert.doesNotMatch(html, /<form\b|foreign-id|seller\/form-history|seller\/cases\/|Shipping records|No returns yet/);
        if (submitted) assert.doesNotMatch(html, /Continue registration/);
      }
      const denied = await Promise.all([
        requestPickup(post('/api/seller/shipping')),
        reply(post('/api/seller/returns/foreign-id/response'), { params: Promise.resolve({ id: 'foreign-id' }) }),
      ]);
      for (const response of denied) {
        assert.equal(response.status, 403);
        assert.match(await response.text(), /Approved seller access is required/);
      }
    };
    f.select('registration-c');
    await check(false);
    assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM seller_profiles WHERE user_id='registration-c'").get()?.n, 0);
    f.select('registration-a');
    await check(true);
    f.sqlite.prepare("UPDATE seller_participation_profiles SET application_stage='approved_for_activation' WHERE seller_id=(SELECT id FROM seller_profiles WHERE user_id='registration-a')").run();
    await check(true);
  } finally { f.dispose(); }
});

void test('new sellers see why orders are empty and a single help action, with searches kept distinct', async () => {
  const f = await sellerRegistrationScopeFixture();
  try {
    f.select('registration-c');
    const { default: orders } = await import('../app/seller/orders/page');
    const { default: requests } = await import('../app/seller/requests/page');
    const empty = renderToStaticMarkup(await orders({ searchParams: Promise.resolve({}) }));
    assert.match(empty, /Before your first order/);
    assert.match(empty, /href="\/sell\/apply"/);
    const search = renderToStaticMarkup(await orders({ searchParams: Promise.resolve({ q: 'unknown' }) }));
    assert.match(search, /No matching orders/);
    assert.doesNotMatch(search, /Before your first order/);
    const help = renderToStaticMarkup(await requests({}));
    assert.equal(help.match(/Ask a question/g)?.length, 1);
    assert.match(help, /No requests yet/);
    assert.doesNotMatch(help, /confirm a payment|could not be loaded|Your questions, replies|Requests and help/);
    assert.match(help, /Shop reviews, order updates and requests for changes/);
    const active = renderToStaticMarkup(await requests({ searchParams: Promise.resolve({ view: 'active' }) }));
    assert.match(active, /Nothing needs your attention/);
    assert.match(active, /href="\/seller\/requests\?view=active"[^>]*aria-current="page"/);
    assert.doesNotMatch(active, /No requests yet/);
    assert.match(help, /href="\/seller\/requests\?view=all"[^>]*aria-current="page"/);
  } finally { f.dispose(); }
});

void test('saved steps are private navigation hints and cannot bypass a missing address or unverified email', async () => {
  const { registrationResumeStep } = await import('../lib/sellers/registration-progress');
  const { parseDraftAnswers } = await import('../lib/sellers/draft-contract');
  const route = { hasBusinessTaxRegistration: ['yes'] };
  assert.equal(registrationResumeStep({}, false), 0);
  assert.equal(registrationResumeStep(route, false), 1);
  assert.equal(registrationResumeStep({ ...route, legalName: ['Shop'] }, false), 2);
  const last = { ...route, registrationStep: ['4'] };
  assert.equal(registrationResumeStep(last, true), 2);
  const complete = { ...last, province: ['Bagmati'], district: ['Kathmandu'], municipality: ['Kathmandu'],
    pickupAddress: ['Example Lane, Ward 3'], returnAddress: ['Example Lane, Ward 3'] };
  assert.equal(registrationResumeStep(complete, false), 2);
  assert.equal(registrationResumeStep(complete, true), 4);
  for (const value of [['5'], ['2', '3'], ['-1'], ['submit']]) {
    assert.throws(() => parseDraftAnswers({ registrationStep: value }, []), /Invalid application step/);
  }
});

void test('Today shows only the current applicant’s saved step, Nepal times and resume link', async () => {
  const f = await sellerRegistrationScopeFixture();
  try {
    f.select('registration-c');
    const { getSellerCenterAccess } = await import('../lib/db/repositories/seller-center-access');
    const { saveSellerDraft } = await import('../lib/sellers/draft-store');
    const { SellerRegistrationApplicationOverview } = await import('../components/seller/registration-application-overview');
    const owner = await getSellerCenterAccess(f.db, 'subject-registration-c');
    assert.ok(owner);
    const overview = async () => renderToStaticMarkup(await SellerRegistrationApplicationOverview({ db: f.db, viewer: owner }));
    assert.match(await overview(), /Start your application/);
    const saved = await saveSellerDraft(f.db, f.bucket, owner.userId, {
      attemptId: 'applicant-c', changeId: 'revision-one', revision: null, formVersion: 1,
      answers: { hasBusinessTaxRegistration: ['no'], legalName: ['Do not display me'], registrationStep: ['2'] }, files: {},
    }, {});
    const html = await overview();
    assert.match(html, /Step 3 of 5/);
    assert.match(html, /Contact &amp; pickup/);
    assert.match(html, /Nepal time/);
    assert.ok(html.includes(new Date(saved.expiresAt).toISOString()) && html.includes(new Date(saved.updatedAt).toISOString()));
    assert.equal(html.match(/href="\/sell\/apply"/g)?.length, 1);
    assert.doesNotMatch(html, /Do not display me/);
    f.sqlite.prepare('UPDATE seller_application_drafts SET expires_at=1 WHERE user_id=?').run(owner.userId);
    assert.doesNotMatch(await overview(), /Draft expires|Step 3 of 5/);
  } finally { f.dispose(); }
});

void test('a Managed Maker can open Seller Studio and resume a private product draft before live activation', async () => {
  const f = await sellerRegistrationScopeFixture();
  try {
    f.select('registration-a');
    const seller = f.sqlite.prepare("SELECT id FROM seller_profiles WHERE user_id='registration-a'").get();
    assert.ok(seller);
    f.sqlite.prepare("UPDATE seller_profiles SET status='under_review' WHERE id=?").run(seller.id);
    f.sqlite.prepare("UPDATE seller_participation_profiles SET application_stage='approved_for_activation' WHERE seller_id=?").run(seller.id);

    const { default: SellPage } = await import('../app/sell/page');
    const entry = renderToStaticMarkup(await SellPage());
    assert.match(entry, /href="\/seller"[^>]*>Seller dashboard/);

    const { SellerApplicationWorkspace } = await import('../components/seller/application-workspace');
    const application = renderToStaticMarkup(await SellerApplicationWorkspace());
    assert.equal(application.match(/id="selling-fee-terms"/g)?.length, 1);
    assert.match(application, /id="selling-fee-terms"[\s\S]*Your selling agreement[\s\S]*href="\/seller"[^>]*>Back to Today/);
    assert.ok(application.indexOf('Your selling agreement') < application.indexOf('Seller onboarding checklist'));
    const home = () => SellerApplicationWorkspace({ embedded: true, section: 'home' }).then(renderToStaticMarkup);
    for (const section of ['products','finance'] as const) {
      const html = renderToStaticMarkup(await SellerApplicationWorkspace({ embedded: true, section }));
      assert.match(html, section === 'products' ? /<h1[^>]*>Products<\/h1>/ : /<h1[^>]*>Earnings<\/h1>/);
      assert.match(html, /approved for activation/i);
      assert.match(html, /Your application is approved/);
      assert.doesNotMatch(html, /Hastabazaar’s next step|Wait for the current review/);
      assert.match(html, /Before orders can start, Hastabazaar must verify the maker’s identity, check registration and taxes, and confirm legal\/accounting clearance/);
      assert.match(html, /Bank details are only required for payouts/);
      assert.doesNotMatch(html, /bank checks required before selling/i);
      if (section === 'products') {
        assert.match(html, /<h2[^>]*>Product listings<\/h2>/);
        assert.match(html, /<h2[^>]*>What you make<\/h2>/);
        assert.ok(html.indexOf('Product listings') < html.indexOf('What you make'));
        assert.match(html, /href="\/seller\/products\/intakes"/);
        assert.doesNotMatch(html, /Bank details for payouts/);
      } else {
        assert.match(html, /Bank details for payouts/);
        assert.doesNotMatch(html, /Product listings|What you make/);
      }
    }
    const emptyHome = await home();
    assert.match(emptyHome, /Seller onboarding checklist/);
    assert.match(emptyHome, /Add your first product/);
    f.sqlite.prepare(`INSERT INTO product_intake_drafts(id,owner_id,seller_id,revision,answers_json,created_at,updated_at)
      VALUES('fictional-first-product','registration-a',?,1,'{}',1,1)`).run(seller.id);
    const draftHome = await home();
    assert.match(draftHome, /href="\/seller\/products\/new\?draftId=fictional-first-product"/);
    assert.match(draftHome, /Next step:[^<]*Send your first product for review/);
    assert.match(draftHome, /Continue saved draft/);
    assert.match(draftHome, /Add photos and details in five short steps, then press “Send for review”/);
    assert.match(draftHome, /Payouts need a verified bank account/);
  } finally { f.dispose(); }
});
