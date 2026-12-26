import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import type { AuthenticatedUser } from '../app/auth';

type DeniedParams = { job?: string; staff?: string };

async function renderDeniedPage(user: AuthenticatedUser | null, params: DeniedParams = {}) {
  const output = await build({
    entryPoints: ['app/staff-access-denied/page.tsx'], absWorkingDir: process.cwd(),
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
    plugins: [{ name: 'denied-page-boundary', setup(plugin) {
      plugin.onResolve({ filter: /^(next\/image|next\/link|@\/app\/auth)$/ }, (args) => ({ path: args.path, namespace: 'denied-page-stub' }));
      plugin.onLoad({ filter: /.*/, namespace: 'denied-page-stub' }, (args) => ({ contents:
        args.path === '@/app/auth' ? `
          export async function getAuthenticatedUser(){return globalThis.deniedPageUser}
          export function signInPath(path){return '/login?return_to=' + encodeURIComponent(path)}
          export function signOutPath(path){return '/api/auth/logout?return_to=' + encodeURIComponent(path)}
        ` : `import {createElement} from 'react'; export default function Element(props){return createElement('${args.path === 'next/image' ? 'img' : 'a'}', props)}`,
        loader: 'js', resolveDir: process.cwd(),
      }));
    } }],
  });
  const pageModule = { exports: {} as { default: (props: { searchParams: Promise<DeniedParams> }) => Promise<ReactElement> } };
  runInNewContext(output.outputFiles[0].text, {
    require: createRequire(import.meta.url), module: pageModule, exports: pageModule.exports,
    deniedPageUser: user,
  });
  return renderToStaticMarkup(await pageModule.exports.default({ searchParams: Promise.resolve(params) }));
}

void test('authenticated permission denial offers workspace recovery without claiming staff membership is missing', async () => {
  const html = await renderDeniedPage({ userId: 'qa-admin', displayName: 'Fictional QA Admin',
    email: 'qa-staging+admin@hastabazaar.com', fullName: 'Fictional QA Admin', mailboxVerified: true });
  assert.match(html, /qa-staging\+admin@hastabazaar\.com/);
  assert.doesNotMatch(html, /has not been granted Hastabazaar staff access|<h1[^>]*>Staff invitation required/);
  assert.match(html, /permission[^<]*this page/);
  assert.match(html, /<a[^>]*href="\/auth\/continue"[^>]*>Return to your workspace<\/a>/);
  const logoutForm = html.match(/<form[^>]*data-form-id="identity.logout"[^>]*>/)?.[0] ?? '';
  assert.match(logoutForm, /method="POST"/);
  assert.match(logoutForm, /target="_top"/);
  assert.match(html, /<button[^>]*type="submit"[^>]*>Use another account<\/button>/);
  assert.doesNotMatch(html, />Staff sign in<\/a>/);
});

void test('history and shop denials offer help without exposing a report or seller details', async () => {
  const user = { userId: 'catalogue', displayName: 'Sample worker', email: 'catalogue@local.hastabazaar.test',
    fullName: null, mailboxVerified: true };
  for (const job of ['/admin/activity', '/admin/sellers/fictional-shop', '/admin/progress']) {
    const html = await renderDeniedPage(user, { job, staff: 'catalogue' });
    assert.match(html, /Staff access restricted/);
    assert.equal(html.includes('Ask a Super Admin'), job !== '/admin/progress');
    assert.doesNotMatch(html, /data-seller-record|fictional-shop|staff\.activity-filter|Completed steps recorded/);
  }
});

void test('anonymous denial retains invitation verification and sign-in instead of authenticated recovery', async () => {
  const html = await renderDeniedPage(null);
  assert.match(html, /Sign in with the email address invited by a Hastabazaar Super Admin/);
  assert.match(html, /email code or Google/);
  assert.match(html, /Password registration alone does not verify/);
  assert.match(html, /<a[^>]*href="\/login\?return_to=%2Fadmin"[^>]*target="_top"[^>]*>Staff sign in<\/a>/);
  assert.match(html, /href="\/seller"/);
  assert.match(html, /href="\/sell"/);
  assert.doesNotMatch(html, /href="\/auth\/continue"|data-form-id="identity.logout"|Use another account/);
});

void test('workspace recovery delegates the authentication redirect to top-level navigation', async () => {
  const html = await renderDeniedPage({ userId: 'qa-admin', displayName: 'Fictional QA Admin',
    email: 'qa-staging+admin@hastabazaar.com', fullName: 'Fictional QA Admin', mailboxVerified: true });
  const recoveryLink = html.match(/<a[^>]*href="\/auth\/continue"[^>]*>Return to your workspace<\/a>/)?.[0] ?? '';
  assert.notEqual(recoveryLink, '', 'Authenticated users retain workspace recovery.');
  assert.match(recoveryLink, /target="_top"/, 'Authentication redirects must not use client-side RSC navigation.');
});
