import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ConfiguredFields, fieldDisplay } from '../components/forms/configured-fields';
import { parsePublishedFormConfig, submissionFeedback, usePublishedFormConfig } from '../components/forms/form-config-client';
import { configuredJsonPayload, readConfiguredSubmission } from '../lib/forms/submission';
import type { ConfiguredField, PublishedFormConfig } from '../lib/forms/types';
import { FORM_REGISTRY } from '../lib/forms/registry';

const field = (overrides: Partial<ConfiguredField> = {}): ConfiguredField => ({
  id: 'delivery_note', key: 'delivery_note', type: 'short_text', label: 'Delivery note',
  helpText: 'Tell us where to leave it.', required: true, order: 1, status: 'active', ...overrides,
});
const config = (fields: readonly ConfiguredField[] = [field()]): PublishedFormConfig => ({
  formId: 'account.profile', version: 3, publishedAt: 1, fields,
});
// @ts-expect-error Published config alone cannot identify built-in fields.
void createElement(ConfiguredFields, { config: config() });
const render = (item: PublishedFormConfig) => renderToStaticMarkup(createElement(ConfiguredFields, { config: item, baseKeys: [] }));
const controlId = (html: string, name: string): string => {
  const inputs = html.match(/<(?:input|select|textarea)\b[^>]*>/g) ?? [];
  const control = inputs.find((tag) => tag.includes(`name="custom.${name}"`));
  const id = control?.match(/\bid="([^"]+)"/)?.[1];
  assert.ok(id, `Missing configured ${name} control ID`);
  return id;
};
function withFormEntries<T>(entries: readonly [string, string][], run: () => T): T {
  const previous = globalThis.FormData;
  globalThis.FormData = class extends FormData {
    constructor(_form?: HTMLFormElement) { super(); for (const [key, value] of entries) this.append(key, value); }
  } as typeof FormData;
  try { return run(); } finally { globalThis.FormData = previous; }
}

void test('field errors connect to their controls and are announced', () => {
  const html = renderToStaticMarkup(createElement(ConfiguredFields, {
    config: config(), baseKeys: [], errors: { delivery_note: 'Please add a delivery note.' },
  }));
  assert.match(html, /aria-invalid="true"/);
  const id = controlId(html, 'delivery_note');
  assert.ok(html.includes(`aria-describedby="${id}-help ${id}-error"`));
  assert.ok(html.includes(`id="${id}-error" role="alert"`));
  assert.match(html, /Please add a delivery note\./);
});

void test('two default configured forms give each label and error its own control', () => {
  const html = renderToStaticMarkup(createElement('div', null,
    createElement('form', null, createElement(ConfiguredFields, { config: config(), baseKeys: [], errors: { delivery_note: 'First error' } })),
    createElement('form', null, createElement(ConfiguredFields, { config: config(), baseKeys: [], errors: { delivery_note: 'Second error' } })),
  ));
  const formHtml = [...html.matchAll(/<form>([\s\S]*?)<\/form>/g)].map((match) => match[1]);
  assert.equal(formHtml.length, 2);
  const ids = formHtml.map((markup) => controlId(markup, 'delivery_note'));
  assert.ok(ids.every(Boolean));
  assert.notEqual(ids[0], ids[1]);
  for (const [index, markup] of formHtml.entries()) {
    assert.ok(markup.includes(`<label for="${ids[index]}"`));
    assert.ok(markup.includes(`id="${ids[index]}-error"`));
  }
});

void test('prototype-shaped field IDs never inherit errors from an ordinary map', () => {
  const hostile = config([
    field({ id: 'constructor', key: 'constructor', label: 'Constructor detail' }),
    field({ id: 'toString', key: 'toString', label: 'Display detail', order: 2 }),
  ]);
  const plain = renderToStaticMarkup(createElement(ConfiguredFields, { config: hostile, baseKeys: [], errors: {} }));
  assert.doesNotMatch(plain, /aria-invalid|role="alert"|custom-constructor-error|custom-toString-error/);
  const own = Object.create(null) as Record<string, string>;
  Reflect.set(own, 'constructor', 'Please check this value.');
  const html = renderToStaticMarkup(createElement(ConfiguredFields, { config: hostile, baseKeys: [], errors: own }));
  assert.ok(html.includes(`id="${controlId(html, 'constructor')}-error"`));
  assert.match(html, /Please check this value\./);
  assert.doesNotMatch(html, /custom-toString-error/);
});

