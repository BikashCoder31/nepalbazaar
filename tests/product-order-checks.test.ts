import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { registerHooks } from 'node:module';

// These server-side renders run outside Vinext's next/link resolver.
const links = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'next/link') return {
      url: 'data:text/javascript,' + encodeURIComponent(
        `import { createElement } from '${import.meta.resolve('react')}';
        export default function Link(props) { return createElement('a', props) }`),
      shortCircuit: true,
    };
    return next(specifier, context);
  },
});
const { ProductOrderChecks, SellerOrderNextStep } = await import('../components/products/product-order-checks');
links.deregister();

void test('a missing approved product takes the seller to their product list', () => {
  const html = renderToStaticMarkup(createElement(SellerOrderNextStep, {
    checks: [check('live:reviewed_product')],
  }));
  assert.match(html, /href="\/seller\/products"/);
});

function check(sourceId: string, nextActor = 'Super Admin') {
  return { sourceId, capability: 'newOrders', nextActor, reason: 'Detail for ' + sourceId, href: '/seller/requests#' + sourceId };
}

void test('shop checks explain related steps once and keep every underlying reason and owner link', () => {
  const checks = ['commercial', 'activation', 'live-clearance', 'live:external_clearance', 'live:actual_invoice_scope'].map(id => check(id));
  const owner = renderToStaticMarkup(createElement(ProductOrderChecks, { owner: true, checks }));
  const staff = renderToStaticMarkup(createElement(ProductOrderChecks, { owner: false, checks }));
  for (const html of [owner, staff]) {
    assert.equal(html.match(/Hastabazaar needs to confirm that the business and tax review covers this shop/g)?.length, 1);
    assert.doesNotMatch(html, /seller’s business and tax papers/);
    assert.equal(html.match(/set up invoices/g)?.length, 1);
    assert.equal(html.match(/turn on orders/g)?.length, 1);
    assert.match(html, /Full details \(5\)/);
    for (const entry of checks) assert.ok(html.includes(entry.reason));
  }
  for (const entry of checks) assert.ok(owner.includes(entry.href));
  assert.doesNotMatch(staff, /href=/);
});

void test('unknown holds remain visible and an unavailable agreement never asks the seller to accept it', () => {
  const unknown = check('hold:new');
  const html = renderToStaticMarkup(createElement(ProductOrderChecks, {
    owner: true, checks: [unknown, check('terms', 'Platform operations')],
  }));
  assert.ok(html.split('Full details')[0].includes(unknown.reason));
  assert.doesNotMatch(html, /read and accept/);
  assert.match(html, /make the latest terms available/);
  assert.equal(renderToStaticMarkup(createElement(ProductOrderChecks, { owner: true, checks: [] })), '');
});
