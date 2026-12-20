import assert from 'node:assert/strict';
import test from 'node:test';
import { listPublishedProducts } from '../lib/db/repositories/products';
import {
  mapLegacyProductOffer,
  pauseOfferStock,
} from '../lib/products/offer-inventory';
import { PublicCatalogueRequest } from '../lib/products/public-catalogue-query';
import {
  attachPublicOfferRows,
  getPublicOfferSet,
} from '../lib/products/public-offers';
import { VARIANT_PRICING_CAPABILITY } from '../lib/products/variant-pricing';
import { publishedOfferFixture } from './helpers/public-offer-fixture';

type Fixture = Awaited<ReturnType<typeof publishedOfferFixture>>;

async function addListing(f: Fixture, index: number) {
  const productId = 'fixture-' + String(index).padStart(3, '0');
  f.sqlite
    .prepare(`INSERT INTO products(id,seller_id,category_id,slug,sku,name_en,
    description_en,price_paisa,inventory_quantity,producer,materials,status,created_at,updated_at,published_at)
    VALUES(?,'registered','cups',?,?,'Fictional item','One fictional product.',?,?,
      'Fictional maker','Clay','published',1,1,1)`)
    .run(productId, productId, 'FIXTURE-' + index, 10000 + index, index % 7);
  for (const order of [2, 1]) {
    const id = 'picture-' + productId + '-' + order;
    f.sqlite
      .prepare(`INSERT INTO product_media(id,product_id,object_key,original_name,mime_type,
      size_bytes,alt_en,sort_order,created_at) VALUES(?,?,?,'photo.png','image/png',100,'Fictional picture',?,1)`)
      .run(id, productId, 'private/' + id + '.png', order);
  }
  const mapped = await mapLegacyProductOffer(
    f.db,
    {
      actorId: 'reviewer',
      requestId: 'map-' + productId,
      expectedRevision: null,
      now: f.now + 20,
    },
    {
      productId,
      reason: 'This fictional product has a separate unit and stock count.',
      physicalMapping: {
        baseUnit: 'piece',
        unitsPerOffer: 1,
        stockFamilyKey: productId,
      },
    },
  );
  return { productId, ...mapped };
}

function measuredReads(source: D1Database) {
  const metrics = { count: 0, active: 0, peak: 0, maxParameters: 0 };
  function measure(statement: D1PreparedStatement): D1PreparedStatement {
    return new Proxy(statement, {
      get(target, key) {
        if (key === 'bind')
          return (...args: unknown[]) => {
            metrics.maxParameters = Math.max(
              metrics.maxParameters,
              args.length,
            );
            return measure(target.bind(...args));
          };
        if (key === 'first' || key === 'all')
          return async (...args: unknown[]) => {
            metrics.count++;
            metrics.peak = Math.max(metrics.peak, ++metrics.active);
            try {
              return await Reflect.apply(target[key], target, args);
            } finally {
              metrics.active--;
            }
          };
        return Reflect.get(target, key);
      },
    });
  }
  const db = Object.create(source) as D1Database;
  db.prepare = (sql) => measure(source.prepare(sql));
  return { db, metrics };
}

