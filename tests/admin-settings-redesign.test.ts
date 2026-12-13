import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { filterFormCatalog, type FormCatalogRow } from '../lib/forms/catalog-presentation';
import { adminNavigation } from '../lib/admin/navigation';
import { taskTime } from '../lib/admin/task-time';
import { nepalDateTimeInput, parseNepalDateTime } from '../lib/commission/rates';
import { readMaintenanceWindow, readStaffIdleControl } from '../lib/operations/runtime-controls';
import { completeVersionFixture } from './helpers/complete-version-fixture';
import { stubFixtureLink } from './helpers/browser-fixture-link';
import { findSupportAnswers } from '../lib/support/assistant';

declare global {
  var settingsFixtureDb: D1Database | undefined;
  var settingsFixtureElement: typeof createElement;
}

globalThis.settingsFixtureElement = createElement;
registerHooks({ resolve(specifier, context, next) {
  if (specifier === 'cloudflare:workers') return {
    url: 'data:text/javascript,export const env={get DB(){return globalThis.settingsFixtureDb},HASTABAZAAR_RUNTIME_ENV:"test"}',
    shortCircuit: true,
  };
  if (specifier === '@/lib/auth/staff') return {
    url: 'data:text/javascript,' + encodeURIComponent(`
      export class StaffAuthorizationError extends Error {}
      export function requireStaffPage(){return {id:'reviewer',role:'super_admin'}}
      export function requireStaffApi(_,intent){
        if(intent.intendedActorId!=='reviewer') throw new Error('Wrong account');
        return requireStaffPage();
      }`),
    shortCircuit: true,
  };
  if (specifier === 'next/link') return {
    url: 'data:text/javascript,export default function Link({children,prefetch,...props}){return globalThis.settingsFixtureElement("a",props,children)}',
    shortCircuit: true,
  };
  if (specifier === 'next/navigation') return {
    url: 'data:text/javascript,export function useRouter(){return{}};export function redirect(){throw new Error("Redirect")};',
    shortCircuit: true,
  };
  return next(specifier, context);
}});

