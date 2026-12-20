import assert from 'node:assert/strict';
import test from 'node:test';
import './helpers/public-checkout-runtime';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ApprovedBillingDocument } from '../components/commerce/approved-billing-document';
import { LiveManagedInvoiceDocumentView } from '../components/commerce/live-managed-invoice-document';
import { getLiveManagedInvoiceDocument } from '../lib/db/repositories/live-managed-documents';
import { getOrderDocument, getOrderDocumentView } from '../lib/db/repositories/orders';
import { orderPaymentLabel } from '../lib/documents/order-payment';
import { payByTestQr } from './helpers/automatic-order-fixture';
import { passivePdfFixture } from './helpers/passive-pdf';
import { uploadFinanceEvidence } from '../lib/payments/refund-evidence';
import { openRefundObligation, prepareRefundPacket } from '../lib/payments/refund-obligations';
import { recordFonepayRefund } from '../lib/payments/record-fonepay-refund';
import { readOrderRefundInquiry } from '../lib/payments/order-refund-inquiry';
import { getCustomerRefundWorkspace, getRefundFinanceWorkspace } from '../lib/payments/refund-workspace';
import { executeFixtureRefund } from './helpers/execute-fixture-refund';
import { cancellationChoices, cancellationOutcome, cancellationPreview, cancelSelectedParcels } from '../lib/cancellation/repository';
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
import { checkFonepayPayment, checkOutstandingFonepay, readFonepayIntent, requestFonepayQr } from '../lib/payments/fonepay-checkout-orders';
import { canRecoverCompanyQr, recoverCompanyQr } from '../lib/payments/fonepay-company-recovery';
import { approveCompanySaleReplacement } from '../lib/payments/fonepay-company-replacement';
import { FonepayCheckoutError } from '../lib/payments/fonepay-checkout-v2';
import { fictionalFonepayQr } from './helpers/fictional-fonepay-qr';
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