void test('shop pages keep the read fan-out bounded and match individual price, media and stock projections', async () => {
  const f = await publishedOfferFixture({ packSizes: true, colours: true });
  try {
    const now = Date.now();
    Object.assign(f.db, { [VARIANT_PRICING_CAPABILITY]: true });
    const other = [];
    for (let i = 1; i <= 40; i++) other.push(await addListing(f, i));
    const { db, metrics } = measuredReads(f.db);
    const request = new PublicCatalogueRequest(db, now);
    await request.read(db);
    // Count the products query and offer reads after the shared, request-scoped policy read.
    metrics.count = metrics.peak = metrics.maxParameters = 0;
    const page = await listPublishedProducts(db, { limit: 20 }, request);
    assert.equal(page.length, 20);
    assert.ok(
      metrics.count <= 6,
      'One listing query and five offer reads suffice for a shop page',
    );
    assert.ok(
      metrics.peak <= 3,
      'Stock, media and reference proofs are the only parallel offer reads',
    );
    assert.ok(metrics.maxParameters <= 100);
    assert.equal(page[0].id, f.productId);
    assert.deepEqual(
      page[0].offerSet,
      await getPublicOfferSet(f.db, f.productId, now),
    );
    assert.ok(
      page[0].offerSet?.offers.some((offer) => offer.pricingRuleVersion),
    );
    metrics.count = metrics.peak = 0;
    const all = await listPublishedProducts(db, { limit: 120 }, request);
    assert.equal(all.length, 41);
    assert.ok(metrics.count <= 16);
    assert.ok(metrics.peak <= 3);
    assert.deepEqual(all.slice(0, 20), page);
    for (const [index, listing] of other.entries()) {
      const product = all[index + 1];
      assert.equal(product.id, listing.productId);
      assert.equal(product.pricePaisa, 10001 + index);
      assert.equal(product.inventoryQuantity, (index + 1) % 7);
      assert.equal(product.offerSet?.offers[0].id, listing.offerId);
      assert.equal(
        product.offerSet?.offers[0].mediaId,
        'picture-' + listing.productId + '-1',
      );
      assert.equal(product.offerSet?.orderable, (index + 1) % 7 !== 0);
    }
    const first = other[0];
    await pauseOfferStock(
      f.db,
      {
        actorId: 'registered-owner',
        expectedRevision: '0',
        requestId: 'hold-fixture-stock',
        now: now + 1,
      },
      {
        offerId: first.offerId,
        paused: true,
        reason: 'Pause the fictional unit while checking the count.',
      },
    );
    const changed = await listPublishedProducts(db, { limit: 20 }, request);
    assert.equal(changed[1].inventoryQuantity, 0);
    assert.equal(changed[1].offerSet?.orderable, false);
    assert.deepEqual(changed[2], page[2]);
  } finally {
    f.dispose();
  }
});

void test('repeated promotions retain row-specific permissions and stale or withdrawn rows are omitted', async () => {
  const f = await publishedOfferFixture();
  try {
    const now = Date.now();
    const second = await addListing(f, 1);
    const third = await addListing(f, 2);
    Object.assign(f.db, { [VARIANT_PRICING_CAPABILITY]: true });
    const query = await new PublicCatalogueRequest(f.db, now).read(f.db);
    const direct = await getPublicOfferSet(f.db, f.productId, now);
    assert.ok(direct?.orderable);
    const row = {
      id: f.productId,
      pricePaisa: 1,
      offerMapped: 1,
      sourcePublicVersionId: direct.publicVersionId,
      sourceOrderingAllowed: 1,
    };
    const base = {
      id: 'no-offer',
      pricePaisa: 123,
      offerMapped: 0,
      sourcePublicVersionId: null,
      sourceOrderingAllowed: 0,
    };
    const mixed = [
      { ...row, sourceOrderingAllowed: 0 },
      base,
      { ...row, sourcePublicVersionId: 'obsolete' },
      {
        ...base,
        id: second.productId,
        offerMapped: 1,
        sourceOrderingAllowed: 1,
      },
      row,
    ];
    const batched = await attachPublicOfferRows(f.db, mixed, query);
    const individual = [];
    for (const item of mixed)
      individual.push(...(await attachPublicOfferRows(f.db, [item], query)));
    assert.deepEqual(batched, individual);
    assert.deepEqual(
      batched.map((item) => item.id),
      [f.productId, base.id, second.productId, f.productId],
    );
    assert.equal(batched[0].purchasable, false);
    assert.equal(batched[3].purchasable, true);
    assert.doesNotMatch(
      JSON.stringify(batched),
      /sourceOrderingAllowed|sourcePublicVersionId|private\/|stockIntent|sellerSku|Private licence/,
    );
    const { db, metrics } = measuredReads(f.db);
    await attachPublicOfferRows(db, [base], query);
    assert.equal(metrics.count, 0);

    // Simulate a withdrawal and a pricing-input change between source reads and
    // the final visibility check. The third product must still appear.
    let changed = false;
    const prepare = db.prepare.bind(db);
    db.prepare = (sql) => {
      if (!changed && sql.includes('FROM product_price_reference_reviews r')) {
        changed = true;
        f.sqlite
          .prepare("UPDATE products SET status='archived' WHERE id=?")
          .run(second.productId);
        f.sqlite
          .prepare(
            'UPDATE products SET return_eligible=1-return_eligible WHERE id=?',
          )
          .run(f.productId);
      }
      return prepare(sql);
    };
    const remaining = await attachPublicOfferRows(
      db,
      [
        row,
        { ...row, id: second.productId, sourcePublicVersionId: null },
        { ...row, id: third.productId, sourcePublicVersionId: null },
      ],
      query,
    );
    assert.equal(changed, true);
    assert.deepEqual(
      remaining.map((item) => item.id),
      [third.productId],
    );
  } finally {
    f.dispose();
  }
});
