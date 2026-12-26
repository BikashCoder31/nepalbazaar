import assert from 'node:assert/strict';
import test from 'node:test';
import {registerHooks} from 'node:module';
import {readFile,mkdir} from 'node:fs/promises';
import {build} from 'esbuild';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import sharpImport from 'sharp';
import type {SharpConstructor} from '../node_modules/sharp/dist/index.d.mts';
import {stubFixtureLink,stubFixtureImage} from './helpers/browser-fixture-link';
import {publishedOfferFixture} from './helpers/public-offer-fixture';
import {getPublishedProductBySlug} from '../lib/db/repositories/products';
import {getOfferStock,pauseOfferStock} from '../lib/products/offer-inventory';
declare global {var offerCartBrowserDb:D1Database;}
registerHooks({resolve(specifier,context,next){if(specifier==='cloudflare:workers')return {url:'data:text/javascript,export const env={get DB(){return globalThis.offerCartBrowserDb}}',shortCircuit:true};return next(specifier,context);}});
type Route={request():{method():string;url():string;postData():string|null;headers():Record<string,string>};fulfill(input:{status?:number;contentType?:string;body?:string|Buffer;headers?:Record<string,string>}):Promise<void>;abort():Promise<void>};
void test('mounted exact choices update price/photo, survive lost responses, and remain separate in the actual cart',async()=>{
 const f=await publishedOfferFixture({ packSizes: true, colours: true }),oldOrigin=process.env.APP_ORIGIN;let browser:{close():Promise<void>}|undefined;
 // Every browser request is intercepted. No local launcher, persistent DB or external service is used.
 try{process.env.APP_ORIGIN='http://localhost:3018';globalThis.offerCartBrowserDb=f.db;const api=await import('../app/api/cart/route');
  const source=await build({stdin:{resolveDir:process.cwd(),sourcefile:'offer-cart-fixture.tsx',loader:'tsx',contents:`import React from 'react';import {createRoot} from 'react-dom/client';import {ProductOfferProvider,ProductOfferPrice} from './components/catalog/product-offer-selection';import {ProductGallery} from './components/catalog/product-gallery';import {OfferAddToCart} from './components/commerce/offer-add-to-cart';import {CartView} from './components/commerce/cart-view';async function start(){const product=await(await fetch('/fixture-product')).json();const preview=location.pathname==='/review';const draftPreview=preview&&location.search==='?seller';const offerSet=preview&&!draftPreview&&product.offerSet?{...product.offerSet,orderable:false,offers:product.offerSet.offers.map(offer=>({...offer,available:0,orderable:false,availability:'unavailable_to_order'}))}:product.offerSet;createRoot(document.getElementById('root')).render(<main className="mx-auto max-w-6xl p-4">{location.pathname==='/cart'?<CartView/>:location.pathname==='/checkout'?<h1>Checkout requested</h1>:<ProductOfferProvider productId={product.id} offerSet={offerSet} preview={preview}><div className="min-w-0"><ProductGallery productName={product.nameEn} media={product.media}/></div><div className="min-w-0"><h1 className="font-heading text-3xl">{product.nameEn}</h1><ProductOfferPrice {...product} preview={preview} draftPreview={draftPreview}/>{preview?null:<OfferAddToCart productId={product.id} available={product.inventoryQuantity} purchasable={product.purchasable} productPage/>}</div></ProductOfferProvider>}</main>);}void start();`},bundle:true,write:false,platform:'browser',format:'iife',define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'framework-fixture',setup(bundler){stubFixtureLink(bundler);stubFixtureImage(bundler);bundler.onResolve({filter:/^next\/navigation$/},()=>({path:'navigation',namespace:'fixture-navigation'}));bundler.onLoad({filter:/.*/,namespace:'fixture-navigation'},()=>({contents:'export function useRouter(){return {push(path){location.assign(path)}}}'}));}}]}),css=await postcss([tailwind()]).process((await readFile('app/globals.css','utf8')).replace("@import 'tailwindcss';","@import 'tailwindcss' source(none);\n@source '../components';\n@source '../app';\n@source '../hooks';\n@source '../lib';\n@source inline('mx-auto max-w-6xl p-4');"),{from:'app/globals.css'});
  const runtime=await import(process.env.PLAYWRIGHT_MODULE??'playwright'),launched=await runtime.chromium.launch({headless:true,executablePath:process.env.CHROME_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe'});browser=launched;
  const page=await launched.newPage({viewport:{width:1280,height:900}}),errors:string[]=[],writes:{method:string;body:Record<string,unknown>}[]=[],sharp=sharpImport as SharpConstructor;let loseAdd=true,losePatch=true,loseDelete=true;let displayMode:'actual'|'replacement'|'empty'|'held'='actual';
  const photos=await Promise.all(['#dac8b1','#7ea6a0','#6d7f98'].map(background=>sharp({create:{width:120,height:120,channels:3,background}}).png().toBuffer()));page.on('pageerror',(error:Error)=>errors.push(error.message));
  await page.route('**/*',async(route:Route)=>{const request=route.request(),url=new URL(request.url());try{assert.equal(url.origin,'http://localhost:3018');if(url.pathname==='/fixture-product'){const product=await getPublishedProductBySlug(f.db,f.slug);if(product?.offerSet&&displayMode==='replacement')product.offerSet={...product.offerSet,offers:product.offerSet.offers.map(offer=>offer.id==='large'?{...offer,id:'replacement-large',sku:'REPLACEMENT-FIXTURE'}:offer)};if(product?.offerSet&&displayMode==='held')product.offerSet={...product.offerSet,orderable:false,offers:product.offerSet.offers.map(offer=>({...offer,orderable:false,available:0}))};if(product?.offerSet&&displayMode==='empty')product.offerSet={...product.offerSet,offers:[],orderable:false,display:{pricePaisa:null,maximumPricePaisa:null,from:false,compareAtPricePaisa:null}};return route.fulfill({contentType:'application/json',body:JSON.stringify(product)});}if(url.pathname.startsWith('/api/product-media/'))return route.fulfill({contentType:'image/png',body:photos[url.pathname.includes('medium-photo')?1:url.pathname.includes('large-photo')?2:0]});if(url.pathname==='/api/cart'){const method=request.method() as 'GET'|'POST'|'PATCH'|'DELETE',body=request.postData();if(body)writes.push({method,body:JSON.parse(body)});const response=await api[method](new Request(request.url(),{method,headers:request.headers(),...(body?{body}:{})}));if(response.ok&&(method==='POST'&&loseAdd||method==='PATCH'&&losePatch||method==='DELETE'&&loseDelete)){if(method==='POST')loseAdd=false;if(method==='PATCH')losePatch=false;if(method==='DELETE')loseDelete=false;return route.abort();}return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});}if(url.pathname==='/fixture.js')return route.fulfill({contentType:'application/javascript',body:source.outputFiles[0].text});if(url.pathname==='/fixture.css')return route.fulfill({contentType:'text/css',body:css.css});if(url.pathname==='/favicon.ico')return route.fulfill({status:204,body:''});return route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script>'});}catch(error){errors.push(String(error));await route.fulfill({status:500,body:'Isolated fixture error'});}});
  await page.goto('http://localhost:3018/products/'+f.slug);const choice=page.getByLabel('Size',{exact:true}),pack=page.getByLabel('Pack size',{exact:true});await choice.waitFor();assert.equal(await choice.inputValue(),'');await page.getByRole('button',{name:'Add to cart',exact:true}).click();
  assert.equal(await page.getByRole('group',{name:'Colour',exact:true}).locator('button:focus').count(),1);
  assert.equal(writes.length,0);assert.match(await page.locator('[data-public-offer-price]').textContent(),/From.*800/);
  const colour=page.getByRole('group',{name:'Colour',exact:true});
  await colour.getByRole('button',{name:'Brick Red',exact:true}).click();
  assert.equal(await choice.inputValue(), 'large', 'Only the orderable size is selected');
  assert.equal(await choice.locator('option[value="medium"]:disabled').count(), 1);
  assert.equal(await choice.locator('option[value="medium"]').textContent(), 'Medium · Not offered');
  assert.equal(await choice.locator('option[value="small"]').textContent(), 'Small · Sold out');
  await choice.selectOption('small');
  await pack.selectOption('single');
  await page.getByLabel('Product options and price').getByText('Sold out. Try another choice.',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Add to cart',exact:true}).isDisabled(),true);

  // Large uses the same colour and pack, so neither needs to be chosen again.
  await choice.selectOption('large');
  assert.equal(await pack.inputValue(),'single');
  assert.equal(await colour.getByRole('button',{name:'Brick Red',exact:true}).getAttribute('aria-pressed'),'true');

  // Sizes not sold in this colour cannot change it silently. Start a fresh selection.
  await page.getByRole('button',{name:'Clear choices'}).click();
  await choice.selectOption('medium');
  assert.equal(await pack.inputValue(),'');
  assert.equal(await choice.inputValue(),'medium');
  assert.equal(await colour.getByRole('button',{name:/Brick Red/}).getAttribute('aria-pressed'),'false');
  assert.deepEqual(await pack.locator('optgroup[label="Available with your choices"] option').allTextContents(),['Pack of 2']);
  await page.getByRole('button',{name:'Add to cart',exact:true}).click();
  assert.equal(await page.getByRole('group',{name:'Colour',exact:true}).locator('button:focus').count(),1);
  assert.equal(writes.length,0);

  await colour.getByRole('button',{name:'Indigo',exact:true}).click();
  assert.equal(await choice.inputValue(),'medium');
  await pack.selectOption('pair');await page.getByText(/Each purchase includes 2 pieces/).waitFor();
  await page.getByText('5 available for this option',{exact:true}).waitFor();
  assert.match(await page.locator('[data-public-offer-price]').textContent(),/800/);
  await page.waitForFunction(()=>document.querySelector('[data-media-frame="contain"] img')?.getAttribute('src')?.endsWith('/medium-photo'));await page.getByRole('button',{name:'Add to cart',exact:true}).click();await page.getByText(/response was interrupted/).waitFor();assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM cart_offer_lines').get()!.n,1);
  await page.reload();await page.getByRole('button',{name:'Retry exact cart action'}).click();await page.getByText('Added to your cart.',{exact:true}).waitFor();assert.equal(await choice.inputValue(),'medium');assert.equal(f.sqlite.prepare('SELECT quantity FROM cart_offer_lines').get()!.quantity,1);assert.deepEqual(writes.filter(row=>row.method==='POST')[0].body,writes.filter(row=>row.method==='POST')[1].body);
  // A successful retry confirms only the quantity just added.
  const added = page.getByText('Added to your cart.', { exact: true });
  const writesAfterRetry = writes.length;
  await page.getByRole('button', { name: 'Increase quantity', exact: true }).click();
  assert.equal(await page.getByLabel('Quantity', { exact: true }).inputValue(), '2');
  assert.equal(await added.isVisible(), false, 'A different quantity has not been added');
  await page.getByRole('button', { name: 'Decrease quantity', exact: true }).click();
  assert.equal(await added.isVisible(), false, 'Restoring the quantity must not replay a confirmation');
  assert.equal(writes.length, writesAfterRetry);

  await colour.getByRole('button',{name:/Brick Red/}).click();
  assert.equal(await choice.inputValue(),'large');
  assert.equal(await pack.inputValue(),'');
  assert.deepEqual(await choice.locator('optgroup[label="Available with your choices"] option').allTextContents(),['Large']);
  await choice.selectOption('large');await pack.selectOption('single');await page.waitForFunction(()=>document.querySelector('[data-media-frame="contain"] img')?.getAttribute('src')?.endsWith('/large-photo'));await page.getByRole('button',{name:'Add to cart',exact:true}).click();await page.getByText('Added to your cart.',{exact:true}).waitFor();assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM cart_offer_lines').get()!.n,2);
  const artifacts = process.env.HB_CART_TEST_ARTIFACTS ?? 'artifacts';
  await mkdir(artifacts,{recursive:true});await page.setViewportSize({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.screenshot({path:artifacts+'/t19-product-offers-mobile.png',fullPage:true});
  // The phone layout must also clear success when only the size changes.
  const writesAfterAdd = writes.length;
  assert.equal(await added.isVisible(), true);
  await choice.selectOption('small');
  assert.equal(await added.isVisible(), false, 'The old confirmation must disappear on a size change');
  await choice.selectOption('large');
  assert.equal(await added.isVisible(), false, 'Returning to the added size must keep the confirmation hidden');
  assert.equal(writes.length, writesAfterAdd);

  // A lost Buy now reply must open a separate checkout exactly once.
  const startBuy = writes.length;
  loseAdd = true;
  await page.getByRole('button', { name: 'Buy now', exact: true }).click();
  await page.getByRole('button', { name: 'Retry Buy now' }).waitFor();
  await page.reload();
  await page.getByRole('button', { name: 'Retry Buy now' }).click();
  await page.getByRole('heading', { name: 'Checkout requested' }).waitFor();
  assert.equal(writes.length, startBuy + 2);
  assert.deepEqual(writes[startBuy], writes[startBuy + 1]);
  assert.equal(await page.evaluate(() => new URL(location.href).searchParams.get('buyNow')), writes[startBuy].body.buyNow);
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM cart_offer_lines').get()!.n, 3);
  await page.goto('http://localhost:3018/cart');await page.getByText('Size: Medium',{exact:false}).waitFor();assert.equal(await page.locator('article').count(),2);
  const stock=await getOfferStock(f.db,'medium');await pauseOfferStock(f.db,{actorId:'registered-owner',requestId:'browser-medium-pause',expectedRevision:String(stock?.revision),now:Date.now()},{offerId:'medium',paused:true,reason:'The fictional medium size became unavailable independently.'});await page.reload();await page.getByText('This exact option is currently unavailable.',{exact:true}).waitFor();assert.equal(await page.locator('article').count(),2);assert.equal(await page.getByRole('button',{name:'Go to checkout'}).isDisabled(),true);await page.screenshot({path:artifacts+'/t19-cart-unavailable-choice-mobile.png',fullPage:true});
  await page.getByRole('button',{name:'Remove Fictional new cup · Colour: Indigo · Size: Medium · Pack size: Pack of 2',exact:true}).click();await page.getByRole('button',{name:'Retry exact cart action'}).waitFor();await page.reload();await page.getByRole('button',{name:'Retry exact cart action'}).click();await page.getByRole('button',{name:'Retry exact cart action'}).waitFor({state:'hidden'});assert.equal(await page.locator('article').count(),1);
  await page.getByRole('button',{name:'Increase Fictional new cup · Colour: Brick Red · Size: Large · Pack size: Single item quantity',exact:true}).click();await page.getByRole('button',{name:'Retry exact cart action'}).waitFor();await page.reload();await page.getByRole('button',{name:'Retry exact cart action'}).click();await page.getByRole('button',{name:'Retry exact cart action'}).waitFor({state:'hidden'});assert.equal(f.sqlite.prepare("SELECT quantity FROM cart_offer_lines WHERE offer_id='large' AND revision=1").get()!.quantity,2);assert.equal(await page.locator('a[href="/checkout"]').isEnabled(),true);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);displayMode='replacement';await page.goto('http://localhost:3018/products/'+f.slug);await page.getByLabel('Product options and price').getByText('That choice is no longer offered. Choose again.',{exact:true}).waitFor();assert.equal(await choice.inputValue(),'large');assert.equal(await page.getByRole('button',{name:'Add to cart',exact:true}).isDisabled(),true);
  displayMode='held';
  await page.reload();
  await page.getByRole('link',{name:'Browse other products'}).waitFor();
  assert.equal(await page.locator('[data-public-offer-price]').count(),1,'The product can still be viewed');
  assert.equal(await page.getByRole('button',{name:'Add to cart',exact:true}).count(),0);
  assert.equal(await page.locator('input[type=number],#product-option-quantity').count(),0);
  displayMode='empty';await page.reload();await page.getByLabel('Product options and price').getByText('That choice is no longer offered. Choose again.',{exact:true}).waitFor();assert.equal(await page.locator('[data-public-offer-price]').count(),0);assert.equal(await page.getByRole('button',{name:'Add to cart',exact:true}).count(),0);
  // The review preview uses the same choice controls and starts fresh.
  displayMode='actual';
  await page.goto('http://localhost:3018/review');
  await colour.getByRole('button',{name:'Brick Red',exact:true}).click();
  assert.equal(await choice.inputValue(),'');
  assert.equal(await page.getByText('Available with your choices · Small, Large',{exact:true}).isVisible(),true);
  await choice.selectOption('large');
  await pack.selectOption('single');
  assert.equal(await page.getByText('2 available for this option',{exact:true}).count(),0);
  assert.match(await page.locator('[data-public-offer-price]').textContent(),/1,000/);
  await page.goto('http://localhost:3018/review?seller');
  await colour.waitFor();
  assert.doesNotMatch(await colour.getAttribute('class') ?? '', /focus-within:outline/);
  await choice.selectOption('large');
  await colour.getByRole('button',{name:'Brick Red',exact:true}).click();
  await pack.selectOption('single');
  await page.getByText('2 available for this option',{exact:true}).waitFor();
  assert.match(await page.locator('[data-public-offer-price]').textContent(),/1,000/);

  // A reloaded page defaults to 1 even when the interrupted add was for 2.
  await page.context().clearCookies();
  await page.goto('http://localhost:3018/products/'+f.slug);
  await page.getByRole('button', { name: 'Increase quantity', exact: true }).click();
  loseAdd = true;
  const retryStart = writes.length;
  await page.getByRole('button', { name: 'Add to cart', exact: true }).click();
  await page.getByText(/response was interrupted/).waitFor();
  await page.reload();
  const retry = page.getByRole('button', { name: 'Retry exact cart action' });
  await retry.waitFor();
  assert.equal(await page.getByLabel('Quantity', { exact: true }).inputValue(), '1');
  await retry.click();
  await page.getByText(/earlier choice is in the cart/).waitFor();
  assert.equal(await added.isVisible(), false, 'The active quantity was not added');
  assert.equal(writes.length, retryStart + 2);
  assert.equal(writes[retryStart].body.quantity, 2);
  assert.deepEqual(writes[retryStart+1], writes[retryStart]);
  assert.deepEqual(errors,[]);
 }finally{if(browser)await browser.close();f.dispose();if(oldOrigin===undefined)delete process.env.APP_ORIGIN;else process.env.APP_ORIGIN=oldOrigin;}
});
