import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { stubFixtureLink } from './helpers/browser-fixture-link';

void test('support copies only the reply address and preserves the message source and date selection', async () => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(), loader:'tsx',
      contents:`import {createRoot} from 'react-dom/client';
        import {FeedbackFilters, ReplyAddress} from './app/admin/feedback/feedback-filters';
        createRoot(document.getElementById('root')).render(<>
          <FeedbackFilters filters={{from:'', to:'', source:''}}/>
          <ReplyAddress email="buyer@local.hastabazaar.test"/>
        </>);`,
    },
    platform:'browser', format:'iife', bundle:true, write:false, jsx:'automatic',
    define:{'process.env.NODE_ENV':'"production"'},
    plugins:[{name:'support-links', setup(builder){stubFixtureLink(builder);}}],
  });
  const browser = await chromium.launch({ headless:true, executablePath:process.env.CHROME_PATH });
  try {
    const page = await browser.newPage({viewport:{width:390,height:844}});
    page.setDefaultTimeout(9000);
    await page.route('**/*', route => route.request().isNavigationRequest()
      ? route.fulfill({contentType:'text/html',body:'<!doctype html><div id="root"></div>'})
      : route.abort());
    await page.goto('http://localhost:3018/admin/feedback');
    await page.evaluate(() => void Object.defineProperty(navigator, 'clipboard', {
      configurable: true, value: { async writeText(value: string) { document.title = value; } },
    }));
    await page.addScriptTag({content:outputFiles[0].text});
    const copy = page.getByRole('button',{name:'Copy email address'});
    await copy.click();
    assert.equal(await page.title(),'buyer@local.hastabazaar.test');
    await page.getByText('Address copied.', {exact:false}).waitFor();
    await page.evaluate(() => void Object.defineProperty(navigator, 'clipboard', {value: undefined}));
    await copy.click();
    await page.getByText('Select and copy the email address above.').waitFor();
    await page.getByText('Filter messages by source and date').click();
    await page.getByLabel('Source',{exact:true}).selectOption('public.contact');
    await page.locator('input[name=from]').fill('2026-12-12');
    await page.locator('input[name=to]').fill('2026-12-11');
    const apply = page.getByRole('button',{name:'Apply filters'});
    assert.ok(await apply.isDisabled());
    await page.getByRole('button', { name: 'Fix end date' }).click();
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'feedback-to');
    await page.locator('input[name=to]').fill('2026-12-12');
    await page.getByLabel('Date calendar').selectOption('bs');
    await apply.click();
    await page.waitForURL('**/admin/feedback?calendar=bs&source=public.contact&from=2026-12-12&to=2026-12-12');
  } finally { await browser.close(); }
});

