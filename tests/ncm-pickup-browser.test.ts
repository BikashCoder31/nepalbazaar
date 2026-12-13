import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { build } from 'esbuild';
import tailwind from '@tailwindcss/postcss';
import postcss from 'postcss';
import {
  fixture,
  target,
  origin,
  post,
} from './helpers/cancellation-fulfillment-fixture';
import {
  connectTestCourier,
  installOrderAutomationTables,
  planTestPickup,
} from './helpers/automatic-order-fixture';
import { sellerPickupMessage } from '../lib/delivery/ncm-pickup';
import { ncmDispatchState } from '../lib/delivery/ncm-booking';

// Use the real seller route and signed-in fixture. Only the courier, navigation
// and browser transport are local substitutes. This file has its own test process.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'cloudflare:workers')
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
     export const env={get DB(){return globalThis.cancellationFulfillmentFixture.db}, HASTABAZAAR_RUNTIME_ENV:'test',
       NODE_ENV:'development',APP_ORIGIN:'http://localhost:3018',NCM_API_BASE_URL:'http://127.0.0.1:3120',
       NCM_API_TOKEN:'fixture-token',NCM_AUTO_BOOK_STAFF_ID:'reviewer'};
   `),
      };
    return next(specifier, context);
  },
});

void test('packed seller order requests one shop pickup and Dispatch shows the ticket or a warning', async (t) => {
  t.after(() => hooks.deregister());
  const { chromium } = (await import(
    process.env.PLAYWRIGHT_MODULE ?? 'playwright'
  )) as typeof import('playwright');
  const css = (
    await postcss([tailwind()]).process(
      (await readFile('app/globals.css', 'utf8')).replace(
        "@import 'tailwindcss';",
        "@import 'tailwindcss' source(none); @source '../components/seller'; @source '../components/ui'; @source '../components/admin/ncm-dispatch-actions.tsx'; @source '../components/admin/dispatch-parcel-list.tsx';",
      ),
      { from: 'app/globals.css' },
    )
  ).css;
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(),
      loader: 'tsx',
      contents: `
 import React from 'react';
 import {createRoot} from 'react-dom/client';
 import {SellerOrderFulfillmentActions} from './components/seller/order-fulfillment-actions';
 import {NcmDispatchParcelActions} from './components/admin/ncm-dispatch-actions';
 const root=createRoot(document.getElementById('app'));
 const none=()=>{};
 if(window.fixture.parcel)root.render(<NcmDispatchParcelActions actorId="reviewer" partnerId="ncm" parcel={window.fixture.parcel} disabled={false} uncertain={false} onNotice={none} onBusy={none} onSettled={none}/>);
 else root.render(<SellerOrderFulfillmentActions {...window.fixture} />);
 `,
    },
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [
      {
        name: 'fixture',
        setup(b) {
          b.onResolve(
            { filter: /^next\/(navigation|link|image)$/ },
            (args) => ({ path: args.path, namespace: 'fixture' }),
          );
          b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
            contents:
              'export const useRouter=()=>({refresh(){document.body.dataset.saved="yes"}});export default function Stub(){return null}',
          }));
        },
      },
    ],
  });
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH,
  });
  t.after(() => browser.close());
  for (const width of [360, 1280]) {
    const f = await fixture();
    try {
      const { sqlite, db } = f;
      installOrderAutomationTables(sqlite);
      const sellerId = String(f.rows[0].sellerId);
      sqlite
        .prepare(
          "UPDATE seller_profiles SET support_phone='9866666662' WHERE id=?",
        )
        .run(sellerId);
      sqlite
        .prepare(`INSERT INTO seller_operational_addresses(id,seller_id,purpose,province,district,municipality,locality,created_at,updated_at)
 VALUES('test-pickup',?,'pickup','Bagmati','Kathmandu','Kathmandu','Sample Lane',1,1)
 ON CONFLICT(seller_id,purpose) DO UPDATE SET locality=excluded.locality,updated_at=1`)
        .run(sellerId);
      await connectTestCourier(db, sellerId);
      await planTestPickup(db, f.order.orderNumber);
      const x = await target(f, 'fulfillment');
      const pack = await x.api.POST(post(x.path, x.body, x.actorId), x.context);
      assert.equal(pack.status, 200, await pack.text());
      const requests: string[] = [];
      const courier = t.mock.method(
        globalThis,
        'fetch',
        async (url: URL, options: RequestInit) => {
          assert.equal(url.origin, 'http://127.0.0.1:3120');
          if (url.pathname === '/api/v1/shipping-rate')
            return Response.json({ charge: '110.25' });
          if (url.pathname === '/api/v2/vendor/assigned-branches')
            return Response.json(['KATHMANDU']);
          assert.equal(options.method, 'POST');
          assert.ok(typeof options.body === 'string');
          requests.push(url.pathname);
          const data = JSON.parse(options.body);
          if (url.pathname === '/api/v1/order/create') {
            assert.equal(data.weight, 0.55);
            assert.equal(data.cod_charge, '0');
            return Response.json({ orderid: 521 });
          }
          assert.equal(url.pathname, '/api/v2/vendor/ticket/create/new');
          assert.match(data.message, /521.*9866666662.*Sample Lane/);
          return width === 360
            ? Response.json({ ticket: 761 }, { status: 201 })
            : Response.json({}, { status: 503 });
        },
      );
      const page = await browser.newPage({
        viewport: { width, height: 800 },
        timezoneId: 'Asia/Kathmandu',
      });
      page.setDefaultTimeout(15000);
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      let submissions = 0;
      await page.route('**/*', async (route) => {
        const req = route.request(),
          url = new URL(req.url());
        if (url.origin !== origin) return route.abort();
        if (url.pathname === '/')
          return route.fulfill({
            contentType: 'text/html',
            body: '<meta name="viewport" content="width=device-width,initial-scale=1"><main id="app"></main>',
          });
        if (url.pathname !== x.path || req.method() !== 'POST')
          return route.abort();
        submissions++;
        const result = await x.api.POST(
          post(
            x.path,
            req.postDataJSON(),
            req.headers()['x-hastabazaar-actor'],
          ),
          x.context,
        );
        return route.fulfill({
          status: result.status,
          json: await result.json(),
        });
      });
      async function render(value: unknown) {
        await page.goto(origin);
        await page.addStyleTag({ content: css });
        await page.evaluate(
          (data) => Object.assign(window, { fixture: data }) && true,
          value,
        );
        await page.addScriptTag({ content: bundle.outputFiles[0].text });
      }
      const fits = async () =>
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        );
      await render({
        orderId: x.sourceId,
        actorId: x.actorId,
        items: f.rows.map((row) => ({
          id: row.id,
          fulfillmentStatus: 'packing',
          quantity: 1,
          productName: 'Cup',
        })),
        parcelWeight: { prefilledGrams: 500 },
      });
      await page.getByText(/saved pickup address/).waitFor();
      const field = page.getByLabel(/Packed parcel weight/),
        ready = page.getByRole('button', { name: 'Mark ready for pickup' });
      for (const item of await page.getByRole('checkbox').all())
        await item.check();
      await field.fill('32');
      await ready.click();
      await page
        .getByText(/Enter a weight from/)
        .first()
        .waitFor();
      assert.equal(submissions, 0);
      await fits();
      await field.fill('0.55');
      const sent = page.waitForResponse(origin + x.path);
      await ready.click();
      const response = await sent;
      assert.equal(response.status(), 200, await response.text());
      await page.waitForFunction(() => document.body.dataset.saved === 'yes');
      assert.equal(submissions, 1);
      assert.deepEqual(requests, [
        '/api/v1/order/create',
        '/api/v2/vendor/ticket/create/new',
      ]);
      const row = sqlite.prepare('SELECT job_id AS id FROM ncm_bookings').get();
      assert.ok(row);
      const jobId = String(row.id);
      const message = await sellerPickupMessage(
        db,
        sellerId,
        f.orderId,
        jobId,
        Date.now(),
      );
      assert.match(
        message,
        width === 360 ? /saved pickup address/ : /check the pickup/,
      );
      assert.doesNotMatch(message, /761|9866666662|Sample Lane/);
      assert.equal(
        await sellerPickupMessage(
          db,
          'different-shop',
          f.orderId,
          jobId,
          Date.now(),
        ),
        '',
      );
      const ncmBooking = (
        await ncmDispatchState(db, Date.now(), [jobId])
      ).byJob.get(jobId);
      await render({
        parcel: {
          ncmBooking,
          jobId,
          lane: 'booked',
          orderNumber: f.order.orderNumber,
        },
      });
      await page
        .getByText(width === 360 ? /Ticket 761/ : /Do not book it again/)
        .waitFor();
      assert.equal(
        await page.getByRole('button', { name: /try again/ }).count(),
        0,
      );
      await fits();
      assert.deepEqual(errors, []);
      courier.mock.restore();
      await page.close();
    } finally {
      f.dispose();
    }
  }
});
