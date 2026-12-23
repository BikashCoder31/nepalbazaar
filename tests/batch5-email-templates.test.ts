import assert from 'node:assert/strict';
import test from 'node:test';
import { buildBusinessEmail } from '../lib/operations/business-notifications';
import { emailPreviewGroups, renderEmailPreview } from '../lib/email/preview-fixtures';

const origin = 'https://preview.example.test';

void test('the 17 preview templates use one escaped, English email layout', () => {
  const entries = emailPreviewGroups.flatMap(group => group.entries);
  assert.equal(entries.length, 17);
  assert.equal(new Set(entries.map(entry => entry.id)).size, 17);
  for (const entry of entries) {
    const message = renderEmailPreview(entry, origin);
    const separators = Buffer.from(message.subject).toString('hex').match(/20c2b720/g) ?? [];
    assert.equal(separators.length, entry.id === 'help' ? 3 : 2, entry.id);
    assert.ok(message.subject.startsWith('Hastabazaar · '), entry.id);
    assert.doesNotMatch(message.subject, /Â/);
    assert.equal((message.html.match(/<a href=/g) ?? []).length, 1, entry.id);
    assert.match(message.html, /<table role="presentation"/, entry.id);
    assert.match(message.html, /<meta charset="UTF-8"/, entry.id);
    assert.match(message.text, /https:\/\/preview\.example\.test\//, entry.id);
    assert.match(message.text, /support@hastabazaar\.com/, entry.id);
    assert.match(message.text, /Your turn|Seller|Courier|Hastabazaar|Done/, entry.id);
    assert.doesNotMatch(message.html, /\p{Script=Devanagari}|lang="ne"/u, entry.id);
    assert.doesNotMatch(message.text, /\p{Script=Devanagari}/u, entry.id);
  }
});

void test('bank email uses its saved deadline and describes only a released payment as received', () => {
  const base = {
    template: 'business.payment.order', email: 'buyer@example.test', audience: 'customer',
    subject: 'Bank payment instructions ready', body: 'Your bank details are ready.',
    relatedId: 'stored-order-1', relatedType: 'order_payment', orderNumber: 'HB-STORED',
    amountPaisa: 372950, issuedAt: Date.UTC(2026, 10, 21, 9), deadlineAt: Date.UTC(2026, 10, 22, 3),
  };
  const instructions = buildBusinessEmail(base, origin);
  assert.equal(instructions.subject, 'Hastabazaar · Pay within 18 hours · HB-STORED');
  const notice = 'Each report or update needs your bank reference number and a receipt (JPG or PNG screenshot, or PDF).';
  assert.ok(instructions.text.includes(notice), 'An unpaid bank-transfer confirmation explains the manual check.');
  assert.match(instructions.html, /Our team checks that the money arrived\./);
  assert.match(instructions.text, /Transfer remarks/);
  assert.ok(buildBusinessEmail({ ...base, template: 'business.payment.reminder' }, origin).text.includes(notice));
  const alreadyPaid = buildBusinessEmail({ ...base, paidAt: base.issuedAt, released: false }, origin);
  assert.ok(!alreadyPaid.text.includes(notice), 'An already verified transfer hides the waiting notice.');
  assert.match(instructions.text, /NPR 3,729\.50/);
  assert.match(instructions.text, /\/account\/payments\/stored-order-1/);
  const held = buildBusinessEmail({ ...base, subject: 'Payment verified', released: false }, origin);
  assert.doesNotMatch(held.subject, /Payment received/);
  assert.match(held.text, /after release/);
  const released = buildBusinessEmail({ ...base, subject: 'Payment received', released: true }, origin);
  assert.equal(released.subject, 'Hastabazaar · Payment received · HB-STORED');
  assert.match(released.text, /\/orders\/HB-STORED/);
  assert.ok(!released.text.includes(notice));
  assert.ok(!renderEmailPreview(emailPreviewGroups.flatMap(group => group.entries).find(entry => entry.id === 'placed')!, origin).text.includes(notice), 'COD confirmation hides the transfer notice.');
});

void test('bank payment updates tell the customer what happened and link to the right order', () => {
  const payment = {
    template:'business.payment.order', email:'buyer@example.test', audience:'customer',
    body:'A generic update.', orderNumber:'HB-STORED', relatedId:'stored-order-1', relatedType:'order_payment',
    awaitingBankVerification:true,
  };
  const cases = [
    ['Payment claim received for review', /stays open while we check/],
    ['Late payment claim received for review', /support to review/],
    ['More information needed for your bank transfer', /add the requested details/],
    ['Bank transfer could not be verified', /check the reason/],
    ['Payment report withdrawn', /payment report was withdrawn/i],
    ['Payment correction under review', /reviewing a change to your verified payment/],
    ['Replacement order paid', /verified bank transfer to this replacement order/],
  ] as const;
  for (const [subject, text] of cases) {
    const message = buildBusinessEmail({...payment,subject},origin);
    assert.match(message.text,text,subject);
    if (subject === 'More information needed for your bank transfer') {
      assert.match(message.text, /bank reference number and a receipt \(JPG or PNG screenshot, or PDF\)/);
      assert.match(message.text, /Notes are optional\./);
    }
    assert.match(message.text,subject==='Replacement order paid' ? /\/orders\/HB-STORED/ : /\/account\/payments\/stored-order-1/);
    assert.doesNotMatch(message.text,/A generic update/);
  }
});

void test('layout uses English copy when translations are saved and escapes exact case links', () => {
  const message = buildBusinessEmail({
    template: 'business.order.preparation_update', email: 'buyer@example.test', audience: 'customer',
    relatedType: 'order_response_event', relatedId: 'saved-event', orderNumber: 'HB-RECORD',
    subject: 'We are checking your order preparation', body: 'Saved question.',
    question: { id: 'saved-case', sellerName: '<script>bad</script>', itemNames: '<em>example</em>', readyAt: Date.UTC(2026, 10, 25) },
  }, origin);
  assert.doesNotMatch(message.html, /<script>|<em>example<\/em>/);
  assert.match(message.html, /&lt;script&gt;bad&lt;\/script&gt;/);
  assert.match(message.text, /\/account\/order-responses\/saved-case/);
  assert.equal((message.html.match(/<a href=/g) ?? []).length, 1);

  const seller = buildBusinessEmail({
    email: 'seller@example.test', audience: 'seller', relatedType: 'order', relatedId: 'saved-order',
    subject: 'Order status changed', subjectNe: 'अर्डर अपडेट', body: 'Review the order.', bodyNe: 'अर्डर हेर्नुहोस्।',
  }, origin);
  assert.match(seller.html, /Review the order\./);
  assert.match(seller.text, /Review the order\./);
  assert.doesNotMatch(seller.html, /\p{Script=Devanagari}|lang="ne"/u);
  assert.doesNotMatch(seller.text, /\p{Script=Devanagari}/u);
  assert.equal((seller.html.match(/<a href=/g) ?? []).length, 1);
});
