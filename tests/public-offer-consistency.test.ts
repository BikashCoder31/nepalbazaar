import {recordRecentlyViewedProduct,listRecentlyViewedProducts,resolveRecentlyViewedProducts} from '../lib/db/repositories/recently-viewed';
import {publishedOfferFixture as published} from './helpers/public-offer-fixture';
import {listPublishedProductsByMaker,listWishlist,setWishlistItem} from '../lib/db/repositories/customers';
import {productStructuredData} from '../lib/seo/discovery';
import {publicCatalogueQuery} from '../lib/products/public-catalogue-query';
import assert from 'node:assert/strict';
import test from 'node:test';
import { productPublicationFixture } from './helpers/product-publication-fixture';
import { readyRegisteredSeller } from './helpers/ready-registered-seller';
import { addCartItem, getCart } from '../lib/db/repositories/cart';
import { addOfferCartLine } from '../lib/cart/offer-cart';
import { changeProductAvailability } from '../lib/products/availability';
import { getProductWorkspace, saveProductWorkspace, submitProductIntake } from '../lib/products/intake-workspace';
import { publicationHead } from '../lib/products/publication-candidates';
import { getProductPublicationReview } from '../lib/products/publication';
import { VARIANT_PRICING_CAPABILITY } from '../lib/products/variant-pricing';


import { pauseOfferStock, getOfferStock, mapLegacyProductOffer } from '../lib/products/offer-inventory';
import {getPublishedProductBySlug,getProductMediaObject,listPublishedProducts,countPublishedProducts,listHomepageLatestProducts} from '../lib/db/repositories/products';
import {inspectLegacyProduct,openLegacyProductWorkspace} from '../lib/products/legacy-workspace';
import { getProductForReview, listProductsForReview, listHomepageProductControls } from '../lib/db/repositories/products';

void test('staff see the same available stock as the storefront after approval and when one choice is paused', async () => {
  const f = await published();
  try {
    const { db, productId, slug } = f;
    async function checkAvailable(expected: number) {
      const queue = await listProductsForReview(db, 100, true);
      const detail = await getProductForReview(db, productId);
      const controls = await listHomepageProductControls(db);
      const publicPage = await getPublishedProductBySlug(db, slug);
      assert.equal(queue.find(item => item.id === productId)?.inventoryQuantity, expected);
      assert.equal(detail?.inventoryQuantity, expected);
      assert.equal(controls.items.find(item => item.id === productId)?.inventoryQuantity, expected);
      assert.equal(publicPage?.inventoryQuantity, expected);
    }
    await checkAvailable(7);
    const current = await getOfferStock(db, 'medium');
    await pauseOfferStock(db, {
      actorId: 'registered-owner', requestId: 'pause-medium', expectedRevision: String(current!.revision), now: f.now + 11,
    }, { offerId: 'medium', paused: true, reason: 'Hold this size aside while checking its packaging.' });
    await checkAvailable(2);
  } finally { f.dispose(); }
});

