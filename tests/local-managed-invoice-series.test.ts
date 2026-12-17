import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {requireDatabase} from '../lib/db/d1';
import {localPreviewBindings} from '../lib/staging/local-preview-bindings';
import {SIMULATED_RECORD_LABEL} from '../lib/staging/environment';
import {getManagedLiveActivationReview,activateManagedMakerLive} from '../lib/managed-commerce/live-activation';
import {recordManagedLiveFinancialScope,readManagedLiveFinancialReadiness} from '../lib/managed-commerce/live-billing';
import {uploadManagedClearanceEvidence} from '../lib/managed-commerce/live-clearance-evidence';
import {reviewManagedClearance} from '../lib/managed-commerce/live-clearance';
import {getLiveManagedInvoiceDocument} from '../lib/db/repositories/live-managed-documents';
import {LiveManagedInvoiceDocumentView} from '../components/commerce/live-managed-invoice-document';
import {getPublicOfferSet} from '../lib/products/public-offers';
import {addOfferCartLine} from '../lib/cart/offer-cart';
import {createCodOrder} from '../lib/db/repositories/orders';
import {publishedLiveMakerFixture} from './helpers/live-maker-offer-fixture';
import {seedCheckoutBuyer} from './helpers/checkout-contact';

const bindings=localPreviewBindings({
 HASTABAZAAR_RUNTIME_ENV:'local_staging',NODE_ENV:'development',APP_ORIGIN:'http://localhost:3018',
 HASTABAZAAR_MAIL_MODE:'capture',HASTABAZAAR_RECIPIENT_DOMAIN:'local.hastabazaar.test',HASTABAZAAR_PAYMENT_MODE:'simulated',
},'serve');