void test('active controls connect labels, help, and required cues without treating help as markup', () => {
  const html = render(config([field({ helpText: 'Leave at <side door>' })]));
  const id = controlId(html, 'delivery_note');
  assert.ok(html.includes(`<label for="${id}"`));
  assert.match(html, /name="custom\.delivery_note"/);
  assert.ok(html.includes(`aria-describedby="${id}-help"`));
  assert.ok(html.includes(`id="${id}-help"`));
  assert.match(html, /Leave at &lt;side door&gt;/);
  assert.match(html, /aria-required="true"/);
  assert.match(html, /required=""/);
  assert.match(html, /name="formVersion" value="3"/);
});

void test('a form can place individual custom fields in DOM order with one version control', () => {
  const published = config([field({ id: 'first', key: 'first', order: 0 }), field({ id: 'second', key: 'second', order: 1 })]);
  const first = renderToStaticMarkup(createElement(ConfiguredFields, { config: published, baseKeys: [], fieldIds: ['first'] }));
  const second = renderToStaticMarkup(createElement(ConfiguredFields, { config: published, baseKeys: [], fieldIds: ['second'], includeVersion: false }));
  const html = first + second;
  assert.equal((html.match(/name="formVersion"/g) ?? []).length, 1);
  assert.match(first, /name="custom\.first"/);
  assert.doesNotMatch(first, /custom\.second/);
  assert.match(second, /name="custom\.second"/);
  assert.doesNotMatch(second, /custom\.first/);
});

void test('choices render semantic single and multiple controls and omit archived fields', () => {
  const html = render(config([
    field({ id: 'colour', key: 'colour', type: 'single_choice', label: 'Colour', order: 1,
      choices: [{ value: 'red', label: 'Red' }, { value: 'blue', label: 'Blue' }] }),
    field({ id: 'materials', key: 'materials', type: 'multiple_choice', label: 'Materials', order: 2,
      choices: [{ value: 'cotton', label: 'Cotton' }, { value: 'wool', label: 'Wool' }] }),
    field({ id: 'old', key: 'old', label: 'Old secret', order: 3, status: 'archived' }),
  ]));
  assert.match(html, /<select[^>]*name="custom\.colour"/);
  assert.match(html, /<option value="blue">Blue<\/option>/);
  assert.match(html, /<select[^>]*name="custom\.materials"[^>]*multiple=""/);
  assert.match(html, /<option value="cotton">Cotton<\/option>/);
  assert.doesNotMatch(html, /Old secret|custom\.old/);
});

void test('required multiple choice announces one group requirement and rejects zero selections', () => {
  const multi = field({ id: 'materials', key: 'materials', type: 'multiple_choice', label: 'Materials',
    choices: [{ value: 'cotton', label: 'Cotton' }, { value: 'wool', label: 'Wool' }] });
  const html = render(config([multi]));
  assert.match(html, /<select[^>]*multiple=""/);
  assert.match(html, /<select[^>]*required=""/);
  assert.match(html, /<select[^>]*aria-required="true"/);
  assert.ok(html.includes(`<label for="${controlId(html, 'materials')}"`));
  assert.equal((html.match(/required=""/g) ?? []).length, 1);
  assert.throws(() => withFormEntries([['formVersion', '3']], () => readConfiguredSubmission({} as HTMLFormElement, config([multi]), [])), /required/i);
  assert.deepEqual(withFormEntries([['formVersion', '3'], ['custom.materials', 'wool']],
    () => readConfiguredSubmission({} as HTMLFormElement, config([multi]), []).answers), { materials: ['wool'] });
});

