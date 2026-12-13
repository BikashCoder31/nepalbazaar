import assert from 'node:assert/strict';
import test from 'node:test';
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
    await page.locator('input[name=to]').fill('2026-12-12');
    await page.getByLabel('Date calendar').selectOption('bs');
    await apply.click();
    await page.waitForURL('**/admin/feedback?calendar=bs&source=public.contact&from=2026-12-12&to=2026-12-12');
  } finally { await browser.close(); }
});
