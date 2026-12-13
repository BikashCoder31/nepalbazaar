import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import React from 'react';
import {commissionDatabase} from './helpers/commission-database';
import { renderToStaticMarkup } from 'react-dom/server';
import { captureDatabaseHealthScope } from '../lib/db/health-context';
import { recordFormLoadObservation } from '../lib/operations/form-health';
import { nativeFormContract } from '../lib/operations/native-form-health';

declare global { var catalogSimplificationDb: D1Database }
(globalThis as unknown as { React: typeof React }).React = React;
registerHooks({ resolve(specifier, context, nextResolve) {
  const boundary = specifier === 'cloudflare:workers' ? 'export const env={get DB(){return globalThis.catalogSimplificationDb}}'
    : specifier === '@/lib/auth/staff' ? 'export async function requireStaffPage(){return {id:"owner",role:"super_admin"}}'
    : specifier === 'next/navigation' ? 'export function redirect(){throw Error("Unexpected redirect")};export function notFound(){throw Error("Not found")}'
    : specifier === 'next/link' ? 'export default function Link({children,prefetch,...props}){return globalThis.React.createElement("a",props,children)}'
    : null;
  return boundary ? { url: `data:text/javascript,${boundary}`, shortCircuit: true } : nextResolve(specifier, context);
} });

void test('catalog renders business categories and friendly links without universal form editor links', async () => {
  const fixture=await commissionDatabase({seedSellers:false});
  globalThis.catalogSimplificationDb=fixture.database;
  try {
  const Page = (await import('../app/admin/forms/page')).default;
  const html = renderToStaticMarkup(await Page());
  for (const id of ['identity.register', 'account.profile', 'catalog.header-search', 'staff.staff-permission-1',
    'staff.homepage-hero-manager', 'staff.delivery-rate', 'commerce.add-to-cart']) {
    assert.ok(!html.includes(`/admin/forms/${id}`), `Unexpected editor link for ${id}`);
  }
  assert.match(html, /Applications &amp; business profiles/);
  assert.match(html, /Products &amp; inventory/);
  assert.match(html, /Orders &amp; customer care/);
  assert.match(html, /Supply &amp; delivery/);
  assert.match(html, /Payouts &amp; finance/);
  assert.match(html, /Governance &amp; operations/);
  assert.match(html, /href="\/admin\/forms\/seller.application"[^>]*aria-label="Edit Apply to sell"[^>]*>Edit form<\/a>/);
  assert.ok(html.indexOf('Search forms') < html.indexOf('Editable forms'));
  assert.ok(html.indexOf('Editable forms') < html.indexOf('Forms managed in their own workspace'));
  assert.match(html, /No recent form checks recorded/);
  assert.match(html, /href="\/admin\/system-health\/records\?type=form&amp;returnTo=%2Fadmin%2Fforms"[^>]*>View check records<\/a>/);
  assert.match(html, /href="\/admin\/form-submissions"/);
  assert.match(html, /href="\/admin\/staff-form-history"/);
  fixture.sqlite.exec("UPDATE users SET status='disabled' WHERE id='owner'");
  await assert.rejects(Page(),/Current staff permission/);
  } finally {await fixture.dispose();}
});

void test('form checks surface problems and keep routine activity and support references in check records', async () => {
  const fixture = await commissionDatabase({ seedSellers: false });
  globalThis.catalogSimplificationDb = fixture.database;
  const scope = { environment: 'test', releaseId: 'form-check-summary', now: Date.now() } as const;
  captureDatabaseHealthScope(fixture.database, {
    HASTABAZAAR_RUNTIME_ENV: scope.environment,
    HASTABAZAAR_RELEASE_ID: scope.releaseId,
    APP_ORIGIN: 'https://fixture.test',
  });
  try {
    const Page = (await import('../app/admin/forms/page')).default;
    const renderChecks = async () => {
      const html = renderToStaticMarkup(await Page());
      return html.match(/<section[^>]+aria-labelledby="form-checks-heading"[^>]*>[\s\S]*?<\/section>/)?.[0] ?? '';
    };
    await recordFormLoadObservation(fixture.database, {
      ...scope, formId: 'account.address', version: (await nativeFormContract('account.address'))?.version ?? null, outcome: 'compatible',
    });
    const routine = await renderChecks();
    assert.match(routine, /No issues flagged/);
    assert.match(routine, /passed the opening check.*waiting for a recorded submission/);
    assert.doesNotMatch(routine, /Your delivery address|unknown|Definition checked|form-health-/);

    const reference = await recordFormLoadObservation(fixture.database, {
      ...scope, formId: 'public.contact', version: null, outcome: 'blocked', category: 'definition_unavailable',
    });
    await recordFormLoadObservation(fixture.database, {
      ...scope, formId: 'public.feedback', version: null, outcome: 'fallback', category: 'read_unavailable',
    });
    const attention = await renderChecks();
    assert.match(attention, /2 forms need attention/);
    assert.match(attention, /Contact us.*The latest opening check failed/);
    assert.match(attention, /opened with its standard questions/);
    assert.match(attention, new RegExp(`href="[^"]*reference=${reference}[^"]*"`));
    assert.ok(!attention.replace(/href="[^"]*"/g, '').includes(reference));
    assert.doesNotMatch(attention, /Your delivery address|No issues flagged/);
  } finally { await fixture.dispose(); }
});

void test('universal form direct page offers read-only version history without editor actions', async () => {
  globalThis.catalogSimplificationDb = { prepare() { return { bind() { return this; }, async all() {
    return { results: [{ id: 'prior-profile', version: 1, revision: 1, status: 'published',
      configJson: JSON.stringify({ formId: 'account.profile', fields: [] }), reason: 'Existing profile layout', updatedAt: 1, publishedAt: 1 }] };
  } }; } } as unknown as D1Database;
  const Page = (await import('../app/admin/forms/[formId]/page')).default;
  const html = renderToStaticMarkup(await Page({ params: Promise.resolve({ formId: 'account.profile' }) }));
  assert.match(html, /unavailable for editing/i);
  assert.match(html, /Version history/);
  assert.match(html, /Existing profile layout/);
  assert.doesNotMatch(html, /Save draft|Publish draft|Restore|Add field|Reason for change/);
  assert.match(html, /href="\/admin\/forms"/);
});
