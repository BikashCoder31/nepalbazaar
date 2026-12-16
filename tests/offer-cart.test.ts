import {getProductWorkspace} from '../lib/products/intake-workspace';
import {submitProductPriceRevision,getProductPublicationReview,reviewProductPublication} from '../lib/products/publication';
import {getPublishedProductBySlug,listPublishedProducts,listHomepageLatestProducts} from '../lib/db/repositories/products';
import {productStructuredData} from '../lib/seo/discovery';
import {summarizePublicOffers} from '../lib/products/public-offers';
import assert from 'node:assert/strict';
import test from 'node:test';
import {publishedOfferFixture} from './helpers/public-offer-fixture';
import {getPublicOfferSet} from '../lib/products/public-offers';
import {getCart} from '../lib/db/repositories/cart';
import {getOfferStock,pauseOfferStock} from '../lib/products/offer-inventory';
async function api(){const path='../lib/cart/offer-cart',m=await import(path).catch(()=>null);assert.equal(typeof m?.addOfferCartLine,'function','Cart additions must bind one exact offer and an idempotent request.');return m!;}
void test('saved options read the published preparation choice even without it in the saved cart', async () => {
  const m = await api(), f = await publishedOfferFixture();
  try {
    const set = await getPublicOfferSet(f.db, f.productId);
    assert.ok(set);
    f.sqlite.prepare('UPDATE products SET made_to_order=0, preparation_days=2 WHERE id=?').run(f.productId);
    await m.addOfferCartLine(f.db, 'preparation-cart', {
      productId: f.productId, offerId: 'medium', versionId: set.versionId,
      publicVersionId: set.publicVersionId, pricePaisa: 80000, quantity: 1, requestId: 'cart-preparation-001',
    }, f.now + 20);
    const read = async () => (await getCart(f.db, 'preparation-cart')).items[0];
    const ready = await read();
    assert.equal(ready.madeToOrder, 0);
    assert.equal(ready.preparationDays, 2);
    f.sqlite.prepare('UPDATE products SET made_to_order=1 WHERE id=?').run(f.productId);
    const custom = await read();
    assert.equal(custom.madeToOrder, 1);
    assert.equal(custom.pricePaisa, ready.pricePaisa);
    f.sqlite.prepare("UPDATE products SET status='archived' WHERE id=?").run(f.productId);
    assert.equal((await read()).madeToOrder, null);
  } finally {
    f.dispose();
  }
});

