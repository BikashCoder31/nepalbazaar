import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import tailwind from '@tailwindcss/postcss';
import postcss from 'postcss';

// Render the actual controls with only navigation and the HTTP boundary isolated.
void test('company weight and automatic payment checks work on a phone and a wide screen', async () => {
  const { chromium } = (await import(
    process.env.PLAYWRIGHT_MODULE ?? 'playwright'
  )) as typeof import('playwright');
  const css = (await postcss([tailwind()]).process(
    (await readFile('app/globals.css','utf8')).replace("@import 'tailwindcss';",
      "@import 'tailwindcss' source(none); @source '../components/admin'; @source '../components/ui';"),
    {from:'app/globals.css'})).css;
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(),
      loader: 'tsx',
      contents: `
   import React from 'react';
   import {createRoot} from 'react-dom/client';
   import {AdminOrderFulfillmentActions} from './components/admin/order-fulfillment-actions';
   import {PaymentWatcher,PaymentWindow} from './app/account/fonepay/[orderNumber]/payment-watcher';
   const root=createRoot(document.getElementById('app'));
   root.render(<><AdminOrderFulfillmentActions orderId="fixture" actorId="staff" status="packing"
      companySellerId="maker" parcelWeightGrams={500}/>
      <PaymentWindow remainingMs={500}><span>Original payment code</span></PaymentWindow>
      <PaymentWatcher action="/api/account/fonepay/fixture" /></>);
 `,
    },
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [
      {
        name: 'navigation',
        setup(b) {
          b.onResolve({ filter: /^next\/navigation$/ }, () => ({
            path: 'navigation',
            namespace: 'fixture',
          }));
          b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
            contents:
              'const router={refresh(){document.body.dataset.updates=String(Number(document.body.dataset.updates||0)+1)}}; export const useRouter=()=>router;',
          }));
        },
      },
    ],
  });
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH,
  });
  try {
    await Promise.all(
      [360, 1280].map(async (width) => {
        const page = await browser.newPage({
          viewport: { width, height: 800 },
          timezoneId: 'Asia/Kathmandu',
        });
        page.setDefaultTimeout(28000);
        let checks = 0;
        let firstCheckAt = 0;
        const submitted: number[] = [];
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await page.route('**/*', (route) => {
          const req = route.request(),
            url = new URL(req.url());
          if (url.origin !== 'http://localhost:3018') return route.abort();
          if (url.pathname.startsWith('/api/forms/'))
            return route.fulfill({
              json: {
                config: {
                  formId: 'staff.order-fulfillment',
                  fields: [],
                  version: 1,
                  publishedAt: 1,
                },
              },
            });
          if (url.pathname === '/api/account/fonepay/fixture') {
            if (!checks) firstCheckAt = Date.now();
            assert.equal(req.method(), 'POST');
            assert.equal(req.postData(), 'action=status');
            assert.equal(req.headers().accept, 'application/json');
            return route.fulfill({
              json: { status: ++checks === 1 ? 'pending' : 'paid' },
            });
          }
          if (url.pathname === '/api/admin/orders/fixture/fulfillment') {
            submitted.push(req.postDataJSON().packedParcelWeightGrams);
            return route.fulfill({ json: { ok: true } });
          }
          return route.fulfill({
            contentType: 'text/html',
            body: '<meta name="viewport" content="width=device-width,initial-scale=1"><div id="app"></div>',
          });
        });
        await page.goto('http://localhost:3018/');
        await page.addStyleTag({content:css});
        const startedAt = Date.now();
        await page.addScriptTag({ content: bundle.outputFiles[0].text });
        await page
          .getByRole('button', { name: 'Mark company items ready' })
          .click();
        const weight = page.getByLabel(/Packed weight in kg/);
        assert.equal(await weight.inputValue(), '0.5');
        await page
          .getByLabel('Packing note')
          .fill('Packed and weighed the cup.');
        const confirm = page
          .getByRole('alertdialog')
          .getByRole('button', { name: 'Mark company items ready' });
        await weight.fill('31');
        await confirm.click();
        await page.getByText(/Enter a weight from/).waitFor();
        assert.equal(submitted.length, 0);
        await weight.fill('0.55');
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth,
          ),
        );
        await confirm.click();
        await page.getByRole('alertdialog').waitFor({ state: 'hidden' });
        assert.deepEqual(submitted, [550]);
        // The watcher waits 20s before checking, then 10s between checks.
        await page.waitForFunction(() => document.body.dataset.updates === '3', undefined, { timeout: 45_000 });
        assert.ok(firstCheckAt - startedAt >= 19_900, 'give buyers time to scan before the first check');
        await page.getByText(/Time to pay has ended/).waitFor();
        assert.equal(await page.getByText('Original payment code').count(),0);
        assert.equal(checks, 2);
        assert.deepEqual(errors, []);
        await page.close();
      }),
    );
  } finally {
    await browser.close();
  }
});
