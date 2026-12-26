import assert from 'node:assert/strict';
import test from 'node:test';
import { manualOrderFixture } from './helpers/manual-payment-fixture';
import { publicCheckoutFixture } from './helpers/public-checkout-fixture';
import { updateOfferCartLine } from '../lib/cart/offer-cart';
import { getCart } from '../lib/db/repositories/cart';
import { createCodOrder } from '../lib/db/repositories/orders';
import { validateSellerFormSubmission } from '../lib/forms/submission';
import { parseCheckoutInput } from '../lib/checkout/validation';
import { VARIANT_PRICING_CAPABILITY } from '../lib/products/variant-pricing';
import { prepareOrderStockSettlement } from '../lib/products/order-stock-settlement';
import { getOrderItemOfferSnapshot } from '../lib/products/offer-order-contract';
import { getPublicOfferSet } from '../lib/products/public-offers';
import { getProductWorkspace } from '../lib/products/intake-workspace';
import { getProductPublicationReview, reviewProductPublication, submitProductPriceRevision } from '../lib/products/publication';
import { exchangeMatches, publicPromises, promiseIssues, exchangeOfferIssues } from '../lib/products/product-promises';
import { publicationSnapshot } from './helpers/product-publication-fixture';
import { exchangeDeadline, exchangeOptions, readExchange, savedExchange } from '../lib/returns/exchanges';
import { purchasedCover } from '../lib/returns/listing-photo';
import { readCustomerAftercareContext } from '../lib/returns/customer-aftercare-context';
import { getReturnHandling, recordReturnHandling, type HandlingInput } from '../lib/returns/handling';
import { advanceReturnAsAdmin, createCustomerReturnRequest, getCustomerReturnDetail, getSellerReturnDetail,
  reviewReturnAsAdmin } from '../lib/db/repositories/returns';
import { parseReturnRequest } from '../lib/returns/validation';

void test('promises are optional, hidden terms stay private, and exchanges never change another choice', () => {
  assert.deepEqual(promiseIssues({}),[]);
  assert.deepEqual(publicPromises({warrantyOffered:'no', warrantyTerms:'old terms',guaranteePromise:'old promise',
    exchangeEligible:'no',exchangeColours:'all'}),{warrantyOffered:'no',exchangeEligible:'no'});
  assert.deepEqual(promiseIssues({warrantyOffered:'yes',guaranteeOffered:'yes'}).map(issue=>issue.field),
    ['warrantyProvider','warrantyDuration','warrantyCoverage','warrantyTerms','guaranteeDuration','guaranteePromise']);
  assert.ok(promiseIssues({exchangeEligible:'yes'}).length);
  const terms={exchangeEligible:'yes',exchangeColours:['Red','Blue']};
  assert.ok(exchangeOfferIssues(terms, publicationSnapshot().offers).length);
  const selection=(value:string,pack='Pair')=>[{name:'Colour',value},{name:'Pack size',value:pack}];
  assert.ok(exchangeMatches(terms,selection('Red'),selection('Blue')));
  for(const next of [selection('Blue','Single'),selection('Green'),selection('Red'),[]])
    assert.equal(exchangeMatches(terms,selection('Red'),next),false);
  assert.equal(exchangeMatches(terms,selection('Green'),selection('Blue')),false);
  const form = new FormData();
  for (const [key,value] of Object.entries({orderItemId:'one',quantity:'1',requestedResolution:'replacement',reason:'change_of_mind',
    detail:'I would like a different size.',locale:'en-NP',idempotencyKey:'exchange-test',exchangeOfferId:'large',exchangeVersion:'v1'}))
    form.append(key,value);
  assert.deepEqual(parseReturnRequest(form).input?.exchange,{id:'large',version:'v1'});
  form.set('reason','damaged');
  assert.equal(parseReturnRequest(form).input,undefined);
  form.delete('exchangeOfferId');form.delete('exchangeVersion');
  assert.equal(parseReturnRequest(form).input?.reason,'damaged');
});

