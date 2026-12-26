import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { productSearch, productSearchHref } from '../lib/catalog/product-search';
import { readSearchSuggestions } from '../lib/catalog/search-suggestions';
import { countPublishedProducts, listPublishedProducts, readPublishedPage } from '../lib/db/repositories/products';
import { PublicCatalogueRequest } from '../lib/products/public-catalogue-query';
import { VARIANT_PRICING_CAPABILITY } from '../lib/products/variant-pricing';
import { publishedOfferFixture } from './helpers/public-offer-fixture';

const bindings = { DB: undefined as D1Database | undefined };
Object.assign(globalThis, { catalogueSearchBindings: bindings, React });
registerHooks({ resolve(specifier, context, next) {
  const stubs: Record<string, string> = {
    'cloudflare:workers': 'export const env = globalThis.catalogueSearchBindings',
    'next/link': 'export default function Link({prefetch,...props}){return globalThis.React.createElement("a",props)}',
    'next/image': 'export default function Image({unoptimized,...props}){return globalThis.React.createElement("img",props)}',
    '@/components/layout/site-header': 'export function SiteHeader(){return null}',
    '@/components/layout/site-footer': 'export function SiteFooter(){return null}',
    '@/components/homepage/homepage-banner': 'export function HomepageBanner(){return null}',
  };
  if (stubs[specifier]) return { url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  return next(specifier, context);
} });

async function shopHtml(db: D1Database, q: string) {
  const { default: Shop } = await import('../app/shop/page');
  bindings.DB = db;
  try {
    return renderToStaticMarkup(await Shop({ searchParams: Promise.resolve({ q }) }));
  } finally {
    bindings.DB = undefined;
  }
}

void test('compound names have the same ranking, suggestions, clamped pages and image priority', async () => {
  const f = await publishedOfferFixture({ colours: true });
  try {
    const db = Object.create(f.db) as D1Database;
    const reads: string[] = [];
    db.prepare = sql => { reads.push(sql); return f.db.prepare(sql); };
    const catalogue = new PublicCatalogueRequest(db);
    await catalogue.read(db);
    for (const [index, title] of ['Hand bag', 'HAND-BAG', 'Little handbag', 'Hand painted gift bag'].entries()) {
      const id = 'bag-' + index;
      f.sqlite.prepare(`INSERT INTO products(id,seller_id,category_id,slug,sku,name_en,description_en,price_paisa,
        inventory_quantity,producer,materials,status,created_at,updated_at,published_at)
        VALUES(?,'registered','cups',?,?,?,'Fictional accessory',20000,1,'Maker','Cotton','published',1,1,?)`)
        .run(id, id, id, title, index);
      for (const [order, mime] of ['video/mp4', 'image/webp'].entries()) {
        const mediaId = id + '-media-' + order;
        f.sqlite.prepare(`INSERT INTO product_media(id,product_id,object_key,original_name,mime_type,
          size_bytes,alt_en,sort_order,created_at) VALUES(?,?,?,'fixture',?,100,'Fictional media',?,1)`)
          .run(mediaId, id, 'private/' + mediaId, mime, order);
      }
    }
    const expected = ['bag-1', 'bag-0', 'bag-2', 'bag-3'];
    for (const query of ['handbag', 'Hand Bag', 'HAND-BAG', '  hand   bag ']) {
      const filters = { query, sort: 'relevance' as const };
      reads.length = 0;
      const suggestions = await readSearchSuggestions(db, query);
      assert.equal(reads.length, 1);
      assert.deepEqual(suggestions.filter(item => item.kind === 'product').map(item => item.href),
        expected.map(id => '/products/' + id));
      assert.equal(suggestions[0].imageId, 'bag-1-media-1');
      reads.length = 0;
      const first = await readPublishedPage(db, { ...filters, limit: 2 }, catalogue);
      assert.equal(reads.length, 1, 'The count and first page share a single query');
      assert.equal(first.total, expected.length);
      assert.deepEqual(first.products.map(row => row.id), expected.slice(0, 2));
      assert.equal(first.products[0].primaryMediaId, 'bag-1-media-1');
      const last = await readPublishedPage(db, { ...filters, limit: 2, page: 10000 }, catalogue);
      assert.deepEqual(last.products.map(row => row.id), expected.slice(2));
      assert.equal(last.total, await countPublishedProducts(db, filters, catalogue));
      assert.deepEqual((await listPublishedProducts(db, filters, catalogue)).map(row => row.id), expected);
    }
    const html = await shopHtml(db, 'hand-bag');
    assert.equal(html.match(/loading="eager"/g)?.length, 1);
    assert.equal(html.match(/<img[^>]*fetchPriority="high"/gi)?.length, 1);
    assert.equal(html.match(/loading="lazy"/g)?.length, 3);
    assert.doesNotMatch(html, /-media-0/);
  } finally { f.dispose(); }
});

void test('a search opens the published colour and filters price and stock for that colour only', async () => {
  const f = await publishedOfferFixture({ colours: true });
  try {
    const db = Object.create(f.db) as D1Database;
    const reads: string[] = [];
    db.prepare = sql => { reads.push(sql); return f.db.prepare(sql); };
    Object.assign(db, { [VARIANT_PRICING_CAPABILITY]: true });
    const catalogue = new PublicCatalogueRequest(db);
    const [full] = await listPublishedProducts(db, {}, catalogue);
    const blue = full.offerSet!.offers.find(row => row.id === 'medium')!;
    const red = full.offerSet!.offers.find(row => row.id === 'large')!;
    assert.ok(blue.pricePaisa < red.pricePaisa);
    for (const query of ['Indigo', 'cup indigo', 'INDIGO cup']) {
      const filters = { query, sort: 'price-low' as const, maximumPricePaisa: blue.pricePaisa };
      reads.length = 0;
      const page = await readPublishedPage(db, filters, catalogue);
      assert.equal(page.total, 1);
      assert.ok(reads.length <= 6, 'The page and offers use bounded reads after the request policy');
      const [product] = page.products;
      assert.deepEqual(product.matchedColour, { id: 'indigo', label: 'Indigo' });
      assert.equal(product.primaryMediaId, 'medium-photo');
      assert.equal(product.pricePaisa, blue.pricePaisa);
      assert.equal(product.inventoryQuantity, 5);
      const expected = '/products/' + f.slug + '?colour=indigo';
      assert.equal(productSearchHref(product.slug, product.matchedColour?.id), expected);
      const [suggestion] = await readSearchSuggestions(db, query);
      assert.equal(suggestion.href, expected);
      assert.equal(suggestion.imageId, product.primaryMediaId);
      assert.match(suggestion.label, /Indigo/);
      assert.equal(await countPublishedProducts(db, filters, catalogue), page.total);
    }
    const html = await shopHtml(db, 'indigo cup');
    assert.ok(html.includes('/products/' + f.slug + '?colour=indigo'));
    assert.match(html, /Fictional new cup · Indigo/);
    assert.match(html, /\/api\/product-media\/medium-photo/);
    assert.doesNotMatch(html, /large-photo|Private review note|stockIntent/);
    const filters = { query: 'Brick Red cup', maximumPricePaisa: blue.pricePaisa };
    assert.equal(await countPublishedProducts(db, filters, catalogue), 0);
    assert.deepEqual((await readPublishedPage(db, filters, catalogue)).products, []);
    const [brick] = await listPublishedProducts(db, { query: 'cup brick-red' }, catalogue);
    assert.equal(brick.matchedColour?.id, 'brick-red');
    assert.equal(brick.inventoryQuantity, 2);
    assert.equal(brick.pricePaisa, red.pricePaisa);
    assert.equal(brick.primaryMediaId, 'large-photo');
    for (const query of ['cup not-a-match indigo', 'private review note', 'medium-photo', 'medium', '%_', 'indig']) {
      assert.equal(await countPublishedProducts(db, { query }, catalogue), 0);
      assert.deepEqual(await readSearchSuggestions(db, query), []);
    }
    f.sqlite.prepare("UPDATE products SET status='archived' WHERE id=?").run(f.productId);
    assert.deepEqual(await readSearchSuggestions(db, 'Indigo'), []);
    assert.equal((await readPublishedPage(db, { query: 'indigo' }, catalogue)).total, 0);
  } finally { f.dispose(); }
});

void test('English search joins words in any order, handles plurals, and puts direct matches first', async () => {
  const f = await publishedOfferFixture({colours:true});
  try {
    for (const [id,title] of [['tea','Tea bowl'],['tray','Serving tray'],['bag','Wool bag'],['purse','Leather purse']]) {
      f.sqlite.prepare(`INSERT INTO products(id,seller_id,category_id,slug,sku,name_en,description_en,price_paisa,
      inventory_quantity,producer,materials,status,created_at,updated_at,published_at)
      VALUES(?,'registered','cups',?,?,?,'Fictional accessory',20000,1,'Maker','Cotton','published',1,1,1)`).run(id,id,id,title);
    }
    for (const [query, direct] of [['bags', true], ['tote', false], ['bowll', false], ['bowl tea', true]] as const) {
      const results = await readPublishedPage(f.db, {query, sort:'relevance', limit:1});
      assert.equal(Boolean(results.products[0]?.hasDirectMatch), direct, query);
    }
    for(const [query,id] of [['bowls','tea'],['bowl tea','tea'],['bowll','tea'],['tray serving','tray'],['trays','tray'],
      ['purse','purse'],['bags','bag'],['tote','bag'],['woolen','bag'],['woollen bags','bag']]){
      const rows=await listPublishedProducts(f.db,{query,sort:'relevance'});
      assert.equal(rows[0]?.id,id,query);
      assert.equal((await readSearchSuggestions(f.db,query)).find(row=>row.kind==='product')?.href,'/products/'+id,query);
    }
  } finally { f.dispose(); }
});

void test('single-word search stops on the first matching term and binds new values on both databases', () => {
  for (const db of [{dialect:'mariadb'},{}] as unknown as D1Database[]) {
    const first=productSearch(db,'cup'), second=productSearch(db,'basket');
    for(const part of ['cte','join','predicate','titleRank','exact'] as const) {
      assert.equal(first[part],second[part]);
      assert.doesNotMatch(first[part],/COUNT\(DISTINCT|\bcup\b/i);
    }
    assert.notDeepEqual(first.cteBindings,second.cteBindings);
    assert.match(productSearch(db,'bowl tea').predicate,/COUNT\(DISTINCT/);
  }
});