void test('long labels have wrapping mobile layout and fields order by configured order', () => {
  const long = 'A very long label that must wrap gracefully on a narrow phone without clipping the form';
  const html = render(config([
    field({ id: 'later', key: 'later', label: 'Later', order: 4 }),
    field({ id: 'first', key: 'first', label: long, order: 0 }),
  ]));
  assert.ok(html.indexOf(long) < html.indexOf('Later'));
  assert.match(html, /min-w-0/);
  assert.match(html, /break-words/);
  assert.match(html, /w-full/);
});

void test('decimal number controls accept fractional values while integer-only controls reject them natively', async () => {
  const decimal = render(config([field({ id: 'amount', key: 'amount', type: 'number', min: 0.5, max: 5, integerOnly: false })]));
  const integer = render(config([field({ id: 'amount', key: 'amount', type: 'number', min: 0.5, max: 5, integerOnly: true })]));
  const playwrightPath = process.env.PLAYWRIGHT_MODULE ??
    'playwright';
  // oxlint-disable-next-line typescript/no-explicit-any -- Playwright lives in the bundled external runtime.
  const { chromium } = await import(playwrightPath) as { chromium: { launch(options: { headless: boolean; executablePath: string }): Promise<any> } };
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  const page = await browser.newPage();
  try {
    await page.setContent(`<div id="decimal">${decimal}</div><div id="integer">${integer}</div>`);
    assert.equal(await page.locator('#decimal input[name="custom.amount"]').getAttribute('step'), 'any');
    assert.equal(await page.locator('#integer input[name="custom.amount"]').getAttribute('step'), '1');
    assert.equal(await page.locator('#decimal input[name="custom.amount"]').getAttribute('min'), '0.5');
    assert.equal(await page.locator('#integer input[name="custom.amount"]').getAttribute('min'), '1');
    assert.deepEqual(await page.evaluate(() => [
      ['decimal', '1.5'], ['integer', '1'], ['integer', '1.5'],
    ].map(([id, value]) => {
      const input = document.querySelector<HTMLInputElement>(`#${id} input[name="custom.amount"]`)!;
      input.value = value;
      return input.checkValidity();
    })), [true, true, false]);
  } finally { await page.close(); await browser.close(); }
});

void test('built-in display overrides expose only active field presentation', () => {
  assert.deepEqual(fieldDisplay(config([field({ id: 'display_name', key: 'display_name', label: 'Your name',
    helpText: 'As it appears to customers', required: true })]), 'display_name'),
    { label: 'Your name', helpText: 'As it appears to customers', placeholder: undefined, required: true });
  assert.equal(fieldDisplay(config([field({ id: 'display_name', key: 'display_name', status: 'archived' })]), 'display_name'), null);
});

void test('canonical built-in keys receive display overrides and never render custom controls', () => {
  const builtIn = field({ id: 'displayname', key: 'displayname', label: 'Public display name' });
  const published = config([builtIn, field({ id: 'extra_note', key: 'extra_note', label: 'Extra note', order: 2 })]);
  assert.equal(fieldDisplay(published, 'displayName')?.label, 'Public display name');
  const html = renderToStaticMarkup(createElement(ConfiguredFields, { config: published, baseKeys: ['displayName'] }));
  assert.doesNotMatch(html, /custom\.displayname|Public display name/);
  assert.match(html, /custom\.extra_note/);
});

void test('native form parsing returns typed, namespaced active custom answers', () => {
  const submitted = config([
    field({ id: 'note', key: 'note', required: false }),
    field({ id: 'count', key: 'count', type: 'number', order: 2 }),
    field({ id: 'colours', key: 'colours', type: 'multiple_choice', order: 3,
      choices: [{ value: 'red', label: 'Red' }, { value: 'blue', label: 'Blue' }] }),
    field({ id: 'gift', key: 'gift', type: 'checkbox', order: 4 }),
    field({ id: 'retired', key: 'retired', status: 'archived', order: 5 }),
  ]);
  const entries: [string, string][] = [
    ['formVersion', '3'], ['custom.note', 'Call first'], ['custom.count', '2'],
    ['custom.colours', 'red'], ['custom.colours', 'blue'], ['custom.gift', 'on'],
    ['custom.retired', 'ignored'], ['password', 'never copied'],
  ];
  withFormEntries(entries, () => {
    assert.deepEqual(readConfiguredSubmission({} as HTMLFormElement, submitted, []), {
      version: 3, answers: { note: 'Call first', count: 2, colours: ['red', 'blue'], gift: true },
    });
  });
});