async function publicApi(){const path='../lib/products/public-offers',m=await import(path).catch(()=>null);assert.equal(typeof m?.getPublicOfferSet,'function','Public consumers need one source-bound offer projection.');return m!;}
void test('public display uses exact published offers and available prices; all-unavailable fallback retains real choices',async()=>{
 const m=await publicApi(),f=await published();try{let view=await m.getPublicOfferSet(f.db,f.productId,f.now+10);assert.ok(view);assert.equal(view.display.pricePaisa,80000);assert.equal(view.display.maximumPricePaisa,100000);assert.equal(view.display.from,true);assert.equal(view.display.compareAtPricePaisa,null);assert.equal(view.offers.find((row:{id:string})=>row.id==='small').orderable,false);assert.equal(view.offers.find((row:{id:string})=>row.id==='medium').selection[0].value,'Medium');assert.equal(view.orderable,true);assert.doesNotMatch(JSON.stringify(view),/Private licence|Private review|object_key|content_digest|stockIntent|sellerSku/);
 for(const id of ['medium','large']){const stock=await getOfferStock(f.db,id);await pauseOfferStock(f.db,{actorId:'registered-owner',requestId:'public-pause-'+id,expectedRevision:String(stock!.revision),now:f.now+11},{offerId:id,paused:true,reason:'Temporarily pause this exact size while preserving its quantity and history.'});}view=await m.getPublicOfferSet(f.db,f.productId,f.now+12);assert.equal(view.display.pricePaisa,60000);assert.equal(view.display.maximumPricePaisa,100000);assert.equal(view.orderable,false);assert.equal(view.offers.length,3);
 }finally{f.dispose();}
});
void test('public product responses exclude private licence evidence and internal seller stock codes',async()=>{const f=await published();try{const product=await getPublishedProductBySlug(f.db,f.slug);assert.ok(product);assert.equal(Object.hasOwn(product,'licenceReference'),false);assert.equal(Object.hasOwn(product,'originEvidenceReference'),false);assert.equal(Object.hasOwn(product,'sellerSku'),false);}finally{f.dispose();}});
void test('public offer details omit the internal product condition',async()=>{const f=await published();try{const product=await getPublishedProductBySlug(f.db,f.slug);assert.ok(product?.offerSet?.details);assert.equal(Object.hasOwn(product.offerSet.details,'condition'),false);}finally{f.dispose();}});
void test('opening an unreconciled legacy workspace cannot expose its unknown approval baseline or retained media',async()=>{const f=await productPublicationFixture('',Date.now()-60_000);try{f.sqlite.exec("INSERT INTO products(id,seller_id,category_id,slug,sku,name_en,description_en,price_paisa,inventory_quantity,producer,materials,status,created_at,updated_at) VALUES('unknown-baseline','registered','cups','unknown-baseline','OLD-UNKNOWN','Unreconciled old source','An observed row is not proof of a whole approved version.',50000,3,'Fictional maker','Clay','published',1,1);INSERT INTO product_media(id,product_id,object_key,original_name,mime_type,size_bytes,alt_en,sort_order,created_at) VALUES('unknown-photo','unknown-baseline','private/unknown.png','old.png','image/png',100,'Unreconciled original',0,1)");const source=await inspectLegacyProduct(f.db,'registered-owner','unknown-baseline');await openLegacyProductWorkspace(f.db,{...f.ctx,requestId:'unreconciled-public-check'},{productId:'unknown-baseline',sourceFingerprint:source.sourceFingerprint,retainObserved:true});assert.equal(await getPublishedProductBySlug(f.db,'unknown-baseline'),null);assert.equal((await getProductMediaObject(f.db,'unknown-photo'))?.productStatus,'archived');assert.equal(f.sqlite.prepare("SELECT status FROM products WHERE id='unknown-baseline'").get()!.status,'published');}finally{f.dispose();}});

