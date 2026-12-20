import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { build } from 'esbuild';
import tailwind from '@tailwindcss/postcss';
import postcss from 'postcss';
import { listHelpRequests } from '../app/admin/products/intakes/catalog-queue-data';
import { publishCategoryContract } from '../lib/products/category-contracts';
import { getProductIntakeReview, triageProductIntake } from '../lib/products/intake-assistance';
import { saveProductWorkspace, submitProductIntake } from '../lib/products/intake-workspace';
import { getProductPublicationReview } from '../lib/products/publication';
import { listReviewTasks } from '../lib/workflows/review-tasks';
import { stubFixtureImage, stubFixtureLink } from './helpers/browser-fixture-link';
import { productPublicationDraftFixture, publicationCategory } from './helpers/product-publication-fixture';

void test('staff see the right category, who can set its rules and the next step for the exact submitted copy', {timeout:120000}, async()=>{
  const f=await productPublicationDraftFixture();
  try{
    f.sqlite.exec("INSERT INTO categories(id,slug,name_en,is_active,sort_order,created_at,updated_at) VALUES('weave','weave','Fictional baskets',1,0,1,1)");
    const saved=await saveProductWorkspace(f.db,{...f.ctx,expectedRevision:String(f.attached.revision),requestId:'fictional-weave',now:f.now+3},{...f.input,categoryId:'weave'});
    const sent=await submitProductIntake(f.db,{...f.ctx,expectedRevision:String(saved.revision),requestId:'fictional-review',now:f.now+4},
      {draftId:saved.id,versionId:saved.versionId,intent:'review',note:''});
    const help=async()=>listHelpRequests(f.db,await listReviewTasks(f.db,'reviewer'));
    assert.deepEqual(await help(),[]);
    const read=()=>getProductIntakeReview(f.db,'reviewer',sent.caseId);
    const paused=await read();
    assert.equal(paused.categoryReviewPending,true);
    const bundle=await build({stdin:{sourcefile:'admin-help.tsx',loader:'tsx',resolveDir:process.cwd(),contents:`
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import {ProductIntakeReview} from './components/admin/product-intake-review';
      const root=createRoot(document.getElementById('root'));
      window.mount=({key,initial,...props})=>root.render(<ProductIntakeReview key={key} initial={initial} category={initial.categoryModel} categories={[{id:'weave',nameEn:'Fictional baskets'}]} {...props}/>);
    `},plugins:[{name:'fixture',setup(b){
      stubFixtureImage(b);stubFixtureLink(b);
      b.onResolve({filter:/^next\/navigation$/},()=>({path:'router',namespace:'fixture'}));
      b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export function useRouter(){return {refresh(){}}}'}));
    }}],bundle:true,write:false,platform:'browser',format:'iife',define:{'process.env.NODE_ENV':'"production"'}});
    const css=await postcss([tailwind()]).process((await readFile('app/globals.css','utf8'))
      .replace("@import 'tailwindcss';","@import 'tailwindcss' source(none);\n@source '../components';"),{from:'app/globals.css'});
    const runtime=await import(process.env.PLAYWRIGHT_MODULE||'playwright') as typeof import('playwright');
    const browser=await runtime.chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||undefined});
    try{
      const page=await browser.newPage({viewport:{width:390,height:844}});
      page.setDefaultTimeout(8000);
      const writes:string[]=[];
      await page.route('**/*',async route=>{
        const request=route.request(),url=new URL(request.url());
        if(url.origin!=='https://admin-help.test')return route.abort();
        if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><style>'+css.css+'</style><div id="root"></div>'});
        if(url.pathname==='/api/admin/product-intakes'){
          if(request.method()==='GET')return route.fulfill({json:await read()});
          const body=request.postDataJSON();
          writes.push(body.action);
          assert.equal(body.caseId,sent.caseId);
          assert.equal(body.versionId,saved.versionId);
          assert.equal(body.outcome,'reviewing');
          return route.fulfill({json:await triageProductIntake(f.db,{actorId:'reviewer',requestId:body.requestId,expectedRevision:body.expectedRevision,now:f.now+6},body)});
        }
        if(url.pathname==='/api/admin/product-publications'&&request.method()==='GET')
          return route.fulfill({json:await getProductPublicationReview(f.db,'reviewer',sent.caseId)});
        return route.abort();
      });
      await page.goto('https://admin-help.test/');
      await page.addScriptTag({content:bundle.outputFiles[0].text});
      let key=0;
      const mount=(initial:typeof paused,canSetCategoryRules:boolean,sellerName?:string)=>page.evaluate(
        props=>(window as unknown as {mount:(props:unknown)=>void}).mount(props),
        {key:++key,initial,canSetCategoryRules,sellerName});
      const rules=page.getByRole('link',{name:'Review category rules'});
      const resume=page.getByRole('button',{name:'Continue product review'});
      const ask=page.getByRole('button',{name:'Ask the seller a question'});
      const widths=async()=>{
        for(const width of [390,1280]){
          await page.setViewportSize({width,height:844});
          assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        }
      };
      await mount(await getProductIntakeReview(f.db,'delegate',sent.caseId),false);
      await page.getByText(/Ask a Super Admin/).waitFor();
      assert.equal(await rules.count(),0);
      await mount(paused,true);
      await rules.waitFor();
      assert.equal(await rules.getAttribute('href'),'/admin/catalog?category=weave&reviewCase='+sent.caseId+'#category-policy');
      await page.getByText('Fictional baskets · Needs setup',{exact:true}).waitFor();
      assert.equal(await ask.count(),0);
      assert.equal(await resume.count(),0);
      assert.equal(await page.getByText('Suggest changes to the listing').count(),0);
      await widths();

      const contract=publicationCategory.contract!;
      await mount({...paused,categoryModel:{...paused.categoryModel,status:'available',contract:{...contract,
        publicationRules:[{field:'materials',reason:'Name the fibres in this basket.'}]}}},true);
      await page.getByText('Name the fibres in this basket.',{exact:true}).waitFor();
      assert.equal(await resume.count(),0);
      await ask.click();
      assert.ok(await page.getByLabel(/Question for the seller/).isVisible());
      await widths();

      await publishCategoryContract(f.db,{actorId:'reviewer',requestId:'fictional-weave-rules',expectedRevision:null,now:f.now+5},
        {categoryId:'weave',contract,reason:'Checked the standard rules for this fictional category.'});
      await mount(await read(),true);
      await resume.waitFor();
      assert.deepEqual(writes,[]);
      assert.equal(await ask.count(),0);
      await resume.click();
      await page.getByText('Product review started with the original submission.',{exact:true}).waitFor();
      assert.deepEqual(writes,['triage']);
      const current=await read();
      assert.equal(current.categoryReviewPending,false);
      assert.equal(current.state,'in_review');
      assert.equal(current.versionId,saved.versionId);
      assert.deepEqual(await help(),[]);
      assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM product_publication_decisions').get()?.n,0);

      const draft=await saveProductWorkspace(f.db,{...f.ctx,requestId:'fictional-incomplete',expectedRevision:null,now:f.now+7},
        {...f.input,draftId:null,mediaIds:[],answers:{...f.input.answers,descriptionEn:''}});
      const request=await submitProductIntake(f.db,{...f.ctx,requestId:'fictional-help',expectedRevision:String(draft.revision),now:f.now+8},
        {draftId:draft.id,versionId:draft.versionId,intent:'help',note:'Please help with the description.'});
      const rows=await help();
      assert.equal(rows.length,1);
      assert.match(rows[0].issueSummary??'',/Description/);
      const genuine=await getProductIntakeReview(f.db,'reviewer',request.caseId);
      await mount(genuine,true,'Fictional shop');
      await page.getByText('Describe what the customer receives.',{exact:true}).waitFor();
      assert.equal(await rules.count(),0);
      await ask.waitFor();
      await page.getByText(/Ask the seller to upload a clear photo/).waitFor();
      const photo=page.getByRole('button',{name:'Ask for a photo'});
      await photo.click();
      const question=page.getByLabel(/Question for the seller/);
      assert.match(await question.inputValue(),/clear photo/);
      await question.fill('Could you show the back of the item too?');
      await photo.click();
      assert.equal(await question.inputValue(),'Could you show the back of the item too?');
      assert.deepEqual(writes,['triage']);
      await widths();
    }finally{await browser.close();}
  }finally{f.dispose();}
});
