import assert from 'node:assert/strict';
import test from 'node:test';
import './helpers/public-checkout-runtime';
import { publicCheckoutFixture } from './helpers/public-checkout-fixture';
import { connectTestCourier, installOrderAutomationTables, payByTestQr } from './helpers/automatic-order-fixture';
import { saveFormDraft, publishFormDraft } from '../lib/db/repositories/form-catalog';
import { transitionSellerFulfillment } from '../lib/db/repositories/fulfillment';
import { ncmConnectionFingerprint } from '../lib/shipping/nepal-can-move';
import { validateSellerFormSubmission } from '../lib/forms/submission';
import { checkoutFonepay } from '../lib/payments/fonepay-service';
import { readFonepayIntent } from '../lib/payments/fonepay-checkout-orders';
import { readCheckoutPaymentCapabilities } from '../lib/checkout/payment-capabilities';
import { deliveryTestCart } from '../lib/checkout/delivery-test';
import { bookReadyNcmParcels } from '../lib/delivery/automatic-ncm';
import { bookWithNcm, getNcmBookingDraft } from '../lib/delivery/ncm-booking';
import { readDispatchParcels } from '../app/admin/orders/dispatch/read-dispatch';

void test('one scoped payment releases one prepaid parcel only for a reviewed NCM booking', async t => {
  const f = await publicCheckoutFixture({bank:true});
  const {db,sqlite,cartHash,productId} = f;
  const sellerId = f.cart.items[0].sellerId;
  const {env} = await import('cloudflare:workers');
  const site = 'https://hastabazaar.com';
  const origin = 'https://portal.nepalcanmove.com';
  const courier = {NCM_API_BASE_URL:origin,NCM_API_TOKEN:'fixture-token',NCM_WEBHOOK_KEY:'x'.repeat(43)};
  const config = {
    ...courier, APP_ORIGIN:site, NODE_ENV:'production', HASTABAZAAR_RUNTIME_ENV:'production',
    FONEPAY_CHECKOUT_MODE:'restricted-delivery',FONEPAY_AUTO_RELEASE:'on',FONEPAY_CHECKOUT_TEST_BUYER_ID:'customer',
    FONEPAY_CHECKOUT_TEST_SELLER_ID:sellerId,FONEPAY_CHECKOUT_TEST_PRODUCT_ID:productId,
    FONEPAY_CHECKOUT_MAX_PAISA:String(f.body.reviewedQuote.payablePaisa),
    FONEPAY_TERMINAL_ID:'1234567890123456',FONEPAY_USERNAME:'fixture',FONEPAY_PASSWORD:'fictional',
    FONEPAY_PRIVATE_KEY_PATH:'/private/fictional.pem',FONEPAY_PRIVATE_KEY_PASSPHRASE:'fictional-only',
  };
  const saved = new Map(Object.keys(config).map(k=>[k,process.env[k]]));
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
    f.dispose();
  });
  Object.assign(process.env,config);
  globalThis.publicCheckoutEnvironment='production';
  globalThis.publicCheckoutDb=db;
  globalThis.publicCheckoutActor={userId:'customer',authSubject:'customer',email:'customer@local.hastabazaar.test'};
  Object.assign(env,{APP_ORIGIN:site});
  installOrderAutomationTables(sqlite);
  const formId='staff.parcel-control';
  let formVersion=Number(sqlite.prepare("SELECT MAX(version) n FROM form_config_versions WHERE form_id=? AND status='published'").get(formId)?.n);
  if(!formVersion) {
    const settings={formId,actorId:'reviewer',actorRole:'super_admin' as const,expectedPublishedVersion:0,
      reason:'Check one prepaid parcel in a private fixture.',now:Date.now()};
    const draft=await saveFormDraft(db,{...settings,config:{formId,fields:[]},requestId:'form-draft'});
    formVersion=(await publishFormDraft(db,{...settings,draftId:draft.id,expectedDraftRevision:draft.revision,requestId:'form-publish'})).version;
  }
  sqlite.prepare("UPDATE seller_profiles SET support_phone='9811111101' WHERE id=?").run(sellerId);
  sqlite.prepare(`INSERT INTO seller_operational_addresses(id,seller_id,purpose,province,district,municipality,locality,created_at,updated_at)
    VALUES('pickup',?,'pickup','Madhesh','Parsa','Birgunj','Fictional Lane, Ward 11',1,1)
    ON CONFLICT(seller_id,purpose) DO UPDATE SET locality=excluded.locality,updated_at=1`).run(sellerId);
  await connectTestCourier(db,sellerId);
  const fingerprint=await ncmConnectionFingerprint({origin,token:courier.NCM_API_TOKEN});
  sqlite.prepare(`UPDATE ncm_partner_settings SET connection_fingerprint=?,assigned_branches_json='["BIRGUNJ"]',
    branches_json='[{"name":"BIRGUNJ","district":"Parsa","areas":["Covered street"]},{"name":"SECOND","district":"Parsa","areas":["Other street"]}]'`).run(fingerprint);
  sqlite.exec("UPDATE ncm_pickup_branches SET branch='BIRGUNJ'");
  const address = {...f.body.address,province:'Madhesh',district:'Parsa',municipality:'Birgunj Metropolitan City',locality:'Birgunj'};
  let bookings=0,tickets=0;
  t.mock.method(globalThis,'fetch',async(url:URL,init:RequestInit)=>{
    assert.equal(url.origin,origin);
    if(url.pathname==='/api/v1/shipping-rate'){
      assert.equal(url.searchParams.get('creation'),'BIRGUNJ');
      assert.equal(url.searchParams.get('destination'),'BIRGUNJ');
      return Response.json({charge:(f.body.reviewedQuote.deliveryPaisa/100).toFixed(2)});
    }
    if(url.pathname==='/api/v2/vendor/assigned-branches') return Response.json(['BIRGUNJ']);
    assert.equal(init.method,'POST');
    assert.ok(typeof init.body==='string');
    const body=JSON.parse(init.body);
    if(url.pathname==='/api/v1/order/create'){
      bookings++;
      assert.equal(body.cod_charge,'0');
      assert.equal(body.fbranch,'BIRGUNJ');
      assert.equal(body.branch,'BIRGUNJ');
      assert.equal(body.weight,0.25);
      return Response.json({orderid:747});
    }
    assert.equal(url.pathname,'/api/v2/vendor/ticket/create/new');
    tickets++;
    assert.equal(body.ticket_type,'Pickup');
    assert.equal(body.branch,'BIRGUNJ');
    assert.match(body.message,/NCM order 747/);
    assert.match(body.message,/Fictional Lane/);
    return Response.json({ticket:961},{status:201});
  });
  const target=checkoutFonepay(db,'customer');
  assert.ok(target?.deliverySellerId);
  assert.equal(checkoutFonepay(db,'other'),null);
  const allowed=await readCheckoutPaymentCapabilities(db,{cartHash,customerId:'customer',fonepay:target});
  assert.equal(allowed.fonepay,true);
  assert.equal(allowed.cod||allowed.manual_bank,false);
  const blocked=await readCheckoutPaymentCapabilities(db,{cartHash,customerId:'other',fonepay:null});
  assert.equal(Boolean(blocked.cod||blocked.manual_bank||blocked.fonepay),false);
  const line={productId,sellerId,quantity:1};
  assert.equal(deliveryTestCart([line,line],'customer',target),'reserved');
  assert.equal(deliveryTestCart([{...line,quantity:2}],'customer',target),'reserved');
  assert.equal(deliveryTestCart([{...line,sellerId:'other'}],'customer',target),'reserved');
  assert.equal(deliveryTestCart([{sellerId:'other',productId:'other',quantity:1}],'customer',target),'ordinary');
  const {POST}=await import('../app/api/checkout/route');
  const count=()=>Number(sqlite.prepare('SELECT COUNT(*) n FROM orders').get()?.n);
  const before=count();
  const place=async(paymentMethod='fonepay')=>{
    const req=f.request({...f.body,address,paymentMethod,reviewedQuote:{...f.body.reviewedQuote,ncmQuotes:[
      {sellerId,originBranch:'BIRGUNJ',destinationBranch:'BIRGUNJ',amountPaisa:f.body.reviewedQuote.deliveryPaisa},
    ]}});
    const request=new Request(site+'/api/checkout',{method:'POST',headers:req.headers,body:await req.text()});
    request.headers.set('origin',site);
    request.headers.set('X-Hastabazaar-Actor','customer');
    return POST(request);
  };
  assert.equal((await place()).status,503);
  Object.assign(env,courier);
  const {POST:preview}=await import('../app/api/checkout/ncm-quote/route');
  const previewFee=()=>{
    const request=new Request(site+'/api/checkout/ncm-quote',{method:'POST',headers:f.request().headers,body:JSON.stringify(address)});
    request.headers.set('origin',site);
    return preview(request);
  };
  const buyer=globalThis.publicCheckoutActor;
  globalThis.publicCheckoutActor=null;
  assert.equal((await previewFee()).status,409);
  globalThis.publicCheckoutActor=buyer;
  assert.equal((await previewFee()).status,200);
  for(const method of ['cod','manual_bank'])assert.equal((await place(method)).status,503);
  assert.equal(count(),before);
  const created=await place();
  assert.equal(created.status,201,await created.clone().text());
  const receipt=await created.json() as {orderNumber:string};
  assert.deepEqual(await (await place()).json(),receipt);
  const {orderNumber}=receipt;
  const intent=await readFonepayIntent(db,target,orderNumber);
  assert.ok(intent);
  const {orderId}=intent;
  assert.equal(await readFonepayIntent(db,{...target,deliverySellerId:'another'},orderNumber),null);
  const prep=(action:'start_packing'|'ready_for_pickup')=>transitionSellerFulfillment(db,{
    sellerId,orderId,actorId:'registered-owner',action,note:'Check a packed fixture.',requestId:'prep-'+action,now:Date.now(),
    ...(action==='ready_for_pickup'?{packedParcelWeightGrams:250}:{}),
  });
  await assert.rejects(prep('start_packing'),/holds/);
  assert.equal(bookings+tickets,0);
  await payByTestQr(db,target,orderNumber);
  await prep('start_packing');
  await prep('ready_for_pickup');
  assert.deepEqual(await bookReadyNcmParcels(db,env),{booked:0,review:0});
  const [parcel]=await readDispatchParcels(db,{orderId,sellerId});
  const selection={orderId,sellerId,jobId:parcel.jobId,version:parcel.version};
  const draft=await getNcmBookingDraft(db,env,selection,'ncm');
  assert.ok(draft.reviewKey && draft.destinationBranch);
  assert.equal(draft.codPaisa,0);
  assert.equal(draft.chargePaisa,f.body.reviewedQuote.deliveryPaisa);
  assert.equal(bookings+tickets,0);
  const requestId='reviewed-booking';
  const answers=await validateSellerFormSubmission(db,formId,formVersion,[],requestId);
  const input={selection,partnerId:'ncm',reviewKey:draft.reviewKey,destinationBranch:draft.destinationBranch,requestId,
    form:{requestId,versionId:answers.versionId,answers:answers.answers}};
  const book=()=>bookWithNcm(db,env,'reviewer',input);
  assert.equal(await book(),'747');
  assert.equal(await book(),'747');
  assert.equal(bookings,1);
  assert.equal(tickets,1);
  assert.equal(count(),before+1);
});