void test('the owner-approved retained earrings keep their original price, stock and images during first review', async () => {
  const f = await productPublicationFixture('', Date.now() - 60_000, true);
  const productId = 'e421daf9-3ce3-4425-8a2b-a91110711614';
  const slug = 'bhakti-shringar-handmade-tulsi-wood-shree-radha-stud-earrings-4f0aa1f3';
  const originalNote = 'Include the original pouch with an eligible return.';
  const draftNote = 'Fictional private review wording for returns within 7 days.';
  try {
    await readyRegisteredSeller(f, true);
    Object.defineProperty(f.db, VARIANT_PRICING_CAPABILITY, { value: true });
    f.sqlite.prepare(`INSERT INTO products(id,seller_id,category_id,slug,sku,name_en,description_en,price_paisa,inventory_quantity,
      producer,materials,return_eligible,return_conditions,status,created_at,updated_at,published_at)
      VALUES(?,'registered','cups',?,'HB-F006894048E64027B9D696854D97061C','Fictional retained earrings',
      'An original public listing.',51800,10,'Fictional maker','Wood',1,?,'published',1,1,1)`).run(productId, slug, originalNote);
    f.sqlite.prepare(`INSERT INTO product_media(id,product_id,object_key,original_name,mime_type,size_bytes,alt_en,sort_order,created_at)
      VALUES('original-earrings-photo',?,'legacy/earrings.png','earrings.png','image/png',100,'Original fictional earrings',0,1)`).run(productId);

    const assertRetainedListing = async () => {
      const product = await getPublishedProductBySlug(f.db, slug);
      assert.ok(product, 'The original buyer URL should remain visible');
      assert.equal(product.pricePaisa, 51800);
      assert.equal(product.inventoryQuantity, 10);
      assert.equal(product.returnConditions, originalNote);
      assert.equal(Boolean(product.purchasable), true);
      assert.deepEqual(product.media.map(item => item.id), ['original-earrings-photo']);
      assert.equal((await getProductMediaObject(f.db, 'original-earrings-photo'))?.productStatus, 'published');
    };
    await assertRetainedListing();

    const ctx = { actorId: 'registered-owner', expectedRevision: null, now: f.now + 20, requestId: 'open-retained-earrings' };
    const observed = await inspectLegacyProduct(f.db, ctx.actorId, productId);
    const opened = await openLegacyProductWorkspace(f.db, ctx, { productId, sourceFingerprint: observed.sourceFingerprint, retainObserved: true });
    await assertRetainedListing();

    const workspace = await getProductWorkspace(f.db, ctx.actorId, opened.id);
    f.sqlite.prepare(`INSERT INTO product_intake_media(id,draft_id,owner_id,request_id,object_key,mime_type,size_bytes,original_name,content_digest,state,created_at,completed_at)
      VALUES('private-earrings-photo',?,'registered-owner','retain-earrings-private-photo','private/draft-earrings.png','image/png',100,'draft.png','fixture-digest','ready',1,1)`).run(opened.id);
    const saved = await saveProductWorkspace(f.db, { ...ctx, requestId: 'save-earrings-returns', expectedRevision: String(workspace.revision), now: f.now + 21 }, {
      draftId: opened.id, sellerId: 'registered', categoryId: workspace.categoryId,
      answers: { ...workspace.answers, condition: 'new', unitContents: 'One pair', packQuantity: '1', preparationDays: '2',
        returnConditions: draftNote, price: '999', inventoryQuantity: '2' },
      offers: { axes: [], offers: [{ id: 'earrings-pair', selection: {}, price: '999', compareAt: '', sku: '',
        mediaId: 'private-earrings-photo', stockFamilyKey: 'earrings-pair', baseUnit: 'piece', unitsPerOffer: '1',
        included: true, browseOnly: false, stockIntent: '2' }] },
      mediaIds: ['private-earrings-photo'], privateReview: workspace.privateReview, formContext: workspace.formContext,
    });
    const submitted = await submitProductIntake(f.db, { ...ctx, requestId: 'submit-earrings-first-review', expectedRevision: String(saved.revision), now: f.now + 22 }, {
      draftId: opened.id, versionId: saved.versionId, intent: 'review', note: '',
    });
    const head = await publicationHead(f.db, productId);
    assert.ok(head?.pendingVersionId);
    assert.equal(head.currentVersionId, null);
    assert.equal((await getProductWorkspace(f.db, ctx.actorId, opened.id)).answers.returnConditions, draftNote);
    await assertRetainedListing();
    assert.equal(await getProductMediaObject(f.db, 'private-earrings-photo'), null);
    const cart = await addCartItem(f.db, 'retained-earrings-cart', productId, 1, f.now + 23);
    assert.equal(cart.itemSubtotalPaisa, 51800);
    assert.equal(cart.hasUnavailableItems, false);
    await assertRetainedListing();

    const review = await getProductPublicationReview(f.db, 'reviewer', submitted.caseId);
    const mapped = await mapLegacyProductOffer(f.db, {
      ...ctx, actorId: 'reviewer', expectedRevision: String(review.offerRevision), requestId: 'map-retained-earrings', now: f.now + 24,
    }, {
      productId, reason: 'Reconcile the fictional stock, which counts one pair per unit.',
      physicalMapping: { baseUnit: 'piece', unitsPerOffer: 1, stockFamilyKey: 'earrings-pair' },
    });
    assert.equal((await publicationHead(f.db, productId))?.currentVersionId, null);
    await assertRetainedListing();
    await addOfferCartLine(f.db, 'mapped-earrings-cart', {
      productId, offerId: mapped.offerId, versionId: mapped.versionId, publicVersionId: null,
      quantity: 1, pricePaisa: 51800, requestId: 'add-mapped-earrings-to-cart',
    }, f.now + 25);
    const mappedCart = await getCart(f.db, 'mapped-earrings-cart');
    assert.equal(mappedCart.itemSubtotalPaisa, 51800);
    assert.equal(mappedCart.hasUnavailableItems, false);

    await changeProductAvailability(f.db, { ...ctx, requestId: 'withdraw-retained-earrings', now: f.now + 26 }, {
      productId, action: 'owner_stop', reason: 'Withdraw the fictional listing from the storefront.',
    });
    assert.equal(await getPublishedProductBySlug(f.db, slug), null);
    assert.equal((await getProductMediaObject(f.db, 'original-earrings-photo'))?.productStatus, 'archived');
    await assert.rejects(addOfferCartLine(f.db, 'withdrawn-earrings-cart', {
      productId, offerId: mapped.offerId, versionId: mapped.versionId, publicVersionId: null,
      quantity: 1, pricePaisa: 51800, requestId: 'add-withdrawn-earrings-to-cart',
    }, f.now + 27), /current options/i);
  } finally { f.dispose(); }
});

