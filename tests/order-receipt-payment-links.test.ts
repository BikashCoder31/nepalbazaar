import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { renderToReadableStream } from 'react-dom/server';
import { commerceOrderFixture } from './helpers/commerce-order-fixture';
import { readCustomerOrderList } from '../lib/orders/customer-order-list';
import { checkFonepayPayment, requestFonepayQr } from '../lib/payments/fonepay-checkout-orders';
import { checkoutFonepay, paymentClient } from '../lib/payments/fonepay-service';
import { localInvoiceDatabase } from '../lib/staging/local-invoice-database';

declare global {
  var receiptLinkFixture: { bindings: { DB: D1Database }; buyer: string } | undefined;
}

// Render real receipts from isolated checkouts with the simulated local payment client.
const framework: Record<string, string> = {
  'cloudflare:workers': 'export const env = new Proxy({}, { get(_target, key) { return globalThis.receiptLinkFixture.bindings[key] } })',
  'next/headers': 'export async function headers() { return new Headers() }',
  'next/link': `import { createElement } from "${import.meta.resolve('react')}";
    export default function Link({ href, className, children }) { return createElement('a', { href, className }, children) }`,
  'next/image': 'export default "img"',
  'next/navigation': `
    export function notFound() { throw new Error("Not found") }
    export function redirect() { throw new Error("Unexpected redirect") }
    export const useRouter = () => ({});
    export const usePathname = () => "/";
    export const useSearchParams = () => new URLSearchParams();
  `,
  '@/lib/auth/customer': `export async function getCustomerUser() {
    const userId = globalThis.receiptLinkFixture.buyer;
    return { userId, authSubject: userId, email: "buyer@example.test" };
  }`,
  '@/components/layout/site-header': 'export function SiteHeader() { return null }',
  '@/components/layout/site-footer': 'export function SiteFooter() { return null }',
};
registerHooks({ resolve(specifier, context, next) {
  const code = specifier.endsWith('.module.css') ? 'export default {}' : framework[specifier];
  return code ? { url: 'data:text/javascript,' + encodeURIComponent(code), shortCircuit: true } : next(specifier, context);
} });

for (const method of ['fonepay', 'bank', 'cod'] as const) {
  void test('receipt and account list offer the correct payment method for ' + method, async () => {
    const buyerId = 'checkout-buyer';
    const target = { publicCheckout: true, buyerId, productId: '', terminalId: 'LOCALHBTEST',
      autoRelease: true, maxAmountPaisa: 999999900 };
    const f = await commerceOrderFixture(true, 3000, method === 'bank', method === 'fonepay' ? target : undefined);
    try {
      const bindings = { DB: f.database, HASTABAZAAR_LOCAL_INVOICE_TEST: 'on',
        HASTABAZAAR_RUNTIME_ENV: 'local_staging', APP_ORIGIN: 'http://localhost:3018' };
      globalThis.receiptLinkFixture = { bindings, buyer: buyerId };
      const { default: receiptPage } = await import('../app/orders/[orderNumber]/page');
      const orderNumber = f.placed.orderNumber;
      const open = async (query = {}) => {
        const stream = await renderToReadableStream(await receiptPage({
          params: Promise.resolve({ orderNumber }), searchParams: Promise.resolve(query),
        }));
        await stream.allReady;
        return new Response(stream).text();
      };
      const html = await open();
      const manualOnly = /\/account\/payments\/|bank instructions|bank transfer|bank payment/i;
      const [order] = await readCustomerOrderList(f.database, { id: buyerId, authSubject: buyerId });
      assert.equal(order.fonepay, method === 'fonepay');
      assert.equal(order.bankAction, method === 'bank');
      if (method === 'fonepay') {
        assert.ok(html.includes('href="/account/fonepay/' + encodeURIComponent(orderNumber) + '"'));
        assert.match(html, /Fonepay payment pending/);
        assert.doesNotMatch(html, manualOnly);
        const db = localInvoiceDatabase(f.database, bindings);
        const config = checkoutFonepay(db, buyerId);
        assert.ok(config?.simulated);
        const client = await paymentClient(db, config, true);
        assert.ok(await requestFonepayQr(db, config, orderNumber, client));
        assert.equal((await checkFonepayPayment(db, config, orderNumber, client))?.status, 'paid');
        const paid = await open({ placed: '1' });
        assert.match(paid, /Paid via Fonepay/);
        assert.doesNotMatch(paid, manualOnly);
      } else {
        assert.doesNotMatch(html, /\/account\/fonepay\//);
      }
      if (method === 'bank') {
        assert.ok(html.includes('href="/account/payments/' + encodeURIComponent(f.orderId) + '"'));
        assert.match(html, /View bank instructions and payment/);
      } else if (method === 'cod') {
        assert.doesNotMatch(html, manualOnly);
      }
      globalThis.receiptLinkFixture.buyer = 'another';
      await assert.rejects(open(), /Not found/);
    } finally {
      globalThis.receiptLinkFixture = undefined;
      await f.dispose();
    }
  });
}
