import assert from 'node:assert/strict';
import test from 'node:test';
import './helpers/public-checkout-runtime';
import { payByTestQr } from './helpers/automatic-order-fixture';
import { getCart } from '../lib/db/repositories/cart';
import { CART_COOKIE } from '../lib/cart/session';
import { revokeCompanySale } from '../lib/checkout/company-sale';
import { getBuyerOfferSet } from '../lib/products/public-offers';
import { getCheckoutPolicyContext } from '../lib/checkout/policy-context';
import { getDeliveryRates } from '../lib/db/repositories/delivery-rates';
import { quoteCustomerServiceFee } from '../lib/db/repositories/customer-service-fees';
import { getSellerOrderDetail, listCompanyPreparationGroups, transitionCompanyPreparation, transitionSellerFulfillment } from '../lib/db/repositories/fulfillment';
import { accrueExistingDeliveredEarnings, getSellerFinanceSummary } from '../lib/db/repositories/payouts';
import { createNcmClient, ncmApiConfiguration } from '../lib/shipping/nepal-can-move';
import { validateSellerFormSubmission } from '../lib/forms/submission';
import { readFonepayIntent } from '../lib/payments/fonepay-checkout-orders';
import { bookReadyNcmParcels } from '../lib/delivery/automatic-ncm';
import { bookWithNcm, getNcmBookingDraft } from '../lib/delivery/ncm-booking';
import { applyConfirmedNcmProgress } from '../lib/delivery/ncm-progress';
import { readOrderProgress } from '../app/admin/orders/[id]/read-order-progress';
import { readDispatchParcels } from '../app/admin/orders/dispatch/read-dispatch';
import { address, buyerId, customerEmail, customerPhone, prepareCompanyCart } from './helpers/company-sale-cart';

void test('an unused company approval closes on expiry, revocation or a change of buyer or mode', async t => {
  const {f,approvedAt,permitId,cartHash,add}=await prepareCompanyCart(t);
  const {sellerId,productId,db,sqlite}=f;
  const available=async(now=Date.now())=>(await getBuyerOfferSet(db,productId,buyerId,now))?.orderable;
  assert.equal(await available(approvedAt.now+86_400_000),false);
  process.env.FONEPAY_CHECKOUT_MODE='off';
  assert.equal(await available(),false);
  process.env.FONEPAY_CHECKOUT_MODE='restricted-delivery';
  process.env.FONEPAY_CHECKOUT_TEST_BUYER_ID='other';
  assert.equal(await available(),false);
  assert.equal((await getBuyerOfferSet(db,productId,'other'))?.orderable,false);
  process.env.FONEPAY_CHECKOUT_TEST_BUYER_ID=buyerId;
  assert.equal(await available(),true);
  const reason='Withdraw the single-use approval before checkout.';
  const ctx=f.ctx('withdraw-company-sale');
  await revokeCompanySale(db,ctx,{sellerId,permitId,reason});
  await revokeCompanySale(db,ctx,{sellerId,permitId,reason});
  assert.equal(await available(),false);
  assert.equal((await getCart(db,cartHash,buyerId)).hasUnavailableItems,true);
  await assert.rejects(add(buyerId));
  assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM company_sale_revocations').get()?.n,1);
  assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM company_sale_lines').get()?.n,0);
  assert.equal(sqlite.prepare('SELECT last_number n FROM shop_invoice_counter').get()?.n,0);
});