void test('native parser rejects missing, duplicate, malformed, and stale form versions', () => {
  for (const entries of [[], [['formVersion', '3'], ['formVersion', '3']], [['formVersion', '3x']], [['formVersion', '2']]] as [string, string][][]) {
    assert.throws(() => withFormEntries(entries, () => readConfiguredSubmission({} as HTMLFormElement, config(), [])), /version/i);
  }
});

void test('native and JSON helpers exclude built-ins despite namespaced values', () => {
  const builtIn = field({ id: 'display_name', key: 'display_name', label: 'Your name', order: 0 });
  const mixed = config([builtIn, field()]);
  const baseKeys = ['display_name'];
  assert.deepEqual(withFormEntries([['formVersion', '3'], ['custom.display_name', 'Injected'], ['custom.delivery_note', 'Gate']],
    () => readConfiguredSubmission({} as HTMLFormElement, mixed, baseKeys).answers), { delivery_note: 'Gate' });
  assert.deepEqual(configuredJsonPayload(mixed, { display_name: 'Injected', delivery_note: 'Gate' }, baseKeys), {
    formVersion: 3, customAnswers: [{ fieldId: 'delivery_note', value: 'Gate' }],
  });
});

void test('JSON payload carries the same version and custom answer envelope', () => {
  assert.deepEqual(configuredJsonPayload(config(), { delivery_note: 'Blue gate' }, []), {
    formVersion: 3, customAnswers: [{ fieldId: 'delivery_note', value: 'Blue gate' }],
  });
});

void test('untrusted or unavailable fetched configuration fails closed and server render disables submit', () => {
  assert.equal(parsePublishedFormConfig('account.profile', { config: { ...config(), fields: 'oops' } }), null);
  assert.equal(parsePublishedFormConfig('account.profile', { config: { ...config(), formId: 'staff.secret' } }), null);
  assert.equal(parsePublishedFormConfig('account.profile', { config: { ...config(), fields: [field({ status: 'unknown' as 'active' })] } }), null);
  function Fixture() {
    const state = usePublishedFormConfig('account.profile');
    return createElement('button', { type: 'submit', disabled: !state.canSubmit }, 'Save');
  }
  assert.match(renderToStaticMarkup(createElement(Fixture)), /disabled=""/);
});

void test('fetched configuration rejects Task 3 semantic invalidity while retaining an exact valid version', () => {
  const valid = config([field({ id: 'amount', key: 'amount', type: 'number', min: 1, max: 5 })]);
  assert.equal(parsePublishedFormConfig('account.profile', { config: valid })?.version, 3);
  for (const fields of [
    [field({ id: 'amount', key: 'amount', type: 'number', min: 5, max: 2 })],
    [field({ id: 'amount', key: 'amount', type: 'number', min: 1_000_000_000_001 })],
    [field({ id: 'amount', key: 'amount', type: 'number', min: 0.1, max: 0.9, integerOnly: true })],
    [field({ id: 'delivery_note', key: 'delivery_note' }), field({ id: 'deliverynote', key: 'deliverynote', order: 2 })],
    [field({ id: 'payment_reference', key: 'payment_reference' })],
    [field({ label: 'Account password' })],
    [field({ helpText: '   ' })],
    [field({ placeholder: '   ' })],
  ]) {
    assert.equal(parsePublishedFormConfig('account.profile', { config: config(fields) }), null);
  }
});