void test('exchange matches the buyer price recorded at checkout, including the approved price addition', async () => {
  const f=await publicCheckoutFixture({exchange:true});
  try {
    Object.assign(f.db,{[VARIANT_PRICING_CAPABILITY]:true});
    const [line]=(await getCart(f.db,f.cartHash)).items;
    const live=line.currentChoice;
    assert.ok(live?.orderable && typeof line.revision==='number');
    assert.ok(live.pricePaisa>80_000);
    await updateOfferCartLine(f.db,f.cartHash,{itemId:line.id,quantity:1,revision:line.revision,
      requestId:'exchange-accept-price',refresh:{versionId:live.versionId,publicVersionId:live.publicVersionId,
        pricePaisa:live.pricePaisa}},Date.now());
    const [item]=(await getCart(f.db,f.cartHash)).items;
    const quote=f.body.reviewedQuote;
    const parsed=parseCheckoutInput({...f.body,reviewedQuote:{...quote,
      lines:[{...quote.lines[0],pricePaisa:item.pricePaisa,revision:item.revision,
        pricingRuleVersion:item.selectedOffer?.pricingRuleVersion}],
      payablePaisa:quote.payablePaisa+live.pricePaisa-quote.lines[0].pricePaisa}});
    assert.ok(parsed.value,parsed.errors.join(' '));
    const form=await validateSellerFormSubmission(f.db,'commerce.checkout',f.body.formVersion,
      f.body.customAnswers,parsed.value.idempotencyKey);
    const placed=await createCodOrder(f.db,f.cartHash,'exchange-priced-checkout',
      {...parsed.value,customerAuthSubject:'customer'},Date.now(),'customer',{versionId:form.versionId,answers:form.answers});
    const order=f.sqlite.prepare('SELECT id FROM orders WHERE order_number=?').get(placed.orderNumber)!;
    const source=f.sqlite.prepare('SELECT id,unit_price_paisa FROM order_items WHERE order_id=?').get(order.id)!;
    assert.equal(source.unit_price_paisa,80_000);
    f.sqlite.prepare("UPDATE order_items SET fulfillment_status='delivered' WHERE id=?").run(source.id);
    const quoteNow=()=>readExchange(f.db,String(source.id),Date.now());
    assert.equal((await quoteNow())?.choices.find(c=>c.id==='large')?.available,2);
    Object.assign(f.db,{[VARIANT_PRICING_CAPABILITY]:false});
    assert.deepEqual((await quoteNow())?.choices,[]);
  } finally { f.dispose(); }
});

