import {stubFixtureLink} from './helpers/browser-fixture-link';
import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';
import {readFile,mkdir} from 'node:fs/promises';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import {feeView,futurePolicy} from './helpers/common-fee-view';
import {nepalDateTimeInput} from '../lib/commission/rates';
void test('real fee controls preserve an uncertain request and separate upcoming acceptance from missing current consent',async()=>{
 const now=Date.UTC(2026,10,1),state=feeView({asOf:now}),offers={current:{basisPoints:900,percent:9,versionId:'current',effectiveFrom:1,context:'c'.repeat(64),agreementVersion:'fictional',document:'Fictional current fee agreement',accepted:false},upcoming:[{basisPoints:1200,percent:12,versionId:'future',effectiveFrom:now+16*86400000,context:'f'.repeat(64),agreementVersion:'fictional',document:'Fictional future fee agreement',accepted:false}]};
 const bundle=await build({stdin:{sourcefile:'fee-browser.tsx',resolveDir:process.cwd(),loader:'tsx',contents:`import React,{useState}from'react';import{createRoot}from'react-dom/client';import{CommonFeePolicy}from'./components/admin/common-fee-policy';import{CommonFeeTerms}from'./components/seller/common-fee-terms';function App(){const[view,setView]=useState('admin');return <main className="mx-auto max-w-5xl space-y-5 p-6"><button className="rounded border p-3" onClick={()=>setView(view==='admin'?'seller':'admin')}>Switch fixture view</button>{view==='admin'?<CommonFeePolicy actorId={'reviewer'} state={${JSON.stringify(state)}}/>:<CommonFeeTerms offers={${JSON.stringify(offers)}}/>}</main>};createRoot(document.getElementById('root')).render(<App/>);`},bundle:true,write:false,platform:'browser',format:'iife',define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'isolated-router',setup(builder){stubFixtureLink(builder);builder.onResolve({filter:/^next\/navigation$/},args=>({path:args.path,namespace:'router-fixture'}));builder.onLoad({filter:/.*/,namespace:'router-fixture'},()=>({loader:'js',contents:'export const useRouter=()=>({refresh(){}});'}));}}]});
 const css=await postcss([tailwind()]).process((await readFile('app/globals.css','utf8')).replace("@import 'tailwindcss';","@import 'tailwindcss' source(none);\n@source '../components/admin/common-fee-policy.tsx';\n@source '../components/admin/commercial-recovery.tsx';\n@source '../components/admin/finance-access-notice.tsx';\n@source '../components/seller/common-fee-terms.tsx';\n@source '../components/ui';\n@source inline('mx-auto max-w-5xl space-y-5 p-6 rounded border p-3');"),{from:'app/globals.css'}),{chromium}=await import(process.env.PLAYWRIGHT_MODULE??'playwright'),browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 try{const page=await browser.newPage({viewport:{width:1280,height:960}}),errors:string[]=[],publications:unknown[]=[],acceptances:unknown[]=[];page.on('pageerror',(error:Error)=>errors.push(error.message));await page.route('**/*',async(route:{request():{url():string;method():string;postDataJSON():unknown};fulfill(response:unknown):Promise<void>;abort():Promise<void>})=>{const request=route.request(),url=request.url();if(url==='https://fee-fixture.test/editor')return route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html><body><div id="root"></div></body></html>'});if(url==='https://fee-fixture.test/api/admin/common-fee-policy'){if(request.method()==='GET')return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({...state,context:'b'.repeat(64),upcoming:publications.length?{...futurePolicy,basisPoints:1250,effectiveAt:now+16*86400000}:null})});publications.push(request.postDataJSON());return route.fulfill({status:publications.length===1?503:200,contentType:'application/json',body:JSON.stringify(publications.length===1?{error:'Fictional lost acknowledgement: keep the same request.'}:{id:'fixture-policy'})});}if(url==='https://fee-fixture.test/api/seller/fee-terms'){acceptances.push(request.postDataJSON());return route.fulfill({status:200,contentType:'application/json',body:'{"acceptedAt":1}'});}return route.abort();});await page.goto('https://fee-fixture.test/editor');await page.addStyleTag({content:css.css});await page.addScriptTag({content:bundle.outputFiles[0].text});
  const price = page.getByLabel('Product price after seller discounts (NPR)', { exact: true });
  const calculator = page.locator('section').filter({has: price}).last();
  await price.fill('400.20');
  assert.match(await calculator.innerText(), /NPR 29\.01 \(7\.25%\)/);
  assert.match(await calculator.innerText(), /NPR 371\.19/);
  await price.fill('400.201');
  assert.match(await calculator.innerText(), /up to two decimal places/);
  assert.equal(publications.length, 0);
  await price.fill('400.20');
  assert.equal(await page.getByText('No common fee change scheduled',{exact:true}).count(),0);await page.getByLabel('Fee percentage',{exact:true}).fill('12.5');await page.getByLabel('Common start · Nepal time',{exact:true}).fill(nepalDateTimeInput(now+16*86400000));await page.getByLabel('Policy reason',{exact:true}).fill('Review the fictional paired replacement and original dates.');await page.getByRole('button',{name:'Review publication',exact:true}).click();await page.getByRole('button',{name:'Confirm reviewed action',exact:true}).click();await page.getByRole('button',{name:'Retry the same request',exact:true}).waitFor();assert.equal(await page.getByLabel('Fee percentage',{exact:true}).isDisabled(),true);await page.getByRole('button',{name:'Retry the same request',exact:true}).click();await page.getByText('Both route versions were published with the same start.',{exact:true}).waitFor();assert.equal(publications.length,2);assert.deepEqual(publications[0],publications[1]);assert.equal((publications[0] as {expectedContext:string}).expectedContext,'b'.repeat(64));await mkdir(process.env.HB_FIXTURE_OUTPUT ?? 'output/complete-version',{recursive:true});await page.screenshot({path:(process.env.HB_FIXTURE_OUTPUT ?? 'output/complete-version') + '/T14-fees-desktop.png',fullPage:true});
  await page.getByRole('button',{name:'Switch fixture view',exact:true}).click();const future=page.locator('article').filter({has:page.getByRole('heading',{name:'Upcoming selling fee · 12%',exact:true})});await future.getByRole('checkbox').check();await future.getByRole('button',{name:'Accept upcoming terms',exact:true}).click();await future.getByText('Accepted for this version',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Accept current terms',exact:true}).isVisible(),true);assert.equal(acceptances.length,1);assert.equal((acceptances[0] as {versionId:string}).versionId,'future');await page.setViewportSize({width:390,height:844});await page.screenshot({path:(process.env.HB_FIXTURE_OUTPUT ?? 'output/complete-version') + '/T14-fees-mobile.png',fullPage:true});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true);assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});

void test('initial fee editor starts blank, retains the reviewed values across verification and disappears after publication', async () => {
  const state = feeView({ current: { registered: null, managed: null }, initialPublicationAvailable: true });
  const savedState = feeView({ revision: 1, context: 'c'.repeat(64) });
  const bundle = await build({
    stdin: {
      sourcefile: 'initial-fee-browser.tsx', resolveDir: process.cwd(), loader: 'tsx',
      contents: `import React from 'react'; import {createRoot} from 'react-dom/client';
        import {CommonFeePolicy} from './components/admin/common-fee-policy';
        createRoot(document.getElementById('root')).render(
          <main className="p-4"><CommonFeePolicy actorId="owner" embedded state={${JSON.stringify(state)}} /></main>);`,
    },
    bundle: true, write: false, platform: 'browser', format: 'iife', define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{ name: 'initial-fee-router', setup(builder) {
      stubFixtureLink(builder);
      builder.onResolve({ filter: /^next\/navigation$/ }, args => ({ path: args.path, namespace: 'initial-fee-router' }));
      builder.onLoad({ filter: /.*/, namespace: 'initial-fee-router' }, () => ({ loader: 'js', contents: 'export const useRouter=()=>({refresh(){}});' }));
    } }],
  });
  const css = await postcss([tailwind()]).process(
    (await readFile('app/globals.css', 'utf8')).replace("@import 'tailwindcss';",
      "@import 'tailwindcss' source(none);\n@source '../components/admin/common-fee-policy.tsx';\n@source '../components/admin/commercial-recovery.tsx';\n@source '../components/ui';\n@source inline('p-4');"),
    { from: 'app/globals.css' },
  );
  const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  try {
    let published = false;
    const submissions: unknown[] = [], errors: string[] = [];
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on('pageerror', (error: Error) => errors.push(error.message));
    await page.route('https://fee-fixture.test/**', async (route: import('playwright').Route) => {
      const request = route.request();
      if (new URL(request.url()).pathname === '/editor')
        return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Initial rates fixture</title><div id="root"></div>' });
      if (request.method() === 'GET')
        return route.fulfill({ json: published ? savedState : state });
      submissions.push(request.postDataJSON());
      if (submissions.length === 1) return route.fulfill({ status: 403, json: { code: 'MFA_REQUIRED' } });
      published = true;
      return route.fulfill({ status: 201, json: { id: 'recorded-rates' } });
    });
    await page.goto('https://fee-fixture.test/editor');
    await page.addStyleTag({ content: css.css });
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    assert.equal(await page.title(), 'Initial rates fixture');
    const registered = page.getByLabel('Independent seller commission (%)', { exact: true });
    const managed = page.getByLabel('Managed Maker retention (%)', { exact: true });
    assert.equal(await registered.inputValue(), '');
    assert.equal(await managed.inputValue(), '');
    const review = page.getByRole('button', { name: 'Review initial rates' });
    for (const width of [390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'Overflow at ' + width);
      assert.ok((await review.boundingBox())!.height >= 44, 'Review tap target at ' + width);
    }
    await registered.fill('7.25');
    await managed.fill('7.50');
    await page.getByLabel('Reason for publishing').fill('Publish the initial rates for this isolated browser test.');
    await review.click();
    await page.getByText('Enter the same percentage for both routes.', { exact: true }).waitFor();
    assert.equal(submissions.length, 0);
    await managed.fill('7.25');
    await review.click();
    const publish = page.getByRole('button', { name: 'Publish initial rates', exact: true });
    await publish.click();
    const verify = page.getByRole('link', { name: 'Verify in a new tab' });
    await verify.waitFor();
    assert.equal(await verify.getAttribute('target'), '_blank');
    assert.match(await verify.getAttribute('href') ?? '', /reauth=password/);
    await publish.click();
    await page.getByText('Both route versions were published with the same start.', { exact: true }).waitFor();
    assert.equal(await managed.count(), 0);
    assert.deepEqual(submissions[0], submissions[1]);
    assert.equal((submissions[1] as { registeredBasisPoints: number }).registeredBasisPoints, 725);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