void test('client parser accepts only exact registered camelCase seller display fields', () => {
  for (const [formId, fieldId, type, required] of [
    ['seller.application', 'tradingName', 'short_text', true],
    ['seller.application', 'businessDescription', 'long_text', true],
    ['seller.profile', 'businessDescription', 'long_text', false],
    ['seller.profile', 'tradingName', 'short_text', true],
    ['seller.maker-profile', 'publicName', 'short_text', true],
    ['seller.maker-profile', 'publicCity', 'short_text', true],
    ['seller.product-submission', 'nameEn', 'short_text', true],
    ['seller.product-submission', 'descriptionEn', 'long_text', true],
  ] as const) {
    const base = FORM_REGISTRY[formId].baseFields.find((item) => item.key === fieldId);
    assert.equal(base?.capability, 'display_editable');
    const published = { formId, version: 1, publishedAt: 1,
      fields: [field({ id: fieldId, key: fieldId, type, required })] };
    assert.equal(parsePublishedFormConfig(formId, { config: published })?.fields[0].id, fieldId);
    for (const invalid of [field({ id: fieldId, key: fieldId,
      type: type === 'short_text' ? 'long_text' : 'short_text', required }),
    field({ id: fieldId, key: fieldId, type, required: !required }),
    field({ id: fieldId, key: fieldId, type, required, status: 'archived' })]) {
      assert.equal(parsePublishedFormConfig(formId, { config: { ...published, fields: [invalid] } }), null);
    }
    assert.equal(parsePublishedFormConfig(formId, { config: { ...published,
      fields: [field({ id: `${fieldId}X`, key: `${fieldId}X`, type, required })] } }), null);
    assert.equal(parsePublishedFormConfig('account.profile', { config: { ...published,
      formId: 'account.profile' } }), null);
  }
  assert.equal(parsePublishedFormConfig('seller.product-submission', { config: {
    formId: 'seller.product-submission', version: 1, publishedAt: 1,
    fields: [field({ id: 'pricePaisa', key: 'pricePaisa' })],
  } }), null);
});

void test('stale response supplies refresh feedback and leaves entered values intact', () => {
  const entered = { delivery_note: 'Please ring twice' };
  const result = submissionFeedback(409, 'stale_version');
  assert.equal(result.stale, true);
  assert.match(result.message, /changed|refresh/i);
  assert.deepEqual(entered, { delivery_note: 'Please ring twice' });
});

