import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import tailwind from '@tailwindcss/postcss';
import { build } from 'esbuild';
import postcss from 'postcss';
import { formCatalogPresentation } from '../lib/forms/catalog-presentation';
import { nativeFormDestination } from '../lib/forms/native-destinations';
import { FORM_REGISTRY } from '../lib/forms/registry';
import { stubFixtureLink } from './helpers/browser-fixture-link';

void test('Form Management keeps editable forms visible and searches other workspaces without exposing their editors', { timeout: 60000 }, async () => {
  const application = FORM_REGISTRY['seller.application'];
  const product = FORM_REGISTRY['seller.product-submission'];
  const fulfillment = FORM_REGISTRY['staff.order-fulfillment'];
  const row = (form: typeof application, draftVersion = 0) => ({
    form: { id: form.id, audience: form.audience, adapterId: form.adapterId },
    presentation: formCatalogPresentation(form),
    publishedVersion: 1, draftVersion, availability: 'checked',
  });
  const props = {
    rows: [row(application, 2), row(product)],
    workspaceRows: [{ ...row(fulfillment), destination: nativeFormDestination(fulfillment.id) }],
  };
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import { FormCatalogList } from './components/admin/form-catalog-list';
      createRoot(document.getElementById('root')).render(<main className="p-4"><FormCatalogList {...${JSON.stringify(props)}} /></main>);
    ` },
    bundle: true, write: false, platform: 'browser', format: 'iife',
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{ name: 'fixture-links', setup: stubFixtureLink }],
  });
  const css = (await postcss([tailwind()]).process((await readFile('app/globals.css', 'utf8'))
    .replace("@import 'tailwindcss';", "@import 'tailwindcss' source(none);\n@source '../components/admin';\n@source '../components/ui';"),
    { from: 'app/globals.css' })).css;
  const runtime = await import(process.env.PLAYWRIGHT_MODULE || 'playwright') as typeof import('playwright');
  const browser = await runtime.chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('https://form-catalog.test/**', async route => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/fixture.css') return route.fulfill({ contentType: 'text/css', body: css });
      return route.fulfill({ contentType: 'text/html', body:
        '<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div>' });
    });
    await page.goto('https://form-catalog.test/');
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const editApplication = page.getByRole('link', { name: 'Edit Apply to sell' });
    const workspace = page.locator('[data-catalog-form="staff.order-fulfillment"]');
    const search = page.getByRole('searchbox', { name: 'Search forms' });
    await editApplication.waitFor();
    assert.equal(await editApplication.getAttribute('href'), '/admin/forms/seller.application');
    assert.equal(await page.getByRole('link', { name: 'Preview Apply to sell' }).getAttribute('href'), '/admin/forms/seller.application#form-preview');
    assert.equal(await workspace.isVisible(), false);
    assert.equal(await page.getByLabel('Who fills it in').isVisible(), false);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

    await page.getByLabel('Status', { exact: true }).selectOption('draft');
    assert.equal(await page.getByRole('link', { name: /^Edit / }).count(), 1);
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await page.getByText('More filters', { exact: true }).click();
    await page.getByLabel('Category', { exact: true }).selectOption('Products & inventory');
    assert.equal(await editApplication.isVisible(), false);
    await page.getByRole('button', { name: 'Clear filters' }).click();

    await search.fill(formCatalogPresentation(fulfillment).label);
    await workspace.waitFor();
    assert.equal(await workspace.getByRole('link', { name: /^Edit / }).count(), 0);
    assert.equal(await workspace.getByRole('link', { name: 'Question history' }).getAttribute('href'), '/admin/forms/staff.order-fulfillment');
    await page.getByRole('button', { name: 'Clear filters' }).click();
    assert.equal(await search.inputValue(), '');
    await editApplication.waitFor();
    await page.setViewportSize({ width: 1440, height: 900 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