void test('Help keeps answering locally when AI is off, at its limit or unavailable', async () => {
  const bundle = await build({
    stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import { SupportAssistant } from './components/support/support-assistant';
      createRoot(document.querySelector('main')).render(<SupportAssistant/>);
    ` },
    bundle: true, write: false, platform: 'browser', outdir: 'fixture',
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{ name: 'help-fixture', setup(builder) {
      stubFixtureLink(builder);
      builder.onResolve({filter: /^next\/navigation$/}, () => ({path:'navigation',namespace:'help'}));
      builder.onLoad({filter: /.*/, namespace:'help'}, () => ({ contents:'export function usePathname(){return "/shop"}' }));
    } }],
  });
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined });
  try {
    const page = await browser.newPage({viewport:{width:390,height:844}});
    const origin = 'http://localhost:3018';
    const question = 'What is the delivery charge?';
    const guide = findSupportAnswers(question)[0];
    let status: string = 'off';
    let posted = 0;
    await page.route('**/*', async route => {
      const request = route.request();
      if (request.url() === origin+'/shop') return route.fulfill({contentType:'text/html',body:'<main></main>'});
      if (request.url() !== origin+'/api/support/ai-replies') return route.abort();
      if (request.method() === 'GET') return route.fulfill({json:{available:status !== 'off'}});
      posted++;
      assert.deepEqual(request.postDataJSON(),{question});
      if (status === 'unavailable') return route.fulfill({status:503,json:{status:'fallback'}});
      return route.fulfill({json:status==='answered' ? {status,answer:'Isolated reply'} : {status}});
    });
    await page.goto(origin+'/shop');
    await page.addStyleTag({content:bundle.outputFiles.find(file=>file.path.endsWith('.css'))!.text});
    await page.addScriptTag({content:bundle.outputFiles.find(file=>file.path.endsWith('.js'))!.text});
    const open = page.getByRole('button',{name:'Open help'});
    const input = page.getByLabel('Ask a basic question');
    const regular = page.getByRole('button',{name:'Find an answer'});
    for (status of ['off','answered','limited','setup_needed','unavailable']) {
      await open.click();
      if (status !== 'off') await page.getByRole('button',{name:'Ask AI'}).waitFor();
      assert.equal(await page.getByText('Isolated reply').count(),0);
      const previous = posted;
      await input.fill(question);
      await input.press('Enter');
      if (status === 'answered') {
        await page.getByText('Isolated reply').waitFor();
      } else {
        await regular.waitFor();
        await page.getByRole('heading',{name:guide.title,exact:true}).waitFor();
        await input.fill(question);
        await regular.click();
      }
      assert.equal(posted, previous+(status==='off'?0:1));
      await page.keyboard.press('Escape');
      await open.waitFor();
      assert.equal(await open.evaluate(button=>button===document.activeElement),true);
    }
  } finally { await browser.close(); }
});

void test('form questions can be found by wording, with or without pending changes', () => {
  const seller: FormCatalogRow = {
    form: { id: 'seller.application', audience: 'seller', adapterId: 'seller' },
    presentation: { label: 'Apply to sell', category: 'Applications & business profiles' },
    publishedVersion: 2, draftVersion: 3, questionLabels: ['Which fabrics do you weave?'],
  };
  const published = { ...seller, draftVersion: 1 };
  assert.deepEqual(filterFormCatalog([seller, published], { query: 'Weave FABRICS', status: 'draft' }), [seller]);
  assert.deepEqual(filterFormCatalog([seller, published], { status: 'without-draft' }), [published]);
  assert.deepEqual(filterFormCatalog([seller], { query: 'packing date' }), []);
});

void test('settings find real destinations and save, cancel and end a Nepal-time pause through the guarded handler', { timeout: 240_000 }, async () => {
  const fixture = await completeVersionFixture(Date.now());
  globalThis.settingsFixtureDb = fixture.db;
  try {
    const { POST } = await import('../app/api/admin/runtime-controls/route');
    const { default: teamPage } = await import('../app/admin/team/page');
    const overview = renderToStaticMarkup(await teamPage());
    assert.match(overview, /Search settings/);
    assert.match(overview, /href="\/admin\/team\?tab=people"/);
    assert.doesNotMatch(renderToStaticMarkup(await teamPage({searchParams: Promise.resolve({tab: 'people'})})), /Search settings/);
    const finder = {
      access: adminNavigation('super_admin').map(item => item.href).filter(href => href !== '/admin/business-emails'),
      status: { maintenance: 'Open', ai: 'Off', email: 'Unavailable' },
    };
    const initial = { initialWindow: await readMaintenanceWindow(fixture.db), initialIdle: await readStaffIdleControl(fixture.db, 'reviewer') };
    const bundle = await build({
      stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import { SettingsFinder } from './components/admin/settings-finder';
        import { RuntimeControls } from './components/admin/runtime-controls';
        createRoot(document.querySelector('main')).render(<>
          <SettingsFinder {...${JSON.stringify(finder)}} />
          <RuntimeControls actorId="reviewer" initialNow={Date.now()} {...${JSON.stringify(initial)}} />
        </>);
      ` },
      bundle: true, platform: 'browser', write: false, format: 'iife',
      define: { 'process.env.NODE_ENV': '"production"' }, plugins: [{ name: 'fixture-links', setup: stubFixtureLink }],
    });
    const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined });
    try {
      const page = await browser.newPage({ timezoneId: 'America/Los_Angeles', viewport: { width: 390, height: 844 } });
      const origin = 'http://localhost:3018';
      await page.route('**/*', async route => {
        const request = route.request();
        if (request.url() === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<main></main>' });
        if (request.url() !== origin + '/api/admin/runtime-controls') return route.abort();
        const response = await POST(new Request(request.url(), {
          method: request.method(), headers: request.headers(), body: request.postData(),
        }));
        return route.fulfill({ status: response.status, contentType: 'application/json', body: await response.text() });
      });
      await page.goto(origin + '/');
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
      const search = page.getByRole('searchbox');
      await search.fill('email');
      await page.getByText(/No settings match/).waitFor();
      await search.fill('AI help');
      assert.equal(await page.getByRole('link', { name: /AI replies/ }).getAttribute('href'), '/admin/business-settings?setting=support_ai_replies_enabled');
      await search.fill('logout');
      assert.equal(await page.getByRole('link', { name: /My automatic logout/ }).getAttribute('href'), '/admin/runtime-controls#logout');
      await page.getByRole('combobox').selectOption('later');
      const schedule = page.getByRole('button', { name: 'Schedule maintenance' });
      await page.getByLabel('Start date and time in Nepal').fill(nepalDateTimeInput(Date.now() + 100 * 86400_000));
      assert.equal(await schedule.isDisabled(), true);
      const when = nepalDateTimeInput(Date.now() + 86400_000).slice(0, 10) + 'T23:45';
      const startsAt = parseNepalDateTime(when);
      const endsAt = startsAt + 30 * 60_000;
      await page.getByLabel('Start date and time in Nepal').fill(when);
      await page.getByLabel('Duration in minutes').fill('30');
      await page.getByText('Reopens ' + taskTime(endsAt), { exact: true }).waitFor();
      await schedule.click();
      const cancel = page.getByRole('button', { name: 'Cancel scheduled maintenance' });
      await cancel.waitFor();
      assert.deepEqual((await readMaintenanceWindow(fixture.db)).value, { startsAt, endsAt });
      assert.ok(renderToStaticMarkup(await teamPage()).includes('Starts ' + taskTime(startsAt)));
      await cancel.click();
      await schedule.waitFor();
      assert.equal((await readMaintenanceWindow(fixture.db)).value, null);
      await page.getByRole('combobox').selectOption('now');
      await page.getByRole('button', { name: 'Start maintenance' }).click();
      await page.getByRole('button', { name: 'End maintenance now' }).click();
      await page.getByRole('button', { name: 'Start maintenance' }).waitFor();
      assert.equal((await readMaintenanceWindow(fixture.db)).value, null);
      const idle = page.getByLabel('Minutes without activity');
      const saveIdle = page.getByRole('button', { name: 'Save logout time' });
      await idle.fill('121');
      assert.equal(await saveIdle.isDisabled(), true);
      await idle.fill('45');
      await saveIdle.click();
      await page.getByText('Your inactivity limit was saved.').waitFor();
      assert.equal((await readStaffIdleControl(fixture.db, 'reviewer')).value, 45);
      assert.equal(fixture.sqlite.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE subject_type='runtime_control'").get()?.count, 5);
    } finally { await browser.close(); }
  } finally { globalThis.settingsFixtureDb = undefined; fixture.dispose(); }
});
