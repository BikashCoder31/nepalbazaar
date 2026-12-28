import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import tailwind from '@tailwindcss/postcss';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import postcss from 'postcss';
import { getPublishedProductBySlug } from '../lib/db/repositories/products';
import { productOriginDisclosure } from '../lib/products/truthful-presentation';
import { publishedOfferFixture } from './helpers/public-offer-fixture';
import { stubFixtureImage, stubFixtureLink } from './helpers/browser-fixture-link';

void test('the buyer sees the linked colour, actual photo, measurements and reachable purchase buttons on small and large screens', async t => {
  const fixture = await publishedOfferFixture({ colours: true });
  t.after(() => fixture.dispose());
  const product = await getPublishedProductBySlug(fixture.db, fixture.slug);
  assert.ok(product?.offerSet);
  product.originDisclosure = productOriginDisclosure('NP', 'seller_declared');
  const set = product.offerSet;
  set.details = { ...set.details, sizeGuide: 'Small: Holds 100 ml\nMedium: Holds 250 ml\nLarge: Holds 350 ml', unitContents: 'One handmade cup' };
  const medium = set.offers.find(row => row.id === 'medium')!;
  medium.packedWeightGrams = 625;
  const large = set.offers.find(row => row.id === 'large')!;
  large.packedWeightGrams = 750;
  large.hasMatchedPhoto = false;
  large.mediaId = medium.mediaId;
  const [source, modules, styles] = await Promise.all([
    build({
      stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
        import React from 'react';
        import {createRoot} from 'react-dom/client';
        import {StorefrontProductDetail} from './components/catalog/storefront-product-detail';
        import {OfferAddToCart} from './components/commerce/offer-add-to-cart';
        import {DEFAULT_DELIVERY_RATES} from './lib/checkout/delivery-rates';
        const product = window.fixtureProduct;
        createRoot(document.getElementById('root')).render(
          <StorefrontProductDetail product={product} deliveryRates={DEFAULT_DELIVERY_RATES} courierRates purchaseActions={
            <OfferAddToCart productId={product.id} available={product.inventoryQuantity} purchasable productPage />
          }/>
        );` },
      bundle: true, write: false, platform: 'browser', format: 'iife', define: { 'process.env.NODE_ENV': '"production"' },
      plugins: [{ name: 'isolated-framework', setup(builder) {
        stubFixtureLink(builder);
        stubFixtureImage(builder);
        builder.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: 'navigation', namespace: 'router' }));
        builder.onLoad({ filter: /.*/, namespace: 'router' }, () => ({ contents: 'export function useRouter(){return {}}' }));
      } }],
    }),
    build({ entryPoints: ['app/products/[slug]/product-page.module.css', 'components/storefront/customer-phone-tabs.module.css'], bundle: true, outdir: 'fixture-css', write: false }),
    postcss([tailwind()]).process((await readFile('app/globals.css', 'utf8')).replace("@import 'tailwindcss';", "@import 'tailwindcss' source(none);\n@source '../components';\n@source '../app/products';"), { from: 'app/globals.css' }),
  ]);
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors: string[] = [];
  page.setDefaultTimeout(5000);
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', async route => {
    const request = route.request();
    if (request.resourceType() === 'document') return route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><main id="root" class="mx-auto w-[calc(100%-2rem)] max-w-[1264px] pb-16 pt-4 md:w-[calc(100%-6rem)]"></main><nav data-storefront-phone-tabs></nav>',
    });
    if (request.resourceType() === 'image') return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"></svg>' });
    if (['xhr', 'fetch'].includes(request.resourceType())) errors.push(request.url());
    return route.abort();
  });
  async function visit(search: string) {
    await page.goto('https://buyer-choice.test/products/cup' + search);
    await page.addStyleTag({ content: styles.css + modules.outputFiles.map(file => file.text).join('') });
    await page.addScriptTag({ content: 'window.fixtureProduct=' + JSON.stringify(product) + ';' + source.outputFiles[0].text });
  }

  await visit('?colour=indigo');
  const description = page.getByRole('region', { name: 'Product description' });
  await description.getByText('Country of origin', { exact: true }).waitFor();
  assert.equal(await description.locator('p').first().innerText(), 'Country of origin · Nepal');
  assert.doesNotMatch(await description.innerText(), /seller declared/i);
  assert.equal(await page.getByText('Country of origin', { exact: true }).count(), 1);
  const colour = page.getByRole('group', { name: 'Colour', exact: true });
  const size = page.getByRole('group', { name: 'Size', exact: true });
  const price = page.locator('[data-public-offer-price]');
  const add = page.getByRole('button', { name: 'Add to cart', exact: true });
  const buy = page.getByRole('button', { name: 'Buy now', exact: true });
  const summary = page.locator('[data-product-action-summary]');
  const photo = page.locator('[data-media-frame="contain"] img');
  assert.equal(await size.getByRole('button', { name: 'Medium' }).getAttribute('aria-pressed'), 'true');
  assert.match(await photo.getAttribute('src') ?? '', /medium-photo$/);
  assert.match(await price.innerText(), /800/);
  await page.getByLabel('Delivery district').fill('Kathmandu');
  await page.getByText('Estimate for Kathmandu.').waitFor();
  await page.getByRole('button', { name: 'Increase quantity' }).click();
  assert.match(await summary.innerText(), /Indigo.*Medium.*2.*1,600/);
  assert.equal(await page.getByText('Packed weight · 2 × 625 g = 1.25 kg').isVisible(), true);
  assert.equal(await page.getByText('One handmade cup', { exact: true }).isVisible(), true);
  assert.equal(await page.getByRole('link', { name: 'Return policy & help' }).isVisible(), true);

  for (const width of [320, 390, 768, 1280, 1440]) {
    await page.setViewportSize({ width, height: 840 });
    const shop = await page.locator('a[href^="/makers/"]').first().boundingBox();
    const reviews = await page.locator('a[href="#reviews"]').boundingBox();
    assert.ok(shop && reviews && (shop.y + shop.height <= reviews.y || shop.x + shop.width + 12 <= reviews.x),
      'The shop and reviews links need a gap when they share a row');
    await colour.getByRole('button', { name: 'Brick Red' }).press('Enter');
    assert.equal(await size.getByRole('button', { name: 'Large' }).getAttribute('aria-pressed'), 'true');
    assert.equal(await size.getByRole('button', { name: /Small.*Sold out/ }).isDisabled(), true);
    assert.equal(await size.getByRole('button', { name: /Medium.*Not offered/ }).isDisabled(), true);
    await page.getByText(/Large · Holds 350 ml/).waitFor();
    assert.equal(await page.getByLabel('Delivery district').inputValue(), 'Kathmandu');
    await page.getByText('Packed weight · 1 × 750 g = 0.75 kg').waitFor();
    assert.match(await price.innerText(), /1,000/);
    assert.match(await summary.innerText(), /Brick Red.*Large.*1.*1,000/);
    const [left, right] = await Promise.all([add.boundingBox(), buy.boundingBox()]);
    assert.ok(left && right && left.y === right.y && left.x + left.width <= right.x && right.x + right.width <= width);
    if (width < 768) {
      const actions = await page.locator('[data-product-mobile-add]').boundingBox();
      assert.ok(actions && actions.y + actions.height === 840 - 64 && left.y + left.height < 840 - 64);
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await colour.getByRole('button', { name: 'Indigo' }).click();
    assert.match(await summary.innerText(), /Indigo.*Medium.*2.*1,600/);
  }

  // A fresh visit must let the buyer ask for help without silently ordering a colour.
  for (const width of [390, 820, 1440]) {
    await page.setViewportSize({ width, height: 840 });
    await page.getByRole('button', { name: 'Clear choices' }).click();
    for (const action of [add, buy]) {
      assert.equal(await action.isEnabled(), true);
      await action.click();
      assert.equal(await colour.locator('button:focus').count(), 1);
      assert.equal(await colour.locator('[aria-pressed=true]').count(), 0);
      assert.equal(await size.locator('[aria-pressed=true]').count(), 0);
      assert.deepEqual(errors, []);
    }
    await colour.getByRole('button', { name: 'Indigo' }).click();
    assert.match(await summary.innerText(), /Indigo.*Medium/);
  }

  // The product has a Brick Red photo for Small. With that photo withdrawn the only fallback is Indigo.
  set.offers.find(row => row.id === 'small')!.hasMatchedPhoto = false;
  await visit('?offer=large');
  await page.getByText('Photo shows Indigo. You chose Brick Red.').waitFor();
  assert.match(await summary.innerText(), /Brick Red.*Large/);
  await visit('?offer=withdrawn');
  assert.match(await summary.innerText(), /no longer offered/);
  assert.equal(await add.isDisabled(), true);
  assert.equal(await buy.isDisabled(), true);
  assert.equal(await price.count(), 0);
  await colour.getByRole('button', { name: 'Indigo' }).click();
  assert.equal(await add.isEnabled(), true);
  // One size costs more. Swaps shown beside the buy buttons must follow the selection.
  set.details = { ...set.details, exchangeEligible:'yes', exchangeSizes:'all', exchangeColours:'all' };
  const small = set.offers.find(row => row.id === 'small')!;
  small.pricePaisa = medium.pricePaisa;
  await visit('?offer=medium');
  await page.getByRole('region',{name:'Returns, exchanges and cover'}).getByText('This product · Brick Red / Small (sold out)',{exact:true}).waitFor();
  small.available = 3;
  small.orderable = true;
  small.availability = 'available';
  for (const width of [390, 820, 1440]) {
    await page.setViewportSize({width,height:840});
    await visit('?offer=medium');
    const policy=page.getByRole('region',{name:'Returns, exchanges and cover'});
    await policy.getByText('This product · Brick Red / Small',{exact:true}).waitFor();
    assert.doesNotMatch(await policy.innerText(),/Large|all sizes/i);
    await colour.getByRole('button',{name:'Brick Red'}).click();
    await size.getByRole('button',{name:'Large'}).click();
    await policy.getByText('No exchange for this choice').waitFor();
    assert.doesNotMatch(await policy.innerText(),/Small|Medium|Pickup and delivery/i);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
  set.details.exchangeShopProduct='yes';
  await visit('?offer=medium');
  const mixedPolicy=page.getByRole('region',{name:'Returns, exchanges and cover'});
  await mixedPolicy.getByText(/Another product from this shop at the same price/).waitFor();
  assert.match(await mixedPolicy.innerText(),/Brick Red \/ Small/);
  await colour.getByRole('button',{name:'Brick Red'}).click();
  await size.getByRole('button',{name:'Large'}).click();
  assert.match(await mixedPolicy.innerText(),/Another product from this shop at the same price/);
  assert.doesNotMatch(await mixedPolicy.innerText(),/This product|No exchange/);

  // Exercise the full product page, including old details a seller has turned off.
  const base = { sizeGuide:set.details.sizeGuide, exchangeEligible:'yes', exchangeShopProduct:'yes' };
  product.warranty = 'Old cover text';
  for (const width of [390,820,1440]) {
    await page.setViewportSize({width,height:844});
    for (const [warrantyOffered, guaranteeOffered, note] of [
      ['no','no','No warranty or guarantee offered.'], ['yes','no','No guarantee offered.'],
      ['no','yes','No warranty offered.'], ['yes','yes',''],
    ]) {
      set.details = { ...base, warrantyOffered, guaranteeOffered, warrantyDuration:'6 months',
        warrantyProvider:'Clay Studio', warrantyCoverage:'Loose handles and cracks in the glaze.',
        warrantyTerms:'Contact support with your order number and a photo.',
        guaranteeDuration:'30 days', guaranteePromise:'We will replace a cup if the handle comes loose.' };
      await visit('?offer=medium');
      await mixedPolicy.waitFor();
      const dir = process.env.HB_PRODUCT_SCREENSHOTS;
      const name = dir + '/cover-' + warrantyOffered + '-' + guaranteeOffered + '-' + width;
      async function capture(suffix:string) {
        await mixedPolicy.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
        if (width === 390) {
          const box = await mixedPolicy.boundingBox();
          const bar = await page.locator('[data-product-mobile-add]').boundingBox();
          assert.ok(box && bar && box.y >= 0 && box.y + box.height <= bar.y);
        }
        if (dir) await mixedPolicy.screenshot({path:name+suffix+'.png',animations:'disabled'});
      }
      await capture('');
      assert.equal(await page.getByRole('region',{name:'Returns, exchanges and cover'}).count(),1);
      assert.equal(await page.getByText(/^No (warranty|guarantee).*offered\.$/).count(),note ? 1 : 0);
      if (note) assert.equal(await page.getByText(note,{exact:true}).count(),1);
      assert.doesNotMatch(await page.locator('body').textContent() ?? '',/Old cover text/);
      for (const [kind, offered, duration, facts] of [
        ['Warranty',warrantyOffered,'6 months',['Provided by','Clay Studio','What it covers','Loose handles and cracks in the glaze.',
          'How to claim','Contact support with your order number and a photo.']],
        ['Guarantee',guaranteeOffered,'30 days',['Seller’s promise','We will replace a cup if the handle comes loose.']],
      ] as const) {
        const summary = mixedPolicy.locator('summary').filter({hasText:kind});
        const available = offered === 'yes';
        assert.equal(await summary.count(), available ? 1 : 0);
        assert.equal(await mixedPolicy.getByText(duration,{exact:true}).isVisible(),available);
        if (available) {
          assert.equal(await mixedPolicy.getByText(facts[0],{exact:true}).isVisible(),false);
          await summary.press('Enter');
        }
        for (const text of facts) {
          const fact = mixedPolicy.getByText(text,{exact:true});
          assert.equal(await fact.count(),available ? 1 : 0);
          assert.equal(await fact.isVisible(),available);
        }
      }
      if (!note) await capture('-open');
      assert.ok(await mixedPolicy.getByText(/wrong, damaged or faulty item/).isVisible());
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      for (const action of [add,buy]) {
        assert.ok(await action.isEnabled());
        await action.click({trial:true});
      }
    }
  }
  set.details = base;
  await visit('?offer=medium');
  await mixedPolicy.getByText(/Old cover text/).waitFor();
  assert.doesNotMatch(await mixedPolicy.innerText(),/No warranty|guarantee/i);
  product.warranty = null;
  await visit('?offer=medium');
  await mixedPolicy.waitFor();
  assert.doesNotMatch(await mixedPolicy.innerText(),/warranty|guarantee/i);
  set.details = { ...base, warrantyOffered:'yes', warrantyProvider:'P'.repeat(120),
    warrantyDuration:'D'.repeat(120), warrantyCoverage:'X'.repeat(1500), warrantyTerms:'T'.repeat(1500) };
  await page.setViewportSize({width:320,height:700});
  await visit('?offer=medium');
  await mixedPolicy.locator('summary').click();
  assert.ok(await mixedPolicy.getByText('T'.repeat(1500)).isVisible());
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert.deepEqual(errors, []);
});
