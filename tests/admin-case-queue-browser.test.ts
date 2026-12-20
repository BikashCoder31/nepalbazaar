import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import tailwind from '@tailwindcss/postcss';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import postcss from 'postcss';
import { readCareQueue } from '../lib/admin/care-queue';
import { stubFixtureLink } from './helpers/browser-fixture-link';
import { nativeCareFixture } from './helpers/native-care-fixture';

void test('support can see the next step, filter cases and open the right record on phone and desktop', async () => {
  const f = await nativeCareFixture({ review: false });
  try {
    const open = await readCareQueue(f.database, 'open');
    const byType = await readCareQueue(f.database, 'complaints');
    const oldest = await readCareQueue(f.database, 'complaints', true);
    const globals = (await readFile('app/globals.css','utf8')).replace("@import 'tailwindcss';", [
      "@import 'tailwindcss' source(none);",
      "@source '../components/admin/return-case-queue.tsx';",
      "@source '../components/admin/activity-controls.tsx';",
    ].join('\n'));
    const style = await postcss([tailwind()]).process(globals, { from: resolve('app/globals.css') });
    const bundle = await build({
      stdin: {
        resolveDir: process.cwd(), loader: 'tsx',
        contents: `import {createRoot} from 'react-dom/client';
          import {ReturnCaseQueue,caseQueueFilter} from './components/admin/return-case-queue';
          const query=new URLSearchParams(location.search);
          const filter=caseQueueFilter(query.get('view'));
          const queue=query.has('sort') ? ${JSON.stringify(oldest)} : filter==='complaints' ? ${JSON.stringify(byType)} : ${JSON.stringify(open)};
          const selected=location.pathname.startsWith('/admin/cases/returns/') ? ${JSON.stringify(f.caseId)} : undefined;
          createRoot(document.getElementById('root')).render(
            <ReturnCaseQueue actorId="owner" queue={queue} filter={filter} selected={selected}/>);
        `,
      },
      platform: 'browser', format: 'iife', bundle: true, write: false, jsx: 'automatic',
      define: {'process.env.NODE_ENV': '"production"'},
      plugins: [{name:'support-navigation',setup(builder) {
        stubFixtureLink(builder);
        builder.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: 'nav', namespace: 'fixture-nav' }));
        builder.onLoad({ filter: /.*/, namespace: 'fixture-nav' }, () => ({
          contents: 'export function usePathname(){} export function useSearchParams(){}',
        }));
      }}],
    });
    const browser = await chromium.launch({headless: true, executablePath: process.env.CHROME_PATH});
    try {
      for (const width of [390, 1280]) {
        const page = await browser.newPage({ viewport:{ width, height:844 } });
        page.setDefaultTimeout(8000);
        const origin = 'https://case-queue.test';
        await page.route('**/*', route => {
          const url = new URL(route.request().url());
          if (url.origin !== origin) return route.abort();
          if (url.pathname === '/fixture.js') return route.fulfill({contentType:'text/javascript',body:bundle.outputFiles[0].text});
          if (url.pathname === '/fixture.css') return route.fulfill({contentType:'text/css',body:style.css});
          if (!route.request().isNavigationRequest()) return route.abort();
          return route.fulfill({contentType:'text/html',body:'<!doctype html><link rel="stylesheet" href="/fixture.css"><main id="root" style="padding:16px"></main><script src="/fixture.js"></script>'});
        });
        await page.goto(origin + '/admin/cases');
        const reply = page.getByRole('link', {name:/Review & reply/});
        await reply.waitFor();
        assert.ok((await reply.boundingBox())!.y < 844);
        assert.equal(await page.getByRole('link', {name:/Our turn 2/}).count(), 1);
        assert.equal(await page.getByRole('link', {name:/Complaints 1/}).count(), 0);
        await page.getByText('Filters & sort', {exact:true}).click();
        assert.equal(await page.getByRole('link', {name:/Closed 0/}).count(), 1);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
        await page.getByRole('link', {name:/Complaints 1/}).click();
        await page.getByText('Filters & sort', {exact:true}).click();
        await page.getByRole('combobox', {name:'Sort by'}).selectOption('oldest');
        await page.waitForURL(origin + '/admin/cases?view=complaints&sort=oldest');
        await reply.click();
        await page.waitForURL('**/admin/cases/complaints/**');
        const detail = new URL(page.url());
        assert.equal(detail.pathname, '/admin/cases/complaints/' + f.complaintId);
        assert.equal(detail.searchParams.get('returnTo'), '/admin/cases?view=complaints&sort=oldest');
        await page.goto(origin + '/admin/cases');
        await page.getByRole('link', {name:/Review return/}).click();
        await page.waitForURL('**/admin/cases/returns/**');
        assert.equal(new URL(page.url()).pathname, '/admin/cases/returns/' + f.caseId);
        await page.getByText('Browse cases').waitFor();
        assert.equal(await page.getByRole('link', {name:/Current case/}).count(), 0);
        await page.getByText('Browse cases').click();
        await page.getByRole('link', {name:/Current case/}).waitFor();
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
        await page.close();
      }
    } finally { await browser.close(); }
  } finally { await f.dispose(); }
});