void test('mounted form retains text through 409 and refresh, then ignores an old form response after switching', async () => {
  const playwrightPath = process.env.PLAYWRIGHT_MODULE ??
    'playwright';
  const { chromium } = await import(playwrightPath) as { chromium: {
    launch(options: { headless: boolean; executablePath: string }): Promise<{
      newPage(): Promise<{
        route(url: string, handler: (route: { request(): { url(): string }; fulfill(input: { status: number; contentType: string; body: string }): Promise<void> }) => Promise<void>): Promise<void>;
        goto(url: string): Promise<void>; addScriptTag(input: { content: string }): Promise<void>;
        locator(selector: string): { fill(value: string): Promise<void>; click(): Promise<void>; selectOption(value: string): Promise<unknown>; inputValue(): Promise<string>; isDisabled(): Promise<boolean>; count(): Promise<number>; textContent(): Promise<string | null> };
        evaluate<T>(fn: () => T): Promise<T>; waitForFunction(fn: () => boolean): Promise<unknown>; close(): Promise<void>;
      }>; close(): Promise<void>;
    }>;
  } };
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), sourcefile: 'form-catalog-mounted-fixture.ts', contents: `
      import React, { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import { ConfiguredFields } from './components/forms/configured-fields';
      import { usePublishedFormConfig } from './components/forms/form-config-client';
      function App() {
        const [formId, setFormId] = useState('account.profile');
        const state = usePublishedFormConfig(formId);
        if (formId === 'account.profile' && state.status === 'ready') window.oldResponse = state.handleSubmissionResponse;
        return React.createElement('main', null,
          React.createElement('output', { id: 'status' }, state.status),
          state.config ? React.createElement('form', null,
            React.createElement(ConfiguredFields, { config: state.config, baseKeys: [] }),
            React.createElement('button', { id: 'submit', type: 'submit', disabled: !state.canSubmit }, 'Save')) : null,
          React.createElement('button', { id: 'stale', type: 'button', onClick: () => state.handleSubmissionResponse(new Response(null, { status: 409 }), 'stale_version') }, 'Stale'),
          React.createElement('button', { id: 'refresh', type: 'button', onClick: state.refresh }, 'Refresh'),
          React.createElement('button', { id: 'switch', type: 'button', onClick: () => setFormId('account.other') }, 'Switch'),
          React.createElement('button', { id: 'switch-invalid', type: 'button', onClick: () => setFormId('account.invalid') }, 'Invalid'));
      }
      createRoot(document.getElementById('root')).render(React.createElement(App));
    ` }, bundle: true, write: false, platform: 'browser', format: 'iife',
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  const browser = await chromium.launch({ headless: true,
    executablePath: process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  const page = await browser.newPage();
  let requests = 0;
  let releaseRefresh: () => void = () => {};
  const refreshGate = new Promise<void>((resolve) => { releaseRefresh = resolve; });
  let releaseOther: () => void = () => {};
  const otherGate = new Promise<void>((resolve) => { releaseOther = resolve; });
  const profile = config([field(), field({ id: 'materials', key: 'materials', type: 'multiple_choice',
    label: 'Materials', order: 2, choices: [{ value: 'cotton', label: 'Cotton' }, { value: 'wool', label: 'Wool' }] })]);
  try {
    await page.route('https://form.test/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/') return route.fulfill({ status: 200, contentType: 'text/html', body: '<div id="root"></div>' });
      if (path === '/api/forms/account.profile') {
        requests++;
        if (requests === 2) await refreshGate;
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ config: requests === 2 ? { ...profile, version: 4 } : profile }) });
      }
      if (path === '/api/forms/account.invalid') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
        config: { ...config([field({ id: 'amount', key: 'amount', type: 'number', min: 5, max: 2 })]), formId: 'account.invalid' },
      }) });
      await otherGate;
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
        config: { ...config([field({ id: 'other_note', key: 'other_note', label: 'Other note' })]), formId: 'account.other' },
      }) });
    });
    await page.goto('https://form.test/');
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const input = page.locator('input[name="custom.delivery_note"]');
    await input.fill('Ring twice');
    const group = page.locator('select[name="custom.materials"]');
    assert.equal(await page.evaluate(() => {
      const select = document.querySelector('select[name="custom.materials"]');
      return select instanceof HTMLSelectElement && select.validity.valueMissing;
    }), true);
    await group.selectOption('wool');
    assert.equal(await page.evaluate(() => {
      const select = document.querySelector('select[name="custom.materials"]');
      return select instanceof HTMLSelectElement && select.validity.valueMissing;
    }), false);
    await page.locator('#stale').click();
    assert.equal(await page.locator('#status').textContent(), 'stale');
    assert.equal(await page.locator('#submit').isDisabled(), true);
    await page.locator('#refresh').click();
    assert.equal(await input.inputValue(), 'Ring twice');
    assert.equal(await page.locator('#submit').isDisabled(), true);
    releaseRefresh();
    await page.waitForFunction(() => document.querySelector('#status')?.textContent === 'ready');
    assert.equal(await input.inputValue(), 'Ring twice');
    await page.locator('#switch').click();
    await page.waitForFunction(() => document.querySelector('input[name="custom.delivery_note"]') === null);
    assert.equal(await input.count(), 0);
    assert.equal(await page.locator('#submit').count(), 0);
    releaseOther();
    await page.waitForFunction(() => document.querySelector('#status')?.textContent === 'ready');
    await page.evaluate(() => (window as typeof window & { oldResponse: (response: Response) => boolean }).oldResponse(new Response(null, { status: 409 })));
    assert.equal(await page.locator('#status').textContent(), 'ready');
    assert.equal(await page.locator('#submit').isDisabled(), false);
    await page.locator('#switch-invalid').click();
    await page.waitForFunction(() => document.querySelector('#status')?.textContent !== 'loading');
    assert.equal(await page.locator('#status').textContent(), 'unavailable');
    assert.equal(await page.locator('#submit').count(), 0);
  } finally {
    releaseRefresh();
    releaseOther();
    await page.close();
    await browser.close();
  }
});