void test('support decisions explain what changes and focus the right answer on small and large screens', async () => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(), loader: 'tsx',
      contents: `
        import {createRoot} from 'react-dom/client';
        import {CustomerCodConfirmation} from './app/admin/customers/customer-cod-confirmation';
        import {PrivacyActions} from './components/admin/privacy-actions';
        import {ReviewModerationActions} from './components/admin/review-moderation-actions';
        createRoot(document.getElementById('root')).render(<>
          <CustomerCodConfirmation actorId="staff" customerId="buyer" enabled={false}/>
          <ReviewModerationActions id="review" status="pending"/>
          <ReviewModerationActions id="review" status="pending" replyVersion={1}/>
          <PrivacyActions id="task" status="submitted" requestType="correction" assignedToCurrentStaff={false} canDecide />
          <PrivacyActions id="other" status="approved" requestType="deletion" assignedToCurrentStaff={false} canDecide={false} />
        </>);`,
    },
    platform: 'browser', format: 'iife', bundle: true, write: false, jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{ name: 'care-stubs', setup(builder) {
      stubFixtureLink(builder);
      builder.onResolve({filter: /^next\/navigation$/}, () => ({path: 'navigation', namespace: 'care'}));
      builder.onResolve({filter: /^@\/components\/forms\/form-config-client$/}, () => ({path: 'forms', namespace: 'care'}));
      builder.onLoad({filter: /.*/, namespace: 'care'}, ({path}) => ({
        loader: 'js',
        contents: path === 'navigation' ? 'export function useRouter(){return {refresh(){}}}' : `
          export function usePublishedFormConfig(formId) {
            return { canSubmit:true, config:{formId, version:1, fields:[
              {id:"details",key:"details",label:"Staff details",type:"short_text",order:0,status:"active",required:true}
            ]}};
          }`,
      }));
    } }],
  });
  const css = await postcss([tailwind()]).process((await readFile('app/globals.css','utf8'))
    .replace("@import 'tailwindcss';", `@import 'tailwindcss' source(none);
      @source './admin/customers';
      @source '../components/admin/privacy-actions.tsx';
      @source '../components/admin/review-moderation-actions.tsx';
      @source '../components/admin/confirm-operation.tsx';
      @source '../components/forms';
      @source '../components/ui';`), {from: resolve('app/globals.css')});
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH });
  try {
    for (const width of [360, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 800 } });
      page.setDefaultTimeout(7000);
      const posts: string[] = [];
      await page.route('**/*', route => {
        if (route.request().isNavigationRequest()) return route.fulfill({
          contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width"><main id="root"></main>',
        });
        if (route.request().method() !== 'POST') return route.abort();
        posts.push(new URL(route.request().url()).pathname);
        return route.fulfill({status: 400, json: {fieldId:'details', error:'Check the missing detail.'}});
      });
      await page.goto('https://care.test/');
      await page.addStyleTag({content: css.css});
      await page.addScriptTag({content: outputFiles[0].text});
      await page.getByRole('button', {name:'Require a call'}).click();
      const dialog = page.getByRole('dialog');
      assert.match(await dialog.innerText(), /Existing orders stay the same/);
      assert.ok(await dialog.getByRole('button', {name:'Save setting'}).isDisabled());
      await dialog.getByRole('button', {name:/at least 8 characters/}).click();
      assert.ok(await dialog.getByLabel('Reason for this change').evaluate(input => input === document.activeElement));
      await dialog.getByLabel('Reason for this change').fill('Check the delivery address.');
      assert.ok(await dialog.getByRole('button', {name:'Save setting'}).isEnabled());
      await dialog.getByRole('button', {name:'Go back'}).click();

      const reply = page.locator('form[data-form-id="staff.review-moderation"]').nth(1);
      const publish = reply.getByRole('button', {name:'Publish reply'});
      assert.ok(await publish.isDisabled());
      await reply.getByRole('button', {name:/at least 8 characters/}).click();
      assert.ok(await reply.getByLabel('Reason for your decision').evaluate(input => input === document.activeElement));
      await reply.getByLabel('Reason for your decision').fill('The reply explains the issue.');
      await publish.click();
      assert.equal(posts.length, 0);
      await reply.getByLabel('Staff details').fill('Example reply');
      await publish.click();
      await reply.locator('[aria-invalid=true]:focus').waitFor();
      assert.deepEqual(posts, ['/api/admin/reviews/review/reply']);

      const privacy = page.locator('form[data-form-id="staff.privacy-action"]').first();
      assert.equal(await page.getByRole('button', {name:'Delete profile answers'}).count(), 0);
      await page.getByText(/Only the Super Admin assigned/).waitFor();
      await privacy.getByLabel('Next action').selectOption('reject');
      await privacy.getByText(/The customer will see this note/).waitFor();
      await privacy.getByRole('button', {name:/at least 8 characters/}).click();
      assert.ok(await privacy.getByLabel('Note for this request').evaluate(input => input === document.activeElement));
      await privacy.getByLabel('Note for this request').fill('We need a clearer explanation.');
      await privacy.getByLabel('Staff details').fill('Private staff example');
      await privacy.getByRole('button', {name:'Save decision'}).click();
      const confirm = page.getByRole('alertdialog');
      assert.match(await confirm.innerText(), /We need a clearer explanation/);
      assert.doesNotMatch(await confirm.innerText(), /Private staff example/);
      assert.equal(posts.length, 1);
      await confirm.getByRole('button', {name:'Reject request'}).click();
      await privacy.locator('[aria-invalid=true]:focus').waitFor();
      assert.deepEqual(posts, ['/api/admin/reviews/review/reply','/api/admin/privacy/task']);
      assert.equal(await privacy.getByLabel('Note for this request').inputValue(), 'We need a clearer explanation.');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      await page.close();
    }
  } finally { await browser.close(); }
});
