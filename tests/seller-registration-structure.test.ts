import assert from 'node:assert/strict';
import test from 'node:test';
import { reviewSellerApplication } from '../lib/db/repositories/seller-applications';
import { startSellerRegistration } from '../lib/db/repositories/seller-commercial-access';
import { validateSellerFormSubmission } from '../lib/forms/submission';
import { sellerDocumentsForApplication } from '../lib/sellers/application';
import { parseDraftAnswers } from '../lib/sellers/draft-contract';
import { readSellerDraft, saveSellerDraft } from '../lib/sellers/draft-store';
import { completeRegistrationInput, optionalRegistrationInput, readOptionalRegistration } from '../lib/sellers/registration-intake';
import { protectedRegistrationFields } from '../lib/sellers/registration-protection';
import { readRegistration, readRegistrationProgress, saveRegistration } from '../lib/sellers/registration-store';
import { registrationStructureLabel, registrationStructures } from '../lib/sellers/registration-structure';
import { completeVersionOnboardingFixture } from './helpers/complete-version-onboarding-fixture';

const email = 'applicant@local.hastabazaar.test';
function registration(applicantType: string, taxStatus = 'business_pan_only') {
  const form = new FormData();
  for (const [name, value] of Object.entries({
    hasBusinessTaxRegistration: 'yes', applicantType, taxStatus, taxRegistrationNumber: '123456789',
    legalName: 'Fictional Workshop', tradingName: 'Fictional Shop', representativeName: 'Fictional Representative',
    registrationAuthority: 'Fictional Office', registrationNumber: 'FICTIONAL-1', phone: '9800000000',
    province: 'Bagmati', district: 'Kathmandu', municipality: 'Kathmandu', locality: 'Fictional Lane',
    pickupAddress: 'Fictional pickup', returnAddress: 'Fictional returns', acceptedTerms: 'yes',
  })) form.set(name, value);
  return form;
}

void test('five structures keep their exact answer and the same registered business and tax checks', () => {
  assert.deepEqual(registrationStructures.map(item => item.value),
    ['individual', 'company', 'partnership', 'public_limited', 'private_limited']);
  for (const { value, label } of registrationStructures) {
    assert.equal(registrationStructureLabel(value), label);
    for (const tax of ['business_pan_only', 'vat_registered']) {
      const answers = readOptionalRegistration(registration(value, tax));
      const expected = value === 'individual' ? 'individual' : 'company';
      assert.equal(optionalRegistrationInput(answers, email).applicantType, expected);
      const complete = completeRegistrationInput(answers, email);
      assert.ok(complete.input, complete.errors.join(' '));
      assert.equal(complete.input.applicantType, expected);
      assert.equal(complete.input.representativeName, 'Fictional Representative');
      assert.deepEqual(answers.applicantType, [value]);
      assert.deepEqual(sellerDocumentsForApplication(complete.input).filter(item => item.required).map(item => item.kind),
        ['business_registration', 'pan_certificate', ...(tax === 'vat_registered' ? ['vat_certificate'] : []), 'representative_identity']);
      for (const field of ['registrationNumber', 'taxRegistrationNumber', 'representativeName'])
        assert.equal(completeRegistrationInput({ ...answers, [field]: [''] }, email).input, undefined);
    }
  }
});

void test('drafts and submissions reject invalid or conflicting choices while keeping earlier blank answers', () => {
  assert.equal(registrationStructureLabel('unknown'), null);
  for (const values of [['unknown'], ['private_limited', 'company'], ['partnership']]) {
    const form = registration(values[0]);
    if (values.length === 2) form.append('applicantType', values[1]);
    if (values[0] === 'partnership') form.set('hasBusinessTaxRegistration', 'no');
    assert.throws(() => readOptionalRegistration(form));
    assert.throws(() => parseDraftAnswers({ applicantType: values, hasBusinessTaxRegistration: [form.get('hasBusinessTaxRegistration')] }, []));
  }
  assert.deepEqual(parseDraftAnswers({ applicantType: [''] }, []), { applicantType: [''] });
  assert.deepEqual(readOptionalRegistration(registration('')).applicantType, ['']);
});

