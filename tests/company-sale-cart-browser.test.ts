import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { prepareCompanyCart } from './helpers/company-sale-cart';
import { stubFixtureImage, stubFixtureLink } from './helpers/browser-fixture-link';
import { getPublishedProductBySlug } from '../lib/db/repositories/products';
import { productForBuyer } from '../lib/products/public-offers';
import { CART_COOKIE } from '../lib/cart/session';
import type { CartView } from '../lib/db/repositories/cart';

void test('only the approved buyer sees and can add the company item on phones and desktop', async t => {
  const {f, buyer, line, site, token} = await prepareCompanyCart(t);
  const {GET,POST,PATCH,DELETE} = await import('../app/api/cart/route');
  const cart = (method: 'GET'|'POST'|'PATCH'|'DELETE', body?:string) =>
    ({GET,POST,PATCH,DELETE})[method](new Request(site+'/api/cart', {
      method, ...(method === 'GET' ? {} : {body}), headers:{origin:site,'content-type':'application/json',cookie:CART_COOKIE+'='+token},
    }));
  const product = await getPublishedProductBySlug(f.db,f.slug);
  assert.ok(product);
  assert.equal(product.purchasable,false);
  assert.equal(await productForBuyer(f.db,product,'other'),product);
  const approved = await productForBuyer(f.db,product,buyer.userId);
  assert.equal(approved.purchasable,true);
  assert.equal(approved.inventoryQuantity,1);
  assert.equal(product.purchasable,false);
  assert.doesNotMatch(JSON.stringify(approved), /evidenceReference|evidenceDigest|permitId|financialScopeId/);

  const buildResult = await build({
    stdin:{loader:'tsx',resolveDir:process.cwd(),contents:`
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import {StorefrontProductDetail} from './components/catalog/storefront-product-detail';
      import {OfferAddToCart} from './components/commerce/offer-add-to-cart';
      const product=window.fixtureProduct;
      createRoot(document.getElementById('root')).render(
        <StorefrontProductDetail product={product} hasReviews={false} deliveryRates={null} purchaseActions={
          <OfferAddToCart productId={product.id} available={product.inventoryQuantity} purchasable={product.purchasable} productPage />
        }/>
      );
    `},
    bundle:true, write:false, platform:'browser',format:'iife',define:{'process.env.NODE_ENV':'"production"'},
    plugins:[{name:'framework-fixtures',setup(builder){
      stubFixtureLink(builder);
      stubFixtureImage(builder);
      builder.onResolve({filter:/^next\/navigation$/},()=>({path:'navigation',namespace:'fixture-navigation'}));
      builder.onLoad({filter:/.*/,namespace:'fixture-navigation'},()=>({contents:'export function useRouter(){return {}}'}));
    }}],
  });
  const browser = await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
  t.after(()=>browser.close());
  let itemId=line.id;
  for (const width of [375,1290]) {
    assert.equal((await cart('DELETE',JSON.stringify({itemId}))).status,200);
    const page = await browser.newPage({viewport:{width,height:860}});
    page.setDefaultTimeout(5000);
    await page.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url());
      if(url.origin!=='https://company-sale.test')return route.abort();
      if(url.pathname==='/api/cart'){
        const res=await cart(req.method() as 'GET'|'POST',req.postData()??undefined);
        return route.fulfill({status:res.status,contentType:'application/json',body:await res.text()});
      }
      if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<main id="root"></main>'});
      return route.abort();
    });
    await page.goto('https://company-sale.test/');
    await page.addScriptTag({content:'window.fixtureProduct='+JSON.stringify(approved)+';'+buildResult.outputFiles[0].text});
    await page.getByText('One order for Birgunj').waitFor();
    assert.equal(await page.getByText('Cash on delivery').count(),0);
    assert.equal(await page.getByText('Seller and invoice identity require review').count(),0);
    await page.getByRole('button',{name:'Add to cart',exact:true}).click();
    await page.getByText('Added to your cart.').waitFor();
    const result=await (await cart('GET')).json() as CartView;
    assert.equal(result.itemCount,1);
    assert.equal(result.itemSubtotalPaisa,10000);
    assert.equal(result.items[0].companyOwned,true);
    itemId=result.items[0].id;
    const change=(quantity:number)=>cart('PATCH',JSON.stringify({itemId,quantity,revision:0,requestId:crypto.randomUUID()}));
    assert.equal((await change(2)).status,409);
    globalThis.publicCheckoutActor=null;
    assert.equal((await change(1)).status,409);
    globalThis.publicCheckoutActor=buyer;
    assert.equal((await change(1)).status,200);
    await page.close();
  }
});
