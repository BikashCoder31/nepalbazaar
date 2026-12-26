import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { build } from 'esbuild';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';

void test('registration restores partial answers and files after reopening and submits with optional fields empty', async () => {
  const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
  const bundle = await build({ stdin: { loader: 'tsx', resolveDir: process.cwd(), sourcefile: 'seller-registration-browser-fixture.tsx', contents: `
    import React from 'react'; import {createRoot} from 'react-dom/client';
    import {SellerRegistrationIntakeForm} from './components/seller/seller-registration-intake-form';
    import {MANAGED_SUPPLIER_AGREEMENT_VERSION} from './lib/sellers/managed-identity';
    const managedTerms = {version:MANAGED_SUPPLIER_AGREEMENT_VERSION,platformRetentionBps:1200,context:'fictional-agreement-context'};
    const registeredTerms = {percent:12, context:'fictional-business-terms'};
    const locked = location.pathname === '/locked' || location.pathname === '/older';
    const answers = {province:['Bagmati'],district:['Kathmandu'],municipality:['Kathmandu'],pickupAddress:['Saved pickup'],returnAddress:['Saved pickup'],
      ...(locked ? {hasBusinessTaxRegistration:['yes']} : {}), ...(location.pathname === '/locked' ? {applicantType:['partnership']} : {})};
    const initial = location.pathname === '/dashboard' || locked ? { version:1, answers, documents:{}, missing:[] } : undefined;
    createRoot(document.getElementById('root')).render(<SellerRegistrationIntakeForm accountId="test-owner" accountEmail="fictional@local.hastabazaar.test"
      wizard={location.pathname === '/registered'} verifiedEmails={['fictional@local.hastabazaar.test']} lockedFields={locked ? ['applicantType'] : []}
      managedTerms={managedTerms} registeredTerms={registeredTerms} initial={initial} />);
  ` }, bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{ name: 'fixture-navigation', setup(builder) {
      builder.onResolve({ filter: /^next\/(navigation|link)$/ }, args => ({ path: args.path, namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: args.path.endsWith('navigation')
        ? 'export const useRouter=()=>({refresh(){}});'
        : 'import React from "react"; export default function Link(props){return React.createElement("a",props)}', resolveDir: process.cwd() }));
    } }] });
  const browser = await chromium.launch({ headless: true, args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND'], executablePath: process.env.CHROME_PATH });
  const page = await browser.newPage();
  let draft = null; let submitted = null; let submissionMethod = null; const files = new Map();
  const config = { formId: 'seller.application', version: 1, publishedAt: 1, fields: [
    { id:'additional_note',key:'additional_note',type:'short_text',label:'Additional note',required:true,order:1,status:'active' },
    { id:'contact_later',key:'contact_later',type:'checkbox',label:'Contact later',required:true,order:2,status:'active' },
  ] };
  await page.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== 'https://registration.test') return route.abort('blockedbyclient');
    const json = body => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (url.pathname.startsWith('/api/forms/')) return json({ config });
    if (url.pathname === '/api/seller-applications/draft') {
      assert.equal(request.headers()['x-draft-account'], 'test-owner');
      if (url.searchParams.has('file')) return route.fulfill({ status:200,body:files.get(url.searchParams.get('file')) });
      if (request.method() === 'GET') return json({ draft });
      if (request.method() === 'DELETE') {
        assert.equal(request.headers()['if-match'], draft?.revision);
        draft = null;
        return json({ deleted:true });
      }
      const data = await new Request(request.url(), { method:'PUT',headers:request.headers(),body:request.postDataBuffer() }).formData();
      const input = JSON.parse(data.get('payload'));
      const savedFiles = Object.fromEntries(Object.entries(input.files).map(([key,id]) => {
        const retained = draft?.files[key];
        assert.equal(retained?.id, id);
        assert.ok(files.has(id));
        return [key,retained];
      }));
      for (const [key,file] of data) if (file instanceof File && file.size) {
        const id = crypto.randomUUID(); files.set(id, Buffer.from(await file.arrayBuffer()));
        savedFiles[key] = { id,name:file.name,type:file.type,size:file.size };
      }
      draft = { revision:input.changeId,attemptId:input.attemptId,formVersion:input.formVersion,answers:input.answers,files:savedFiles,updatedAt:Date.now(),expiresAt:Date.now()+86400000 };
      return json({ draft });
    }
    if (url.pathname === '/api/seller-registrations') {
      submissionMethod = request.method();
      submitted = await new Request(request.url(), { method:submissionMethod,headers:request.headers(),body:request.postDataBuffer() }).formData();
      return json({ applicationReference:'FICTIONAL-TEST',missing:['Complete details later'] });
    }
    return route.fulfill({ status:200,contentType:'text/html',body:'<!doctype html><html><head><style>[data-slot="checkbox"] { display: inline-flex; inline-size: 16px; block-size: 16px; }</style></head><body><div id="root"></div></body></html>' });
  });
  try {
    await page.goto('https://registration.test/'); await page.addScriptTag({ content:bundle.outputFiles[0].text });
    const submit = () => page.getByRole('button', { name:'Submit application',exact:true });
    const saveProgress = () => page.getByRole('button', { name:'Save progress now',exact:true });
    const agreement = () => page.getByRole('checkbox', { name:/I have read and explicitly accept/ });
    const acknowledgement = () => page.locator('input[name="applicationAcknowledgement"]');
    async function acceptCurrentTerms() {
      assert.equal(await submit().isDisabled(), true);
      assert.equal(await agreement().isChecked(), false);
      assert.equal(await acknowledgement().isChecked(), false);
      await agreement().click();
      assert.equal(await submit().isDisabled(), true);
      await acknowledgement().check();
      assert.equal(await submit().isEnabled(), true);
    }
    await page.getByText('Progress saves automatically to your account.', { exact:true }).waitFor();
    assert.equal(await saveProgress().isEnabled(), true);
    assert.equal(await submit().isDisabled(), true);
    assert.equal(await page.locator('[name="phoneCountry"]').inputValue(), 'NP');
    assert.deepEqual(await page.locator('form [required]').evaluateAll(fields => fields.map(field => field.getAttribute('name')).sort()),
      ['applicationAcknowledgement','district','email','managedAgreementAccepted','municipality','pickupAddress','province','returnAddress']);
    assert.equal(await page.locator('[name="bankAccountNumber"],[name="profileImage"],[name="businessDescription"]').count(), 0);
    await page.locator('[name="legalName"]').fill('Fictional Partial Maker');
    const sameAddress = () => page.getByRole('checkbox', { name:'Pickup and return addresses are the same',exact:true });
    assert.equal(await sameAddress().count(), 1);
    await page.locator('[name="province"]').selectOption('Bagmati');
    await page.locator('[name="district"]').selectOption('Kathmandu');
    await page.locator('[name="municipality"]').fill('Kathmandu');
    await page.locator('[name="returnAddress"]').fill('Fictional return location');
    await sameAddress().check();
    assert.equal(await page.locator('[name="pickupAddress"]').inputValue(), 'Fictional return location');
    await page.locator('[name="pickupAddress"]').fill('Fictional shared location');
    assert.equal(await page.locator('[name="returnAddress"]').inputValue(), 'Fictional shared location');
    await page.getByRole('status').filter({ hasText:'Progress saved to your account.' }).waitFor();
    assert.deepEqual(draft.answers.pickupAddress, ['Fictional shared location']);
    assert.deepEqual(draft.answers.returnAddress, ['Fictional shared location']);
    await page.locator('[name="custom.additional_note"]').fill('Saved custom detail');
    await acceptCurrentTerms();
    await page.locator('[name="phone"]').fill('123');
    assert.equal(await page.locator('form').evaluate(form => form.checkValidity()), false);
    await page.locator('[name="phone"]').fill('');
    const fileBytes = Buffer.from('%PDF-1.7\nSynthetic browser fixture');
    await page.locator('[name="representativeIdentity"]').setInputFiles({ name:'fictional.pdf',mimeType:'application/pdf',buffer:fileBytes });
    await saveProgress().click();
    await page.getByText('Saved: fictional.pdf.', { exact:false }).waitFor();
    await page.getByRole('status').filter({ hasText:'Progress saved to your account.' }).waitFor();
    const retainedFile = draft.files.representativeIdentity;
    assert.equal(retainedFile.name, 'fictional.pdf');
    assert.deepEqual(files.get(retainedFile.id), fileBytes);
    await page.reload(); await page.addScriptTag({ content:bundle.outputFiles[0].text });
    await page.getByRole('status').filter({ hasText:'Saved progress restored' }).waitFor();
    await page.getByText('Saved: fictional.pdf.', { exact:false }).waitFor();
    assert.equal(await page.locator('[name="representativeIdentity"]').inputValue(), '');
    assert.equal(await page.locator('[name="legalName"]').inputValue(), 'Fictional Partial Maker');
    assert.equal(await page.locator('[name="custom.additional_note"]').inputValue(), 'Saved custom detail');
    assert.equal(await page.locator('[name="phone"]').inputValue(), '');
    assert.equal(await sameAddress().isChecked(), true);
    assert.equal(await page.locator('[name="returnAddress"]').inputValue(), 'Fictional shared location');
    await sameAddress().uncheck();
    await page.locator('[name="returnAddress"]').fill('Different return location');
    assert.equal(await page.locator('[name="pickupAddress"]').inputValue(), 'Fictional shared location');
    await sameAddress().click();
    const confirmAddress=page.getByRole('dialog',{name:'Use one address?'});
    await confirmAddress.getByRole('button',{name:'Go back'}).click();
    assert.equal(await sameAddress().isChecked(), false);
    assert.equal(await page.locator('[name="returnAddress"]').inputValue(), 'Different return location');
    await sameAddress().click();
    await confirmAddress.getByRole('button',{name:'Use one address'}).click();
    assert.equal(await page.locator('[name="returnAddress"]').inputValue(), 'Fictional shared location');
    await acceptCurrentTerms();
    assert.equal(await page.locator('form').evaluate(form => form.checkValidity()), true);
    assert.equal(await page.locator('body').evaluate(() => Object.values(localStorage).join('').includes('Fictional Partial Maker')), false);
    await submit().click(); await page.getByRole('heading', { name:'Application submitted' }).waitFor();
    assert.equal(submissionMethod, 'POST');
    assert.deepEqual(submitted.getAll('applicantType'), ['individual']);
    assert.equal(submitted.get('phone'), '');
    assert.equal(submitted.get('managedAgreementAccepted'), 'yes');
    assert.equal(submitted.get('managedAgreementContext'), 'fictional-agreement-context');
    assert.equal(submitted.get('applicationAcknowledgement'), 'yes');
    assert.equal(submitted.get('pickupAddress'), 'Fictional shared location');
    assert.equal(submitted.get('returnAddress'), 'Fictional shared location');
    assert.equal(submitted.get('custom.contact_later'), null);
    assert.equal(submitted.get('representativeIdentity').name, 'fictional.pdf');
    assert.deepEqual(Buffer.from(await submitted.get('representativeIdentity').arrayBuffer()), fileBytes);
    assert.equal(draft, null, 'draft is removed only after confirmed submission');
    await page.goto('https://registration.test/dashboard'); await page.addScriptTag({ content:bundle.outputFiles[0].text });
    await page.waitForFunction(() => !document.querySelector('button[type="submit"]').disabled);
    await page.locator('details').filter({has:page.locator('[name="pickupAddress"]')}).locator('summary').first().click();
    assert.equal(await sameAddress().isChecked(), true);
    await page.locator('[name="pickupAddress"]').fill('Updated dashboard location');
    assert.equal(await page.locator('[name="pickupAddress"]').inputValue(), 'Updated dashboard location');
    await sameAddress().uncheck();
    await page.locator('[name="returnAddress"]').fill('Separate dashboard return');
    await page.getByRole('button',{name:'Submit updated details for review',exact:true}).click();
    await page.getByRole('heading',{name:'Registration details saved',exact:true}).waitFor();
    assert.equal(submissionMethod, 'PUT');
    assert.equal(submitted.get('pickupAddress'), 'Updated dashboard location');
    assert.equal(submitted.get('returnAddress'), 'Separate dashboard return');
    assert.equal(submitted.get('revision'), '1');

    const css = (await postcss([tailwind()]).process((await readFile('app/globals.css', 'utf8'))
      .replace("@import 'tailwindcss';", "@import 'tailwindcss' source(none);\n@source '../components';\n@source './sell/apply/page.tsx';"),
      { from: 'app/globals.css' })).css;
    async function openRegistration(path) {
      await page.goto('https://registration.test/' + path);
      await page.addStyleTag({ content:css });
      // Exercise the first frame arriving before a deferred route render.
      if (page.viewportSize().width === 390) await page.evaluate(() => {
        window.requestAnimationFrame = callback => window.setTimeout(() => callback(performance.now()), 0);
      });
      await page.addScriptTag({ content:bundle.outputFiles[0].text });
    }
    const structure = page.getByLabel('Organization structure', { exact:true });
    const next = page.getByRole('button', { name:'Continue', exact:true });
    for (const width of [390, 820, 1366, 1440]) {
      await page.setViewportSize({width, height:844});
      await openRegistration('registered');
      await page.getByRole('radio', {name:'Registered business seller'}).check();
      await next.click();
      await structure.waitFor();
      assert.deepEqual(await structure.locator('option').allTextContents(), [
        'Sole proprietor / individual business', 'Company / organisation', 'Partnership', 'Public Limited', 'Private Limited',
      ]);
      const business = {
        representativeName: 'Fictional Representative', registrationAuthority: 'Example Office',
        registrationNumber: 'EXAMPLE-390', taxRegistrationNumber: '990040390',
      };
      for (const [name, value] of Object.entries(business)) await page.locator('[name="' + name + '"]').fill(value);
      for (const value of ['company','partnership','public_limited','private_limited']) {
        await structure.selectOption(value);
        await page.getByRole('button', {name:'Save progress', exact:true}).click();
        await page.getByText('Progress saved', { exact:true }).waitFor();
        assert.deepEqual(draft.answers.applicantType, [value]);
        await openRegistration('registered');
        await structure.waitFor();
        assert.equal(await structure.inputValue(), value);
        for (const [name, expected] of Object.entries(business)) {
          assert.equal(await page.locator('[name="' + name + '"]').inputValue(), expected, name + ' after reopening');
        }
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'Fits ' + width + 'px');
      }
      if (width === 390) {
        draft = { ...draft, attemptId:'registration_v1_earlier', answers:{ ...draft.answers, applicantType:['partnership'] } };
        await openRegistration('registered');
        await page.locator('details dd').filter({hasText:/^Partnership$/}).waitFor();
        await page.getByRole('button', {name:'Use saved progress', exact:true}).click();
        await structure.waitFor();
        assert.equal(await structure.inputValue(), 'partnership');
        await structure.selectOption('private_limited');
      }
      await next.click();
      await page.locator('[name="province"]').selectOption('Bagmati');
      await page.locator('[name="district"]').selectOption('Kathmandu');
      await page.locator('[name="municipality"]').fill('Kathmandu');
      await page.locator('[name="locality"]').fill('Fictional pickup');
      await page.locator('[name="ward"]').fill('4');
      const pickup=page.locator('[name="pickupAddress"]');
      assert.equal(await pickup.isVisible(),false);
      assert.equal(await pickup.inputValue(),'Fictional pickup, Ward 4, Kathmandu, Kathmandu, Bagmati');
      await page.getByRole('checkbox', { name:'Returns come back to the same address' }).check();
      await next.click();
      await page.getByRole('heading', {name:'Documents', exact:true}).waitFor();
      await next.click();
      await page.getByText('Private Limited', {exact:true}).filter({visible:true}).waitFor();
      await page.getByRole('button', {name:'Change organization structure'}).click();
      await page.waitForFunction(() => document.activeElement?.getAttribute('name') === 'applicantType');
      await structure.selectOption('public_limited');
      await page.getByRole('button', {name:/Agree & submit/}).click();
      await page.locator('[name="acceptedTerms"]').check();
      await acknowledgement().check();
      await submit().click();
      await page.getByRole('heading', {name:'Application sent',exact:true}).waitFor();
      assert.deepEqual(submitted.getAll('applicantType'), ['public_limited']);
      assert.equal(await page.getByText('Public Limited', {exact:true}).count(), 1);
      assert.equal(draft, null);
    }
    for (const [path,expected] of [['locked','partnership'],['older','']]) {
      await openRegistration(path);
      await page.getByRole('status').filter({hasText:'Progress saves automatically'}).waitFor();
      await page.locator('details').filter({has:page.locator('select[name="applicantType"]')}).locator('summary').first().click();
      assert.equal(await structure.isDisabled(), true);
      assert.equal(await structure.inputValue(), expected);
      await page.getByRole('button',{name:'Submit updated details for review',exact:true}).click();
      await page.getByRole('heading',{name:'Registration details saved',exact:true}).waitFor();
      assert.deepEqual(submitted.getAll('applicantType'), [expected]);
    }
  } finally { await browser.close(); }
});