void test('a held seller line remains in a mixed-seller cart without leaking unpublished facts or losing another seller’s choice',async()=>{const m=await api(),f=await publishedOfferFixture();try{
 const set=await getPublicOfferSet(f.db,f.productId);assert.ok(set);await m.addOfferCartLine(f.db,'mixed-cart',{productId:f.productId,offerId:'medium',versionId:set.versionId,publicVersionId:set.publicVersionId,pricePaisa:80000,quantity:1,requestId:'mixed-cart-medium-add'},f.now+20);
 // Model a retained old cart line whose other seller is no longer order-ready.
 f.sqlite.exec("INSERT INTO products(id,seller_id,category_id,slug,sku,name_en,description_en,price_paisa,inventory_quantity,producer,materials,status,created_at,updated_at) VALUES('held-maker-product','maker','cups','held-maker-product','HELD-MAKER','PRIVATE-UNREVIEWED-NAME','PRIVATE-UNREVIEWED-DESCRIPTION',50500,5,'Fictional maker','Clay','draft',1,1);INSERT INTO cart_items(id,cart_id,product_id,quantity,created_at,updated_at) SELECT 'retained-maker-line',id,'held-maker-product',3,1,1 FROM carts WHERE anonymous_token_hash='mixed-cart'");
 const cart=await getCart(f.db,'mixed-cart');assert.equal(cart.items.length,2);assert.equal(cart.itemCount,4);assert.equal(cart.hasUnavailableItems,true);const held=cart.items.find(item=>item.sellerId==='maker'),ready=cart.items.find(item=>item.sellerId==='registered');assert.equal(held?.quantity,3);assert.equal(held?.pricePaisa,null);assert.equal(ready?.productStatus,'published');assert.equal(ready?.offerId,'medium');assert.equal(ready?.quantity,1);assert.doesNotMatch(JSON.stringify(cart),/PRIVATE-UNREVIEWED/);
}finally{f.dispose();}});
void test('parent discount labels use one genuine shared price pair; an empty public offer set has no invented price',async()=>{const f=await publishedOfferFixture();try{
 const set=await getPublicOfferSet(f.db,f.productId);assert.ok(set);const offers=set.offers.map(offer=>({...offer,compareAtPricePaisa:offer.id==='medium'?100000:offer.id==='large'?120000:200000}));assert.equal(summarizePublicOffers(offers).compareAtPricePaisa,null);assert.equal(summarizePublicOffers(offers).pricePaisa,80000);
 const shared=offers.map(offer=>offer.orderable?{...offer,pricePaisa:80000,compareAtPricePaisa:100000}:offer);assert.equal(summarizePublicOffers(shared).compareAtPricePaisa,100000);assert.equal(summarizePublicOffers(shared).from,false);
 const empty={...set,offers:[],orderable:false,display:summarizePublicOffers([])},detail=await getPublishedProductBySlug(f.db,f.slug);assert.ok(detail);assert.equal(empty.display.pricePaisa,null);assert.equal(productStructuredData({...detail,pricePaisa:null,offerSet:empty},{count:0,average:null}).offers,undefined);
}finally{f.dispose();}});
void test('two real sizes remain separate cart lines; an acknowledged or lost-response retry adds once',async()=>{const m=await api(),f=await publishedOfferFixture();try{
 const set=await getPublicOfferSet(f.db,f.productId,f.now+20);assert.ok(set);const base={productId:f.productId,versionId:set.versionId,publicVersionId:set.publicVersionId,quantity:1};
 const medium={...base,offerId:'medium',pricePaisa:80000,requestId:'cart-medium-request-001'};await m.addOfferCartLine(f.db,'test-cart',medium,f.now+20);await m.addOfferCartLine(f.db,'test-cart',medium,f.now+21);await m.addOfferCartLine(f.db,'test-cart',{...base,offerId:'large',pricePaisa:100000,requestId:'cart-large-request-001'},f.now+22);
 const cart=await getCart(f.db,'test-cart');assert.equal(cart.items.length,2);assert.equal(cart.itemCount,2);assert.equal(cart.itemSubtotalPaisa,180000);assert.equal(cart.hasUnavailableItems,false);assert.deepEqual(cart.items.map(item=>item.offerId),['medium','large']);assert.deepEqual(cart.items.map(item=>item.selectedOffer?.selection[0].value),['Medium','Large']);assert.equal((await getOfferStock(f.db,'medium'))?.available,5);assert.equal((await getOfferStock(f.db,'medium'))?.reserved,0);
 await assert.rejects(()=>m.addOfferCartLine(f.db,'test-cart',{...medium,quantity:2},f.now+23),/request|changed/i);assert.equal((await getCart(f.db,'test-cart')).itemCount,2);assert.equal((await getCart(f.db,'another-cart')).items.length,0);
}finally{f.dispose();}});
void test('out-of-stock, stale and foreign choices cannot be added; an unavailable line remains alongside the other exact choice',async()=>{const m=await api(),f=await publishedOfferFixture();try{
 const set=await getPublicOfferSet(f.db,f.productId,f.now+20);assert.ok(set);const base={productId:f.productId,versionId:set.versionId,publicVersionId:set.publicVersionId,quantity:1};
 for(const [index,change] of [{offerId:'small',pricePaisa:60000},{offerId:'foreign',pricePaisa:80000},{offerId:'medium',pricePaisa:79999},{offerId:'medium',pricePaisa:80000,versionId:'stale-version'}].entries())await assert.rejects(()=>m.addOfferCartLine(f.db,'test-cart',{...base,...change,requestId:'invalid-cart-request-'+index},f.now+20));
 for(const [offerId,pricePaisa]of [['medium',80000],['large',100000]]as const)await m.addOfferCartLine(f.db,'test-cart',{...base,offerId,pricePaisa,requestId:'valid-cart-request-'+offerId},f.now+21);
 const stock=await getOfferStock(f.db,'medium');await pauseOfferStock(f.db,{actorId:'registered-owner',requestId:'cart-choice-paused',expectedRevision:String(stock?.revision),now:f.now+22},{offerId:'medium',paused:true,reason:'This exact fictional size is unavailable; preserve the other selected size.'});
 const cart=await getCart(f.db,'test-cart');assert.equal(cart.items.length,2);assert.equal(cart.hasUnavailableItems,true);assert.equal(cart.items.find(item=>item.offerId==='medium')?.selectedOffer?.selection[0].value,'Medium');assert.equal(cart.items.find(item=>item.offerId==='medium')?.productStatus,'archived');assert.equal(cart.items.find(item=>item.offerId==='large')?.productStatus,'published');
}finally{f.dispose();}});

