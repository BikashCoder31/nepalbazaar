import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import tailwind from '@tailwindcss/postcss';
import { build } from 'esbuild';
import jsQR from 'jsqr';
import { PNG } from 'pngjs';
import postcss from 'postcss';

void test('Add a seller shares only the public start page and never sends staff or shop details', async () => {
  const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright') as typeof import('playwright');
  const script = await build({
    stdin: {
      loader: 'tsx', resolveDir: process.cwd(),
      contents: `import React from 'react';
        import {createRoot} from 'react-dom/client';
        import {AddSeller} from './components/admin/add-seller';
        createRoot(document.querySelector('main')).render(<AddSeller/>);`,
    },
    bundle: true, write: false, platform: 'browser', define: { 'process.env.NODE_ENV': '"production"' },
  });
  const styles = (await readFile('app/globals.css', 'utf8')).replace(
    "@import 'tailwindcss';",
    "@import 'tailwindcss' source(none); @source '../components/admin/add-seller.tsx'; @source '../components/ui/dialog.tsx';",
  );
  const css = (await postcss([tailwind()]).process(styles, { from: resolve('app/globals.css') })).css;
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const url = 'https://market.example.test/admin/sellers?workspace=details&seller=private-shop';
  try {
    const page = await browser.newPage();
    const requests: string[] = [];
    await page.route('**/*', route => {
      if (route.request().url() === url) {
        return route.fulfill({ contentType: 'text/html', body: '<!doctype html><style>' + css + '</style><main></main>' });
      }
      if (route.request().resourceType() === 'fetch' || route.request().method() !== 'GET') requests.push(route.request().url());
      return route.abort();
    });
    await page.goto(url);
    await page.addScriptTag({ content: script.outputFiles[0].text });
    for (const width of [390, 820, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      const start = page.getByRole('button', { name: 'Add a seller' });
      await start.focus();
      await page.keyboard.press('Enter');
      const modal = page.getByRole('dialog', { name: 'Add a seller' });
      const code = modal.getByRole('figure', { name: 'Scan to start a seller application' });
      const qr = PNG.sync.read(await code.locator('canvas').screenshot());
      const address = 'https://market.example.test/sell';
      assert.equal(jsQR(new Uint8ClampedArray(qr.data), qr.width, qr.height)?.data, address);
      assert.equal(await modal.locator('input,textarea').count(), 0);
      assert.ok(await modal.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      await page.evaluate(() => {
        delete document.body.dataset.copied;
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
          async writeText(value: string) { document.body.dataset.copied = value; },
        } });
      });
      await modal.getByRole('button', { name: 'Copy link' }).click();
      assert.equal(await page.locator('body').getAttribute('data-copied'), address);
      await page.evaluate(() => {
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
      });
      await modal.getByRole('button', { name: 'Copy link' }).click();
      await modal.getByText('Select the link above and copy it.').waitFor();
      await modal.getByText(address, { exact: true }).waitFor();
      await page.keyboard.press('Escape');
      await modal.waitFor({ state: 'hidden' });
      assert.ok(await start.evaluate(el => document.activeElement === el));
    }
    assert.deepEqual(requests, []);
  } finally {
    await browser.close();
  }
});
