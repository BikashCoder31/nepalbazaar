import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';
import { createElement, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { stubFixtureImage, stubFixtureLink } from './helpers/browser-fixture-link';

async function load(file: string, append = '', stubs: Record<string, string> = {}) {
  const compiled = await build({
    stdin: { contents: await readFile(file, 'utf8') + append, resolveDir: dirname(resolve(file)), sourcefile: resolve(file), loader: 'tsx' },
    jsx: 'automatic', bundle: true, write: false, platform: 'node', format: 'cjs',
    external: ['react', 'react/*', 'react-dom', 'react-dom/*'],
    plugins: [{ name: 'return-fixture', setup(b) {
      stubFixtureLink(b);
      stubFixtureImage(b);
      b.onResolve({ filter: /.*/ }, ({ path }) => path in stubs ? { path, namespace: 'return-stub' } : undefined);
      b.onLoad({ filter: /.*/, namespace: 'return-stub' }, ({ path }) => ({ contents: stubs[path], loader: 'js' }));
    } }],
  });
  const result = { exports: {} as Record<string, unknown> };
  runInNewContext(compiled.outputFiles[0].text, { require: createRequire(import.meta.url), module: result, exports: result.exports, process, crypto, URL, URLSearchParams });
  return result.exports;
}

void test('return detail identifies the original order delivery snapshot without changing its amount', async () => {
  const item = { id: 'return-fixture', referenceNumber: 'RETURN-TEST', productName: 'Test product', orderNumber: 'ORDER-TEST', sellerName: 'Test seller', status: 'requested', reason: 'damaged', requestedResolution: 'refund', quantity: 1, itemQuantity: 2, eligibilityDecision: 'manual_review', originalSealIntact: false, lineTotalPaisa: 250000, deliveryChargePaisa: 12345, eligibilityReasonEn: 'Review required', detail: 'Damaged item', customerEmail: 'test@example.invalid', customerPhone: '0000000000', sellerResponse: null, evidence: [], events: [], resolutionOutcome: null, refundStatus: null, refundId: null };
  const loaded = await load('app/admin/cases/returns/[id]/page.tsx', '', {
    'cloudflare:workers': 'exports.env={};',
    'next/navigation': 'exports.notFound=()=>{throw new Error("Unexpected notFound")};',
    '@/lib/auth/staff': 'exports.requireStaffPage=async()=>({id:"staff-test",role:"admin",permissions:["refund.approve.standard"]});',
    '@/lib/db/d1': 'exports.requireDatabase=()=>({prepare(sql){if(!sql.includes("JOIN product_media"))throw new Error("Unexpected read");return {bind(){return {first:async()=>null}}}}});',
    '@/lib/db/repositories/returns': `exports.getOperationsReturnDetail=async()=>(${JSON.stringify(item)});`,
    '@/lib/returns/courier-expenses': 'exports.recordedReturnCourierExpenses=async()=>({needsPricingReconciliation:true,expenses:[{id:"invoice",direction:"outbound",amountPaisa:12000,evidenceReference:"outbound-invoice",claimReference:null}]});',
    '@/lib/db/repositories/form-answers': 'exports.listFormAnswersForSubjectPage=async()=>({answers:[],next:null});',
    '@/lib/forms/access': 'exports.authorizeFormAnswerRead=async()=>true;',
    '@/components/admin/return-case-actions': 'exports.ReturnCaseActions=()=>null;',
  });
  const Page = loaded.default as (props: { params: Promise<{ id: string }> }) => Promise<ReactNode>;
  const html = renderToStaticMarkup(await Page({ params: Promise.resolve({ id: item.id }) }));
  const details = html.match(/<dt\b[^>]*>[\s\S]*?<\/dt>\s*<dd\b[^>]*>[\s\S]*?<\/dd>/g) ?? [];
  const delivery = details.find(value => value.includes('Delivery fee on the original order'));
  assert.ok(delivery, 'Original delivery snapshot label must identify the displayed charge');
  assert.match(delivery, /<dd\b[^>]*>NPR(?:\s|\u00a0)123\.45<\/dd>/);
  assert.doesNotMatch(html, /Delivery paid/);
  assert.match(html, /Ask a Super Admin to check the saved customer price/);
  assert.match(html, /outbound-invoice/);
});

void test('return action fields associate distinct labels with input, select and textarea while preserving control props', async () => {
  const loaded = await load('components/admin/return-case-actions.tsx', '\nexport { Field as Tested };', {
    'next/navigation': 'exports.useRouter=()=>({refresh(){}});',
  });
  const Field = loaded.Tested as ComponentType<{ label: string; children?: ReactNode }>;
  const html = renderToStaticMarkup(createElement('form', {}, ...['input', 'select', 'textarea'].map((tag, index) =>
    createElement(Field, { key: tag, label: `Evidence ${tag}` }, createElement(tag, { required: true, name: `evidence-${index}`, disabled: true, ...(tag === 'input' ? { type: 'number', min: 0, max: 5, defaultValue: 2 } : {}) }))
  )));
  const labels = html.match(/<label\b[^>]*>[\s\S]*?<\/label>/g) ?? [];
  assert.equal(labels.length, 3);
  const ids: string[] = [];
  for (const [index, tag] of ['input', 'select', 'textarea'].entries()) {
    const label = labels[index];
    const control = html.match(new RegExp(`<${tag}\\b[^>]*>`))?.[0];
    assert.ok(control);
    const associatedId = label.match(/\bfor="([^"]+)"/)?.[1];
    const wrapped = new RegExp(`<${tag}\\b`).test(label);
    assert.ok(wrapped || (associatedId && control.includes(`id="${associatedId}"`)), `${tag} must have an associated visible label`);
    if (associatedId) ids.push(associatedId);
    assert.match(control, /required=""/);
    assert.match(control, /disabled=""/);
    assert.match(control, new RegExp(`name="evidence-${index}"`));
  }
  assert.equal(new Set(ids).size, ids.length, 'Labels must not collide');
  assert.match(html, /type="number"/);
  assert.match(html, /min="0"/);
  assert.match(html, /max="5"/);
  assert.match(html, /value="2"/);
});