void test('local series opens atomically with document review, advances on actual checkout and is rejected by hosted connections',async()=>{
 const f=await publishedLiveMakerFixture(true,{variants:true,confirmAtSubmission:true});
 try{
  assert.ok(f.sqlite.prepare('PRAGMA database_list').all().every(row=>!row.file));
  const db=requireDatabase({...bindings,DB:f.db});
  const review=()=>getManagedLiveActivationReview(db,'reviewer',f.sellerId);
  const manual={companyEntityReference:'test-company',companyScopeDigest:'0'.repeat(64),issuerModel:'company_commercial_invoice_v1' as const,
   issuer:{legalName:'Example company',taxMode:'PAN',taxRegistrationNumber:'123456789',address:'Test address',phone:'9800000000'},
   seriesPrefix:'HB-TEST-MANUAL',seriesVersion:'test',openingNumber:1,evidenceReference:'test invoice records',reason:'Local series cannot be selected manually.'};
  await assert.rejects(recordManagedLiveFinancialScope(f.db,f.ctx('reserved-prefix'),manual),/reserved for automatic local invoices/);
  await assert.rejects(recordManagedLiveFinancialScope(db,f.ctx('manual-prefix'),{...manual,seriesPrefix:'OTHER'}),/set automatically/);
  const count=()=>f.sqlite.prepare('SELECT COUNT(*) n FROM managed_live_financial_scopes').get()?.n;
  const first=await review(),plan=first.localInvoicePlan;
  const hosted=await getManagedLiveActivationReview(f.db,'reviewer',f.sellerId);
  assert.equal(hosted.localInvoicePlan,null);
  assert.ok(hosted.blockers.some(step=>step.id==='actual_invoice_scope'));
  assert.ok(plan);assert.equal(first.financial,null);
  assert.deepEqual((await review()).localInvoicePlan,plan);
  assert.equal(first.readyForActivation,false);
  assert.equal(first.blockers.some(step=>step.id==='actual_invoice_scope'),false);
  assert.equal(first.blockers.some(step=>step.id==='external_clearance'),true);
  assert.equal((await getPublicOfferSet(db,f.productId))?.orderable,false);
  assert.equal(count(),0);
  const upload=await uploadManagedClearanceEvidence(db,f.bucket,f.ctx('test-series-file'),
   {sellerId:f.sellerId,materialScopeDigest:first.scope.materialScopeDigest},f.externalFile());
  const now=Date.now();
  const input={
   sellerId:f.sellerId,scopeDigest:first.scope.materialScopeDigest,evidenceIds:[upload.id],
   financialScopeId:plan.id,issuerScopeDigest:plan.issuerScopeDigest,issuerModel:'company_commercial_invoice_v1' as const,
   issuer:'Fictional Independent Review',externalReference:'FICTIONAL-CLEARANCE-01',
   issuedAt:now-120000,effectiveFrom:now-60000,validUntil:now+86400000,externalAuthenticityConfirmed:true,
   supplierRegistrationTaxAssessmentConfirmed:true,invoiceIssuerConfirmed:true,payoutBeneficiaryConfirmed:true,
   reason:'Review the retained fictional invoice, registration, tax and owner evidence.',
  };
  const ctx=f.ctx('test-series-clearance');
  await assert.rejects(reviewManagedClearance(f.db,ctx,input));
  await assert.rejects(reviewManagedClearance(db,{...ctx,actorId:f.ownerId},input),{status:403});
  await assert.rejects(reviewManagedClearance(db,ctx,{...input,invoiceIssuerConfirmed:false}));
  await assert.rejects(reviewManagedClearance(db,ctx,{...input,issuerScopeDigest:'0'.repeat(64)}));
  await assert.rejects(reviewManagedClearance(db,ctx,{...input,financialScopeId:'invented'}));
  assert.equal(count(),0);
  f.sqlite.exec("CREATE TEMP TRIGGER interrupt_review BEFORE INSERT ON managed_live_clearances BEGIN SELECT RAISE(ABORT,'test rollback'); END");
  await assert.rejects(reviewManagedClearance(db,ctx,input));
  assert.equal(count(),0);
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM managed_live_invoice_series').get()?.n,0);
  f.sqlite.exec('DROP TRIGGER temp.interrupt_review');
  const clearance=await reviewManagedClearance(db,ctx,input);
  assert.deepEqual(await reviewManagedClearance(db,ctx,input),clearance);
  const ready=await review();
  assert.equal(ready.readyForActivation,true);
  assert.equal(ready.enabled,false);
  assert.equal(ready.localInvoicePlan,null);
  assert.equal(ready.financial?.id,plan.id);
  assert.equal(count(),1);
  assert.ok(String(f.sqlite.prepare('SELECT reason FROM managed_live_financial_scopes').get()?.reason).includes(SIMULATED_RECORD_LABEL));
  const secondShop=await getManagedLiveActivationReview(db,'reviewer','maker');
  assert.equal(secondShop.localInvoicePlan,null);
  assert.equal(secondShop.financial?.id,plan.id);
  assert.equal(secondShop.enabled,false,'invoice setup cannot approve a different shop');
  assert.equal(secondShop.clearance,null);
  const other={sellerId:secondShop.sellerId,companyEntityReference:ready.scope.companyEntityReference,companyScopeDigest:ready.scope.companyScopeDigest};
  assert.equal((await readManagedLiveFinancialReadiness(db,other,Date.now())).financialScopeId,plan.id);
  await assert.rejects(readManagedLiveFinancialReadiness(f.db,other,Date.now()),{status:403});
  const hostedConnection=requireDatabase({...bindings,DB:db,HASTABAZAAR_RUNTIME_ENV:'production'});
  await assert.rejects(readManagedLiveFinancialReadiness(hostedConnection,other,Date.now()),{status:403});
  await activateManagedMakerLive(db,f.ctx('activate-local-series',String(ready.participationVersion)),{
   sellerId:f.sellerId,readinessDigest:ready.readinessDigest,clearanceId:clearance.id,reason:'Open the verified fictional shop for this isolated checkout test.',
  });
  const buyerId='local-invoice-buyer',email=buyerId+'@local.hastabazaar.test',phone='9811111111';
  await seedCheckoutBuyer(db,buyerId,email,phone);
  for(const index of [1,2]){
   const cart='test-invoice-cart-'+index,receipt='test-invoice-receipt-'+index;
   const offers=await getPublicOfferSet(db,f.productId);
   assert.ok(offers?.orderable);
   const offer=offers.offers.find(item=>item.id===f.offerId);
   assert.ok(offer?.orderable);
   await addOfferCartLine(db,cart,{productId:f.productId,offerId:f.offerId,versionId:offers.versionId,
    publicVersionId:offers.publicVersionId,pricePaisa:offer.pricePaisa,quantity:1,requestId:'test-invoice-line-'+index},Date.now());
   const orderInput={customerAuthSubject:buyerId,customerEmail:email,customerPhone:phone,locale:'en-NP' as const,
    termsAccepted:true as const,idempotencyKey:crypto.randomUUID(),address:{recipientName:'Fictional buyer',phone,
     province:'Bagmati',district:'Kathmandu',municipality:'Kathmandu',locality:'Fictional delivery location'}};
   const order=await createCodOrder(db,cart,receipt,orderInput,Date.now(),buyerId);
   assert.equal((await createCodOrder(db,cart,receipt,orderInput,Date.now(),buyerId)).orderNumber,order.orderNumber);
   const inv=f.sqlite.prepare('SELECT invoice_group_id id,invoice_number number FROM managed_live_invoice_numbers WHERE sequence=?').get(index);
   assert.equal(inv?.number,plan.seriesPrefix+'-'+String(index).padStart(2,'0'));
   const document=await getLiveManagedInvoiceDocument(db,{orderNumber:order.orderNumber,invoiceId:String(inv?.id),receiptTokenHash:null,customerId:buyerId});
   assert.ok(document);
   assert.match(renderToStaticMarkup(createElement(LiveManagedInvoiceDocumentView,{document})),/LOCAL TEST INVOICE/);
   assert.equal(f.sqlite.prepare('SELECT next_number n FROM managed_live_invoice_series').get()?.n,index+1);
   assert.equal((await review()).financial?.id,plan.id);
  }
  assert.equal(count(),1);
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM managed_live_invoice_numbers').get()?.n,2);
 }finally{f.dispose();}
});
