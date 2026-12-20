import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';
import {chromium} from 'playwright';

void test('only a confirmed media rejection releases the draft save for editing', async () => {
 const bundle=await build({bundle:true,write:false,stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
  import React from 'react';
  import {createRoot} from 'react-dom/client';
  import {useProductIntake} from './components/seller/use-product-intake';
  import {maximumProductSubmissionBytes} from './lib/products/intake-media-limits';
  const initial={id:'draft',actorId:'seller',versionId:'v1',revision:1,categoryId:null,answers:{condition:'new'},
    offers:{axes:[],offers:[]},mediaIds:[],privateReview:{},uploads:[
     {id:'one',state:'ready',mimeType:'video/mp4',sizeBytes:10},
     {id:'two',state:'ready',mimeType:'video/mp4',sizeBytes:10},
     {id:'large',state:'ready',mimeType:'image/jpeg',sizeBytes:maximumProductSubmissionBytes}
    ]};
  function Editor(){
   const editor=useProductIntake(initial,'seller',true);
   const edit=(nameEn,...mediaIds)=>editor.change(old=>({...old,answers:{...old.answers,nameEn},mediaIds}));
   return <main>
    <button onClick={()=>edit('Mug','one','two')}>Two videos</button>
    <button onClick={()=>edit('Mug','one','large')}>Too large</button>
    <button onClick={()=>edit('Mug','one','new')}>Before metadata arrives</button>
    <button onClick={()=>edit('Blue mug','new','one')}>Rename and reorder</button>
    <button onClick={()=>edit('Blue mug','one')}>Remove extra file</button>
    <button onClick={()=>editor.flush()}>Save</button>
    <output>{editor.busy?'saving':editor.pendingSave?'retry':editor.mediaError?'correct':editor.dirty?'edited':'saved'}</output>
    <p>{editor.draft.answers.nameEn}</p><span>{editor.mediaError}</span>
   </main>;
  }
  createRoot(document.body).render(<Editor/>);
 `}});
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH});
 try{
  const page=await browser.newPage();
  await page.clock.install();
  const attempts:string[]=[];
  const rejection={error:'Remove one video.',phase:'rejected_before_write',code:'product_video_count'};
  let failRead=false;
  await page.route('**/*',route=>{
   const request=route.request();
   if(request.isNavigationRequest())return route.fulfill({contentType:'text/html',body:'<!doctype html><body></body>'});
   if(!request.url().includes('/api/seller/product-intakes/workspace'))return route.abort();
   if(request.method()==='POST'){
    attempts.push(request.postData()!);
    if(attempts.length===1)return route.fulfill({status:413,json:rejection});
    if(attempts.length===2)return route.abort();
    if(attempts.length===3)return route.fulfill({status:413,json:{...rejection,phase:'unknown'}});
    if(attempts.length===4)failRead=true;
    return route.fulfill({json:{id:'draft',revision:2,versionId:'v2'}});
   }
   if(failRead){failRead=false;return route.fulfill({status:413,json:rejection});}
   return route.fulfill({json:{...JSON.parse(attempts.at(-1)!),actorId:'seller',id:'draft',versionId:'v2',revision:2,uploads:[]}});
  });
  await page.goto('https://intake.test/');
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
  const state=(name:string)=>page.locator('output').getByText(name,{exact:true}).waitFor({timeout:3000});
  await click('Two videos');await click('Save');
  assert.match(await page.locator('span').innerText(),/videos/i);
  await click('Too large');await click('Save');
  assert.match(await page.locator('span').innerText(),/MB/);
  assert.equal(attempts.length,0);
  await click('Before metadata arrives');await click('Save');await state('correct');
  assert.equal(await page.locator('span').innerText(),rejection.error);
  await click('Rename and reorder');await click('Save');
  await page.clock.fastForward(3000);
  assert.equal(attempts.length,1);
  assert.equal(await page.locator('p').innerText(),'Blue mug');
  await click('Remove extra file');await click('Save');await state('retry');
  await click('Save');await state('retry');
  await click('Save');await state('retry');
  await click('Save');await state('saved');
  assert.equal(attempts.length,5);
  const [rejected,corrected]=attempts.map(body=>JSON.parse(body));
  assert.notEqual(corrected.requestId,rejected.requestId);
  assert.deepEqual(corrected.mediaIds,['one']);
  assert.equal(corrected.answers.nameEn,'Blue mug');
  assert.equal(new Set(attempts.slice(1)).size,1);
 }finally{await browser.close();}
});
