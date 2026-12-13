import assert from 'node:assert/strict';
import test from 'node:test';
import { getDeliveryRates, saveDeliveryRates } from '../lib/db/repositories/delivery-rates';
import { confirmOfferStock } from '../lib/products/offer-inventory';
import { getCustomerManualPayment } from '../lib/payments/manual-receipts';
import { incomingReference } from '../lib/payments/incoming-outcome-contract';
import { readIncomingCommandOutcome } from '../lib/payments/incoming-command-outcomes';
import { placeManualPaymentReplacement } from '../lib/payments/manual-payment-replacement';
import { expiredManualOrderFixture } from './helpers/manual-payment-replacement-fixture';

void test('Super Admin commits exact credit and replacement once while the original stays cancelled',async()=>{
  const f = await expiredManualOrderFixture();
  try {
    const receipt = await f.verifiedReceipt();
    const result = await placeManualPaymentReplacement(f.db,f.context,f.input(receipt.id),'email_and_phone');
    assert.equal(result.totalPaisa,f.order.grandTotalPaisa);
    const reference = incomingReference('reviewer','place_replacement',f.context.requestId,f.input(receipt.id));
    assert.deepEqual((await readIncomingCommandOutcome(f.db,'reviewer',reference))?.entity,{kind:'order',id:result.orderId});
    assert.equal((await getCustomerManualPayment(f.db,'customer',f.orderId))?.replacement?.orderNumber,result.orderNumber);
    assert.equal(f.sqlite.prepare("SELECT state FROM manual_payment_exceptions WHERE source_key=?").get('late-claim:'+f.orderId)!.state,'resolved');
    assert.deepEqual(await placeManualPaymentReplacement(f.db,f.context,f.input(receipt.id),'email_and_phone'),result);
    await assert.rejects(placeManualPaymentReplacement(f.db,{...f.context,requestId:'duplicate-new-reference'},f.input(receipt.id),'email_and_phone'),/support/i);
    const original = f.sqlite.prepare('SELECT status,payment_status FROM orders WHERE id=?').get(f.orderId);
    const replacement = f.sqlite.prepare('SELECT status,payment_status,customer_id FROM orders WHERE id=?').get(result.orderId);
    assert.deepEqual({...original},{status:'cancelled',payment_status:'cancelled'});
    assert.deepEqual({...replacement},{status:'confirmed',payment_status:'paid',customer_id:'customer'});
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM manual_payment_replacements').get()!.n,1);
    assert.equal(f.sqlite.prepare(`SELECT COUNT(*) AS n FROM notification_messages WHERE channel='email'
      AND audience_role='customer' AND related_id=? AND subject_en='Replacement order paid'`).get(result.orderId)!.n,1);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM manual_receipt_uses WHERE receipt_id=?').get(receipt.id)!.n,1);
    assert.equal(f.sqlite.prepare("SELECT reserved FROM offer_stock WHERE offer_id='medium'").get()!.reserved,1);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM carts WHERE anonymous_token_hash<>?').get('manual-bank-cart')!.n,0);
  } finally { f.dispose(); }
});

for (const scenario of ['underpayment','overpayment','unlinked payer','unavailable stock','changed total','already reserved credit','ordinary Finance'] as const) {
  void test(`replacement leaves stock, credit and order unchanged for ${scenario}`,async()=>{
    const f = await expiredManualOrderFixture();
    try {
      if (scenario === 'unavailable stock') {
        const revision = f.sqlite.prepare("SELECT revision FROM offer_stock WHERE offer_id='medium'").get()!.revision;
        await confirmOfferStock(f.db,{actorId:'registered-owner',requestId:'replacement-stock-gone',expectedRevision:String(revision),now:f.context.now},
          {offerId:'medium',available:0,independentStockConfirmed:true,reason:'The exact fictional item has sold out.'});
      }
      if (scenario === 'changed total') {
        const rates = await getDeliveryRates(f.db);
        await saveDeliveryRates(f.db,{actorId:'reviewer',expectedVersion:rates.version,now:f.context.now,
          reason:'The current delivery tariff changed after the original order expired.',
          rates:{zones:{valley:rates.zones.valley + 101,terai:rates.zones.terai,nationwide:rates.zones.nationwide},districts:{...rates.districts,Kathmandu:rates.zones.valley+101}}});
      }
      if (scenario === 'ordinary Finance') {
        f.sqlite.prepare(`UPDATE staff_permission_profiles SET permissions_json='["payment.receipt.verify"]',version=version+1
          WHERE user_id='delegate'`).run();
      }
      const amount = f.order.grandTotalPaisa + (scenario === 'underpayment' ? -1 : scenario === 'overpayment' ? 1 : 0);
      const receipt = await f.verifiedReceipt(amount,scenario === 'unlinked payer' ? null : 'customer');
      if (scenario === 'already reserved credit') {
        f.sqlite.prepare(`INSERT INTO manual_receipt_uses(id,receipt_id,kind,target_id,amount_minor,state,created_by,created_at)
          VALUES('reserved-credit',?,'return','fixture-refund',?,'reserved','reviewer',?)`).run(receipt.id,amount,f.context.now);
      }
      const context = scenario === 'ordinary Finance' ? {...f.context,actorId:'delegate'} : f.context;
      const orderCount = f.sqlite.prepare('SELECT COUNT(*) AS n FROM orders').get()!.n;
      await assert.rejects(placeManualPaymentReplacement(f.db,context,f.input(receipt.id),'email_and_phone'));
      assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM orders').get()!.n,orderCount);
      assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM manual_payment_replacements').get()!.n,0);
      assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM manual_receipt_uses WHERE receipt_id=?').get(receipt.id)!.n,
        scenario === 'already reserved credit' ? 1 : 0);
      assert.equal(f.sqlite.prepare("SELECT reserved FROM offer_stock WHERE offer_id='medium'").get()!.reserved,0);
      assert.equal(f.sqlite.prepare("SELECT COUNT(*) AS n FROM manual_payment_exceptions WHERE order_id=? AND kind='late_claim' AND state='open'").get(f.orderId)!.n,1);
    } finally { f.dispose(); }
  });
}

void test('competing replacement requests spend a verified receipt exactly once',async()=>{
  const f = await expiredManualOrderFixture();
  try {
    const receipt = await f.verifiedReceipt();
    const commands = [f.context,{...f.context,requestId:'competing-bank-replacement'}];
    const results = await Promise.allSettled(commands.map(context =>
      placeManualPaymentReplacement(f.db,context,f.input(receipt.id),'email_and_phone')));
    assert.equal(results.filter(result=>result.status==='fulfilled').length,1);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM manual_payment_replacements').get()!.n,1);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM manual_receipt_uses WHERE receipt_id=?').get(receipt.id)!.n,1);
    assert.equal(f.sqlite.prepare("SELECT reserved FROM offer_stock WHERE offer_id='medium'").get()!.reserved,1);
  } finally { f.dispose(); }
});
