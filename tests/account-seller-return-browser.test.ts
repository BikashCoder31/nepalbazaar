import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import tailwind from '@tailwindcss/postcss';
import { build } from 'esbuild';
import { chromium, type Locator } from 'playwright';
import postcss from 'postcss';
import { stubFixtureImage, stubFixtureLink } from './helpers/browser-fixture-link';

// Keep the real seller link decision, account layout, header, drawer and phone tabs.
// Only the signed-in identity and the data those components read are fictional.
const fixtures: Record<string, string> = {
  'cloudflare:workers': 'export const env = { DB: {} }',
  'next/navigation': 'export const usePathname = () => location.pathname; export const useRouter = () => ({})',
  '@/app/auth': `
    export const getAuthenticatedUser = async () => document.body.dataset.role === 'guest' ? null : {userId:'sample-subject'};
    export const signInPath = path => '/login?return_to=' + encodeURIComponent(path);
    export const signOutPath = () => '/logout';`,
  '@/lib/auth/customer': `export const requireCustomerPage = async () => ({
    authSubject:'sample-subject', userId:'sample-user', displayName:'Sam', email:'sam@example.invalid', isSuperAdmin:0
  })`,
  '@/lib/db/d1': 'export const requireDatabase = env => env.DB',
  '@/lib/db/repositories/seller-center-access': `
    export async function getSellerCenterAccess(db, subject) {
      if (subject !== 'sample-subject') throw new Error('Expected the signed-in subject');
      const role = document.body.dataset.role;
      if (role === 'customer') return null;
      return {authSubject:subject, userId:'sample-user', sellerId:'sample-shop', tradingName:'Sample Pottery', approvedSeller:role === 'approved',
        approvedManagedMaker:role === 'managed', status:role === 'managed' ? 'under_review' : role};
    }`,
  '@/lib/riders/repository': 'export const riderProfile = async () => null',
  '@/lib/catalog/shop-query': `
    export const loadQueryPresentationConfig = async () => ({config:null,unavailable:false});
    export const queryFieldPresentation = (key,config,field,defaults) => defaults;`,
  '@/components/layout/site-footer': 'export const SiteFooter = () => null',
  './account-overview-data': `export const readAccountOverview = async () => ({
    addresses:[], wishlist:[], questions:[], banks:[], cases:[], onTheWay:[],
    rewards:{state:{status:'inactive'},balancePoints:0,walletBalancePaisa:0}
  })`,
};

async function renderBundle() {
  const result = await build({
    stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: `
      import { Children, cloneElement } from 'react';
      import { createRoot } from 'react-dom/client';
      import AccountLayout from './app/account/layout';
      import AccountPage from './app/account/page';
      import { SiteHeader } from './components/layout/site-header';
      async function screen() {
        if (location.pathname === '/shop') return SiteHeader({});
        const layout = await AccountLayout({children: await AccountPage()});
        const children = await Promise.all(Children.toArray(layout.props.children).map(child =>
          child.type === SiteHeader ? SiteHeader(child.props) : child));
        return cloneElement(layout, {}, children);
      }
      screen().then(view => createRoot(document.getElementById('root')).render(view));` },
    bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic',
    loader: { '.module.css': 'local-css' }, outfile: 'account.js',
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{ name: 'account-return-fixtures', setup(builder) {
      stubFixtureLink(builder);
      stubFixtureImage(builder);
      builder.onResolve({ filter: /^(cloudflare:|next\/|@\/|\.\/account-overview-data$)/ }, ({ path }) =>
        Object.hasOwn(fixtures, path) ? { path, namespace: 'fixture' } : undefined);
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({ contents: fixtures[path] }));
    } }],
  });
  const styles = (await readFile('app/globals.css', 'utf8')).replace("@import 'tailwindcss';",
    "@import 'tailwindcss' source(none);\n@source '../components';\n@source './account';");
  const globals = await postcss([tailwind()]).process(styles, { from: 'app/globals.css' });
  return {
    script: result.outputFiles.find(file => file.path.endsWith('.js'))!.text,
    css: globals.css + result.outputFiles.find(file => file.path.endsWith('.css'))!.text,
  };
}

async function expectReachable(link: Locator, destination: string) {
  await link.waitFor();
  assert.equal(await link.getAttribute('href'), destination);
  assert.ok(await link.evaluate(node => {
    const box = node.getBoundingClientRect();
    return box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth &&
      node.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
  }), 'The seller shortcut must be visible and clickable without scrolling');
}