for (const path of ['normal','awaiting-scan','recover','duplicate','replacement','record-fonepay'] as const)
void test('one company sale invoices once, releases to staff after verified payment and never earns a seller balance · '+path, async t => {
  const { f, buyer, financialScopeId, permitId, token, target, site, env, courier, checkInactive, add,
    ncm, line, cartHash, pricingRuleVersion, formVersion, parcelVersion, prepVersion } = await prepareCompanyCart(t);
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
  const place = (paymentMethod='fonepay',destination=address,selected=line,key=idempotencyKey) => POST(request('/api/checkout',{
    customerEmail,customerPhone,locale:'en-NP',termsAccepted:true,idempotencyKey:key,paymentMethod,address:destination,
    deliveryRateVersion:rates.version,formVersion,customAnswers:[],
    reviewedQuote:{
      lines:[{id:selected.id,sellerId,pricePaisa:selected.pricePaisa,quantity:1,offerId,
        offerVersionId:selected.offerVersionId,publicVersionId:selected.publicVersionId,revision:selected.revision,pricingRuleVersion}],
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
  if (path==='awaiting-scan') {
    const qrString = fictionalFonepayQr(target.terminalId,'220.00',intent.referenceLabel);
    let generated = 0;
    let checks = 0;
    const client = {
      async authenticate() {},
      async generateQr(bill:{billId:string;amountPaisa:number;referenceLabel:string}) {
        generated++;
        assert.equal(bill.amountPaisa,22_000);
        assert.equal(bill.billId,orderNumber);
        assert.equal(bill.referenceLabel,intent.referenceLabel);
        return { qrString, displayName:'Fictional merchant' };
      },
      async getStatus() {
        checks++;
        return { status:'pending' as const, noRecord:true as const };
      },
    };
    const show = () => requestFonepayQr(db,target,orderNumber,client);
    assert.equal((await show())?.qrString,qrString);
    // Exercise a full watcher cycle with the no-record result seen before a scan.
    for (let poll=0; poll<30; poll++) {
      assert.equal((await checkFonepayPayment(db,target,orderNumber,client))?.status,'pending');
      assert.equal((await readFonepayIntent(db,target,orderNumber))?.qrPayload,qrString);
    }
    assert.equal(checks,30);
    assert.equal((await show())?.qrString,qrString);
    assert.equal(generated,1);
    assert.equal(invoiceCounter(),1);
    assert.equal(ncm.bookings+ncm.tickets,0);
    assert.deepEqual(await listCompanyPreparationGroups(db,orderId),[]);
    await assert.rejects(add(buyerId));
    checkOwnership();
    return;
  }
  if (path==='normal') await payByTestQr(db,target,orderNumber);
  else {
    // Reproduce a blocked original bill whose first QR is no longer stored.
    sqlite.prepare('UPDATE fonepay_checkout_intents SET qr_requested_at=?,qr_blocked_at=? WHERE order_id=?')
      .run(Date.now()-12000,Date.now()-500,orderId);
    const current=()=>readFonepayIntent(db,target,orderNumber);
    const blocked=await current();
    assert.ok(blocked && await canRecoverCompanyQr(db,target,blocked));
    for(const invalid of [{buyerId:'other'},{paused:true},{publicCheckout:true},{deliverySellerId:'other'},{maxAmountPaisa:21999}])
      assert.equal(await canRecoverCompanyQr(db,{...target,...invalid},blocked),false);
    const {POST:pay}=await import('../app/api/account/fonepay/[orderNumber]/route');
    const unconfirmed=await pay(new Request(site+'/api/account/fonepay/'+orderNumber,{
      method:'POST',headers:{origin:site},body:new URLSearchParams({action:'recover'}),
    }),{params:Promise.resolve({orderNumber})});
    assert.equal(unconfirmed.status,400);
    let requests=0;
    const qrString=fictionalFonepayQr(target.terminalId,'220.00',intent.referenceLabel);
    const client={
      async authenticate(){},
      async getStatus(){return {status:'pending' as const,noRecord:true as const};},
      async generateQr(bill:{amountPaisa:number;billId:string;referenceLabel:string}){
        requests++;
        assert.deepEqual(bill,{billId:orderNumber,referenceLabel:intent.referenceLabel,amountPaisa:22000});
        if(path==='duplicate' || path==='replacement' || path==='record-fonepay') throw new FonepayCheckoutError('duplicate_reference');
        return {qrString,displayName:'Fictional merchant'};
      },
    };
    for (const status of ['pending','failed'] as const)
      assert.equal(await recoverCompanyQr(db,target,orderNumber,{...client,async getStatus(){return {status};}}),false);
    assert.equal(requests,0);
    const recover=()=>recoverCompanyQr(db,target,orderNumber,client);
    const attempts=await Promise.allSettled([recover(),recover()]);
    assert.equal(requests,1);
    assert.equal(await recover(),false);
    const restored=await current();
    assert.equal(restored?.referenceLabel,intent.referenceLabel);
    assert.equal(restored?.paymentStatus,'pending');
    assert.equal(restored?.traceId,null);
    assert.equal(ncm.bookings+ncm.tickets,0);
    checkOwnership();
    if(path==='replacement' || path==='record-fonepay'){
      const review = {
        permitId, sellerId, originalOrderId:orderId, referenceLabel:intent.referenceLabel,
        evidenceReference:'FICTIONAL-CLOSED-UNPAID-RECORD',evidenceDigest:'a'.repeat(64),providerClosedUnpaid:true,
      };
      const ctx=f.ctx('review-first-payment');
      const approve=()=>approveCompanySaleReplacement(db,ctx,review,client);
      const stock=()=>sqlite.prepare('SELECT available,reserved FROM offer_stock WHERE offer_id=?').get(offerId);
      await assert.rejects(approveCompanySaleReplacement(db,ctx,{...review,providerClosedUnpaid:false},client));
      await assert.rejects(approveCompanySaleReplacement(db,{...ctx,actorId:ownerId},review,client));
      await assert.rejects(approveCompanySaleReplacement(db,ctx,{...review,referenceLabel:'OTHER'},client));
      await assert.rejects(approveCompanySaleReplacement(db,ctx,review,{async getStatus(){return {status:'pending'};}}));
      await assert.rejects(approveCompanySaleReplacement(db,ctx,review,{async getStatus(){return {status:'success',traceId:'100'};}}));
      assert.equal((await current())?.orderStatus,'pending_payment');
      assert.equal(stock()?.reserved,1);
      await assert.rejects(add(buyerId));
      assert.equal(await approve(),permitId);
      assert.equal(await approve(),permitId);
      await assert.rejects(approveCompanySaleReplacement(db,f.ctx('repeat-review'),review,client));
      assert.equal((await current())?.orderStatus,'cancelled');
      assert.equal((await current())?.paymentStatus,'cancelled');
      assert.equal((await current())?.referenceLabel,intent.referenceLabel);
      assert.equal(stock()?.available,1);
      assert.equal(stock()?.reserved,0);
      checkOwnership();
      assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM company_sale_replacements').get()?.n,1);
      assert.throws(()=>sqlite.exec('DELETE FROM company_sale_replacements'));
      await assert.rejects(add('other'));
      await assert.rejects(add(buyerId,2));
      await add(buyerId);
      const cart=await getCart(db,cartHash,buyerId);
      assert.equal(cart.hasUnavailableItems,false);
      assert.equal(cart.items.length,1);
      const key=crypto.randomUUID();
      const replace=()=>place('fonepay',address,cart.items[0],key);
      ncm.fee=12_100;
      assert.equal((await replace()).status,409);
      assert.equal(invoiceCounter(),1);
      ncm.fee=12_000;
      const replacement=await replace();
      assert.equal(replacement.status,201,await replacement.clone().text());
      const receipt2=await replacement.json() as {orderNumber:string};
      assert.deepEqual(await (await replace()).json(),receipt2);
      assert.notEqual(receipt2.orderNumber,orderNumber);
      const second=await readFonepayIntent(db,target,receipt2.orderNumber);
      assert.ok(second);
      assert.equal(second.amountPaisa,22_000);
      assert.notEqual(second.referenceLabel,intent.referenceLabel);
      assert.equal(second.qrRequestedAt,null);
      assert.equal(stock()?.available,0);
      assert.equal(stock()?.reserved,1);
      assert.equal(invoiceCounter(),2);
      const invoices=sqlite.prepare('SELECT invoice_number,order_id FROM managed_invoice_groups ORDER BY invoice_number').all();
      assert.deepEqual(invoices.map(r=>[r.invoice_number,r.order_id]),[['HB-01',orderId],['HB-02',second.orderId]]);
      await assert.rejects(add(buyerId));
      assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM company_sale_lines').get()?.n,2);
      assert.equal(ncm.bookings+ncm.tickets,0);
      const verifyDocuments=async (expected:string)=>{
        const invoiceId=String(sqlite.prepare('SELECT id FROM managed_invoice_groups WHERE order_id=?').get(second.orderId)?.id);
        const summaryId=String(sqlite.prepare("SELECT id FROM order_documents WHERE order_id=? AND kind='order_statement'").get(second.orderId)?.id);
        const document=await getLiveManagedInvoiceDocument(db,{orderNumber:receipt2.orderNumber,invoiceId,receiptTokenHash:null,customerId:buyerId});
        const view=await getOrderDocumentView(db,receipt2.orderNumber,summaryId,null,buyerId);
        assert.ok(document && view);
        const summary=view.document;
        assert.deepEqual(await getOrderDocument(db,receipt2.orderNumber,summaryId,null,buyerId),summary);
        assert.ok(!('currentPaymentStatus' in summary));
        assert.equal(document.invoiceNumber,'HB-02');
        assert.equal(document.snapshot.paymentStatus,'pending');
        assert.equal(summary.snapshot.paymentStatus,'pending');
        assert.equal(await getOrderDocumentView(db,receipt2.orderNumber,summaryId,null,'other'),null);
        const invoiceHtml=renderToStaticMarkup(createElement(LiveManagedInvoiceDocumentView,{document}));
        const summaryHtml=renderToStaticMarkup(createElement(ApprovedBillingDocument,{
          snapshot:summary.snapshot,kind:'order_statement',documentNumber:summary.documentNumber,paymentLabel:orderPaymentLabel(view.payment),
        }));
        const shortCode=document.group.items[0].sku.slice(-8);
        for(const html of [invoiceHtml,summaryHtml]){
          assert.equal(html.split(shortCode).length,2);
          assert.doesNotMatch(html,/1 piece per offer|per offer · SKU/);
        }
        assert.ok(invoiceHtml.includes('<dd>'+expected+'</dd>'));
        assert.ok(summaryHtml.includes('Order payment status: '+expected));
        assert.doesNotMatch(invoiceHtml+summaryHtml,/Unpaid|at issue|Due: On delivery|Invoice 1 of 1|tax invoice/i);
        return [document.snapshot,summary];
      };
      const originals=await verifyDocuments('Pending');
      const customer={customerId:buyerId,orderNumber:receipt2.orderNumber};
      const staff={actorId:'reviewer',orderNumber:receipt2.orderNumber};
      const sellerIds=[sellerId];
      await assert.rejects(cancellationPreview(db,customer,sellerIds),/Fonepay/);
      await payByTestQr(db,target,receipt2.orderNumber);
      assert.deepEqual(await verifyDocuments('Paid'),originals);
      assert.equal((await current())?.orderStatus,'cancelled');
      assert.equal((await readFonepayIntent(db,target,receipt2.orderNumber))?.orderStatus,'confirmed');
      assert.equal((await listCompanyPreparationGroups(db,second.orderId)).length,1);
      assert.deepEqual(await listCompanyPreparationGroups(db,orderId),[]);
      await assert.rejects(cancellationChoices(db,{...customer,customerId:'other'}),/access/);
      const preview=await cancellationPreview(db,customer,sellerIds);
      assert.equal(preview.reviewRequired,true);
      assert.equal(preview.executionBlocked,false);
      assert.equal(preview.next.total,0);
      const requestId='company-return-before-dispatch';
      const {POST:cancel}=await import('../app/orders/[orderNumber]/cancel/route');
      const cancelFromOrder=async(body:Record<string,unknown>)=>{
        const response=await cancel(request('/orders/'+customer.orderNumber+'/cancel',
          {sellerIds,formVersion:1,customAnswers:[],...body}),{params:Promise.resolve({orderNumber:customer.orderNumber})});
        assert.equal(response.status,200,await response.clone().text());
        return response.json() as Promise<{fingerprint?:string;status?:string}>;
      };
      assert.equal((await cancelFromOrder({action:'preview'})).fingerprint,preview.fingerprint);
      const requestReview=()=>cancelFromOrder({action:'confirm',requestId,
        fingerprint:preview.fingerprint,reason:'Request review before courier collection.'});
      assert.deepEqual(await requestReview(),{id:requestId,status:'review_requested'});
      assert.equal((await requestReview()).status,'review_requested');
      assert.equal(stock()?.reserved,1);
      assert.deepEqual(await listCompanyPreparationGroups(db,second.orderId),[]);
      const refunds=()=>sqlite.prepare('SELECT state,cash_paisa AS cash,wallet_restored_paisa AS wallet FROM cancellation_refund_sources WHERE order_id=?').all(second.orderId);
      assert.equal(refunds().length,0);
      const reviewed=await cancellationPreview(db,staff,sellerIds);
      const approvalId='review:'+requestId;
      const form=await validateSellerFormSubmission(db,'staff.cancellation-review',1,[],approvalId);
      const approval={sellerIds,requestId:approvalId,reviewId:requestId,
        form:{formId:'staff.cancellation-review' as const,requestId:approvalId,versionId:form.versionId,answers:form.answers},
        fingerprint:reviewed.fingerprint,note:'Confirm no handoff and return the full prepaid amount.',now:Date.now()};
      await assert.rejects(cancelSelectedParcels(db,customer,approval));
      sqlite.exec('SAVEPOINT payment_change');
      sqlite.prepare("UPDATE payments SET status='part_refunded' WHERE order_id=?").run(second.orderId);
      await assert.rejects(cancelSelectedParcels(db,staff,approval),/Fonepay/);
      sqlite.exec('ROLLBACK TO payment_change; RELEASE payment_change');
      // If the original payment changes inside the review transaction, even
      // the stock and review decision must roll back with the refund record.
      sqlite.exec(`CREATE TEMP TRIGGER changed_on_approval BEFORE UPDATE OF status ON order_cancellation_reviews
        WHEN NEW.status='approved' BEGIN UPDATE payments SET status='part_refunded' WHERE order_id=NEW.order_id; END;`);
      await assert.rejects(cancelSelectedParcels(db,staff,approval),/order changed/i);
      sqlite.exec('DROP TRIGGER changed_on_approval');
      assert.equal((await cancellationOutcome(db,customer,requestId))?.decision,'pending');
      assert.equal(refunds().length,0);
      assert.equal(stock()?.reserved,1);
      assert.equal((await cancelSelectedParcels(db,staff,approval)).status,'cancelled');
      assert.equal((await cancelSelectedParcels(db,staff,approval)).status,'cancelled');
      assert.equal((await cancellationOutcome(db,customer,requestId))?.decision,'approved');
      assert.equal(stock()?.available,1);
      assert.equal(stock()?.reserved,0);
      assert.equal(invoiceCounter(),2);
      await assert.rejects(add(buyerId));
      assert.deepEqual(refunds().map(r=>[r.state,r.cash,r.wallet]),[['authorized',22000,0]]);
      assert.deepEqual(await verifyDocuments('Paid'),originals);
      if (path === 'record-fonepay') {
        const ctx = (requestId:string, expectedRevision:string|null='0') => ({actorId:staff.actorId,requestId,expectedRevision,now:Date.now()});
        const {id} = await openRefundObligation(db,ctx('open-original',null),{kind:'cancellation',sourceId:approval.requestId,reason:'Approved before dispatch in the isolated test.'});
        const inquiry = () => readOrderRefundInquiry(db,customer.orderNumber,{kind:'account',customerId:buyerId});
        const admin = async () => (await getRefundFinanceWorkspace(db,staff.actorId,undefined,id)).obligations[0];
        assert.deepEqual(await inquiry(),{state:'owed',amountPaisa:22000});
        assert.equal((await admin()).fonepay?.kind,'available');
        const file = new File([passivePdfFixture('Fictional completed refund')],'fictional.pdf',{type:'application/pdf'});
        const bucket = {get:async()=>null,put:async()=>({})} as unknown as R2Bucket;
        const proof = await uploadFinanceEvidence(db,bucket,ctx('receipt-upload',null),{kind:'obligation',id},file,'staff');
        const input = {obligationId:id,originalTraceId:'12345',refundReference:'FICTIONAL-REFUND-001',
          amountPaisa:22000,refundedAt:Date.now(),evidenceReference:proof.id,originalPayerCredited:true,
          noOtherRefund:true,reason:'Verified the fictional receipt against the original payer.'};
        const record = () => recordFonepayRefund(db,ctx('save-result'),input);
        for (const change of [{originalTraceId:'12346'}, {amountPaisa:21999}, {refundReference:'12345'},
          {evidenceReference:'fin-file-missing'}, {refundedAt:Date.now()+86400000}, {refundedAt:1},
          {originalPayerCredited:false},{noOtherRefund:false}]) {
          await assert.rejects(recordFonepayRefund(db,ctx('bad-input'),{...input,...change}));
        }
        await assert.rejects(recordFonepayRefund(db,{...ctx('wrong-role'),actorId:buyerId},input));
        await assert.rejects(recordFonepayRefund(db,ctx('stale','1'),input));
        sqlite.exec(`CREATE TEMP TRIGGER refuse_record AFTER INSERT ON refund_obligation_events
          WHEN NEW.action='fonepay_refunded' BEGIN SELECT RAISE(ABORT,'fixture rollback'); END;`);
        await assert.rejects(record(),/fixture rollback/);
        sqlite.exec('DROP TRIGGER refuse_record');
        assert.deepEqual(await inquiry(),{state:'owed',amountPaisa:22000});
        assert.equal((await admin()).state,'open');
        assert.deepEqual(await record(),{id,revision:1});
        assert.deepEqual(await record(),{id,revision:1});
        await assert.rejects(recordFonepayRefund(db,ctx('second-record','1'),input));
        await assert.rejects(recordFonepayRefund(db,ctx('save-result'),{...input,refundReference:'changed'}));
        await assert.rejects(prepareRefundPacket(db,ctx('second-transfer','1'),
          {obligationId:id,fundingStatementId:null,destinationVersionId:null,reason:'A second payment must be refused.'}),/pending payment/);
        assert.equal((await admin()).fonepay?.kind,'recorded');
        assert.deepEqual(await inquiry(),{state:'settled',amountPaisa:0});
        const [visible] = await getCustomerRefundWorkspace(db,buyerId);
        assert.equal(visible.paymentProgress?.status,'confirmed_settled');
        assert.doesNotMatch(JSON.stringify(visible), /fin-file-|FICTIONAL-REFUND-001|Verified the fictional receipt/);
        assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM outgoing_payment_packets WHERE obligation_id=?").get(id)?.n,0);
        assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM refund_obligation_events WHERE action='fonepay_refunded'").get()?.n,1);
      } else {
        await executeFixtureRefund(db,{actorId:staff.actorId,customerId:buyerId,kind:'cancellation',sourceId:approval.requestId});
      }
      assert.deepEqual(refunds().map(r=>[r.state,r.cash]),[[path==='record-fonepay'?'authorized':'paid',22000]]);
      assert.deepEqual(await verifyDocuments('Refunded'),originals);
      assert.equal((await cancellationOutcome(db,customer,requestId))?.decision,'approved');
      assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM refund_obligations WHERE order_id=?').get(second.orderId)?.n,1);
      assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM managed_entitlements').get()?.n,0);
      assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM seller_ledger_entries').get()?.n,0);
      assert.equal(ncm.bookings+ncm.tickets,0);
      return;
    }
    if(path==='duplicate'){
      assert.ok(attempts.some(a=>a.status==='rejected' && a.reason.code==='duplicate_reference'));
      assert.equal(restored?.qrBlockedAt,blocked.qrBlockedAt);
      assert.equal(restored?.qrPayload,null);
      assert.deepEqual(await listCompanyPreparationGroups(db,orderId),[]);
      return;
    }
    assert.equal(attempts.filter(a=>a.status==='fulfilled' && a.value).length,1);
    assert.equal(restored?.qrBlockedAt,null);
    assert.equal(restored?.qrPayload,qrString);
    assert.equal(await checkOutstandingFonepay(db,target,client),'pending');
    assert.equal((await current())?.qrPayload,qrString);
    const paid={...client,async getStatus(){return {status:'success' as const,traceId:'12345'};}};
    assert.equal((await checkFonepayPayment(db,target,orderNumber,paid))?.status,'paid');
    assert.equal((await current())?.orderStatus,'confirmed');
    assert.equal(ncm.bookings+ncm.tickets,0);
  }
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

void test('document payment labels distinguish refunds, pending transfers and cash due',()=>{
  const label=(currentPaymentStatus:string,currentOrderStatus='confirmed',currentPaymentMode='prepaid')=>
    orderPaymentLabel({currentPaymentStatus,currentOrderStatus,currentPaymentMode});
  assert.equal(label('part_refunded'),'Partly refunded');
  assert.equal(label('refunded','cancelled'),'Refunded');
  assert.equal(label('paid','cancelled'),'Paid');
  assert.equal(label('pending','cancelled'),'No payment due');
  assert.equal(label('cancelled'),'No payment due');
  assert.equal(label('unpaid'),'Pending');
  assert.equal(label('pending','confirmed','cod'),'Due on delivery');
  assert.equal(label('pending','delivered','cod'),'Awaiting confirmation');
  assert.equal(label('authorised'),'Awaiting confirmation');
  assert.equal(label('failed'),'Payment failed');
  assert.equal(label('unknown'),'Check your order');
});
