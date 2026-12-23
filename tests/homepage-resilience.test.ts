import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { setWishlistItem } from '../lib/db/repositories/customers';
import { publishedOfferFixture } from './helpers/public-offer-fixture';

// Replace only the request boundary and browser components. Customer lookup,
// product publication, saved products and the homepage data flow are real.
const identity = new AsyncLocalStorage<string>();
const fixture = { createElement, identity, db: undefined as D1Database | undefined };
Object.assign(globalThis, { homepageRequests: fixture });
const modules: Record<string, string> = {
  'cloudflare:workers': 'export const env={get DB(){return globalThis.homepageRequests.db}}',
  '@/app/auth': `
    export const signInPath=()=>'/login';
    export async function getAuthenticatedUser() {
      const userId=globalThis.homepageRequests.identity.getStore();
      return userId ? {userId} : null;
    }
    export const requireAuthenticatedUser=getAuthenticatedUser;`,
  'next/link': 'export default function Link(props){return globalThis.homepageRequests.createElement("a",props)}',
  'next/image': 'export default function Image({fill,priority,loading,fetchPriority,unoptimized,...props}){return globalThis.homepageRequests.createElement("img",props)}',
  'next/navigation': 'export function useRouter(){return {refresh(){}}} export function redirect(){throw Error("Unexpected redirect")}',
  '@/components/layout/site-header': `
    export function SiteHeader(){
      const h=globalThis.homepageRequests.createElement;
      return h("header",{},h("input",{type:"search"}));
    }`,
  '@/components/layout/site-footer': 'export function SiteFooter(){return null}',
};
registerHooks({resolve(specifier, context, next) {
  const stub = specifier.endsWith('.module.css') ? 'export default {}' : modules[specifier];
  return stub ? {url:'data:text/javascript,' + encodeURIComponent(stub), shortCircuit:true} : next(specifier, context);
}});

void test('home isolates failures and keeps the two signed-in visitors separate', async t => {
  const f = await publishedOfferFixture();
  const warn = t.mock.method(console, 'warn', () => {});
  try {
    f.sqlite.prepare("UPDATE users SET display_name='FictionalAlpha' WHERE id='customer'").run();
    f.sqlite.prepare("UPDATE users SET display_name='FictionalBeta' WHERE id='foreign'").run();
    await setWishlistItem(f.db, {userId:'customer', productId:f.productId, saved:true, now:Date.now()});
    let failure: RegExp | undefined;
    fixture.db = new Proxy(f.db, {get(target, key) {
      if (key === 'prepare') return (sql: string) => {
        if (failure?.test(sql)) throw Object.assign(new Error('sensitive SQL and customer detail'), {code:'DB_POOL_BUSY'});
        return target.prepare(sql);
      };
      return Reflect.get(target, key);
    }});
    const { default: Home } = await import('../app/page');
    const render = (subject: string) => identity.run(subject, async () => renderToStaticMarkup(await Home()));
    const [alpha, beta] = await Promise.all([render('customer'), render('foreign')]);
    assert.match(alpha, /Welcome back, FictionalAlpha/);
    assert.match(alpha, /aria-label="Remove from wishlist"/);
    assert.doesNotMatch(alpha, /FictionalBeta/);
    assert.match(beta, /Welcome back, FictionalBeta/);
    assert.match(beta, /aria-label="Save to wishlist"/);
    assert.doesNotMatch(beta, /FictionalAlpha|Remove from wishlist/);
    assert.doesNotMatch(await render(''), /Welcome back|Remove from wishlist/);

    warn.mock.resetCalls();
    failure = /SUM\(order_items.quantity\)/i;
    const partial = await render('customer');
    assert.match(partial, /<header><input type="search"/);
    assert.match(partial, /id="category-panel-heading"/);
    assert.match(partial, /id="latest-products"/);
    assert.match(partial, /Remove from wishlist/);
    assert.match(partial, /id="meet-the-makers"/);
    const warning = warn.mock.calls.find(call => call.arguments[1]?.section === 'top-products');
    assert.ok(warning);
    const [event, details] = warning.arguments;
    assert.equal(event, 'homepage.section_failed');
    assert.equal(details.code, 'DB_POOL_BUSY');
    assert.ok(details.elapsedMs >= 0);
    assert.match(details.requestId, /^[\da-f-]{36}$/i);
    assert.doesNotMatch(JSON.stringify(warning.arguments), /sensitive|customer|SQL|FictionalAlpha/);

    failure = /FROM wishlist_items|AS productImageId/i;
    const withoutExtras = await render('customer');
    assert.match(withoutExtras, /Open your wishlist/);
    assert.doesNotMatch(withoutExtras, /id="meet-the-makers"|Remove from wishlist|Save to wishlist/);
    failure = /products\.preparation_days AS preparationDays/i;
    await assert.rejects(render('customer'), {code:'DB_POOL_BUSY'});
    failure = /users\.auth_subject AS authSubject/i;
    await assert.rejects(render('customer'), {code:'DB_POOL_BUSY'});
    failure = undefined;
    assert.match(await render('customer'), /Remove from wishlist/);
  } finally {
    fixture.db = undefined;
    f.dispose();
  }
});