void test('sellers can return from their shopping account without losing ordinary account navigation', { timeout: 90000 }, async () => {
  const { script, css } = await renderBundle();
  const mark = await readFile('public/brand/hastabazaar-mark-96.png');
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const origin = 'https://account.test';
  try {
    const page = await browser.newPage({ offline: true, serviceWorkers: 'block' });
    page.setDefaultTimeout(6000);
    const errors: string[] = [];
    let role = 'approved';
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin || request.method() !== 'GET') {
        errors.push('Unexpected request ' + request.method() + ' ' + url.pathname);
        return route.abort();
      }
      switch (url.pathname) {
        case '/account':
        case '/shop':
          return route.fulfill({ contentType: 'text/html', body: `<!doctype html><meta charset="utf-8">
            <meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css">
            <body data-role="${role}"><div id="root"></div><script src="/account.js"></script></body>` });
        case '/account.js': return route.fulfill({ contentType: 'text/javascript', body: script });
        case '/style.css': return route.fulfill({ contentType: 'text/css', body: css });
        case '/brand/hastabazaar-mark-96.png': return route.fulfill({ contentType: 'image/png', body: mark });
        case '/api/cart': return route.fulfill({ json: { itemCount: 0 } });
        case '/api/account/rewards': return route.fulfill({ json: {} });
        case '/seller':
        case '/seller/registration': return route.fulfill({ contentType: 'text/html', body: '<main>Seller destination</main>' });
        default: return route.abort();
      }
    });

    const header = page.locator('#storefront-header');
    const account = page.locator('.account-sidebar');
    const dashboard = { name: /^Seller dashboard/ };
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      role = 'approved';
      await page.goto(origin + '/shop');
      await expectReachable(header.getByRole('link', dashboard), '/seller');
      const accountEntry = width < 768 ? page.getByRole('link', { name: 'You', exact: true }) :
        header.getByRole('link', { name: 'Account', exact: true });
      await accountEntry.click();
      await page.waitForURL(origin + '/account');
      await expectReachable(header.getByRole('link', dashboard), '/seller');
      const shortcut = account.getByRole('link', dashboard);
      await expectReachable(shortcut, '/seller');
      assert.equal(await page.getByRole('link', { name: /Sell with us/ }).count(), 0);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await shortcut.click();
      await page.waitForURL(origin + '/seller');
      await page.goto(origin + '/account');
      await page.getByRole('main').waitFor();
      await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }));
      await expectReachable(header.getByRole('link', dashboard), '/seller');
      if (width < 768) {
        await page.getByLabel('My account menu').click();
        assert.equal(await account.getByRole('link', { name: 'My orders' }).getAttribute('href'), '/account/orders');
        await page.getByRole('button', { name: 'Open navigation menu' }).click();
        const drawer = page.getByRole('dialog');
        const link = drawer.getByRole('link', dashboard);
        // Wait for the drawer to slide in without scrolling the link into view.
        await page.waitForFunction(() => {
          const box = document.querySelector('[role="dialog"]')?.getBoundingClientRect();
          return box && box.left >= 0 && box.right <= innerWidth;
        });
        assert.equal(await drawer.evaluate(node => node.scrollTop), 0);
        await expectReachable(link, '/seller');
        assert.equal(await drawer.getByRole('link').first().getAttribute('href'), '/seller');
        await link.click();
      } else {
        await header.getByRole('link', dashboard).press('Enter');
      }
      await page.waitForURL(origin + '/seller');

      for (const [accountRole, label, href] of [
        ['managed', /^Seller dashboard/, '/seller'],
        ['draft', /^Continue seller application/, '/seller/registration'],
        ['submitted', /^View seller application/, '/seller'],
      ] as const) {
        role = accountRole;
        await page.goto(origin + '/account');
        await expectReachable(header.getByRole('link', { name: label }), href);
        await expectReachable(account.getByRole('link', { name: label }), href);
        if (accountRole !== 'managed') assert.equal(await page.getByRole('link', dashboard).count(), 0);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      }
      for (role of ['customer', 'guest']) {
        await page.goto(origin + (role === 'guest' ? '/shop' : '/account'));
        await header.getByRole('link', { name: /Sell with us/ }).waitFor();
        assert.equal(await page.getByRole('link', dashboard).count(), 0);
        if (width < 768) {
          await page.getByRole('button', { name: 'Open navigation menu' }).click();
          const drawer = page.getByRole('dialog');
          assert.equal(await drawer.getByRole('link', { name: /Become a seller/ }).getAttribute('href'), '/sell');
          assert.equal(await drawer.getByRole('link', dashboard).count(), 0);
        }
      }
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
