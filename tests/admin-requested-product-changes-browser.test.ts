import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import tailwind from '@tailwindcss/postcss';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import postcss from 'postcss';
import { getProductAvailability } from '../lib/products/availability';
import { confirmProductIntakeProposal, getProductIntakeReview, proposeProductIntakeChanges } from '../lib/products/intake-assistance';
import { getProductWorkspace } from '../lib/products/intake-workspace';
import { getProductPublicationReview, reviewProductPublication } from '../lib/products/publication';
import { stubFixtureImage, stubFixtureLink } from './helpers/browser-fixture-link';
import { productPublicationFixture } from './helpers/product-publication-fixture';

void test('Super Admin proposes only the requested correction to a published product and the seller accepts it privately', {timeout:120000}, async()=>{
  const f = await productPublicationFixture('',undefined,true,undefined,[],{countryOfOrigin:'India'});
  try {
    assert.ok(f.sqlite.prepare('PRAGMA database_list').all().every(row=>row.file===''));
    const {db,sent,roles} = f;
    let clock = f.now + 5;
    const review = await getProductPublicationReview(db,roles.superAdmin,sent.caseId);
    const published = await reviewProductPublication(db,{
      actorId:roles.superAdmin,requestId:'publish-fictional-cup',expectedRevision:String(review.revision),now:++clock,
    },{
      caseId:sent.caseId,versionId:review.candidate.versionId,expectedCaseRevision:String(review.caseRevision),
      action:'approve_and_publish',reason:'Reviewed the submitted fictional cup, photo and price.',
      checks:{sameItem:true,accurateCover:true,eligibilityEvidence:[]},
    });
    assert.equal(published.outcome,'published');
    const sellerView = ()=>getProductWorkspace(db,f.ctx.actorId,f.attached.id);
    const before = await sellerView();
    const original = await getProductIntakeReview(db,roles.superAdmin,sent.caseId);
    assert.equal(original.state,'resolved');
    assert.equal(original.canCorrectForSeller,true);
    const sourceNote='The seller asked to change the origin to Nepal.';
    const patch={answers:{countryOfOrigin:'Nepal'}};
    const delegated=await getProductIntakeReview(db,roles.staff,sent.caseId);
    assert.equal(delegated.canReviewProducts,true);
    assert.equal(delegated.canCorrectForSeller,false);
    await assert.rejects(proposeProductIntakeChanges(db,{
      actorId:roles.staff,requestId:'staff-cannot-correct',expectedRevision:String(original.revision),now:++clock,
    },{caseId:sent.caseId,versionId:original.versionId,patch,sourceNote,sellerRequested:true}),{status:403});
    const publicRow = ()=>f.sqlite.prepare(`SELECT p.*,h.current_version_id FROM products p
      JOIN product_publication_heads h ON h.product_id=p.id WHERE p.id=?`).get(review.productId);
    const visible = publicRow();
    assert.equal(visible?.country_of_origin,'India');
    assert.equal(visible?.name_en,'Fictional new cup');

    const bundle = await build({stdin:{sourcefile:'admin-correction.tsx',loader:'tsx',resolveDir:process.cwd(),contents:`
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import {ProductIntakeReview} from './components/admin/product-intake-review';
      const root=createRoot(document.getElementById('root'));
      fetch('/api/admin/product-intakes'+location.search).then(response=>response.json()).then(initial=>{
        root.render(<ProductIntakeReview initial={initial} category={initial.categoryModel}
          categories={[{id:'cups',nameEn:'Fictional Cups'}]}/>);
      });
    `},plugins:[{name:'fixture',setup(b){
      stubFixtureLink(b);
      stubFixtureImage(b);
      b.onResolve({filter:/^next\/navigation$/},()=>({path:'router',namespace:'fixture'}));
      b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export function useRouter(){return {refresh(){}}}'}));
    }}],bundle:true,write:false,platform:'browser',format:'iife',define:{'process.env.NODE_ENV':'"production"'}});
    const styles = await postcss([tailwind()]).process((await readFile('app/globals.css','utf8'))
      .replace("@import 'tailwindcss';","@import 'tailwindcss' source(none);\n@source '../components';\n@source '../app';"),
      {from:'app/globals.css'});
    const adminStyles=await Promise.all(['workspace','redesign','today-redesign'].map(name=>readFile('app/admin/'+name+'.css','utf8')));
    const browser = await chromium.launch({executablePath:process.env.CHROME_PATH||undefined});
    try {
      const errors:string[] = [], writes:Record<string,unknown>[] = [];
      const open = async(actorId:string)=>{
        const page = await browser.newPage({offline:true,serviceWorkers:'block',viewport:{width:390,height:844}});
        page.on('pageerror',err=>errors.push(err.message));
        page.setDefaultTimeout(8000);
        await page.route('**/*',async route=>{
          const request=route.request(), url=new URL(request.url());
          if(url.origin!=='https://admin-correction.test')return route.abort();
          if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:
            '<!doctype html><style>'+styles.css+adminStyles.join('\n')+'</style>'+
            '<div class="admin-shell"><aside class="admin-rail"></aside><div class="min-w-0">'+
            '<main id="root" class="admin-workspace min-w-0"></main></div></div><script src="/app.js"></script>'});
          if(url.pathname==='/app.js')return route.fulfill({contentType:'text/javascript',body:bundle.outputFiles[0].text});
          try {
            if(request.method()==='GET'){
              const caseId=url.searchParams.get('caseId')!;
              if(url.pathname==='/api/admin/product-intakes')return route.fulfill({json:await getProductIntakeReview(db,actorId,caseId)});
              if(url.pathname==='/api/admin/product-publications')return route.fulfill({json:await getProductPublicationReview(db,actorId,caseId)});
              if(url.pathname==='/api/admin/product-availability')
                return route.fulfill({json:await getProductAvailability(db,actorId,url.searchParams.get('productId')!,++clock,true)});
            }
            if(url.pathname==='/api/admin/product-intakes' && request.method()==='POST'){
              const body=request.postDataJSON();
              writes.push(body);
              const {action,requestId,expectedRevision,...input}=body;
              assert.equal(action,'propose');
              assert.equal(input.sellerRequested,true);
              const result=await proposeProductIntakeChanges(db,{actorId,requestId,expectedRevision,now:++clock},input);
              return route.fulfill({json:result});
            }
            return route.abort();
          } catch(error) {
            errors.push(String(error));
            return route.fulfill({status:409,json:{error:String(error)}});
          }
        });
        await page.goto('https://admin-correction.test/?caseId='+sent.caseId+'#product-corrections');
        await page.getByRole('heading',{name:'Fictional new cup',exact:true}).first().waitFor();
        return page;
      };
      const title='Correct product details';
      const staff=await open(roles.staff);
      assert.equal(await staff.getByText(title,{exact:true}).count(),0);
      await staff.close();
      const page=await open(roles.superAdmin);
      await page.getByText(title,{exact:true}).waitFor();
      const panel=page.locator('#product-corrections');
      const button=panel.getByRole('button',{name:'Send corrections to seller',exact:true});
      const temporaryName='Fictional ceramic tea cup';
      await panel.getByLabel('Edit Product name',{exact:true}).check();
      await panel.getByLabel('New Product name',{exact:true}).fill(temporaryName);
      const search=panel.getByLabel('Find a detail',{exact:true});
      await search.fill('origin');
      await panel.getByLabel('Edit Country of origin',{exact:true}).check();
      await search.clear();
      await panel.getByLabel('New Country of origin',{exact:true}).fill('Nepal');
      await panel.getByRole('button',{name:'Undo Product name',exact:true}).click();
      assert.equal(await panel.getByLabel('Edit Product name',{exact:true}).isChecked(),false);
      assert.doesNotMatch(await panel.innerText(),new RegExp(temporaryName));
      const summary=panel.locator('section').filter({hasText:'Check before sending'});
      assert.match(await summary.innerText(),/Saved\s*India\s*New\s*Nepal/);
      await panel.getByLabel('What did the seller ask for?',{exact:true}).fill(sourceNote);
      assert.equal(await button.isDisabled(),true);
      await panel.getByLabel('I checked these changes with the seller.',{exact:true}).check();
      assert.equal(await button.isEnabled(),true);
      // A fixed item can offer an equivalent item without inventing variants.
      await panel.getByLabel('Edit Returns and exchanges',{exact:true}).check();
      assert.equal(await button.isEnabled(),false);
      await panel.getByLabel('What do you allow if a buyer changes their mind?').selectOption('both');
      assert.match(await summary.innerText(),/Another product at the same price from this shop/);
      assert.doesNotMatch(await summary.innerText(),/Eligible sizes|Eligible colours/);
      await panel.getByLabel('Edit Returns and exchanges',{exact:true}).uncheck();
      await panel.getByLabel('Show details',{exact:true}).selectOption('Missing details');
      await panel.getByLabel('Edit Materials',{exact:true}).check();
      await panel.getByLabel('New Materials',{exact:true}).fill('Ceramic');
      assert.match(await summary.innerText(),/Not added yet[\s\S]*Ceramic/);
      await panel.getByRole('button',{name:'Undo Materials'}).click();
      await panel.getByLabel('Show details',{exact:true}).selectOption('Prices and stock codes');
      await panel.getByLabel(/Edit Selling price in NPR/).check();
      await panel.getByLabel(/New Selling price in NPR/).fill('0');
      await panel.getByText(/Enter a selling price above 0/).waitFor();
      await panel.getByLabel(/Edit Selling price in NPR/).uncheck();
      await panel.getByLabel('Show details',{exact:true}).selectOption('Common details');
      await panel.getByLabel('I checked these changes with the seller.',{exact:true}).check();
      assert.equal(await button.isEnabled(),true);
      const output=process.env.HB_PRODUCT_SCREENSHOTS;
      if(output)await mkdir(output,{recursive:true});
      for(const width of [390,820,1440]){
        await page.setViewportSize({width,height:844});
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'Page overflow at '+width);
        assert.equal(await panel.evaluate(node=>node.scrollWidth<=node.clientWidth),true,'Panel overflow at '+width);
        if(output)await panel.screenshot({path:output+'/correction-'+width+'.png',animations:'disabled'});
      }
      assert.equal(writes.length,0);
      const [response]=await Promise.all([
        page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname==='/api/admin/product-intakes'),
        button.click(),
      ]);
      assert.ok(response.ok(),errors.join('\n'));
      const receipt=await response.json();
      assert.equal(receipt.caseId,sent.caseId);
      await page.getByText('Sent to the seller. They can check each change in their draft.',{exact:true}).first().waitFor();
      assert.deepEqual(errors,[]);
      assert.equal(writes.length,1);
      assert.equal(writes[0].caseId,sent.caseId);
      assert.deepEqual(writes[0].patch,patch);
      assert.deepEqual(publicRow(),visible);

      const pending=await sellerView();
      assert.deepEqual(pending.answers,before.answers);
      assert.ok(pending.case && pending.proposal);
      assert.notEqual(pending.case.caseId,sent.caseId);
      assert.equal(pending.case.caseId,receipt.correctionCaseId);
      assert.equal(pending.proposal.id,receipt.proposalId);
      assert.equal(pending.case.state,'waiting_seller');
      assert.deepEqual(pending.proposal.patch,patch);
      assert.equal(pending.proposal.sourceNote,sourceNote);
      const closed=await getProductIntakeReview(db,roles.superAdmin,sent.caseId);
      assert.equal(closed.state,'resolved');
      assert.equal(closed.canCorrectForSeller,false);
      assert.equal(closed.followUpCaseId,pending.case.caseId);
      assert.deepEqual(closed.snapshot,original.snapshot);
      assert.deepEqual(closed.proposals,original.proposals);
      await confirmProductIntakeProposal(db,{
        actorId:f.ctx.actorId,requestId:'seller-accepts-country',expectedRevision:String(pending.case.revision),now:++clock,
      },{
        caseId:pending.case.caseId,proposalId:pending.proposal.id,expectedDraftRevision:String(pending.revision),decision:'accept',
      });
      const accepted=await sellerView();
      assert.deepEqual(accepted.answers,{...before.answers,countryOfOrigin:'Nepal'});
      assert.deepEqual(accepted.offers,before.offers);
      assert.deepEqual(accepted.mediaIds,before.mediaIds);
      assert.deepEqual(publicRow(),visible);
    } finally {await browser.close();}
  } finally {f.dispose();}
});
