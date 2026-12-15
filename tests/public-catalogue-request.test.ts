import assert from 'node:assert/strict';
import test from 'node:test';
import {
  countPublishedProducts, getPublishedProductBySlug, listActiveHomepagePromotions,
  listHomepageLatestProducts, listHomepagePromotedProducts, listHomepageTopProducts, listPublishedProducts,
} from '../lib/db/repositories/products';
import { listWishlist, setWishlistItem } from '../lib/db/repositories/customers';
import { PublicCatalogueRequest } from '../lib/products/public-catalogue-query';
import { getPublicOfferSet } from '../lib/products/public-offers';
import { VARIANT_PRICING_CAPABILITY, VariantPricingUnavailableError } from '../lib/products/variant-pricing';
import { publishedOfferFixture } from './helpers/public-offer-fixture';

void test('one storefront render shares pricing across parallel sections, offers and later queries', async () => {
  const f = await publishedOfferFixture();
  try {
    const { db, slug, productId } = f;
    const now = Date.now();
    await setWishlistItem(db, { userId: 'customer', productId, saved: true, now });
    let checks = 0;
    Object.assign(db, { [VARIANT_PRICING_CAPABILITY]: async () => {
      checks++;
      return { ready: true, missing: [] };
    } });

    const home = new PublicCatalogueRequest(db, now);
    const [latest] = await Promise.all([
      listHomepageLatestProducts(db, undefined, home),
      listHomepagePromotedProducts(db, now, undefined, home),
      listHomepageTopProducts(db, { now }, home),
      listActiveHomepagePromotions(db, now, home),
    ]);
    const price = latest[0].pricePaisa;
    assert.ok(typeof price === 'number' && price > 80000);
    assert.equal((await listWishlist(db, 'customer', home))[0].pricePaisa, price);
    assert.equal(checks, 1);

    const shop = new PublicCatalogueRequest(db, now);
    assert.equal(await countPublishedProducts(db, { minimumPricePaisa: price }, shop), 1);
    const [listed] = await listPublishedProducts(db, { minimumPricePaisa: price }, shop);
    assert.equal(listed.pricePaisa, price);
    assert.equal(listed.offerSet?.display.pricePaisa, price);
    assert.equal(checks, 2);

    const detail = new PublicCatalogueRequest(db, now);
    const product = await getPublishedProductBySlug(db, slug, detail);
    assert.equal(product?.pricePaisa, price);
    const related = await listPublishedProducts(db, { sellerId: 'registered', limit: 5 }, detail);
    assert.equal(related[0].pricePaisa, price);
    assert.equal(checks, 3);
    assert.throws(() => detail.read(db, now + 1), /observation time/);
    assert.throws(() => detail.read({} as D1Database), /same database/);
  } finally { f.dispose(); }
});

void test('new requests and direct cart reads recheck pricing even at the same timestamp and fail closed', async () => {
  const f = await publishedOfferFixture();
  try {
    const { db, slug, productId } = f;
    const now = Date.now();
    Object.assign(db, { [VARIANT_PRICING_CAPABILITY]: true });
    const priced = await getPublishedProductBySlug(db, slug, new PublicCatalogueRequest(db, now));
    assert.ok(priced?.offerSet?.offers.some(offer => offer.pricingRuleVersion));

    Object.assign(db, { [VARIANT_PRICING_CAPABILITY]: async () => ({ ready: false, missing: ['pricing'] }) });
    const failed = new PublicCatalogueRequest(db, now);
    await assert.rejects(countPublishedProducts(db, {}, failed), VariantPricingUnavailableError);
    await assert.rejects(listPublishedProducts(db, {}, failed), VariantPricingUnavailableError);
    await assert.rejects(getPublicOfferSet(db, productId, now), VariantPricingUnavailableError);

    Object.assign(db, { [VARIANT_PRICING_CAPABILITY]: false });
    const fresh = await getPublishedProductBySlug(db, slug, new PublicCatalogueRequest(db, now));
    assert.equal(fresh?.pricePaisa, 80000);
    assert.equal((await getPublicOfferSet(db, productId, now))?.display.pricePaisa, 80000);
  } finally { f.dispose(); }
});
