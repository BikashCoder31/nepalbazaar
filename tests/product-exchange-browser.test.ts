import './helpers/public-checkout-runtime';
import { isolatedMediaBucket } from './helpers/isolated-media-bucket';
import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { mkdir, readFile } from 'node:fs/promises';
import type { Route } from 'playwright-core';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import { stubFixtureImage, stubFixtureLink } from './helpers/browser-fixture-link';
import { manualOrderFixture } from './helpers/manual-payment-fixture';
import { shopProductExchangeFixture } from './helpers/shop-product-exchange-fixture';
import { saveFormDraft, publishFormDraft } from '../lib/db/repositories/form-catalog';
import { getOrderReceipt } from '../lib/db/repositories/orders';
import { readCustomerAftercareContext } from '../lib/returns/customer-aftercare-context';
import { exchangePreview } from '../lib/returns/exchanges';
import { listReturnsForCustomerReceipt } from '../lib/db/repositories/returns';
import { prepareOrderStockSettlement } from '../lib/products/order-stock-settlement';
import { getPublicOfferSet } from '../lib/products/public-offers';

void test('buyers see prices, stock and deadline before a size, same-shop or combined exchange on phone, tablet and computer', {timeout:180000}, async () => {
  const {chromium}=await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try {
    const forms=await import('../app/api/forms/[formId]/route');
    const returns=await import('../app/orders/[orderNumber]/returns/route');
    const css=await postcss([tailwind()]).process((await readFile('app/globals.css','utf8'))
      .replace("@import 'tailwindcss';","@import 'tailwindcss' source(none);\n@source '../components';\n@source '../app';\n@source '../lib';"),
      {from:'app/globals.css'});
    const bundle=(await build({stdin:{loader:'tsx',resolveDir:process.cwd(),contents:`
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import {CustomerAftercare} from './components/commerce/customer-aftercare';
      import {ProductPromiseSummary} from './components/catalog/product-promises';
      const root=createRoot(document.getElementById('root'));
      const p=window.__BOOT__;
      root.render(<main className="mx-auto max-w-5xl p-4">{window.location.pathname==='/product'?
        <ProductPromiseSummary terms={p.terms} returnable={p.items[0].returnEligible} days={p.context.policy.generalDays} enabled/>:
        <CustomerAftercare {...p}/>}</main>);
      `},bundle:true,write:false,platform:'browser',format:'iife',define:{'process.env.NODE_ENV':'"production"'},
      plugins:[{name:'framework-only',setup(b){
        stubFixtureLink(b);stubFixtureImage(b);
        b.onResolve({filter:/^next\/navigation$/},()=>({path:'navigation',namespace:'fixture'}));
        b.onLoad({filter:/.*/,namespace:'fixture'},()=>({loader:'js',contents:'export function useRouter(){return{refresh(){}}}'}));
      }}]})).outputFiles[0].text;
    for(const mode of ['size','shop','both']) for(const width of [390,820,1440]) {
      const shopProduct=mode!=='size', mixed=mode==='both';
      const f=shopProduct ? await shopProductExchangeFixture({otherShop:true,variant:mixed?'both':undefined,returnable:mixed})
        : await manualOrderFixture({method:'cod',exchange:true});
      const context=await browser.newContext({viewport:{width,height:width===390?844:width===820?1180:900}});
      try {
        Object.assign((await import('cloudflare:workers')).env,{MEDIA:isolatedMediaBucket().bucket});
        globalThis.publicCheckoutDb=f.db;
        globalThis.publicCheckoutActor={userId:'customer',authSubject:'customer',email:'customer@local.hastabazaar.test'};
        for(const formId of ['commerce.return-request','commerce.complaint']) {
          const common={formId,actorId:'reviewer',actorRole:'super_admin' as const,expectedPublishedVersion:0,now:Date.now()};
          const draft=await saveFormDraft(f.db,{...common,config:{formId,fields:[]},reason:'Use the real return form for a fictional exchange.',requestId:crypto.randomUUID()});
          await publishFormDraft(f.db,{...common,draftId:draft.id,expectedDraftRevision:draft.revision,reason:'Confirm the current questions for exchange testing.',requestId:crypto.randomUUID()});
        }
        const orderNumber=f.order.orderNumber;
        const itemId=String(f.sqlite.prepare('SELECT id FROM order_items WHERE order_id=?').get(f.orderId)!.id);
        await f.db.batch(await prepareOrderStockSettlement(f.db,{orderId:f.orderId,itemIds:[itemId],action:'consume',
          actorId:'reviewer',requestId:'browser-original-dispatch',reason:'Fictional original item left inventory.'}));
        f.sqlite.prepare("UPDATE order_items SET fulfillment_status='delivered' WHERE id=?").run(itemId);
        f.sqlite.prepare("INSERT INTO order_item_status_events VALUES('delivered',?,'shipped','delivered','Fictional delivery','reviewer','exchange-delivery',?)").run(itemId,Date.now()-86400000);
        const receipt=await getOrderReceipt(f.db,orderNumber,null,'customer');
        assert.ok(receipt);
        const boot={actorId:'customer',viewerScope:'customer',orderNumber,orderStatus:receipt.status,items:receipt.items,returns:[],complaints:[],
          terms:(await getPublicOfferSet(f.db,f.productId))?.details,
          context:await readCustomerAftercareContext(f.db,{orderNumber,receiptTokenHash:null,customerId:'customer'})};
        const origin='https://public-checkout.test', errors:string[]=[];
        await context.route('**/*',async(route:Route)=>{
          const incoming=route.request(),url=new URL(incoming.url());
          if(url.origin!==origin)return route.abort();
          if(url.pathname==='/fixture.js')return route.fulfill({status:200,contentType:'text/javascript',body:bundle});
          if(url.pathname==='/product'||url.pathname==='/help')return route.fulfill({status:200,contentType:'text/html',
            body:'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css.css+'</style></head><body><div id="root"></div><script>window.__BOOT__='+JSON.stringify(boot).replaceAll('<','\\u003c')+'</script><script src="/fixture.js"></script></body></html>'});
          const request=new Request(url,{method:incoming.method(),headers:{...incoming.headers(),origin},
            ...(incoming.postDataBuffer()?{body:new Uint8Array(incoming.postDataBuffer()!)}:{})});
          let response:Response;
          if(url.pathname.startsWith('/api/forms/'))response=await forms.GET(request,{params:Promise.resolve({formId:decodeURIComponent(url.pathname.slice('/api/forms/'.length))})});
          else if(url.pathname.endsWith('/returns'))response=await returns.POST(request,{params:Promise.resolve({orderNumber})});
          else return route.abort();
          return route.fulfill({status:response.status,contentType:'application/json',body:await response.text()});
        });
        const page=await context.newPage();
        page.on('pageerror',(error:Error)=>errors.push(error.message));
        page.setDefaultTimeout(12000);
        const button=(name:string|RegExp)=>page.getByRole('button',{name,exact:true});
        async function picture(name:string) {
          assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),name);
          if(!process.env.HB_PRODUCT_SCREENSHOTS)return;
          const dir=process.env.HB_PRODUCT_SCREENSHOTS+(mixed?'/combined-exchange':shopProduct?'/shop-exchange':'/exchange');
          await mkdir(dir,{recursive:true});
          await page.screenshot({path:dir+'/'+name+'-'+width+'.png',fullPage:true,animations:'disabled'});
        }
        await page.goto(origin+'/product');
        if(shopProduct) {
          await page.getByText(/another product from this shop at the same price/i).first().waitFor();
          assert.equal(await page.getByText('No exchange offered').count(),0);
        } else {
          await page.locator('summary').filter({hasText:'Warranty'}).click();
          await page.getByText(/Loose handles/).waitFor();
          await page.locator('summary').filter({hasText:'Guarantee'}).click();
          await page.getByText(/replace a loose handle/).waitFor();
        }
        await picture('product');
        async function openReasons(){
          await page.goto(origin+'/help');
          await button(/Return, exchange or replace/).click();
          await button('Continue').click();
        }
        const title=mixed?'Exchange this item':shopProduct?'Exchange for another product':'Exchange size';
        const swap=page.getByRole('radio',{name:new RegExp(title)});
        if(shopProduct) {
          const item=boot.context?.items.find(row=>row.id===itemId);
          assert.ok(item?.exchange?.shopProduct);
          assert.ok(item.deliveredAt);
          const original=item.exchange;
          // Preview both failures on this temporary receipt, then send the original valid choice.
          const expired=await exchangePreview(f.db,itemId,item.deliveredAt,original.deadline+1);
          assert.ok(expired?.expired);
          f.sqlite.exec("SAVEPOINT sold_out; UPDATE offer_stock SET available=0,revision=revision+1 WHERE offer_id IN ('bear-ring','medium','flower-large')");
          const soldOut=await exchangePreview(f.db,itemId,item.deliveredAt,Date.now());
          f.sqlite.exec('ROLLBACK TO sold_out; RELEASE sold_out');
          assert.ok(soldOut && !soldOut.choices.some(choice=>choice.available>0));
          for(const preview of [soldOut,expired]){
            item.exchange=preview;
            await openReasons();
            assert.ok(await swap.isDisabled());
            const unavailable=mixed?/no matching option or product/i:/no other product from this shop/i;
            await page.getByText(preview.expired?/exchange deadline passed/i:unavailable).waitFor();
            assert.ok(await page.getByRole('radio',{name:/Damaged or faulty/}).isEnabled());
          }
          item.exchange=original;
        }
        await openReasons();
        assert.equal(await page.getByRole('radio',{name:/Changed my mind/}).isEnabled(),mixed);
        await swap.check();
        if(shopProduct)await picture('reasons');
        await button('Continue').click();
        const menu=page.getByRole('combobox',{name:/Available choices/});
        assert.ok(await button('Continue').isDisabled());
        // Choose both kinds in one request, confirming only the final choice reaches the order.
        const submitLarge=mixed && width!==820;
        if(mixed){
          await page.getByRole('heading',{name:'What would you like instead?'}).waitFor();
          const variants=menu.locator('optgroup[label="A different size"]');
          const products=menu.locator('optgroup[label="Another product from this shop"]');
          assert.match(await variants.innerText(),/Flower key ring.*Large/i);
          assert.doesNotMatch(await variants.innerText(),/Bear key ring/);
          assert.match(await products.innerText(),/Bear key ring/);
          assert.doesNotMatch(await products.innerText(),/Other key ring|Flower key ring/);
          await menu.selectOption('bear-ring');
          await page.getByText('Another product · 3 in stock').waitFor();
          await menu.selectOption('flower-large');
          await page.getByText('New size · 3 in stock').waitFor();
          if(!submitLarge)await menu.selectOption('bear-ring');
        } else if(shopProduct){
          await page.getByRole('heading',{name:'Which product would you like?'}).waitFor();
          assert.match(await menu.innerText(),/Bear key ring/);
          assert.doesNotMatch(await menu.innerText(),/Other key ring|Flower key ring|Choose a colour or size/);
          await menu.selectOption('bear-ring');
          await page.getByText('3 in stock',{exact:true}).waitFor();
          await page.getByText(/Same price · NPR\s*800/).waitFor();
        } else {
          const unavailable=menu.locator('option[value="small"]');
          assert.match(await unavailable.innerText(),/0 in stock/);
          assert.ok(await unavailable.evaluate((option:HTMLOptionElement)=>option.disabled));
          await menu.selectOption('large');
        }
        await page.getByText(/Request by .*Nepal time/).waitFor();
        await picture('choices');
        await button('Continue').click();
        const check=page.getByRole('region',{name:'Check before sending'});
        if(shopProduct){
          assert.match(await check.innerText(),/Flower key ring/);
          if(mixed)assert.match(await check.innerText(),/Flower key ring.*Medium/);
          assert.match(await check.innerText(),submitLarge?/Flower key ring.*Large.*3 in stock/:/Bear key ring.*3 in stock/);
          assert.match(await check.innerText(),/NPR\s*800/);
        } else assert.match(await check.innerText(),/Large · 2 in stock/);
        assert.match(await check.innerText(),/NPR\s*0/);
        assert.match(await check.innerText(),/Request by .*Nepal time/);
        await page.getByLabel('Tell us more').fill(submitLarge?'Please exchange my unused flower key ring for a larger size.'
          : shopProduct ? 'Please swap my unused flower key ring for a bear key ring.'
          : 'Please exchange my unused medium cup for a large cup.');
        await picture('confirm');
        const posted=page.waitForResponse((response:{url():string})=>response.url().endsWith('/returns'));
        await button('Send exchange request').click();
        const response=await posted;
        assert.equal(response.status(),201,await response.text());
        await page.getByRole('link',{name:'View your request'}).waitFor();
        const rows=await listReturnsForCustomerReceipt(f.db,orderNumber,null,'customer');
        assert.equal(rows.length,1);
        if(shopProduct)assert.match(rows[0].exchangeLabel??'',submitLarge?/Flower key ring.*Large/:/Bear key ring/);
        else assert.equal(rows[0].exchangeLabel,'Size · Large');
        assert.deepEqual(errors,[]);
      } finally { await context.close(); f.dispose(); }
    }
  } finally { await browser.close(); }
});