void test('same-profile subtype changes require current review and cannot overwrite locked evidence', async t => {
  const f = await completeVersionOnboardingFixture();
  t.after(() => f.dispose());
  const { db, sqlite, now } = f;
  const userId = 'applicant', sellerId = 'test-organization';
  await startSellerRegistration(db, { userId, requestId: 'start-structure', now });
  const draft = parseDraftAnswers({ hasBusinessTaxRegistration: ['yes'], applicantType: ['partnership'] }, []);
  await saveSellerDraft(db, {} as R2Bucket, userId, { revision: null, changeId: 'structure-change',
    attemptId: 'structure-attempt', formVersion: 1, answers: draft, files: {} }, {}, now);
  assert.deepEqual((await readSellerDraft(db, userId, now))?.answers, draft);
  const form = await validateSellerFormSubmission(db, 'seller.application', 1, [], undefined, {}, { optionalRegistration: true });
  const base = { userId, sellerId, email, now, documents: {}, newDocuments: [], form };
  const initial = { ...base, previous: null, answers: draft, requestId: 'first-structure', digest: 'first' };
  await saveRegistration(db, initial);
  const first = (await readRegistration(db, userId))!;
  assert.deepEqual(first.answers.applicantType, ['partnership']);
  assert.equal(first.ready, false);
  const updated = { ...base, previous: first, answers: { ...draft, applicantType: ['public_limited'] },
    now: now + 1, requestId: 'second-structure', digest: 'second' };
  await saveRegistration(db, updated);
  await saveRegistration(db, updated);
  const second = (await readRegistration(db, userId))!;
  assert.equal(second.version, first.version + 1);
  assert.deepEqual(second.answers.applicantType, ['public_limited']);
  assert.equal(sqlite.prepare('SELECT applicant_type FROM seller_profiles WHERE id=?').get(sellerId)?.applicant_type, 'company');
  const review = { sellerId, actorId: 'reviewer', reason: 'Review fictional business details', now: now + 2 };
  await reviewSellerApplication(db, { ...review, action: 'start_review' });
  await assert.rejects(reviewSellerApplication(db, { ...review, action: 'approve', expectedRegistrationVersion: first.version }),
    /registration changed/);
  // Simulate verification after the form was read, just before the save batch executes.
  const racingDb = { prepare: db.prepare.bind(db), batch: (statements: D1PreparedStatement[]) => {
    sqlite.prepare(`INSERT INTO seller_documents(id,seller_id,kind,object_key,original_name,mime_type,size_bytes,status,uploaded_at)
      VALUES('fixture-registration',?,'business_registration','private/fixture','fixture.pdf','application/pdf',30,'verified',?)`)
      .run(sellerId, now + 3);
    return db.batch(statements);
  } } as D1Database;
  const change = { ...base, previous: second, answers: { ...draft, applicantType: ['private_limited'] },
    requestId: 'locked-structure', digest: 'locked', now: now + 4 };
  await assert.rejects(saveRegistration(racingDb, change), /locked/);
  await assert.rejects(saveRegistration(db, change), /locked/);
  const locked = (await readRegistration(db, userId))!;
  assert.deepEqual(locked, second);
  const progress = await readRegistrationProgress(db, locked, email, now + 5);
  assert.ok(protectedRegistrationFields(progress.lockedKinds).includes('applicantType'));
  await saveRegistration(db, { ...change, answers: { ...locked.answers, locality: ['Updated fictional lane'] },
    requestId: 'contact-only', digest: 'contact' });
  assert.deepEqual((await readRegistration(db, userId))?.answers.applicantType, ['public_limited']);
});
