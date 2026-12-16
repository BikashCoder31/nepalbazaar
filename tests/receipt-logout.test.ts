import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { hashOpaqueToken, RECEIPT_COOKIE } from '../lib/cart/session';
import { commerceOrderFixture } from './helpers/commerce-order-fixture';
import { seedCheckoutBuyer } from './helpers/checkout-contact';

declare global {
  var receiptPageFixture: { database: D1Database; headers: Headers } | undefined;
}

// Only the framework boundary is simulated. Use the real customer lookup, session,
// logout action, order page, return path validation and receipt queries together.
const framework: Record<string, string> = {
  'cloudflare:workers': 'export const env = { get DB() { return globalThis.receiptPageFixture.database }, HASTABAZAAR_RUNTIME_ENV: "test" }',
  'next/link': 'export default function Link() { return null }',
  'next/image': 'export default function Image() { return null }',
  'next/headers': 'export async function headers() { return globalThis.receiptPageFixture.headers }',
  'next/navigation': `
    export function notFound() { throw new Error("Not found") }
    export function redirect(path) { throw new Error("Redirect " + path) }
    export const useRouter = () => ({});
    export const usePathname = () => "/";
    export const useSearchParams = () => new URLSearchParams();
  `,
};
registerHooks({ resolve(specifier, context, next) {
  const code = specifier.endsWith('.module.css') ? 'export default {}' : framework[specifier];
  return code ? { url: 'data:text/javascript,' + encodeURIComponent(code), shortCircuit: true } : next(specifier, context);
} });

void test('signing out locks an account receipt even in the original checkout browser', async () => {
  const fixture = await commerceOrderFixture();
  const { sqlite, database, placed: { orderNumber } } = fixture;
  const origin = 'https://receipt.test';
  const headers = new Headers({ host: 'receipt.test', origin });
  globalThis.receiptPageFixture = { database, headers };
  try {
    const { default: receiptPage } = await import('../app/orders/[orderNumber]/page');
    const { POST: logout } = await import('../app/api/auth/logout/route');
    const { hostedSessionCookieName } = await import('../lib/auth/hosted-session');
    const token = crypto.randomUUID();
    sqlite.prepare('UPDATE orders SET receipt_token_hash=? WHERE id=?')
      .run(await hashOpaqueToken(token), fixture.orderId);
    sqlite.exec(`CREATE TABLE IF NOT EXISTS user_sessions(token_hash TEXT PRIMARY KEY, user_id TEXT REFERENCES users(id),
      expires_at INTEGER, created_at INTEGER, last_seen_at INTEGER)`);
    const oldReceipt = RECEIPT_COOKIE + '=' + token;
    async function signIn(userId: string) {
      const session = crypto.randomUUID();
      const now = Date.now();
      sqlite.prepare('INSERT INTO user_sessions(token_hash,user_id,expires_at,created_at,last_seen_at) VALUES(?,?,?,?,?)')
        .run(await hashOpaqueToken(session), userId, now + 60000, now, now);
      headers.set('cookie', hostedSessionCookieName + '=' + session + '; ' + oldReceipt);
    }
    const open = (query = {}) => receiptPage({ params: Promise.resolve({ orderNumber }), searchParams: Promise.resolve(query) });
    const destination = '/orders/' + encodeURIComponent(orderNumber);
    const login = (path: string) => ({ message: 'Redirect /login?return_to=' + encodeURIComponent(path) });

    await signIn('checkout-buyer');
    assert.ok(await open());
    const response = await logout(new Request(origin + '/api/auth/logout', { method: 'POST', headers }));
    assert.equal(response.status, 303);
    await assert.rejects(open(), login(destination)); // Even the original session is now invalid.
    headers.set('cookie', oldReceipt);
    await assert.rejects(open(), login(destination));
    await assert.rejects(open({ cancel: '1', parcel: 'a&b', return_to: '//elsewhere.test' }),
      login(destination + '?cancel=1&parcel=a%26b'));
    headers.delete('cookie');
    await assert.rejects(open(), login(destination));
    await seedCheckoutBuyer(database, 'other-buyer', 'other@example.test', '9811111112');
    await signIn('other-buyer');
    await assert.rejects(open(), { message: 'Not found' });
    await signIn('checkout-buyer');
    assert.ok(await open());
  } finally {
    globalThis.receiptPageFixture = undefined;
    await fixture.dispose();
  }
});
