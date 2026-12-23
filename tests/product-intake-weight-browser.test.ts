import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { stubFixtureImage, stubFixtureLink } from './helpers/browser-fixture-link';

void test('an invalid packed weight keeps the seller draft unsaved until corrected or cleared', async () => {
  const initial = {
    id: 'draft', actorId: 'seller', versionId: 'v1', revision: 1, categoryId: null,
    answers: { condition: 'new' }, offers: { axes: [], offers: [] }, mediaIds: [],
    privateReview: {}, uploads: [], packedWeightGrams: 750 as number | null,
  };
  const bundle = await build({ bundle: true, write: false, stdin: {
    resolveDir: process.cwd(), loader: 'tsx', contents: `
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import {useProductIntake} from './components/seller/use-product-intake';
      import {PackedProductWeightInput} from './components/seller/packed-weight-input';
      function Editor(){
        const editor=useProductIntake(${JSON.stringify(initial)},'seller',true);
        const [outcome,setOutcome]=React.useState('');
        return <main>
          <PackedProductWeightInput grams={editor.draft.packedWeightGrams}
            invalidText={editor.draft.invalidPackedWeight} onChange={editor.changePackedWeight}/>
          <button onClick={async()=>setOutcome(await editor.flush()?'ready':'blocked')}>Check draft</button>
          <output>{outcome}</output>
          <p>{editor.dirty?'edited':'saved'}</p>
        </main>;
      }
      createRoot(document.body).render(<Editor/>);
    `,
  } });
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  try {
    for (const width of [390, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 840 }, serviceWorkers: 'block' });
      await page.clock.install();
      const writes: (number | null)[] = [];
      let saved = { ...initial };
      await page.route('**/*', route => {
        const request = route.request();
        if (request.isNavigationRequest()) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' });
        if (!request.url().startsWith('https://intake.test/api/seller/product-intakes/workspace')) return route.abort();
        if (request.method() === 'POST') {
          const body = request.postDataJSON();
          writes.push(body.packedWeightGrams);
          saved = { ...saved, packedWeightGrams: body.packedWeightGrams, revision: saved.revision + 1, versionId: 'v' + (saved.revision + 1) };
        }
        return route.fulfill({ json: saved });
      });
      await page.goto('https://intake.test/');
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
      const field = page.getByLabel('Packed weight of one item or pack (kg)');
      const check = page.getByRole('button', { name: 'Check draft' });
      assert.equal(await field.getAttribute('required'), null);
      assert.match(await page.locator('#intake-packedWeightGrams-hint').innerText(), /Optional/);
      assert.equal(await field.inputValue(), '0.75');
      await field.fill('1.2');
      await field.fill('1.23456');
      await check.click();
      await page.locator('output').getByText('blocked').waitFor();
      await page.clock.fastForward(2000);
      assert.equal(await field.inputValue(), '1.23456');
      assert.equal(await field.getAttribute('aria-invalid'), 'true');
      assert.equal(await page.locator('p').last().innerText(), 'edited');
      assert.deepEqual(writes, []);
      await field.fill('1.25');
      await check.click();
      await page.locator('output').getByText('ready').waitFor();
      assert.deepEqual(writes, [1250]);
      await field.fill('31');
      await check.click();
      await page.locator('output').getByText('blocked').waitFor();
      await field.fill('');
      await check.click();
      await page.locator('output').getByText('ready').waitFor();
      assert.deepEqual(writes, [1250, null]);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});

void test('weight-based delivery directs sellers to the weight field while letting them save unfinished drafts', async () => {
  const bundle = await build({
    bundle: true, write: false, define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{ name: 'seller-weight-fixture', setup(b) {
      stubFixtureLink(b);
      stubFixtureImage(b);
      b.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: 'navigation', namespace: 'seller-weight' }));
      b.onLoad({ filter: /.*/, namespace: 'seller-weight' }, () => ({ contents: 'export function useRouter(){return {}}' }));
    } }],
    stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import {ProductIntakeWorkspace} from './components/seller/product-intake-workspace';
      import {productDetailGroups} from './lib/products/category-fields';
      const category = {categoryId:null, name:null, status:'unknown', contract:null,
        groups:productDetailGroups.map(group=>({...group,recommended:false}))};
      createRoot(document.body).render(<ProductIntakeWorkspace actorId="seller" studio guided
        categories={[]} occasions={[]} initialCategoryModel={category}
        packedWeightAvailable maxPackedWeightGrams={location.pathname==='/unavailable' ? null : 15000} />);
    ` },
  });
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  try {
    for (const width of [390, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 840 }, offline: true, serviceWorkers: 'block' });
      page.setDefaultTimeout(5000);
      const weights: (number | null)[] = [];
      let draft = {};
      await page.route('**/*', route => {
        const request = route.request();
        if (request.isNavigationRequest()) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' });
        if (!request.url().startsWith('https://intake.test/api/seller/product-intakes/workspace')) return route.abort();
        if (request.method() === 'POST') {
          const body = request.postDataJSON();
          assert.equal(body.action, 'save');
          weights.push(body.packedWeightGrams);
          draft = { ...body, id: 'draft', actorId: 'seller', versionId: 'v' + weights.length, revision: weights.length,
            uploads: [], activity: [], category: { status: 'unknown' }, guidance: { publication: [], ordering: [] } };
        }
        return route.fulfill({ json: draft });
      });
      await page.goto('https://intake.test/');
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
      const review = page.getByRole('button', { name: /^Step 5: Check & send/ });
      const reviewPanel = page.locator('section[aria-labelledby="product-check-title"]');
      const issue = reviewPanel.getByRole('button', { name: /packed weight/i });
      const field = page.locator('#intake-packedWeightGrams');
      const hint = page.locator('#intake-packedWeightGrams-hint');
      await review.click();
      assert.match(await issue.innerText(), /price delivery/);
      await issue.click();
      await page.locator('#intake-packedWeightGrams:focus').waitFor();
      assert.equal(await field.getAttribute('aria-invalid'), 'true');
      assert.match(await hint.innerText(), /For 200 g, enter 0\.2/);
      assert.doesNotMatch(await hint.innerText(), /optional|leave it blank/i);
      await field.fill('31');
      assert.doesNotMatch(await hint.innerText(), /optional|leave it blank/i);
      await field.fill('15.001');
      await review.click();
      assert.match(await issue.innerText(), /over 15 kg/);
      await issue.click();
      await page.locator('#intake-packedWeightGrams:focus').waitFor();
      assert.equal(await field.inputValue(), '15.001');
      await field.fill('');
      await page.getByRole('button', { name: 'Save draft', exact: true }).click();
      await page.getByText('Draft saved', { exact: true }).waitFor();
      assert.equal(weights.at(-1), null);
      await review.click();
      await issue.click();
      await field.fill('15');
      await review.click();
      await page.locator('#product-check-title').waitFor();
      assert.equal(await issue.count(), 0);
      assert.match(await reviewPanel.innerText(), /Packed weight 15 kg/);
      await page.goto('https://intake.test/unavailable');
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
      await review.click();
      await reviewPanel.getByRole('button', { name: /Hastabazaar needs to check the delivery price settings/ }).click();
      await page.locator('#intake-packedWeightGrams:focus').waitFor();
      assert.match(await hint.innerText(), /Save your draft/);
      await field.fill('0.2');
      await page.getByRole('button', { name: 'Save draft', exact: true }).click();
      await page.getByText('Draft saved', { exact: true }).waitFor();
      assert.equal(weights.at(-1), 200);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});
