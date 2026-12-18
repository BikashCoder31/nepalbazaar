import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { TestContext } from 'node:test';
import './public-checkout-runtime';
import { publishedLiveMakerFixture } from './live-maker-offer-fixture';
import { seedCheckoutBuyer } from './checkout-contact';
import { connectTestCourier, installOrderAutomationTables } from './automatic-order-fixture';
import { getManagedClearanceScope } from '../../lib/managed-commerce/live-clearance';
import { recordManagedLiveFinancialScope } from '../../lib/managed-commerce/live-billing';
import { readManagedLiveEligibility } from '../../lib/managed-commerce/live-activation';
import { saveFormDraft, publishFormDraft } from '../../lib/db/repositories/form-catalog';
import { getCart } from '../../lib/db/repositories/cart';
import { addOfferCartLine } from '../../lib/cart/offer-cart';
import { CART_COOKIE, hashOpaqueToken } from '../../lib/cart/session';
import { approveCompanySale } from '../../lib/checkout/company-sale';
import { getBuyerOfferSet, getPublicOfferSet } from '../../lib/products/public-offers';
import { VARIANT_PRICING_CAPABILITY } from '../../lib/products/variant-pricing';
import { ncmConnectionFingerprint } from '../../lib/shipping/nepal-can-move';
import { digestFormRequest } from '../../lib/forms/submission';
import { checkoutFonepay } from '../../lib/payments/fonepay-service';
import { readCheckoutPaymentCapabilities } from '../../lib/checkout/payment-capabilities';

export const buyerId = 'customer';
export const customerEmail = 'customer@local.hastabazaar.test';
export const customerPhone = '9811111111';
export const address = {
  recipientName:'Fictional Buyer', phone:customerPhone, province:'Madhesh', district:'Parsa',
  municipality:'Birgunj Metropolitan City', locality:'Birgunj',
};

async function invoiceSetup(f: Awaited<ReturnType<typeof publishedLiveMakerFixture>>) {
  const scope = await getManagedClearanceScope(f.db, f.sellerId, Date.now());
  const {company, companyAccount} = scope.currentOffer.snapshot;
  return recordManagedLiveFinancialScope(f.db, f.ctx('fixture-company-series'), {
    companyEntityReference: scope.companyEntityReference, companyScopeDigest: scope.companyScopeDigest,
    issuerModel: 'company_commercial_invoice_v1',
    issuer: { legalName:company.legalName, taxMode:'PAN', taxRegistrationNumber:company.pan,
      address:company.registeredOffice, phone:companyAccount.contactPhone },
    seriesPrefix:'HB', seriesVersion:'HB-V1', openingNumber:1,
    evidenceReference:'FICTIONAL-REVIEWED-ISSUER-AND-OPENING-NUMBER',
    reason:'Confirm the company issuer and unused invoice series for this isolated fixture.',
  });
}

async function installForm(db:D1Database, formId:'staff.parcel-control'|'commerce.checkout'|'staff.order-fulfillment') {
  const existing = await db.prepare("SELECT MAX(version) AS n FROM form_config_versions WHERE form_id=? AND status='published'")
    .bind(formId).first<{n:number|null}>();
  if (existing?.n) return existing.n;
  const settings = {formId, actorId:'reviewer', actorRole:'super_admin' as const, expectedPublishedVersion:0,
    reason:'Exercise a single fictional company order in this isolated fixture.', now:Date.now()};
  const draft = await saveFormDraft(db,{...settings,config:{formId,fields:[]},requestId:'draft-'+formId});
  const published = await publishFormDraft(db,{...settings,draftId:draft.id,expectedDraftRevision:draft.revision,requestId:'publish-'+formId});
  return published.version;
}

