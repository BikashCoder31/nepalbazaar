import { compileFunction } from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import type { AdminMessage } from '../lib/operations/admin-message-history';

function assertQueueBadges(renderBadge: (message: AdminMessage, now: number) => string) {
  const now = 2_000_000_000_000;
  const message: AdminMessage = {
    id: 'fixture-email', kind: 'business', state: 'waiting', name: 'Fixture seller',
    audience: 'Seller', address: 'seller@example.invalid', subject: 'Application received',
    href: null, createdAt: now, sentAt: null, nextAt: 0, inApp: true, readAt: null,
    reason: null, resendAllowed: false, permanentAddressFailure: false,
  };
  for (const [age, label] of [
    [0, 'Email queued · Just now'],
    [59_999, 'Email queued · Just now'],
    [60_000, 'Email queued · 1m'],
    [60 * 60_000, 'Email queued · 1h'],
    [24 * 60 * 60_000, 'Email queued · 1d'],
    [1837 * 60_000, 'Email queued · 1d 6h 37m'],
    [-60_000, 'Email queued'],
  ] as const) {
    const html = renderBadge({ ...message, createdAt: now - age }, now);
    assert.ok(html.includes(`>${label}</span>`), html);
  }
  const delivered = renderBadge({ ...message, state: 'delivered' }, now);
  assert.match(delivered, />Delivered<\/span>/);
}

const modules: Record<string, string> = {
  'cloudflare:workers': `export const env={HASTABAZAAR_RUNTIME_ENV:'test',EMAIL_AUTOMATION_EXPECTED_SINCE:'1000'};`,
  '@/lib/auth/staff': `export async function requireStaffPage(path,permission){if(permission!=='email.delivery.manage')throw Error('Incorrect global email gate');return{id:'sa'}}`,
  '@/lib/db/d1': `export function requireDatabase(){return{}}`,
  '@/lib/operations/email-delivery-overview': `export function readEmailHealthRuntimeConfig(){return{environment:'test',expectedSince:null}};export async function readEmailDeliveryOverview(){return {environment:'test',observedAt:2000000000000,expectedSince:null,independentContactConfigured:false,services:[{serviceKey:'email.sender',state:'unknown',reason:'no_observation',lastObservedAt:null,lastSuccessfulAt:null,eligibleBacklog:null,incident:null},{serviceKey:'email.evaluator',state:'unknown',reason:'no_observation',lastObservedAt:null,lastSuccessfulAt:null,eligibleBacklog:null,incident:null}]}}`,
  '@/lib/operations/admin-message-history': `export const messageViews=['needs-you','waiting','delivered','all'];export async function readAdminMessages(){return{page:1,pages:1,summary:{waiting:1,failures:1,total:2,sent:0,deliveredToday:0},messages:[{id:'notice-one',kind:'business',subject:'A saved operational event',audience:'Super Admin',name:'Fixture staff',state:'failed',reason:'Delivery could not be confirmed',createdAt:1,inApp:true}]}};export function emailDeliveryWarning(){return{tone:"amber",title:"1 email couldn’t be delivered",message:"Check the messages for Fixture staff."}};export function emailSenderStatus(){return{lastRan:null,stopped:false,healthy:false}}`,
  '@/lib/operations/email-queue': `export async function listOrderEmailHistory(){return{jobs:[{id:'order-email-one',orderId:'order-one',orderNumber:'ORDER-ONE',orderStatus:'packing',currentStatus:'packing',status:'retry',displayStatus:'uncertain',attempts:12,createdAt:1,sentAt:null,failureCode:'outcome_uncertain',skipReason:null,nextAttemptAt:0,leaseUntil:0}],total:1,page:1,pageCount:1,filters:{}}};export async function emailQueueSummary(){return{pending:1,due:0,retryWaiting:0,exhausted:0,uncertain:1,oldestAgeMinutes:10,skipped:0,expired:0,expiredLeases:0}}`,
  '@/lib/forms/query-presentation': `export async function loadQueryPresentationConfig(){return{config:null,unavailable:false}};export function queryFieldPresentation(a,b,c,fallback){return fallback}`,
  'next/link': `import React from'react';export default function Link({href,children,...props}){return React.createElement('a',{href,...props},children)}`,
  'next/navigation': `export function useRouter(){return{refresh(){}}}`,
};
for (const page of ['business', 'order'])
  void test(`actual ${page} delivery page shows its queue, health and recovery without fake limits`, async () => {
    const code = (
      await build({
        stdin: {
          loader: 'tsx',
          resolveDir: process.cwd(),
          contents: `
            import React from 'react';
            import { renderToStaticMarkup } from 'react-dom/server';
            import Page from './app/admin/${page}-emails/page';
            import { MessageStatus } from './components/admin/email-delivery-view';
            export async function render() {
              return renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }));
            }
            export function renderBadge(message, now) {
              return renderToStaticMarkup(<MessageStatus message={message} now={now} compact />);
            }
          `,
        },
        bundle: true,
        write: false,
        platform: 'node',
        format: 'cjs',
        external: ['react', 'react-dom/server'],
        plugins: [
          {
            name: 'isolated-page-dependencies',
            setup(b) {
              b.onResolve({ filter: /.*/ }, (args) =>
                modules[args.path]
                  ? { path: args.path, namespace: 'fixture' }
                  : null,
              );
              b.onLoad({ filter: /.*/, namespace: 'fixture' }, (args) => ({
                contents: modules[args.path],
                loader: 'jsx',
              }));
            },
          },
        ],
      })
    ).outputFiles[0].text;
    const loadedFixtureModule = { exports: {} as {
      render(): Promise<string>;
      renderBadge: (message: AdminMessage, now: number) => string;
    } };
    compileFunction(code, ['require', 'module', 'exports'])(
      createRequire(import.meta.url),
      loadedFixtureModule,
      loadedFixtureModule.exports,
    );
    const html = await loadedFixtureModule.exports.render();
    assert.match(html, /Automatic sender/);
    assert.match(html, /Due-reminder evaluator/);
    if (page === 'business') {
      assertQueueBadges(loadedFixtureModule.exports.renderBadge);
      assert.match(html, /1 waiting to send · 1 failed/);
      assert.match(html, /Delivery details and recovery/);
      assert.match(html, /Delivery could not be confirmed/);
      assert.match(html, /also in app/);
      assert.match(html, /Send waiting emails now/);
      assert.doesNotMatch(html, />Resend</);
    } else {
      assert.match(html, /Recovery tools/);
      assert.match(html, /Outcome uncertain/);
      assert.match(html, /12/);
    }
    assert.doesNotMatch(
      html,
      /at most five|stop after five|Attempt limit reached|9007199254740991/,
    );
  });