void test('an exchange follows the purchased promise through stock, review, cancellation, dispatch and delivery', async () => {
  const f=await manualOrderFixture({method:'cod',exchange:true});
  try {
    const access={orderNumber:f.order.orderNumber, customerId:'customer',receiptTokenHash:null};
    const itemId=String(f.sqlite.prepare('SELECT id FROM order_items WHERE order_id=?').get(f.orderId)!.id);
    const original=await getOrderItemOfferSnapshot(f.db,itemId);
    assert.ok(original?.publicVersionId);
    assert.equal(await purchasedCover(f.db,f.productId,original.publicVersionId),'photo');
    assert.equal(await purchasedCover(f.db,'different-product',original.publicVersionId),undefined);
    assert.equal(await purchasedCover(f.db,f.productId,'different-version'),undefined);
    const set=await getPublicOfferSet(f.db,f.productId);
    assert.ok(set);
    assert.equal(set.details?.warrantyCoverage,'Loose handles');
    assert.equal(original.promises?.guaranteeDuration,'30 days');
    assert.equal(original.promises?.exchangeSizes,'all');
    assert.deepEqual(exchangeOptions({...original,promises:undefined},80000,set),[]);
    assert.deepEqual(exchangeOptions(original,90000,set),[]);
    assert.deepEqual(exchangeOptions({...original,unitsPerOffer:4},80000,set),[]);
    await f.db.batch(await prepareOrderStockSettlement(f.db,{orderId:f.orderId,itemIds:[itemId],action:'consume',
      actorId:'reviewer',requestId:'exchange-original-dispatch',reason:'Fictional original medium cup left inventory.'}));
    const now=Date.now(), delivered=now-86_400_000;
    f.sqlite.prepare("UPDATE order_items SET fulfillment_status='delivered' WHERE id=?").run(itemId);
    f.sqlite.prepare("INSERT INTO order_item_status_events(id,order_item_id,from_status,to_status,note,actor_id,request_id,created_at) VALUES('delivered',?,'shipped','delivered','Fictional delivery','reviewer','exchange-delivery',?)").run(itemId,delivered);
    assert.equal(await readCustomerAftercareContext(f.db,{...access,customerId:'someone-else'}),null);
    const context=await readCustomerAftercareContext(f.db,access);
    const quote=context?.items[0].exchange;
    assert.ok(quote);
    assert.equal(quote.deliveryPaisa,0);
    assert.equal(quote.deadline,exchangeDeadline(delivered,context!.policy!.generalDays));
    assert.deepEqual(quote.choices.map(c=>[c.id,c.available] as const).sort(([a],[b])=>a.localeCompare(b)),[['large',2],['small',0]]);
    const request={...access,orderItemId:itemId,quantity:1,reason:'change_of_mind' as const,requestedResolution:'replacement' as const,
      exchange:{id:'large',version:set.versionId},detail:'I want to exchange my unused medium cup for a large cup.',
      locale:'en-NP' as const,idempotencyKey:'exchange-cup-test',evidence:[],now};
    for (const id of ['small','medium','other-shop']) await assert.rejects(createCustomerReturnRequest(f.db,{...request,exchange:{...request.exchange,id}}),/no longer available/);
    await assert.rejects(createCustomerReturnRequest(f.db,{...request,now:quote.deadline+1}),/deadline/);
    await assert.rejects(createCustomerReturnRequest(f.db,{...request,exchange:{id:'large',version:'stale'}}),/no longer available/);
    const result=await createCustomerReturnRequest(f.db,request);
    assert.equal(result.eligibilityDecision,'eligible');
    assert.equal((await createCustomerReturnRequest(f.db,request)).duplicate,true);
    await assert.rejects(createCustomerReturnRequest(f.db,{...request,exchange:undefined}),/different exchange/);
    const receipt=await savedExchange(f.db,result.id);
    assert.equal(receipt?.id,'large');
    assert.equal(receipt?.label,'Size · Large');
    assert.equal((await getSellerReturnDetail(f.db,result.id,'registered'))?.exchangeLabel,receipt.label);
    assert.equal((await getCustomerReturnDetail(f.db,result.id,access.orderNumber,null,'customer'))?.exchangeLabel,receipt.label);
    const review={returnRequestId:result.id,actorId:'reviewer',actorRole:'super_admin' as const,action:'approve' as const,
      note:'Confirmed the requested larger cup at the same price.',publicMessageEn:'The larger cup is approved for exchange.',
      publicMessageNe:'ठूलो कपको साटफेर स्वीकृत भयो।',responsibility:'buyer' as const,outcome:'replacement' as const,
      requestId:'exchange-review',now:Date.now()};
    const changeStock=(n:number)=>f.sqlite.prepare("UPDATE offer_stock SET available=?,revision=revision+1 WHERE offer_id='large'").run(n);
    const stock=(id:string)=>({...f.sqlite.prepare('SELECT available,reserved FROM offer_stock WHERE offer_id=?').get(id)!});
    changeStock(0);
    await assert.rejects(reviewReturnAsAdmin(f.db,review),/no longer available/);
    assert.equal((await getReturnHandling(f.db,result.id))?.caseStatus,'requested');
    changeStock(2);
    // Another checkout takes the last unit after the review read, just before its transaction starts.
    const competingSale = new Proxy(f.db,{get(target,key){
      if(key==='batch')return (statements:D1PreparedStatement[])=>{ changeStock(0);return target.batch(statements); };
      const value=Reflect.get(target,key);
      return typeof value==='function'?value.bind(target):value;
    }});
    await assert.rejects(reviewReturnAsAdmin(competingSale,review),/stock changed/);
    assert.equal((await getReturnHandling(f.db,result.id))?.caseStatus,'requested');
    assert.deepEqual(stock('large'),{available:0,reserved:0});
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM return_stock_actions WHERE case_id=?').get(result.id)?.n,0);
    changeStock(2);
    await reviewReturnAsAdmin(f.db,review);
    await reviewReturnAsAdmin(f.db,review);
    assert.deepEqual(stock('large'),{available:1,reserved:1});
    let index=0;
    async function act(extra:Pick<HandlingInput,'action'> & Partial<HandlingInput>){
      const row=(await getReturnHandling(f.db,result.id))!;
      const ctx={actorId:'reviewer',expectedRevision:String(row.revision),requestId:'exchange-physical-'+index++,now:Date.now()};
      const input:HandlingInput={caseId:result.id,occurredAt:row.now,publicMessage:'We recorded the exchange step.',
        privateNote:'Reviewed the original medium and requested large cup.',evidenceReference:'FICTIONAL-EXCHANGE',...extra};
      const response=await recordReturnHandling(f.db,ctx,input);
      assert.deepEqual(await recordReturnHandling(f.db,ctx,input),response);
      return response;
    }
    // Staff can undo a hold before promising a date. A new decision is required.
    await act({action:'cancel_replacement'});
    assert.deepEqual(stock('large'),{available:2,reserved:0});
    assert.equal((await getReturnHandling(f.db,result.id))?.caseStatus,'under_investigation');
    await assert.rejects(act({action:'cancel_replacement'}),/approved/);
    await reviewReturnAsAdmin(f.db,{...review,requestId:'exchange-reapprove'});
    await act({action:'receive',quantity:1});
    await act({action:'inspect',quantity:1,disposition:'restock'});
    assert.deepEqual(stock('medium'),{available:5,reserved:0});
    const prepare=()=>act({action:'prepare_replacement',customerAgreementReference:'LARGE-EXCHANGE-AGREED',promisedAt:Date.now()+86400000});
    const first=await prepare();
    assert.deepEqual(stock('large'),{available:1,reserved:1});
    await act({action:'cancel_replacement',shipmentId:first.shipmentId!});
    assert.deepEqual(stock('large'),{available:2,reserved:0});
    await assert.rejects(prepare(),/replacement outcome/);
    await assert.rejects(reviewReturnAsAdmin(f.db,{...review,action:'reject',requestId:'reject-after-inspection'}),/handed over/);
    await reviewReturnAsAdmin(f.db,{...review,requestId:'exchange-approve-again'});
    // Other buyers can use the last free unit before the agreed replacement is prepared.
    changeStock(0);
    const lost=(await prepare()).shipmentId!;
    assert.deepEqual(stock('large'),{available:0,reserved:1});
    await act({action:'dispatch_replacement',shipmentId:lost,carrierReference:'LOST-SAMPLE'});
    await act({action:'lost_replacement',shipmentId:lost});
    assert.deepEqual(stock('large'),{available:0,reserved:0});
    assert.equal((await getReturnHandling(f.db,result.id))?.caseStatus,'under_investigation');
    await assert.rejects(reviewReturnAsAdmin(f.db,{...review,requestId:'exchange-sold-out'}),/no longer available/);
    changeStock(1);
    await reviewReturnAsAdmin(f.db,{...review,requestId:'exchange-replace-lost'});
    assert.deepEqual(stock('large'),{available:0,reserved:1});
    // Republish a new price after approval. Keep the exact held item at the agreed price.
    const work=await getProductWorkspace(f.db,'registered-owner',f.attached.id);
    assert.ok(work.case);
    const sent=await submitProductPriceRevision(f.db,{actorId:'registered-owner',requestId:'exchange-new-price',
      expectedRevision:String(f.approved.revision),now:Date.now()},{draftId:work.id,baseVersionId:f.approved.versionId,
      expectedDraftRevision:String(work.revision),expectedCaseId:work.case.caseId,expectedCaseRevision:String(work.case.revision),
      replaceVersionId:work.case.versionId,offerId:'large',price:'900',note:'Change the price on new purchases of this fictional cup.'});
    const candidate=await getProductPublicationReview(f.db,'reviewer',sent.caseId);
    await reviewProductPublication(f.db,{actorId:'reviewer',requestId:'exchange-new-price-reviewed',
      expectedRevision:String(candidate.revision),now:Date.now()},{caseId:sent.caseId,versionId:candidate.candidate.versionId,
      expectedCaseRevision:String(candidate.caseRevision),action:'approve_and_publish',reason:'Check the revised price for new purchases only.',
      checks:{sameItem:true,accurateCover:true,eligibilityEvidence:[]}});
    const updated=await getPublicOfferSet(f.db,f.productId);
    assert.notEqual(updated?.versionId,set.versionId);
    assert.equal(updated?.offers.find(item=>item.id==='large')?.pricePaisa,90_000);
    const shipmentId=(await prepare()).shipmentId!;
    await assert.rejects(act({action:'dispatch_replacement',shipmentId,carrierReference:'X'.repeat(101)}),/100 characters/);
    await act({action:'dispatch_replacement',shipmentId,carrierReference:'FICTIONAL-DISPATCH'});
    await act({action:'deliver_replacement',shipmentId});
    await advanceReturnAsAdmin(f.db,{returnRequestId:result.id,actorId:'reviewer',actorRole:'super_admin',action:'resolve_replacement',
      note:'The buyer confirmed receiving the larger cup.',publicMessageEn:'Your exchange is complete.',publicMessageNe:'साटफेर पूरा भयो।',
      reference:'FICTIONAL-DISPATCH',restockQuantity:0,requestId:'exchange-close',now:Date.now()});
    assert.deepEqual(stock('large'),{available:0,reserved:0});
    assert.deepEqual(stock('medium'),{available:5,reserved:0});
    assert.equal(f.sqlite.prepare('SELECT status FROM return_requests WHERE id=?').get(result.id)?.status,'resolved');
    assert.deepEqual(await getOrderItemOfferSnapshot(f.db,itemId),original);
  } finally { f.dispose(); }
});