export async function prepareCompanyCart(t:TestContext) {
  const f = await publishedLiveMakerFixture(true, {
    confirmAtSubmission:true, initialOffer:{price:'60',stockIntent:'1'},
  });
  t.after(()=>f.dispose());
  const {db,sqlite,sellerId,ownerId,productId,offerId} = f;
  assert.ok(sqlite.prepare('PRAGMA database_list').all().every(row => row.file===''));
  installOrderAutomationTables(sqlite);
  // The replacement triggers read the Fonepay tables. Legacy form fixtures omit them.
  if (!sqlite.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='company_sale_replacements'").get()) {
    sqlite.exec(readFileSync(new URL('../../drizzle/0180_company_sale_replacement.sql', import.meta.url), 'utf8'));
  }
  Object.assign(db, {[VARIANT_PRICING_CAPABILITY]:true});
  await seedCheckoutBuyer(db,buyerId,customerEmail,customerPhone);
  await seedCheckoutBuyer(db,'other','other@local.hastabazaar.test','9811111112');
  const formVersion = await installForm(db,'commerce.checkout');
  const parcelVersion = await installForm(db,'staff.parcel-control');
  const prepVersion = await installForm(db,'staff.order-fulfillment');
  const {id:financialScopeId} = await invoiceSetup(f);
  const publicSet = await getPublicOfferSet(db,productId);
  assert.ok(publicSet?.publicVersionId);
  assert.equal(publicSet.orderable,false);
  assert.equal(publicSet.offers[0].pricePaisa,10_000);
  assert.equal(publicSet.offers[0].available,1);
  const checkInactive = async () => {
    assert.equal(sqlite.prepare('SELECT application_stage FROM seller_participation_profiles WHERE seller_id=?').get(sellerId)?.application_stage,'approved_for_activation');
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM managed_live_clearances').get()?.n,0);
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM managed_live_activation_decisions').get()?.n,0);
    assert.equal((await readManagedLiveEligibility(db,sellerId,Date.now())).enabled,false);
  };
  await checkInactive();
  const {env} = await import('cloudflare:workers');
  const site = 'https://hastabazaar.com';
  const origin = 'https://portal.nepalcanmove.com';
  const courier = {NCM_API_BASE_URL:origin,NCM_API_TOKEN:'fixture-token',NCM_WEBHOOK_KEY:'x'.repeat(43)};
  const config = {
    ...courier, APP_ORIGIN:site, NODE_ENV:'production', HASTABAZAAR_RUNTIME_ENV:'production',
    FONEPAY_CHECKOUT_MODE:'restricted-delivery', FONEPAY_AUTO_RELEASE:'on', FONEPAY_CHECKOUT_TEST_BUYER_ID:buyerId,
    FONEPAY_CHECKOUT_TEST_SELLER_ID:sellerId, FONEPAY_CHECKOUT_TEST_PRODUCT_ID:productId,
    FONEPAY_CHECKOUT_MAX_PAISA:'22000', FONEPAY_TERMINAL_ID:'1234567890123456',
    FONEPAY_USERNAME:'fixture', FONEPAY_PASSWORD:'fictional',
    FONEPAY_PRIVATE_KEY_PATH:'/private/fictional.pem', FONEPAY_PRIVATE_KEY_PASSPHRASE:'fictional-only',
  };
  const saved = new Map([...Object.keys(config),'NCM_AUTO_BOOK_STAFF_ID'].map(k=>[k,process.env[k]]));
  const savedDb=globalThis.publicCheckoutDb, savedActor=globalThis.publicCheckoutActor;
  const savedRuntime=globalThis.publicCheckoutEnvironment;
  const savedOrigin = Reflect.get(env,'APP_ORIGIN');
  t.after(()=>{
    for(const [k,v] of saved) { if(v===undefined) delete process.env[k]; else process.env[k]=v; }
    for(const key of Object.keys(courier)) Reflect.deleteProperty(env,key);
    Object.assign(env,{APP_ORIGIN:savedOrigin});
    globalThis.publicCheckoutEnvironment=savedRuntime;
    globalThis.publicCheckoutDb=savedDb;
    globalThis.publicCheckoutActor=savedActor;
  });
  Object.assign(process.env,config);
  delete process.env.NCM_AUTO_BOOK_STAFF_ID;
  globalThis.publicCheckoutEnvironment='production';
  globalThis.publicCheckoutDb=db;
  const buyer = {userId:buyerId,authSubject:buyerId,email:customerEmail};
  globalThis.publicCheckoutActor=buyer;
  Object.assign(env,{APP_ORIGIN:site});

  sqlite.prepare(`UPDATE seller_operational_addresses SET province='Madhesh',district='Parsa',municipality='Birgunj',
    locality='Fictional Lane, Ward 11', updated_at=? WHERE seller_id=? AND purpose='pickup'`).run(Date.now(),sellerId);
  await connectTestCourier(db,sellerId);
  const fingerprint=await ncmConnectionFingerprint({origin,token:courier.NCM_API_TOKEN});
  sqlite.prepare(`UPDATE ncm_partner_settings SET connection_fingerprint=?,assigned_branches_json='["BIRGUNJ"]',
    branches_json='[{"name":"BIRGUNJ","district":"Parsa","areas":["Covered street"]},{"name":"SECOND","district":"Parsa","areas":["Other street"]}]'`).run(fingerprint);
  sqlite.exec("UPDATE ncm_pickup_branches SET branch='BIRGUNJ'");
  const ncm = {bookings:0, tickets:0, fee:12_000, destination:'BIRGUNJ'};
  t.mock.method(globalThis,'fetch',async(url:URL,init:RequestInit)=>{
    assert.equal(url.origin,origin);
    if(url.pathname==='/api/v1/shipping-rate'){
      assert.equal(url.searchParams.get('creation'),'BIRGUNJ');
      assert.equal(url.searchParams.get('destination'),ncm.destination);
      return Response.json({charge:(ncm.fee/100).toFixed(2)});
    }
    if(url.pathname==='/api/v2/vendor/assigned-branches') return Response.json(['BIRGUNJ']);
    if(url.pathname==='/api/v1/order' && url.searchParams.get('id')==='747')
      return Response.json({cod_charge:0,delivery_charge:'120.00',last_delivery_status:'Delivered'});
    assert.equal(init.method,'POST');
    assert.ok(typeof init.body==='string');
    const body=JSON.parse(init.body);
    if(url.pathname==='/api/v1/order/create'){
      ncm.bookings++;
      assert.equal(body.cod_charge,'0');
      assert.equal(body.fbranch,'BIRGUNJ');
      assert.equal(body.branch,'BIRGUNJ');
      assert.equal(body.weight,0.25);
      return Response.json({orderid:747});
    }
    assert.equal(url.pathname,'/api/v2/vendor/ticket/create/new');
    ncm.tickets++;
    assert.equal(body.ticket_type,'Pickup');
    assert.equal(body.branch,'BIRGUNJ');
    assert.match(body.message,/NCM order 747/);
    assert.match(body.message,/Fictional Lane/);
    return Response.json({ticket:961},{status:201});
  });

  const target=checkoutFonepay(db,buyerId);
  assert.equal(target?.deliverySellerId,sellerId);
  assert.ok(target);
  assert.equal(checkoutFonepay(db,'other'),null);
  const token = 'company-order-'+crypto.randomUUID(), cartHash = await hashOpaqueToken(token);
  const approval = {
    sellerId, productId, offerId, offerVersionId:publicSet.versionId, publicVersionId:publicSet.publicVersionId,
    buyerId, financialScopeId, evidenceReference:'FICTIONAL-ONE-COMPANY-OWNED-ITEM',
    evidenceDigest:await digestFormRequest({productId,sellerId,offerId,owner:'company'}),
    companyOwnsStock:true, noMakerShare:true,
  } as const;
  const add = (actorId:string|null,quantity=1) => addOfferCartLine(db,cartHash,{
    productId, offerId, versionId:publicSet.versionId, publicVersionId:approval.publicVersionId,
    pricePaisa:10_000, quantity, requestId:'add-company-line-'+crypto.randomUUID(),
  },Date.now(),actorId);
  await assert.rejects(add(buyerId));
  await assert.rejects(approveCompanySale(db,{...f.ctx('denied-approval'),actorId:ownerId},approval));
  await assert.rejects(approveCompanySale(db,f.ctx('incomplete-approval'),{...approval,noMakerShare:false}));
  const approvedAt=f.ctx('company-approval');
  const permitId=await approveCompanySale(db,approvedAt,approval);
  assert.equal(await approveCompanySale(db,approvedAt,approval),permitId);
  await assert.rejects(approveCompanySale(db,approvedAt,{...approval,buyerId:'other'}));
  assert.ok(permitId);
  assert.equal((await getPublicOfferSet(db,productId))?.orderable,false);
  assert.equal((await getBuyerOfferSet(db,productId,'other'))?.orderable,false);
  assert.equal((await getBuyerOfferSet(db,productId,buyerId))?.orderable,true);
  await assert.rejects(add(null));
  await assert.rejects(add('other'));
  await assert.rejects(add(buyerId,2));
  await add(buyerId);
  await assert.rejects(add(buyerId));
  const cart=await getCart(db,cartHash,buyerId);
  assert.equal(cart.hasUnavailableItems,false);
  assert.equal(cart.itemSubtotalPaisa,10_000);
  assert.equal(cart.items.length,1);
  const [line]=cart.items;
  const pricingRuleVersion=line.selectedOffer?.pricingRuleVersion;
  assert.ok(pricingRuleVersion);
  assert.equal((await getCart(db,cartHash,'other')).hasUnavailableItems,true);
  const {GET}=await import('../../app/api/cart/route');
  const readBag=async()=>{
    const response=await GET(new Request(site+'/api/cart',{headers:{cookie:CART_COOKIE+'='+token}}));
    assert.equal(response.status,200);
    assert.equal(response.headers.get('cache-control'),'no-store');
    return await response.json() as typeof cart;
  };
  assert.equal((await readBag()).hasUnavailableItems,false);
  globalThis.publicCheckoutActor=null;
  assert.equal((await readBag()).hasUnavailableItems,true);
  globalThis.publicCheckoutActor=buyer;
  const allowed=await readCheckoutPaymentCapabilities(db,{cartHash,customerId:buyerId,fonepay:target});
  assert.equal(allowed.fonepay,true);
  assert.equal(allowed.cod||allowed.manual_bank,false);
  const blocked=await readCheckoutPaymentCapabilities(db,{cartHash,customerId:'other',fonepay:null});
  assert.equal(Boolean(blocked.cod||blocked.manual_bank||blocked.fonepay),false);

  return { f, buyer, financialScopeId, permitId, cartHash, token, target, site, env, courier, checkInactive, add,
    ncm, line, pricingRuleVersion, formVersion, parcelVersion, prepVersion, approvedAt };
}