void test('return decisions show the next required field and cannot close before arrival, inspection and replacement delivery', async () => {
  const loaded = await load('components/admin/return-case-actions.tsx', '', {
    'next/navigation': 'exports.useRouter=()=>({refresh(){}});',
    '@/components/forms/form-config-client': 'exports.usePublishedFormConfig=()=>({canSubmit:true,config:{formId:"staff.return-case-action",version:1,fields:[]}});',
  });
  const Controls = loaded.ReturnCaseActions as ComponentType<Record<string,unknown>>;
  const render = (props: Record<string,unknown>) => renderToStaticMarkup(createElement(Controls, {
    actorId:'staff-fixture', id:'fixture', canApproveStandard:true, canManageParcels:true, role:'admin',
    quantity:1, status:'received', outcome:'replacement', refundStatus:null, ...props,
  }));
  const decision = render({status:'requested',outcome:null,variationCheck:{sellerResponded:false}});
  assert.match(decision, /Private note/);
  assert.match(decision, /Customer message/);
  assert.match(decision, /Add a private note of at least 8 characters for staff/);
  assert.doesNotMatch(decision, /<form[^>]*hidden/);
  const parcel = { inspected:0, waived:0, restocked:0, delivered:false };
  const unchecked = render({handling:parcel});
  assert.match(unchecked, /record what happened to each returned item/);
  assert.match(unchecked, /href="#return-handling"/);
  assert.match(unchecked, /<button[^>]+disabled=""[^>]*>Complete replacement/);
  const checked = render({handling:{ ...parcel, inspected:1 }});
  assert.match(checked, /confirm the replacement was delivered/);
  const delivered = render({handling:{ ...parcel, inspected:1, delivered:true, deliveredReference:'TRACK-FIXTURE-1' }});
  assert.match(delivered, /<input[^>]+readonly=""[^>]+value="TRACK-FIXTURE-1"/i);
  const noApproval = render({status:'pending_high_value_approval',canApproveStandard:false,canManageParcels:false});
  assert.match(noApproval, /staff member with the Refunds job/);
  assert.match(render({status:'pending_high_value_approval',canApproveLarge:true}), /<form/);
  const own=render({status:'pending_high_value_approval',ownCase:true,canApproveLarge:true,canApproveStandard:false});
  assert.match(own,/Ask a Super Admin/);
  assert.doesNotMatch(own,/<form/);
  assert.doesNotMatch(noApproval, /<form|href="#return-handling"/);
  assert.doesNotMatch(render({status:'resolved'}), /<form/);
});
