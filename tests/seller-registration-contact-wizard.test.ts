import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import type { Route } from 'playwright';
import { checkLockedRegistration, continuePackagedRegistration } from '../scripts/testing/registration-browser-fixture.mjs';
import { stubFixtureLink } from './helpers/browser-fixture-link';
import { parseDraftAnswers, type DraftSave, type SellerDraft } from '../lib/sellers/draft-contract';

void test('seller registration requires the selected email and province, and restores private map pins', async () => {
  const origin = 'https://seller-registration-contact.test';
  const email = 'seller@local.hastabazaar.test';
  const position = { latitude: 27.71, longitude: 85.32, accuracy: 12 };
  const bundle = await build({
    stdin: { sourcefile: 'contact-wizard-fixture.tsx', resolveDir: process.cwd(), loader: 'tsx', contents: `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import { SellerRegistrationIntakeForm } from './components/seller/seller-registration-intake-form';
      const submitted = window.location.search === '?submitted';
      const saved = {version:1, answers:{legalName:['Fictional incomplete registration'],hasBusinessTaxRegistration:['yes']},
        documents:{businessRegistration:{name:'fictional-registration.png'}}, missing:[]};
      createRoot(document.getElementById('root')).render(submitted
        ? <SellerRegistrationIntakeForm workspace accountId="seller" accountEmail="seller@local.hastabazaar.test"
          initial={saved} lockedFields={['legalName']} lockedDocumentKinds={['business_registration']} />
        : <SellerRegistrationIntakeForm wizard accountId="seller" accountEmail="${email}"
        verifiedEmails={window.registrationEmailVerified ? ['${email}'] : []} />);
    ` },
    bundle: true, write: false, platform: 'browser', format: 'iife',
    plugins: [{ name: 'contact-wizard', setup(bundler) {
      stubFixtureLink(bundler);
      bundler.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: 'navigation', namespace: 'contact-fixture' }));
      bundler.onResolve({ filter: /^@\/components\/forms\/form-config-client$/ }, () => ({ path: 'form', namespace: 'contact-fixture' }));
      bundler.onLoad({ filter: /.*/, namespace: 'contact-fixture' }, args => ({ loader: 'js', contents: args.path === 'navigation'
        ? 'export function useRouter(){return {refresh(){}}}'
        : `const config={formId:'seller.application',version:1,publishedAt:0,fields:[]};export function usePublishedFormConfig(){return {config,status:'ready',canSubmit:true,message:'',refresh(){},handleSubmissionResponse(){}}}` }));
    } }],
  });
  const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  let saved: SellerDraft | null = null;
  let registrationEmailVerified = false;
  try {
    const page = await browser.newPage({ geolocation: position, permissions: ['geolocation'], viewport: { width: 390, height: 844 } });
    const pickupTiles: string[] = [];
    let mapTilesAvailable = true;
    page.setDefaultTimeout(8000);
    await page.route('**/*', async (route: Route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.hostname === 'tile.openstreetmap.org') {
        pickupTiles.push(url.pathname);
        if (!mapTilesAvailable) return route.abort();
        return route.fulfill({ contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip/kAAAAASUVORK5CYII=', 'base64') });
      }
      if (url.origin !== origin) return route.abort();
      const json = (value: unknown, status = 200) => route.fulfill({ json: value, status });
      if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><title>Contact wizard test</title><div id="root"></div>
        <script>window.registrationEmailVerified = ${registrationEmailVerified}</script><script src="/fixture.js"></script>` });
      if (url.pathname === '/fixture.js') return route.fulfill({ contentType: 'text/javascript', body: bundle.outputFiles[0].text });
      if (url.pathname === '/api/seller-registrations/email') {
        const command = request.postDataJSON();
        assert.equal(command.email, email);
        if (command.action === 'request') return json({ token: 'fictional-token' });
        if (command.code !== '123456') return json({ error: 'Incorrect verification code.' }, 400);
        registrationEmailVerified = true;
        return json({ verified: true });
      }
      if (url.pathname === '/api/seller-applications/draft') {
        if (request.method() === 'PUT') {
          const form = await new Request(request.url(), { method: 'POST',
            headers: { 'content-type': request.headers()['content-type'] }, body: new Uint8Array(request.postDataBuffer()!) }).formData();
          const payload = form.get('payload');
          assert.ok(typeof payload === 'string');
          const input = JSON.parse(payload) as DraftSave;
          saved = { ...input, revision: input.changeId, answers: parseDraftAnswers(input.answers, []), files: {}, updatedAt: 1, expiresAt: Date.now() + 60_000 };
        }
        return json({ draft: saved });
      }
      return route.abort();
    });
    await page.goto(origin);
    const heading = page.getByRole('heading', { name: 'Contact & pickup', exact: true });
    const nav = page.getByRole('navigation', { name: 'Application steps' });
    const next = page.getByRole('button', { name: 'Continue', exact: true });
    await page.getByRole('radio', { name: 'Sell through Hastabazaar', exact: true }).check();
    await next.click();
    await page.getByRole('heading', { name: 'Your business', exact: true }).waitFor();
    await next.click();
    await heading.waitFor();
    const province = page.getByLabel('Province', { exact: true });
    assert.equal(await province.locator('option').filter({ hasText: 'Add later' }).count(), 0);
    assert.equal(await province.locator('option').filter({ hasText: 'Select province' }).isDisabled(), true);
    assert.equal(await nav.getByRole('button', { name: /Documents/ }).isDisabled(), true);
    assert.equal(await next.isDisabled(), true);
    assert.equal(await page.getByLabel('Full pickup address', { exact: true }).isVisible(),false);
    await page.getByLabel('Municipality', { exact: true }).press('Enter');
    assert.equal(await heading.isVisible(), true);

    await page.getByRole('button', { name: 'Send code', exact: true }).click();
    const code = page.getByLabel('Email verification code');
    await code.fill('000000');
    await code.press('Enter');
    await page.getByText('Incorrect verification code.', { exact: true }).waitFor();
    assert.equal(await next.isDisabled(), true);
    await code.fill('123456');
    await code.press('Enter');
    await page.getByText('Email verified for seller updates.', { exact: true }).waitFor();
    assert.equal(await next.isDisabled(), true);
    const address = 'Fictional Tole, Ward 4, near the sample hall, Kathmandu, Bagmati, Nepal';
    await page.getByRole('button',{name:'Use a different pickup address'}).click();
    await page.getByLabel('Full pickup address', { exact: true }).fill(address);
    const mapStyles = await readFile('components/delivery/map.css', 'utf8');
    const fixtureStyles = `${mapStyles}
      [data-slot="dialog-overlay"] { position: fixed; inset: 0; z-index: 50; }
      [data-slot="dialog-content"] { position: fixed; inset: 0; z-index: 50; overflow: auto; background: white; }
      [aria-label="Return location map"], [aria-label="Pickup location map"] { height: 240px; width: 100%; }
    `;
    await page.addStyleTag({ content: fixtureStyles });
    const district = page.getByLabel('District', { exact: true });
    assert.equal(await district.evaluate((control: Element) => control.tagName), 'SELECT', 'districts are selectable without typing');
    assert.equal(await district.isDisabled(), true, 'choose a province before selecting a district');
    const municipality = page.getByLabel('Municipality', { exact: true });
    const pickup = page.getByRole('region', { name: 'Pickup map pin (optional)' });
    const storedPin = page.locator('input[name="pickupMapPin"]');
    const editor = page.getByRole('dialog', { name: 'Mark the pickup entrance' });
    const confirm = editor.getByRole('button', { name: 'Confirm pickup pin' });
    await pickup.getByRole('button', { name: 'Use my location', exact: true }).click({ timeout: 3000 });
    await editor.getByText(/estimated accuracy 12 m/i).waitFor();
    assert.equal(await storedPin.inputValue(), '', 'GPS sets a draft pin until confirmation');
    await confirm.click();
    await pickup.getByText('Pickup pin added', { exact: true }).waitFor();
    assert.deepEqual(JSON.parse(await storedPin.inputValue()), position);
    const suggestions = pickup.getByRole('region', { name: 'Suggested pickup address' });
    const pickupDisclosure = suggestions.getByText('Address suggestions', { exact: true });
    const fillEmptyFields = suggestions.getByRole('button', { name: 'Fill empty fields', exact: true });
    await pickupDisclosure.waitFor({ timeout: 3000 });
    assert.equal(await fillEmptyFields.isVisible(), false, 'saved pins start with suggestions collapsed');
    await pickupDisclosure.click();
    await fillEmptyFields.waitFor({ timeout: 3000 });
    assert.match(await suggestions.innerText(), /Province\s+Bagmati/);
    assert.match(await suggestions.innerText(), /District\s+Kathmandu/);
    assert.match(await suggestions.innerText(), /Municipality\s+Kathmandu/);
    assert.equal(await province.inputValue(), 'Bagmati', 'confirming a GPS pin fills the detected province');
    assert.equal(await district.inputValue(), 'Kathmandu', 'confirming a GPS pin fills the detected district');
    assert.deepEqual(await district.locator('option').allTextContents(), [
      'Select district', 'Bhaktapur', 'Chitwan', 'Dhading', 'Dolakha', 'Kathmandu', 'Kavrepalanchok',
      'Lalitpur', 'Makwanpur', 'Nuwakot', 'Ramechhap', 'Rasuwa', 'Sindhuli', 'Sindhupalchok',
    ]);
    assert.equal(await municipality.inputValue(), 'Kathmandu');
    assert.equal(await page.getByLabel('Full pickup address', { exact: true }).inputValue(), address);
    await district.selectOption('Lalitpur');
    await municipality.fill('');
    await fillEmptyFields.click();
    assert.equal(await district.inputValue(), 'Lalitpur');
    assert.equal(await municipality.inputValue(), '', 'a conflicting district prevents a municipality from being filled');
    await suggestions.getByRole('button', { name: 'Use suggested address', exact: true }).click();
    assert.equal(await district.inputValue(), 'Kathmandu', 'a saved pin can correct an existing district');
    assert.equal(await municipality.inputValue(), 'Kathmandu', 'a saved pin supplies the municipality later');
    assert.equal(await fillEmptyFields.isVisible(), false, 'successful address application collapses suggestions');
    await district.selectOption('');
    await municipality.fill('');
    await pickupDisclosure.click();
    await fillEmptyFields.click();
    assert.equal(await district.inputValue(), 'Kathmandu');
    assert.equal(await municipality.inputValue(), 'Kathmandu');
    await pickup.getByRole('button', { name: 'Remove' }).click();
    await suggestions.waitFor({ state: 'hidden' });
    assert.equal(await next.isEnabled(), true, 'the pin remains optional');
    await pickup.getByRole('button', { name: 'Add pickup pin' }).click();
    await editor.getByText('Zoom in to confirm the entrance.').waitFor();
    assert.ok(pickupTiles.some(path => /^\/13\/60\d\d\/34\d\d\.png$/.test(path)), 'starts at municipality zoom near Kathmandu');
    assert.equal(await confirm.isDisabled(), true, 'an area overview is not precise enough to confirm');
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    await pickup.getByRole('button', { name: 'Use my location', exact: true }).click();
    await editor.getByText(/estimated accuracy 12 m/i).waitFor();
    await confirm.click();
    await pickup.getByRole('button', { name: 'Edit' }).click();
    const editableMap = editor.getByRole('group', { name: 'Pickup location map' });
    await editableMap.locator('.leaflet-tile-loaded').first().waitFor();
    await editableMap.press('ArrowRight');
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    assert.deepEqual(JSON.parse(await storedPin.inputValue()), position, 'cancel keeps the confirmed pin');
    const sameAddress = page.getByLabel('Returns come back to the same address');
    assert.equal(await sameAddress.isChecked(),true);
    await sameAddress.uncheck();
    const returnMap = page.getByRole('region', { name: 'Return map pin (optional)' });
    const returnAddress = page.getByLabel('Full return address', { exact: true });
    const storedReturnPin = page.locator('input[name="returnMapPin"]');
    const returnEditor = page.getByRole('dialog', { name: 'Mark the return entrance' });
    const returnSuggestions = returnMap.getByRole('region', { name: 'Suggested return address' });
    const returnPosition = { latitude: 28.2103, longitude: 83.9914, accuracy: 15 };
    assert.equal(await next.isEnabled(), true, 'a separate return pin stays optional');
    assert.equal(await storedReturnPin.inputValue(),'');
    await returnAddress.fill('Fictional Lane, Pokhara, Kaski, Gandaki, Nepal');
    const tileCount = pickupTiles.length;
    await returnMap.getByRole('button', { name: 'Add return pin', exact: true }).click({ timeout: 3000 });
    await returnEditor.getByText('Zoom in to confirm the entrance.').waitFor();
    assert.ok(pickupTiles.slice(tileCount).some(path => /^\/13\/600[0-9]\/34[0-9]{2}\.png$/.test(path)), 'opens near the return address rather than the pickup area');
    await returnEditor.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.context().setGeolocation(returnPosition);
    await returnMap.getByRole('button', { name: 'Use my location', exact: true }).click();
    await returnEditor.getByText(/estimated accuracy 15 m/i).waitFor();
    assert.equal(await storedReturnPin.inputValue(), '');
    assert.equal(await returnSuggestions.count(), 0);
    await returnEditor.getByRole('button', { name: 'Confirm return pin', exact: true }).click();
    await returnMap.getByText('Return pin added', { exact: true }).waitFor();
    const fillReturn = returnSuggestions.getByRole('button', { name: 'Fill empty fields', exact: true });
    const returnDisclosure = returnSuggestions.getByText('Address suggestions', { exact: true });
    await returnDisclosure.waitFor();
    assert.equal(await fillReturn.isVisible(), false, 'the saved return pin starts compact');
    await returnDisclosure.click();
    await fillReturn.waitFor();
    assert.deepEqual(JSON.parse(await storedReturnPin.inputValue()), returnPosition);
    assert.deepEqual(JSON.parse(await storedPin.inputValue()), position);
    assert.match(await returnSuggestions.innerText(), /Province\s+Gandaki/);
    assert.match(await returnSuggestions.innerText(), /District\s+Kaski/);
    assert.match(await returnSuggestions.innerText(), /Municipality\s+Pokhara/);
    await fillReturn.click();
    assert.equal(await returnAddress.inputValue(), 'Fictional Lane, Pokhara, Kaski, Gandaki, Nepal');
    await returnAddress.fill('');
    await fillReturn.click();
    assert.equal(await returnAddress.inputValue(), 'Pokhara, Kaski, Gandaki');
    assert.equal(await fillReturn.isVisible(), false, 'the return suggestions collapse after applying');
    assert.equal(await page.getByLabel('Full pickup address', { exact: true }).inputValue(), address);
    assert.equal(await province.inputValue(), 'Bagmati');
    await next.click();
    await page.getByText(/Add a street, tole or nearby landmark to the return address/).waitFor();
    await returnAddress.fill('Sample Lane, Pokhara, Kaski, Gandaki');
    await next.click();
    await page.getByRole('heading', { name: 'Documents', exact: true }).waitFor();
    const separate = saved as SellerDraft | null;
    assert.deepEqual(separate?.answers.registrationStep, ['3']);
    assert.deepEqual(separate?.answers.returnAddress, ['Sample Lane, Pokhara, Kaski, Gandaki']);
    assert.deepEqual(separate?.answers.returnMapPin, [JSON.stringify(returnPosition)]);
    assert.ok(separate);
    saved = { ...separate, answers: { ...separate.answers, district: ['kathmandu'] } };
    await page.reload();
    await page.addStyleTag({ content: fixtureStyles });
    await page.getByRole('heading', { name: 'Documents', exact: true }).waitFor();
    assert.equal(await nav.getByRole('button', { name: /Documents/ }).getAttribute('aria-current'), 'step');
    await nav.getByRole('button', { name: /Contact & pickup/ }).click();
    await returnMap.getByText('Return pin added', { exact: true }).waitFor();
    assert.equal(await district.inputValue(), 'kathmandu', 'a legacy spelling is retained when the draft reopens');
    assert.equal(await district.getByRole('option', { name: 'Kathmandu', exact: true }).count(), 1);
    assert.deepEqual(JSON.parse(await storedReturnPin.inputValue()), returnPosition);
    assert.equal(await returnAddress.inputValue(), 'Sample Lane, Pokhara, Kaski, Gandaki');
    await sameAddress.click();
    const confirmAddress=page.getByRole('dialog',{name:'Use one address?'});
    await confirmAddress.getByRole('button',{name:'Go back'}).click();
    assert.equal(await sameAddress.isChecked(), false);
    assert.equal(await returnAddress.inputValue(), 'Sample Lane, Pokhara, Kaski, Gandaki');
    assert.deepEqual(JSON.parse(await storedReturnPin.inputValue()), returnPosition);
    await sameAddress.click();
    assert.ok((await confirmAddress.innerText()).includes(address));
    await confirmAddress.getByRole('button',{name:'Use one address'}).click();
    await page.waitForFunction(()=>!document.querySelector('dialog[open]'));
    assert.equal(await sameAddress.isChecked(),true);
    assert.equal(await page.getByRole('region', { name: 'Return map pin (optional)' }).count(), 0);
    await next.click();
    await page.getByRole('heading', { name: 'Documents', exact: true }).waitFor();
    const retained = saved as SellerDraft | null;
    assert.deepEqual(retained?.answers.pickupMapPin, [JSON.stringify(position)]);
    assert.deepEqual(retained?.answers.returnMapPin, retained?.answers.pickupMapPin);
    assert.deepEqual(retained?.answers.returnAddress, [address]);
    assert.deepEqual(retained?.answers.province, ['Bagmati']);
    assert.deepEqual(retained?.answers.district, ['kathmandu']);
    assert.deepEqual(retained?.answers.municipality, ['Kathmandu']);

    await nav.getByRole('button', { name: /Contact & pickup/ }).click();
    await page.getByLabel('Seller updates email', { exact: true }).fill('another@local.hastabazaar.test');
    assert.equal(await nav.getByRole('button', { name: /Agree & submit/ }).isDisabled(), true);
    assert.equal(await next.isDisabled(), true);

    assert.ok(retained);
    saved = { ...retained, answers: { ...retained.answers, province: ['Lumbini'], district: ['parsa'] } };
    await page.reload();
    await page.addStyleTag({ content: fixtureStyles });
    await nav.getByRole('button', { name: /Contact & pickup/ }).click();
    await pickup.getByText('Pickup pin added', { exact: true }).waitFor();
    assert.equal(await district.inputValue(), 'parsa', 'an existing conflicting district can be corrected without losing the saved value');
    assert.equal(await district.getByRole('option', { name: 'Parsa', exact: true }).count(), 1);
    assert.equal(await district.getByRole('option', { name: 'Banke', exact: true }).count(), 1);
    await page.getByText('Parsa is in Madhesh. Choose Madhesh or select a district in Lumbini.', { exact: true }).waitFor();
    assert.equal(await page.getByLabel('Returns come back to the same address').isChecked(), true);
    await province.selectOption('Madhesh');
    assert.equal(await district.getByRole('option', { name: 'Banke', exact: true }).count(), 0);
    assert.equal(await district.inputValue(), 'parsa', 'a district that belongs to the selected province is kept');
    assert.equal(await district.getByRole('option', { name: 'Parsa', exact: true }).count(), 1);
    assert.equal(await page.getByText(/Parsa is in Madhesh/).count(), 0);
    await municipality.fill('Birgunj');
    await page.context().setGeolocation(position);
    await pickup.getByRole('button', { name: 'Edit', exact: true }).click();
    await editor.getByRole('button', { name: 'Use my location', exact: true }).click();
    await editor.getByText(/estimated accuracy 12 m/i).waitFor();
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    assert.equal(await province.inputValue(), 'Madhesh');
    assert.equal(await district.inputValue(), 'parsa');
    assert.equal(await municipality.inputValue(), 'Birgunj');
    await pickup.getByRole('button', { name: 'Edit' }).click();
    await confirm.waitFor();
    await editableMap.locator('.leaflet-tile-loaded').first().waitFor();
    const approximatePosition = { latitude: 27.712, longitude: 85.325, accuracy: 180 };
    await page.context().setGeolocation(approximatePosition);
    await editor.getByRole('button', { name: 'Use my location' }).click();
    await editor.getByText(/estimated accuracy 180 m.*refine the pin/i).waitFor();
    await editableMap.press('ArrowRight');
    await editor.getByText(/estimated accuracy 180 m/i).waitFor({ state: 'hidden' });
    await confirm.click();
    const adjusted = JSON.parse(await storedPin.inputValue()) as typeof position;
    assert.ok(adjusted.longitude > approximatePosition.longitude, 'the keyboard moves the pin east');
    assert.equal(adjusted.accuracy, undefined, 'device accuracy does not apply to a manually adjusted pin');
    assert.equal(await province.inputValue(), 'Bagmati');
    assert.equal(await district.inputValue(), 'Kathmandu');
    assert.equal(await municipality.inputValue(), 'Kathmandu');
    assert.equal(await page.getByLabel('Full pickup address', { exact: true }).inputValue(), address);
    await pickup.getByRole('button', { name: 'Remove' }).click();
    assert.equal(await storedPin.inputValue(), '');
    await page.context().setGeolocation(null);
    await pickup.getByRole('button', { name: 'Use my location', exact: true }).click();
    await editor.getByRole('alert').getByText(/your location is unavailable/i).waitFor();
    await editableMap.locator('.leaflet-tile-loaded').first().waitFor();
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    assert.equal(await storedPin.inputValue(), '');

    await province.selectOption('Gandaki');
    assert.equal(await district.inputValue(), '', 'an incompatible district is cleared when changing province');
    await district.selectOption('Kaski');
    await page.getByLabel('Municipality', { exact: true }).fill('Pokhara');
    mapTilesAvailable = false;
    await pickup.getByRole('button', { name: 'Add pickup pin' }).click();
    await editor.getByText('Map unavailable. You can continue with your written address.').waitFor();
    assert.equal(await confirm.isDisabled(), true);
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    assert.equal(await storedPin.inputValue(), '');

    // Run the packaged wizard driver on a new registered draft with a verified account.
    await page.goto('about:blank');
    saved = null;
    registrationEmailVerified = true;
    await page.goto(origin);
    await page.getByRole('radio', { name: 'Registered business seller', exact: true }).check();
    await continuePackagedRegistration(page, 0, 3);
    const registered = saved as SellerDraft | null;
    assert.deepEqual(registered?.answers.registrationStep, ['3']);
    assert.deepEqual(registered?.answers.district, ['Kathmandu']);
    assert.deepEqual(registered?.answers.pickupAddress, ['Fictional Workshop Lane, Kathmandu']);
    assert.deepEqual(registered?.answers.returnAddress, registered?.answers.pickupAddress);
    await page.reload();
    await page.getByRole('heading', { name: 'Documents', exact: true }).waitFor();
    assert.equal(await page.locator('input[name="hasBusinessTaxRegistration"][value="yes"]').isChecked(), true);
    await continuePackagedRegistration(page, 3, 4);
    await page.getByRole('heading', { name: 'Agree & submit', exact: true }).waitFor();
    saved = null;
    await page.goto(origin + '/?submitted');
    assert.equal(await checkLockedRegistration(page), '1');
  } finally {
    await browser.close();
  }
});
