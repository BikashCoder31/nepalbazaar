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
        const reply = page.getByRole('link', {name:/Read and reply/});
        await reply.waitFor();
        assert.ok((await reply.boundingBox())!.y < 844);
        assert.equal(await page.getByRole('link', {name:/Needs staff help 2/}).count(), 1);
        assert.equal(await page.getByRole('link', {name:/Complaints 1/}).count(), 0);
        await page.getByText('More filters and sorting', {exact:true}).click();
        assert.equal(await page.getByRole('link', {name:/Closed 0/}).count(), 1);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
        await page.getByRole('link', {name:/Complaints 1/}).click();
        await page.getByText('More filters and sorting', {exact:true}).click();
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
        await page.getByText('See other cases').waitFor();
        assert.equal(await page.getByRole('link', {name:/Current case/}).count(), 0);
        await page.getByText('See other cases').click();
        await page.getByRole('link', {name:/Current case/}).waitFor();
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
        await page.close();
      }
    } finally { await browser.close(); }
  } finally { await f.dispose(); }
});

void test('staff save a customer request and follow up without sharing private notes or repeating a saved change', async () => {
  await import('./helpers/care-runtime');
  const {staffMutationGuard} = await import('../lib/db/repositories/staff-mutation-guard');
  const {aftercareFollowup} = await import('../lib/returns/followup');
  const f = await nativeCareFixture({review:false});
  try {
    globalThis.careBrowserDb = f.database;
    globalThis.careBrowserActor = 'owner';
    globalThis.careBrowserAuthority = async (permission='account.self.manage') => {
      const proof = await staffMutationGuard(f.database, 'owner', permission as never, Error);
      return {id:'owner',role:proof.role};
    };
    const forms = await import('../app/api/forms/[formId]/route');
    const intake = await import('../app/api/admin/cases/intake/route');
    const followup = await import('../app/api/admin/cases/followup/route');
    for (const formId of ['commerce.return-request','commerce.complaint']) {
      f.sqlite.prepare(`INSERT INTO form_config_versions(id,form_id,version,revision,status,config_json,reason,created_by,created_at,updated_by,updated_at,published_by,published_at,last_request_id)
          VALUES(?,?,1,1,'published',?,'Isolated form','owner',1,'owner',1,'owner',1,?)`)
        .run('care-'+formId,formId,JSON.stringify({formId,fields:[]}),'care-'+formId);
    }
    const css = (await postcss([tailwind()]).process((await readFile('app/globals.css','utf8')).replace("@import 'tailwindcss';", [
      "@import 'tailwindcss' source(none);",
      "@source '../components/admin/case-form-help.tsx';",
      "@source '../components/admin/aftercare-followup-actions.tsx';",
      "@source '../components/admin/supported-case-intake.tsx';",
      "@source '../components/forms';",
    ].join('\n')), {from:resolve('app/support-form-fixture.css')})).css;
    const bundle = await build({
      stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
        import {createRoot} from 'react-dom/client';
        import {SupportedCaseIntake} from './components/admin/supported-case-intake';
        import {AftercareFollowupActions} from './components/admin/aftercare-followup-actions';
        createRoot(document.getElementById('root')).render(<>
          <SupportedCaseIntake actorId="owner" orderNumber={window.orderNumber}
            items={[{id:'example',name:'Fictional parcel',quantity:1,status:'packed'}]}/>
          <AftercareFollowupActions actorId="owner" sourceType="complaint" source={window.source}/>
        </>);
      `},
      platform:'browser', format:'iife', bundle:true, write:false, jsx:'automatic',
      define:{'process.env.NODE_ENV':'"production"'},
      plugins:[{name:'fixture-nav',setup(builder) {
        builder.onResolve({filter:/^next\/navigation$/},()=>({path:'nav',namespace:'fixture-nav'}));
        builder.onLoad({filter:/.*/,namespace:'fixture-nav'},()=>({
          contents:'export function useRouter(){return {refresh(){},push(url){document.body.dataset.destination=url}}}',
        }));
      }}],
    });
    const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME_PATH});
    const nepal = (hours:number) => new Date(Date.now()+hours*3600000+20700000).toISOString().slice(0,16);
    try {
      for (const width of [390,1280]) {
        const page = await browser.newPage({viewport:{width,height:844}});
        page.setDefaultTimeout(8000);
        const errors:string[] = [];
        page.on('pageerror', e=>errors.push(e.message));
        const origin = 'https://care-scope.test';
        let intakePosts = 0, updates = 0;
        await page.route('**/*', async route=>{
          const request = route.request(), url = new URL(request.url());
          if (url.origin !== origin) return route.abort();
          if (url.pathname==='/admin/cases/intake') {
            const source = await aftercareFollowup(f.database,'complaint',f.complaintId);
            return route.fulfill({contentType:'text/html',body:`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
              <title>Customer support</title><style>${css}</style><main id="root" style="padding:16px;max-width:760px;margin:auto"></main>
              <script>window.source=${JSON.stringify(source)};window.orderNumber=${JSON.stringify(f.access.orderNumber)}</script><script src="/script.js"></script>`});
          }
          if (url.pathname==='/script.js') return route.fulfill({contentType:'text/javascript',body:bundle.outputFiles[0].text});
          const body = request.postData();
          const actual = new Request(url,{method:request.method(),headers:{...request.headers(),origin},...(body?{body}:{})});
          let result:Response;
          if (url.pathname.startsWith('/api/forms/')) {
            result = await forms.GET(actual,{params:Promise.resolve({formId:decodeURIComponent(url.pathname.slice('/api/forms/'.length))})});
          } else if (url.pathname==='/api/admin/cases/intake' && body) {
            intakePosts++;
            result = await intake.POST(actual);
          } else if (url.pathname==='/api/admin/cases/followup') {
            if (body) updates++;
            result = await followup[body?'POST':'GET'](actual);
            if (width===390 && body && result.ok) return route.fulfill({status:503,json:{error:'Check if this was saved.'}});
          } else return route.abort();
          return route.fulfill({status:result.status,contentType:'application/json',body:await result.text()});
        });
        await page.goto(origin+'/admin/cases/intake');
        assert.equal(await page.title(),'Customer support');
        const type = page.getByLabel('What does the customer need?');
        await type.selectOption('return_request');
        await page.getByText(/No items are marked as delivered/).waitFor();
        assert.equal(await page.getByRole('button',{name:'Save return request'}).count(),0);
        await type.selectOption('complaint');
        await page.getByLabel('How did they contact us?').selectOption('email');
        await page.getByLabel('First contact (Nepal time)').fill(nepal(1));
        await page.getByLabel('Where can staff find the first message?').fill('Fictional email from yesterday');
        await page.getByLabel('What is the complaint about?').selectOption('delivery');
        await page.getByLabel('Short title').fill('Where is the parcel?');
        await page.getByLabel('What did the customer say?').fill('The fictional customer asked when the parcel would arrive.');
        const save = page.getByRole('button',{name:'Save complaint'});
        assert.ok(await save.evaluate(button => button.getBoundingClientRect().height >= 44));
        await save.click();
        await page.locator('input[name=receivedAt]:focus[aria-invalid=true]').waitFor();
        assert.equal(intakePosts,0);
        await page.getByLabel('First contact (Nepal time)').fill(nepal(-1));
        await save.click();
        await page.locator('body[data-destination^="/admin/cases/complaints/"]').waitFor();
        assert.equal(intakePosts,1);
        const update = page.getByRole('form',{name:'Plan the next update'});
        await update.getByLabel('Who needs to act next?').selectOption('carrier');
        await update.getByLabel('Next update (Nepal time)').fill(nepal(25));
        await update.getByLabel('What will you do next?').fill('Check the parcel status with the courier.');
        await update.getByLabel('Customer message').fill('We will ask the courier and update you today.');
        await update.getByLabel('Private staff note').fill('Private fixture for support staff only.');
        await update.getByRole('checkbox',{name:/handle this case/}).check();
        const submit = update.getByRole('button',{name:'Save update'});
        await submit.click();
        await page.locator('input[name=nextUpdateAt]:focus[aria-invalid=true]').waitFor();
        assert.equal(updates,0);
        await update.getByLabel('Next update (Nepal time)').fill(nepal(1));
        await submit.click();
        if (width===390) {
          await page.getByRole('button',{name:'Check if saved'}).click();
          await page.getByText('Your change was saved. The case is up to date.').waitFor();
        } else await update.locator('..').getByText('Saved. The case is up to date.').waitFor();
        assert.equal(await update.getByLabel('Customer message').inputValue(),'');
        assert.equal(await update.getByLabel('Private staff note').inputValue(),'');
        const rows=f.sqlite.prepare("SELECT public_message_en,internal_note FROM complaint_events WHERE complaint_id=? AND action='owned_followup'").all(f.complaintId);
        assert.equal(rows.length, width===390 ? 1 : 2);
        assert.equal(rows.at(-1)!.public_message_en,'We will ask the courier and update you today.');
        assert.equal(rows.at(-1)!.internal_note,'Private fixture for support staff only.');
        assert.equal(updates,1);
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
        assert.deepEqual(errors,[]);
        await page.close();
      }
    } finally { await browser.close(); }
  } finally { await f.dispose(); }
});
