import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import tailwind from '@tailwindcss/postcss';
import { build } from 'esbuild';
import postcss from 'postcss';
import type { AutomaticPickupView } from '../lib/delivery/pickup-policy';
import { ACTOR_INTENT_HEADER } from '../lib/http/actor-intent';

void test('Super Admin confirms automatic pickup, can stop it while paused and can check a lost save', async t => {
  const { chromium } = (await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright')) as typeof import('playwright');
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH });
  t.after(() => browser.close());
  const { css } = await postcss([tailwind()]).process(
    (await readFile('app/globals.css', 'utf8')).replace(
      "@import 'tailwindcss';",
      "@import 'tailwindcss' source(none); @source '../components/admin/automatic-pickup.tsx';",
    ), { from: 'app/globals.css' },
  );
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(), loader: 'tsx',
      contents: `
        import {createRoot} from 'react-dom/client';
        import {AutomaticPickup} from './components/admin/automatic-pickup';
        createRoot(document.getElementById('app')).render(
          <AutomaticPickup actorId="admin" partnerId="ncm" initial={window.initial} />
        );
      `,
    },
    bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  const origin = 'https://pickup.example.test';
  const path = origin + '/admin/orders/delivery-partners';
  for (const width of [360, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 700 } });
    page.setDefaultTimeout(5_000);
    let saved: AutomaticPickupView = { enabled: false, revision: null, blockedReason: null };
    let mode: 'success' | 'stale' | 'lost' = 'success';
    const posts: { actor: string | undefined; body: Record<string, unknown> }[] = [];
    await page.route('**/*', async route => {
      const request = route.request();
      if (request.url() === path && request.method() === 'GET') {
        return route.fulfill({ contentType: 'text/html', body: `<!doctype html>
          <meta name="viewport" content="width=device-width,initial-scale=1">
          <style>${css}</style><main id="app" class="p-4"></main>
          <script>window.initial=${JSON.stringify(saved)};</script><script>${bundle.outputFiles[0].text}</script>` });
      }
      if (request.url() !== origin + '/api/admin/delivery-partners/ncm' || request.method() !== 'POST') {
        return route.abort();
      }
      const body = request.postDataJSON();
      posts.push({ actor: request.headers()[ACTOR_INTENT_HEADER.toLowerCase()], body });
      if (mode === 'stale') return route.fulfill({ status: 409, json: { error: 'Someone changed pickup. Reload settings.' } });
      saved = { enabled: body.enabled, revision: 'save-' + posts.length, blockedReason: null };
      if (mode === 'lost') return route.abort();
      return route.fulfill({ json: { ok: true, pickup: saved } });
    });

    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const on = 'Turn on automatic pickup';
    const off = 'Turn off automatic pickup';
    const dialog = page.getByRole('dialog');
    const checkStatus = async (text: string) => {
      await page.getByRole('status').filter({ hasText: text }).waitFor();
      assert.equal(await page.getByRole('status').textContent(), text);
    };
    const confirm = async (name: string) => {
      await button(name).click();
      await page.getByRole('dialog', { name: name + '?' }).waitFor();
      assert.match(await dialog.innerText(), /won’t cancel requests already sent to NCM/);
      assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth), true);
      await dialog.getByRole('button', { name }).click();
    };
    await page.goto(path);
    await checkStatus('Off');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await button(on).click();
    assert.match(await dialog.innerText(), /NCM may charge/);
    await button('Cancel').click();
    await button(on).click();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(posts.length, 0);

    await confirm(on);
    await checkStatus('On');
    await confirm(off);
    await checkStatus('Off');
    assert.equal(posts.length, 2);
    assert.notEqual(posts[0].body.requestId, posts[1].body.requestId);
    for (const [index, { actor, body }] of posts.entries()) {
      assert.equal(actor, 'admin');
      assert.match(String(body.requestId), /^[0-9a-f-]{36}$/);
      assert.deepEqual(body, { action: 'automatic-pickup', partnerId: 'ncm', enabled: index === 0,
        requestId: body.requestId, expectedRevision: index === 0 ? null : 'save-1' });
    }

    const reason = 'Super Admin needs to test the NCM connection.';
    saved.blockedReason = reason;
    await page.reload();
    await page.getByText(reason).waitFor();
    assert.equal(await button(on).isDisabled(), true);
    saved.enabled = true;
    await page.reload();
    await checkStatus('Paused');
    await page.getByText(reason).waitFor();
    await confirm(off);
    await checkStatus('Off');
    assert.equal(posts.length, 3);

    for (const failure of ['stale', 'lost'] as const) {
      mode = failure;
      const previous: number = posts.length;
      await confirm(on);
      await checkStatus('Check status');
      assert.match(await page.getByRole('alert').innerText(), failure === 'stale' ? /Someone changed/ : /could not confirm/);
      assert.equal(await button(on).count(), 0);
      await button('Reload settings').click();
      await checkStatus(failure === 'lost' ? 'On' : 'Off');
      assert.equal(posts.length, previous + 1);
    }
    await page.close();
  }
});
