import assert from 'node:assert/strict';

// Create the event after staff access has been granted. The first application predates it.
export async function createStaffApplicationNotice(db: D1Database, now: number) {
  const { parseSellerApplication }=await import('../../lib/sellers/application');
  const { createSellerApplication }=await import('../../lib/db/repositories/seller-applications');
  const {managedIdentityDocument,managedIdentityFields}=await import('./managed-identity-fixture');
  const form = new FormData();
  for (const [key, value] of Object.entries({
    hasBusinessTaxRegistration: 'no', applicantType: 'individual', legalName: 'Fictional Maker',
    tradingName: 'Fictional Maker Studio', email: 'another-maker@local.hastabazaar.test', phone: '9800099999',
    province: 'Bagmati', district: 'Kathmandu', municipality: 'Kathmandu', locality: 'Fictional workshop',
    publicCity: 'Kathmandu', businessDescription: 'Fictional handmade products.', productCategories: 'Clay work',
    experienceCraft: 'Clay work', experienceBand: 'less_than_one_year', applicationAcknowledgement: 'yes',
    ...managedIdentityFields(),
    governmentIdDescription:'PRIVATE-GOVERNMENT-IDENTITY-QA-ONLY',
  })) form.set(key, value);
  const parsed = parseSellerApplication(form);
  assert.ok(parsed.input, parsed.errors.join('\n'));
  await createSellerApplication(db, { sellerId: 'another-maker', userId: 'second-maker-user', input: parsed.input,
    applicationReference: 'APP-SECOND-MAKER', documents: [managedIdentityDocument('another-maker')], now:now-30000 });
}