void test('an actually approved price revision updates discovery and metadata while the old cart choice waits for explicit confirmation',async()=>{const m=await api(),f=await publishedOfferFixture();try{
 const set=await getPublicOfferSet(f.db,f.productId);assert.ok(set);await m.addOfferCartLine(f.db,'price-cart',{productId:f.productId,offerId:'medium',versionId:set.versionId,publicVersionId:set.publicVersionId,pricePaisa:80000,quantity:1,requestId:'price-cart-original-add'},f.now+20);
 const work=await getProductWorkspace(f.db,'registered-owner',f.attached.id),sent=await submitProductPriceRevision(f.db,{actorId:'registered-owner',requestId:'price-cart-revision',expectedRevision:String(f.approved.revision),now:f.now+21},{draftId:work.id,baseVersionId:f.approved.versionId,expectedDraftRevision:String(work.revision),expectedCaseId:f.sent.caseId,expectedCaseRevision:String(f.approved.caseRevision),replaceVersionId:f.sent.versionId,offerId:'medium',price:'950',note:'Review this exact fictional size price.'});
 const review=await getProductPublicationReview(f.db,'reviewer',sent.caseId);await reviewProductPublication(f.db,{actorId:'reviewer',requestId:'price-cart-publish',expectedRevision:String(review.revision),now:f.now+22},{caseId:sent.caseId,versionId:review.candidate.versionId,expectedCaseRevision:String(review.caseRevision),action:'approve_and_publish',reason:'Approve this exact price with the retained physical choice and public facts.',checks:{sameItem:true,accurateCover:true,eligibilityEvidence:[]}});
 const detail=await getPublishedProductBySlug(f.db,f.slug);assert.ok(detail);assert.equal(detail.pricePaisa,95000);assert.equal((await listPublishedProducts(f.db))[0].pricePaisa,95000);assert.equal((await listHomepageLatestProducts(f.db))[0].pricePaisa,95000);assert.equal(productStructuredData(detail,{count:0,average:null}).offers?.lowPrice,'950.00');
 let cart=await getCart(f.db,'price-cart');assert.equal(cart.items[0].offerId,'medium');assert.equal(cart.items[0].pricePaisa,80000);assert.equal(cart.items[0].currentChoice?.pricePaisa,95000);assert.equal(cart.hasUnavailableItems,true);const line=cart.items[0],request={itemId:line.id,quantity:1,revision:line.revision,requestId:'confirm-current-cart-choice',refresh:{versionId:line.currentChoice!.versionId,publicVersionId:line.currentChoice!.publicVersionId,pricePaisa:95000}};
 await m.updateOfferCartLine(f.db,'price-cart',request,f.now+23);await m.updateOfferCartLine(f.db,'price-cart',request,f.now+24);cart=await getCart(f.db,'price-cart');assert.equal(cart.itemCount,1);assert.equal(cart.itemSubtotalPaisa,95000);assert.equal(cart.hasUnavailableItems,false);assert.equal(cart.items[0].selectedOffer?.selection[0].value,'Medium');
}finally{f.dispose();}});
