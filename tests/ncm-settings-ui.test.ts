import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { NcmSettingsView } from '../lib/delivery/ncm-settings';
import type { DeliveryPartner } from '../lib/delivery/partners';

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'next/navigation') {
      return { url: 'data:text/javascript,export const useRouter=()=>({refresh(){}})', shortCircuit: true };
    }
    return next(specifier, context);
  },
});
const { DeliveryPartners } = await import('../components/admin/delivery-partners');
hooks.deregister();

const partner: DeliveryPartner = {
  id: 'ncm', name: 'Nepal Can Move', status: 'in_use', bookingMode: 'manual', collectsCod: true,
  trackingPattern: null, isDefault: true, revision: 1, parcelsThisMonth: 0,
};
const ncm: NcmSettingsView = {
  partnerId: partner.id, configured: true, connectedAt: 1, assignedBranches: ['KATHMANDU', 'POKHARA'],
  branchesCheckedAt: 1, canRefresh: false, deliveryType: 'Door2Door', packageName: 'Handmade goods', revision: 1,
  pickups: [{ id: 'pickup', sellerName: 'Clay Studio', address: 'Boudha, Kathmandu', updatedAt: 1,
    branch: null, suggestedBranch: 'KATHMANDU' }],
  lastWebhookAt: null, lastCheckAt: null,
};
function render(partners: DeliveryPartner[], view: NcmSettingsView | null) {
  return renderToStaticMarkup(createElement(DeliveryPartners, { partners, actorId: 'super-admin', ncm: view }));
}

void test('connection controls belong to the configured NCM delivery partner and stay hidden before rollout', () => {
  const upaya = { ...partner, id: 'upaya', name: 'Upaya', isDefault: false };
  assert.doesNotMatch(render([partner], null), /Test connection/);
  assert.doesNotMatch(render([upaya], ncm), /Test connection/);
  assert.match(render([partner, upaya], ncm), /Connected · pickup branches: KATHMANDU, POKHARA/);
});

void test('a suggested pickup branch still requires an explicit confirmation before API booking', () => {
  const html = render([partner], ncm);
  assert.match(html, /Clay Studio/);
  assert.match(html, /Suggested branch: KATHMANDU/);
  assert.match(html, /Confirm a pickup branch before booking parcels from this address with NCM/);
  assert.match(html, />Confirm branch<\/button>/);
});

void test('an API-mode partner keeps the by-hand fallback without exposing the default action', () => {
  const partners: DeliveryPartner[] = [{ ...partner, bookingMode: 'api', isDefault: false }];
  const html = render(partners, ncm);
  assert.match(html, /<strong>API<\/strong>/);
  assert.match(html, /Book by hand remains available/);
  assert.doesNotMatch(html, />Make default<\/button>/);
  assert.match(render(partners, { ...ncm, configured: false }), /Choose Book by hand in Dispatch while the NCM connection is unavailable/);
});

const directory = [
  { name: 'Sample East', district: 'Hill District', areas: ['Sample Market'], code: 'EX01',
    municipality: 'Test Town', region: 'Sample Region', phone: '0000000001', secondaryPhone: '0000000002' },
  { name: 'Sample West', district: 'Lake District', areas: [] },
];

void test('the directory explains how to add a pickup branch without offering unassigned locations', () => {
  const html = render([partner], {
    ...ncm, assignedBranches: ['Sample West'], directory,
    pickups: [{ ...ncm.pickups[0], branch: 'Sample East', suggestedBranch: 'Sample East' }],
  });
  assert.match(html, /Pickup menu · 1 assigned/);
  assert.match(html, /NCM directory · 2 branches/);
  assert.match(html, /ask NCM to assign it, then select <strong>Test connection/i);
  assert.match(html, /Refresh branches<\/strong> updates the directory only/);
  assert.match(html, /href="https:\/\/portal\.nepalcanmove\.com\/accounts\/vendor\/branches" target="_blank" rel="noopener noreferrer"/);
  assert.match(html, /Sample East · EX01<\/strong><span[^>]*>Directory only/);
  assert.match(html, /Sample West<\/strong><span[^>]*>Assigned for pickup/);
  assert.match(html, /Test Town · Hill District · Sample Region/);
  assert.match(html, /Sample Market/);
  assert.match(html, /0000000001 · 0000000002/);
  const form = html.match(/<form data-form-id="system\.ncm-pickup-branch"[\s\S]*?<\/form>/)?.[0] ?? '';
  assert.match(form, /<option value="Sample West">Sample West<\/option>/);
  assert.doesNotMatch(form, /Sample East|EX01|Suggested branch|Confirmed:/);
});

void test('an empty assignment keeps pickup disabled and a disconnected account hides cached contacts', () => {
  const html = render([partner], { ...ncm, assignedBranches: [], directory });
  assert.match(html, /Pickup menu · 0 assigned/);
  assert.match(html, /<fieldset disabled=""[^>]*>\s*<label[^>]*>Pickup branch/);
  assert.doesNotMatch(html, /Assigned for pickup|<option value="Sample/);
  for (const disconnected of [{ configured: false }, { connectedAt: null }]) {
    assert.doesNotMatch(render([partner], { ...ncm, directory, ...disconnected }), /Sample East|0000000001|Find a branch/);
  }
  assert.match(render([partner], ncm), /No directory saved yet/);
});

void test('large directories start with a short page and keep the pickup menu separate', () => {
  const rows = Array.from({ length: 40 }, (_, index) => ({ name: 'Sample office ' + index, district: 'Test', areas: [] }));
  const html = render([partner], { ...ncm, directory: rows });
  assert.match(html, /NCM directory · 40 branches/);
  assert.match(html, /Showing 1–6 of 40/);
  assert.equal((html.match(/Directory only/g) ?? []).length, 6);
  assert.doesNotMatch(html, /Sample office 39/);
  assert.match(html, /<button[^>]*disabled=""[^>]*>Previous<\/button>/);
  assert.match(html, />Next<\/button>/);
});