void test('native catalogue price and ordering predicates share the public display set, including a lost terms acceptance',async()=>{
 const m=await publicApi(),f=await published();try{
  for(const accepted of [true,false]){if(!accepted)f.sqlite.exec("UPDATE seller_profiles SET seller_agreement_version='unaccepted-current-terms' WHERE id='registered'");const context=await publicCatalogueQuery(f.db,f.now+20),row=await f.db.prepare(`${context.withClause} SELECT ${context.price()} AS price,${context.purchasable()} AS orderable FROM products WHERE products.id=?`).bind(f.productId).first<{price:number;orderable:number}>(),view=await m.getPublicOfferSet(f.db,f.productId,f.now+20);assert.ok(view);assert.equal(row?.price,view.display.pricePaisa);assert.equal(Boolean(row?.orderable),view.orderable);assert.equal(view.display.pricePaisa,accepted?80000:60000);assert.equal(view.orderable,accepted);}
 }finally{f.dispose();}
});

void test('detail, filtered discovery, homepage, maker, wishlist and structured data agree on the available offer range',async()=>{
 const f=await published();try{
  const detail=await getPublishedProductBySlug(f.db,f.slug);assert.ok(detail);assert.equal(detail.pricePaisa,80000);assert.equal(detail.priceFrom,true);assert.equal(detail.compareAtPricePaisa,null);
  const listed=await listPublishedProducts(f.db,{minimumPricePaisa:70000,sort:'price-low'});assert.equal(listed.length,1);assert.equal(listed[0].pricePaisa,80000);assert.equal(await countPublishedProducts(f.db,{minimumPricePaisa:70000}),1);assert.equal(await countPublishedProducts(f.db,{minimumPricePaisa:90000}),0);
  const homepage=await listHomepageLatestProducts(f.db);assert.equal(homepage.length,1);assert.equal(homepage[0].pricePaisa,80000);assert.equal(homepage[0].priceFrom,true);
  const maker=await listPublishedProductsByMaker(f.db,'registered');assert.equal(maker[0].pricePaisa,80000);assert.equal(maker[0].priceFrom,true);await setWishlistItem(f.db,{userId:'customer',productId:f.productId,saved:true,now:f.now+20});const wishlist=await listWishlist(f.db,'customer');assert.equal(wishlist[0].pricePaisa,80000);assert.equal(wishlist[0].priceFrom,true);
  const policy={maxItems:8,retentionDays:30};await recordRecentlyViewedProduct(f.db,{userId:'customer',productId:f.productId,now:f.now+20,policy});const recent=await listRecentlyViewedProducts(f.db,{userId:'customer',now:f.now+21,policy}),anonymousRecent=await resolveRecentlyViewedProducts(f.db,{productIds:[f.productId],now:f.now+21,policy});assert.equal(recent[0].pricePaisa,80000);assert.equal(recent[0].priceFrom,true);assert.equal(anonymousRecent[0].pricePaisa,80000);
  const structured=productStructuredData(detail,{count:0,average:null});assert.equal(structured.offers?.['@type'],'AggregateOffer');assert.equal(structured.offers?.lowPrice,'800.00');assert.equal(structured.offers?.highPrice,'1000.00');assert.doesNotMatch(JSON.stringify([listed,homepage,maker,wishlist,structured]),/Private licence|Private review|object_key|stockIntent|sellerSku/);
 }finally{f.dispose();}
});
