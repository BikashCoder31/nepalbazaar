import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { applyListingSuggestions, availableSuggestions } from '../lib/products/listing-suggestions';
import { newGuidedOffer } from '../lib/products/guided-offers';
import type { IntakeSnapshot } from '../lib/products/intake-workspace';

const categories = [{ id: 'pottery', nameEn: 'Pottery' }];
const suggestions = { nameEn: 'Blue clay mug', descriptionEn: 'Hand wash this mug.', categoryId: 'pottery',
  price: '450', inventoryQuantity: '6' };

void test('the seller controls every field and a single number never changes multiple choices', () => {
  const draft: IntakeSnapshot = { categoryId: null, mediaIds: [], privateReview: { note: 'Private' },
    answers: { nameEn: 'Seller name' }, offers: { axes: [], offers: [] } };
  const next = applyListingSuggestions(draft, suggestions, categories,
    new Set(['nameEn', 'price', 'inventoryQuantity', 'categoryId']));
  assert.equal(next.answers.nameEn, 'Seller name');
  assert.equal(next.categoryId, 'pottery');
  assert.equal(next.answers.descriptionEn, undefined);
  assert.equal(next.offers.offers[0].price, '450');
  assert.equal(next.offers.offers[0].stockIntent, '6');
  assert.equal(next.answers.inventoryQuantity, '6');
  assert.equal(next.privateReview, draft.privateReview);
  assert.equal(draft.offers.offers.length, 0);
  for (const offers of [[newGuidedOffer(), newGuidedOffer()], [newGuidedOffer('2')]]) {
    const rows = availableSuggestions({ ...draft, offers: { axes: [], offers } }, suggestions, []);
    assert.deepEqual(rows.map(row => row.key), ['descriptionEn']);
  }
});

void test('manual form survives ignored suggestions, later edits, an outage and the switch turning off', async () => {
  const bundle = await build({
    stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: `
      import React, {useState} from 'react';
      import {createRoot} from 'react-dom/client';
      import {ListingAiAssistant} from './components/seller/listing-ai-assistant';
      import {useProductIntake} from './components/seller/use-product-intake';
      function Editor(){
        const editor=useProductIntake({id:'draft',actorId:'seller',versionId:'v1',revision:1,categoryId:null,
          offers:{offers:[],axes:[]},answers:{condition:'new'},privateReview:{note:'staff only'},mediaIds:['cover'],uploads:[]},'seller',true);
        const [enabled,setEnabled]=useState(true);
        const [count,setCount]=useState(0);
        return <><button onClick={()=>setEnabled(v=>!v)}>Switch</button>
          {enabled&&<ListingAiAssistant editor={editor} actorId="seller" categories={${JSON.stringify(categories)}} coverId="cover" disabled={false}/>}
          <label>Manual name<input value={editor.draft.answers.nameEn||''} onChange={e=>editor.change({...editor.draft,answers:{...editor.draft.answers,nameEn:e.target.value}})}/></label>
          <button onClick={()=>setCount(n=>n+1)}>Continue by hand</button>
          <output id="counter">{count}</output><output id="data">{JSON.stringify(editor.draft.offers.offers)}</output>
        </>
      }
      createRoot(document.querySelector('main')).render(<Editor/>);
    ` },
    bundle:true, write:false, platform:'browser', jsx:'automatic',
    define:{'process.env.NODE_ENV':'"production"'},
  });
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME_PATH||undefined});
  try {
    for (const width of [360, 1366]) {
      const page = await browser.newPage({viewport:{width,height:850}});
      page.setDefaultTimeout(5000);
      const errors: string[] = [];
      page.on('pageerror', error => errors.push(error.message));
      const sent: Record<string, unknown>[] = [];
      let fail = false;
      const origin = 'http://localhost:3018';
      await page.route('**/*', async route => {
        const req = route.request();
        if (req.url() === origin+'/test') return route.fulfill({contentType:'text/html',body:'<main></main>'});
        if (!req.url().startsWith(origin+'/api/seller/product-intakes/')) { errors.push('unexpected request'); return route.abort(); }
        if (!req.url().endsWith('listing-ai')) return route.fulfill({status:503,json:{error:'Offline'}});
        const body = req.postDataJSON();
        sent.push(body);
        return fail ? route.fulfill({status:503,json:{error:'Keep writing manually.'}}) :
          route.fulfill({json:body.action === 'check'?{ok:true}:{suggestions,settingVersion:'enabled'}});
      });
      await page.goto(origin+'/test');
      await page.addScriptTag({content:bundle.outputFiles[0].text});
      const button = (name:string) => page.getByRole('button',{name,exact:true}).click();
      const name = page.getByLabel('Manual name');
      await button('Continue by hand');
      assert.equal(sent.length, 0);
      await button('Try AI help');
      await page.getByLabel('Tell us about your product').fill('Blue clay mug. Price NPR 450. Stock 6.');
      await button('Suggest my listing');
      await page.getByText('Choose what to keep').waitFor();
      assert.equal(sent[0].coverId, undefined);
      assert.equal(JSON.stringify(sent).includes('staff only'),false);
      assert.equal(await page.getByLabel(/Selling price/).isChecked(),false);
      await page.getByLabel(/Selling price/).check();
      await button('Use selected suggestions');
      await page.getByText('Undo suggestions').waitFor();
      assert.equal(sent[1].action,'check');
      assert.equal(sent[1].notes,undefined);
      assert.equal(await name.inputValue(),'Blue clay mug');
      assert.equal(JSON.parse(await page.locator('#data').innerText())[0].stockIntent,'');
      await button('Undo suggestions');
      assert.equal(await name.inputValue(),'');
      fail=true;
      await button('Try AI help');
      await page.getByLabel('Tell us about your product').fill('Blue mug');
      await page.getByLabel(/Include my cover/).check();
      await button('Suggest my listing');
      await page.getByText('Keep writing manually.').waitFor();
      assert.equal(sent[2].coverId,'cover');
      assert.equal(await page.getByLabel(/Include my cover/).isChecked(),false);
      fail=false;
      await button('Suggest my listing');
      await page.getByText('Choose what to keep').waitFor();
      await name.fill('My own name');
      await page.getByText(/Your draft changed/).waitFor();
      await button('Continue by hand');
      await button('Switch');
      assert.equal(await name.inputValue(),'My own name');
      assert.equal(await page.getByText('Try AI help').count(),0);
      assert.equal(await page.locator('#counter').innerText(),'2');
      assert.deepEqual(errors,[]);
      await page.close();
    }
  } finally { await browser.close(); }
});
