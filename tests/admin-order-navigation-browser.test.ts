import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';

void test('orders toolbar preserves the selected view, refreshes and downloads a safe CSV for the visible rows', async () => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(), loader: 'tsx',
      contents: `import {createRoot} from 'react-dom/client';
        import { OrderQueueNavigation, OrderQueueLink } from './app/admin/orders/order-queue-navigation';
        function App() {
          const rows = [['Order','Customer','Amount'], ['HB-1', '=SUM(1,2)', 157.25], ['HB-2', 'First "Last"', 642]];
          return <OrderQueueNavigation updatedAt={0} formId="staff.order-queue-filter" exportRows={rows}
            toolbar={<form method="get" data-form-id="staff.order-queue-filter">
              <input type="hidden" name="view" value="today" />
              <input type="search" name="q" aria-label="Search for an order" />
              <button type="submit">Search</button>
            </form>}>
            <OrderQueueLink href="/admin/orders?view=today&order=1#order-preview" selection>First order</OrderQueueLink>
          </OrderQueueNavigation>;
        }
        createRoot(document.getElementById('root')).render(<App/>);`,
    },
    bundle: true, write: false, format: 'iife', platform: 'browser', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{
      name: 'test-navigation',
      setup(builder) {
        builder.onResolve({filter: /^next\/(navigation|link)$/}, ({path}) => ({path, namespace: 'navigation'}));
        builder.onLoad({filter: /.*/, namespace: 'navigation'}, ({path}) => ({
          loader: 'jsx', resolveDir: process.cwd(),
          contents: path.endsWith('/link')
            ? 'export default function Link({prefetch,...props}){return <a {...props} />}'
            : `export function useRouter(){return {
                push(url, options){history.pushState(options,'',url)},
                refresh(){document.title='Orders refreshed'}
              }}`,
        }));
      },
    }],
  });
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME_PATH});
  try {
    const page = await browser.newPage({ viewport: { width:390, height:844 } });
    page.setDefaultTimeout(5000);
    await page.route('**/*', route => route.request().isNavigationRequest() ?
      route.fulfill({ contentType:'text/html', body:'<!doctype html><div id="root"></div>' }) : route.abort());
    await page.goto('http://localhost:3018/admin/orders');
    await page.addScriptTag({content: outputFiles[0].text});
    await page.getByRole('searchbox').fill('  A/B  ');
    await page.getByRole('searchbox').press('Enter');
    await page.waitForURL('**/admin/orders?view=today&q=A%2FB');
    await page.getByRole('link',{name:'First order'}).click();
    assert.equal(new URL(page.url()).hash,'#order-preview');
    assert.equal(await page.evaluate(() => history.state.scroll),true);
    await page.getByRole('button',{name:'Refresh orders'}).click();
    assert.equal(await page.title(),'Orders refreshed');
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button',{name:/Download this page|CSV/}).click(),
    ]);
    assert.equal(download.suggestedFilename(),'orders-current-page.csv');
    const stream=await download.createReadStream();
    let csv='';
    for await(const part of stream) csv+=part.toString();
    assert.equal(csv, '"Order","Customer","Amount"\r\n"HB-1","\'=SUM(1,2)","157.25"\r\n"HB-2","First ""Last""","642"');
  } finally { await browser.close(); }
});
