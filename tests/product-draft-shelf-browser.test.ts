import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';
import { mkdir, readFile } from 'node:fs/promises';
import tailwind from '@tailwindcss/postcss';
import postcss from 'postcss';
import { chromium } from 'playwright';
import { build } from 'esbuild';
import { stubFixtureImage, stubFixtureLink } from './helpers/browser-fixture-link';
import { productPublicationDraftFixture } from './helpers/product-publication-fixture';
import { listPrivateDrafts } from '../lib/products/draft-shelf';
import { listSellerIntakeStarter } from '../lib/products/intake-starter';
import { getProductWorkspace, saveProductWorkspace } from '../lib/products/intake-workspace';

declare global { var draftShelfDb:D1Database }
registerHooks({resolve(specifier,context,next){
  const source = specifier==='cloudflare:workers'?'export const env={get DB(){return globalThis.draftShelfDb}}'
    : specifier==='@/lib/auth/seller-center'?`export class SellerCenterAuthorizationError extends Error {}
      export async function requireSellerCenterApi(){return {userId:'registered-owner',sellerId:'registered'}}`:null;
  return source ? {url:'data:text/javascript,'+encodeURIComponent(source),shortCircuit:true}:next(specifier,context);
}});

void test('sellers can cancel, set aside a single draft and restore it from Older drafts without touching a second copy', async t=>{
  const api = await import('../app/api/seller/product-intakes/workspace/route');
  const f=await productPublicationDraftFixture();
  t.after(()=>f.dispose());
  globalThis.draftShelfDb=f.db;
  const actor=f.ctx.actorId, seller='registered', id=f.attached.id;
  const other=await saveProductWorkspace(f.db,{...f.ctx,requestId:'same-name-draft-second',now:f.now+4},{
    ...f.input,draftId:null,mediaIds:[],offers:{axes:[],offers:[]},
  });
  const source=await build({bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'},
    plugins:[{name:'isolated-seller',setup(b){stubFixtureImage(b);stubFixtureLink(b);}}],
    stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import {PrivateProductDrafts} from './components/seller/private-product-drafts';
      import {ProductIntakeStart} from './components/seller/product-intake-start';
      const {start,props} = window.fixture;
      createRoot(document.querySelector('main')).render(start ? <ProductIntakeStart {...props} /> : <PrivateProductDrafts {...props}/>);
    `}});
  const styles=await postcss([tailwind()]).process((await readFile('app/globals.css','utf8'))
    .replace("@import 'tailwindcss';","@import 'tailwindcss' source(none);\n@source '../components';"),{from:'app/globals.css'});
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH});
  t.after(()=>browser.close());
  const origin='http://localhost:3018', endpoint=origin+'/api/seller/product-intakes/workspace';
  const dir=process.env.HB_PRODUCT_SCREENSHOTS;
  if(dir)await mkdir(dir,{recursive:true});
  for(const width of [390,820,1440]){
    const page=await browser.newPage({viewport:{width,height:880},offline:true,serviceWorkers:'block'});
    page.setDefaultTimeout(6000);
    const errors:string[]=[];
    page.on('pageerror',e=>errors.push(e.message));
    const requests:string[]=[];
    await page.route('**/*',async route=>{
      const req=route.request(), url=new URL(req.url());
      if(url.origin!==origin)return route.abort();
      if(req.url()===endpoint && req.method()==='POST'){
        requests.push(req.postDataJSON().action);
        const response=await api.POST(new Request(endpoint,{method:'POST',headers:{origin,'Content-Type':'application/json',
          'X-Hastabazaar-Actor':req.headers()['x-hastabazaar-actor']},body:req.postData()}));
        return route.fulfill({status:response.status,contentType:'application/json',body:await response.text()});
      }
      if(req.resourceType()!=='document')return route.abort();
      if(url.searchParams.has('draftId'))return route.fulfill({contentType:'text/html',body:'Opening saved draft'});
      const older=url.searchParams.get('view')==='older', start=url.pathname.endsWith('/new');
      const props=start ? {actorId:actor,...await listSellerIntakeStarter(f.db,actor,seller)} :
        {actorId:actor,older,rows:await listPrivateDrafts(f.db,actor,seller,older)};
      await route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+
        styles.css+'</style><main style="padding:18px;max-width:950px;margin:auto"></main><script>window.fixture='+
        JSON.stringify({props,start})+';'+source.outputFiles[0].text+'</script>'});
    });
    const button=(name:string)=>page.getByRole('button',{name,exact:true});
    const link=(name:string)=>page.getByRole('link',{name,exact:true});
    const target=page.getByRole('listitem').filter({hasText:'Draft '+id.slice(-8)});
    const capture=async(name:string)=>{
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      if(dir)await page.screenshot({path:dir+'/draft-'+name+'-'+width+'.png',fullPage:true,animations:'disabled'});
    };
    await page.goto(origin+'/seller/products/new');
    await link('Manage drafts').click();
    await target.waitFor();
    assert.equal(await button('Put aside').count(),2);
    assert.match(await target.innerText(),/1 file attached/);
    assert.equal(await page.getByText('No files attached',{exact:true}).count(),1);
    await target.getByRole('button',{name:'Put aside'}).click();
    await capture('confirm');
    await button('Cancel').click();
    assert.deepEqual(requests,[]);
    await target.getByRole('button',{name:'Put aside'}).click();
    await button('Move to Older drafts').click();
    await page.waitForURL('**/intakes?view=drafts&moved=1');
    await button('Put aside').waitFor();
    assert.equal(await target.count(),0);
    const items=await (await api.GET(new Request(endpoint))).json() as {drafts:{id:string}[]};
    assert.deepEqual(items.drafts.map(d=>d.id),[other.id]);
    assert.equal((await api.GET(new Request(endpoint+'?draftId='+id))).status,409);
    await link('Back to Add product').click();
    await link('Older drafts').waitFor();
    const unfinished=page.getByRole('region',{name:'Unfinished drafts'});
    assert.equal(await unfinished.getByRole('listitem').count(),1);
    assert.ok((await unfinished.innerText()).includes(other.id.slice(-8)));
    await link('Older drafts').click();
    await button('Restore draft').waitFor();
    await capture('older');
    assert.equal(await target.count(),1);
    await button('Restore draft').click();
    await button('Restore and open').click();
    await page.waitForURL('**/new?draftId='+id);
    assert.deepEqual(requests,['put_aside','restore']);
    assert.equal((await api.GET(new Request(endpoint+'?draftId='+id))).status,200);
    assert.deepEqual((await getProductWorkspace(f.db,actor,id)).mediaIds,['photo']);
    assert.equal((await getProductWorkspace(f.db,actor,other.id)).revision,other.revision);
    assert.deepEqual(errors,[]);
    await page.close();
  }
});