void test('one company sale invoices once, releases to staff after verified payment and never earns a seller balance', async t => {
  const { f, buyer, financialScopeId, permitId, token, target, site, env, courier, checkInactive, add,
    ncm, line, pricingRuleVersion, formVersion, parcelVersion, prepVersion } = await prepareCompanyCart(t);
  const {db,sqlite,sellerId,ownerId,offerId}=f;
  const rates = await getDeliveryRates(db);
  const {snapshot:serviceFee} = await quoteCustomerServiceFee(db,Date.now());
  const policyContext = await getCheckoutPolicyContext();
  const idempotencyKey = crypto.randomUUID();
  const {POST}=await import('../app/api/checkout/route');
  const request = (path:string,body:unknown) => new Request(site+path,{
    method:'POST', headers:{origin:site,'content-type':'application/json',cookie:CART_COOKIE+'='+token,
      'X-Hastabazaar-Actor':globalThis.publicCheckoutActor?.userId??''},
    body:JSON.stringify(body),
  });
  const place = (paymentMethod='fonepay',destination=address) => POST(request('/api/checkout',{
    customerEmail,customerPhone,locale:'en-NP',termsAccepted:true,idempotencyKey,paymentMethod,address:destination,
    deliveryRateVersion:rates.version,formVersion,customAnswers:[],
    reviewedQuote:{
      lines:[{id:line.id,sellerId,pricePaisa:line.pricePaisa,quantity:1,offerId,
        offerVersionId:line.offerVersionId,publicVersionId:line.publicVersionId,revision:line.revision,pricingRuleVersion}],
      deliveryPaisa:ncm.fee,walletPaisa:0,referralPaisa:0,promoPaisa:0,payablePaisa:10_000+ncm.fee,serviceFee,
      policyContext,referralCampaign:null,
      ncmQuotes:[{sellerId,originBranch:'BIRGUNJ',destinationBranch:ncm.destination,amountPaisa:ncm.fee}],
    },
  }));
  assert.equal((await place()).status,503);
  Object.assign(env,courier);
  const {POST:preview}=await import('../app/api/checkout/ncm-quote/route');
  const previewFee=()=>preview(request('/api/checkout/ncm-quote',address));
  globalThis.publicCheckoutActor=null;
  assert.equal((await previewFee()).status,409);
  globalThis.publicCheckoutActor={userId:'other',authSubject:'other',email:'other@local.hastabazaar.test'};
  assert.equal((await previewFee()).status,409);
  assert.equal((await place()).status,503);
  globalThis.publicCheckoutActor=buyer;
  const quote=await previewFee();
  assert.equal(quote.status,200,await quote.clone().text());
  assert.equal((await quote.json() as {deliveryPaisa:number}).deliveryPaisa,12_000);
  for(const method of ['cod','manual_bank'])assert.equal((await place(method)).status,503);
  ncm.destination='SECOND';
  const otherCity=await place('fonepay',{...address, municipality:'Pokhariya Municipality',locality:'Other street'});
  assert.equal(otherCity.status,409);
  assert.match((await otherCity.json() as {error:string}).error,/Birgunj/);
  ncm.destination='BIRGUNJ';
  ncm.fee=12_100;
  assert.equal((await previewFee()).status,409);
  assert.equal((await place()).status,409);
  const invoiceCounter=()=>sqlite.prepare('SELECT last_number AS n FROM shop_invoice_counter').get()?.n;
  assert.equal(invoiceCounter(),0);
  assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM orders').get()?.n,0);
  assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM fonepay_checkout_intents').get()?.n,0);
  assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM company_sale_lines').get()?.n,0);
  assert.equal(ncm.bookings+ncm.tickets,0);
  ncm.fee=12_000;
  const created=await place();
  assert.equal(created.status,201,await created.clone().text());
  const receipt=await created.json() as {orderNumber:string};
  assert.deepEqual(await (await place()).json(),receipt);
  const {orderNumber}=receipt;
  const intent=await readFonepayIntent(db,target,orderNumber);
  assert.ok(intent);
  assert.equal(intent.amountPaisa,22_000);
  const {orderId}=intent;
  await assert.rejects(add(buyerId));
  await assert.rejects(revokeCompanySale(db,f.ctx('withdraw-used-sale'),{
    sellerId,permitId,reason:'A completed claim must remain part of the order history.',
  }));
  assert.throws(()=>sqlite.prepare('UPDATE company_sale_lines SET created_at=created_at+1 WHERE permit_id=?').run(permitId));
  assert.throws(()=>sqlite.prepare('UPDATE shop_invoice_counter SET last_number=0 WHERE id=1').run());
  const checkOwnership = () => {
    const row=sqlite.prepare(`SELECT c.permit_id AS permit,i.commission_rule_version AS rule,i.commission_paisa AS commission,
      p.snapshot_json AS pricing FROM company_sale_lines c JOIN order_items i ON i.id=c.order_item_id
      JOIN order_item_pricing_snapshots p ON i.id=p.order_item_id WHERE c.order_id=? AND i.order_id=c.order_id`).get(orderId);
    assert.equal(row?.permit,permitId);
    assert.equal(row?.rule,'company-owned-v1');
    assert.equal(row?.commission,0);
    const pricing = JSON.parse(String(row?.pricing));
    assert.equal(pricing.commission.kind,'company_owned');
    assert.equal(pricing.commission.amountPaisa,0);
    assert.equal(pricing.customerSubtotalPaisa,10_000);
    assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM managed_commercial_snapshots').get()?.n,0);
    assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM managed_entitlements').get()?.n,0);
    assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM seller_ledger_entries').get()?.n,0);
    const docs=sqlite.prepare('SELECT invoice_number, barcode_payload, snapshot_json FROM managed_invoice_groups WHERE order_id=?').all(orderId);
    assert.equal(docs.length,1);
    assert.equal(docs[0].invoice_number,'HB-01');
    assert.equal(docs[0].barcode_payload,'HB-01');
    const invoice=JSON.parse(String(docs[0].snapshot_json));
    assert.equal(invoice.issuer.kind,'company');
    assert.equal(invoice.financialScopeId,financialScopeId);
    assert.equal(invoice.goodsPaisa,10_000);
    assert.equal(invoice.deliveryPaisa,12_000);
    assert.equal(invoice.totalPaisa,22_000);
    assert.equal(invoiceCounter(),1);
  };
  checkOwnership();
  assert.equal(sqlite.prepare("SELECT status FROM orders WHERE id=?").get(orderId)?.status,'pending_payment');
  const prep=async(action:'start_packing'|'ready_for_pickup')=>{
    const requestId='prep-'+action;
    const answers=await validateSellerFormSubmission(db,'staff.order-fulfillment',prepVersion,[],requestId);
    return transitionCompanyPreparation(db,{
      sellerId,orderId,actorId:'reviewer',action,note:'Check the company parcel and weight.',requestId,now:Date.now(),
      ...(action==='ready_for_pickup'?{packedParcelWeightGrams:250,automaticPickup:true}:{}),
      form:{requestId,versionId:answers.versionId,answers:answers.answers},
    });
  };
  assert.deepEqual(await listCompanyPreparationGroups(db,orderId),[]);
  await assert.rejects(prep('start_packing'));
  assert.equal(ncm.bookings+ncm.tickets,0);
  await payByTestQr(db,target,orderNumber);
  assert.equal(await getSellerOrderDetail(db,orderId,sellerId),null);
  await assert.rejects(transitionSellerFulfillment(db,{
    sellerId,orderId,actorId:ownerId,action:'start_packing',note:'Seller cannot pack company stock.',
    requestId:'seller-pack-company',now:Date.now(),
  }));
  assert.equal((await listCompanyPreparationGroups(db,orderId)).length,1);
  await prep('start_packing');
  await prep('ready_for_pickup');
  const audit=sqlite.prepare("SELECT next_json FROM audit_logs WHERE request_id='prep-ready_for_pickup'").get();
  assert.equal(JSON.parse(String(audit?.next_json)).automaticPickup,undefined);
  assert.deepEqual(await listCompanyPreparationGroups(db,orderId),[]);
  assert.deepEqual(await bookReadyNcmParcels(db,env),{booked:0,review:0});
  const [parcel]=await readDispatchParcels(db,{orderId,sellerId});
  const selection={orderId,sellerId,jobId:parcel.jobId,version:parcel.version};
  const draft=await getNcmBookingDraft(db,env,selection,'ncm');
  assert.ok(draft.reviewKey && draft.destinationBranch);
  assert.equal(draft.codPaisa,0);
  assert.equal(draft.chargePaisa,12_000);
  assert.equal(ncm.bookings+ncm.tickets,0);
  const requestId='reviewed-booking';
  const answers=await validateSellerFormSubmission(db,'staff.parcel-control',parcelVersion,[],requestId);
  const input={selection,partnerId:'ncm',reviewKey:draft.reviewKey,destinationBranch:draft.destinationBranch,requestId,
    form:{requestId,versionId:answers.versionId,answers:answers.answers}};
  const book=()=>bookWithNcm(db,env,'reviewer',input);
  await assert.rejects(bookWithNcm(db,env,'reviewer',{...input,automatic:true}),/staff member/);
  ncm.fee=12_100;
  await assert.rejects(book(),/delivery fee/);
  ncm.fee=12_000;
  assert.equal(ncm.bookings+ncm.tickets,0);
  assert.equal(await book(),'747');
  assert.equal(await book(),'747');
  assert.equal(ncm.bookings,1);
  assert.equal(ncm.tickets,1);
  const [booked] = await readDispatchParcels(db,{orderId,sellerId});
  assert.equal(booked.trackingNumber,'747');
  const booking={jobId:booked.jobId!,actorId:'reviewer',partnerId:'ncm',ncmOrderId:'747'};
  const client=createNcmClient(ncmApiConfiguration(env)!);
  for (const status of ['Pickup Complete','Dispatched','Sent for Delivery','Delivered','Delivered']) {
    await applyConfirmedNcmProgress(db,{booking,status,client,now:Date.now()});
  }
  assert.equal(sqlite.prepare("SELECT status FROM shipping_jobs WHERE id=?").get(booked.jobId)?.status,'delivered');
  assert.equal(sqlite.prepare("SELECT status FROM orders WHERE id=?").get(orderId)?.status,'delivered');
  assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM orders').get()?.n,1);
  assert.equal(ncm.bookings,1);
  assert.equal(ncm.tickets,1);
  const progress = await readOrderProgress(db,{id:orderId,status:'delivered',deliveredAt:Date.now()},true,true);
  assert.equal(progress.companyOwned,true);
  assert.equal(progress.paidAt,null);
  assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM notification_messages WHERE audience_role='seller' AND related_id=?").get(orderId)?.n,0);
  await accrueExistingDeliveredEarnings(db,f.ctx('company-earner-recheck'));
  assert.deepEqual(await getSellerFinanceSummary(db,sellerId),{
    availablePaisa:0,pendingPaisa:0,grossSalesPaisa:0,commissionPaisa:0,commissionReversalPaisa:0,
    refundPaisa:0,paidPaisa:0,
  });
  await checkInactive();
  checkOwnership();
});
