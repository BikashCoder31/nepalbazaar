import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commerceOrderFixture } from './helpers/commerce-order-fixture';
import {
  checkoutFonepay,
  paymentClient,
} from '../lib/payments/fonepay-service';
import { localInvoiceDatabase } from '../lib/staging/local-invoice-database';
import {
  readFonepayIntent,
  requestFonepayQr,
  checkFonepayPayment,
  checkOutstandingFonepay,
} from '../lib/payments/fonepay-checkout-orders';
import { createFonepayOrder } from '../lib/db/repositories/orders';

const target = {
  publicCheckout: true,
  buyerId: 'checkout-buyer',
  productId: '',
  terminalId: 'LOCALHBTEST',
  autoRelease: true,
  maxAmountPaisa: 999999900,
};
const config = {
  HASTABAZAAR_LOCAL_INVOICE_TEST: 'on',
  HASTABAZAAR_RUNTIME_ENV: 'local_staging',
  APP_ORIGIN: 'http://localhost:3018',
};
for (const blocked of [false, true])
  void test(
    'public Fonepay · two shops, multiple units, shopping credit, repeat orders · ' +
      (blocked ? 'one extra hold' : 'ready to pack'),
    async () => {
      const f = await commerceOrderFixture(true, 3000, false, target);
      try {
        const db = localInvoiceDatabase(f.database, config);
        const t = checkoutFonepay(db, target.buyerId)!;
        assert.equal(t.simulated, true);
        assert.equal(checkoutFonepay(db, undefined), null);
        assert.equal(checkoutFonepay(f.database, target.buyerId), null);
        const client = await paymentClient(db, t, true);
        const number = f.placed.orderNumber;
        const intent = await readFonepayIntent(db, t, number);
        assert.ok(intent);
        assert.equal(intent.amountPaisa, f.placed.grandTotalPaisa);
        const query = (sql: string) => f.sqlite.prepare(sql).get()!;
        assert.equal(query('SELECT wallet_credit_paisa w FROM orders').w, 3000);
        assert.equal(query('SELECT SUM(quantity) n FROM order_items').n, 3);
        assert.equal(
          query(
            "SELECT COUNT(*) n FROM order_fulfillment_holds WHERE source_type='fonepay_public' AND ended_at IS NULL",
          ).n,
          2,
        );
        assert.equal(
          await readFonepayIntent(db, { ...t, buyerId: 'user-b' }, number),
          null,
        );
        assert.ok(await requestFonepayQr(db, t, number, client));
        if (blocked)
          f.sqlite
            .prepare(`INSERT INTO order_fulfillment_holds(id,order_item_id,reason,source_type,source_id,prevents_preparation,prevents_handoff,started_at,review_due_at)
 SELECT 'dispute',id,'payment_dispute','test','test',1,1,1,1 FROM order_items WHERE seller_id='seller-b'`)
            .run();
        assert.equal(
          (await checkFonepayPayment(db, t, number, client))?.status,
          'paid',
        );
        assert.equal(
          (await checkFonepayPayment(db, t, number, client))?.status,
          'paid',
        );
        assert.equal(
          query("SELECT COUNT(*) n FROM payments WHERE status='captured'").n,
          1,
        );
        assert.equal(
          query('SELECT COUNT(*) n FROM order_response_portions').n,
          blocked ? 0 : 2,
        );
        assert.equal(
          query(
            'SELECT COUNT(*) n FROM order_fulfillment_holds WHERE ended_at IS NULL',
          ).n,
          blocked ? 3 : 0,
        );
        if (blocked) return;
        for (let i = 0; i < 2; i++) {
          f.sqlite
            .exec(`INSERT INTO carts(id,anonymous_token_hash,currency,created_at,updated_at) VALUES ('more${i}','more${i}','NPR',1,1);
 INSERT INTO cart_items(id,cart_id,product_id,quantity,created_at,updated_at) VALUES ('again${i}','more${i}','product-b',1,1,1);`);
          const placed = await createFonepayOrder(
            t,
            db,
            'more' + i,
            'next-receipt' + i,
            {
              customerAuthSubject: 'checkout-buyer',
              customerEmail: 'buyer@example.test',
              customerPhone: '9811111111',
              locale: 'en-NP',
              termsAccepted: true,
              idempotencyKey: 'next-payment-for-buyer-' + i,
              address: {
                recipientName: 'Fictional Buyer',
                phone: '9811111111',
                province: 'Bagmati',
                district: 'Kathmandu',
                municipality: 'Kathmandu',
                locality: 'Ward 1',
              },
            },
            Date.now(),
            t.buyerId,
          );
          assert.ok(await requestFonepayQr(db, t, placed.orderNumber, client));
        }
        assert.equal(
          await checkOutstandingFonepay(db, { ...t, buyerId: '' }, client),
          'paid',
        );
        assert.equal(
          await checkOutstandingFonepay(db, { ...t, buyerId: '' }, client),
          'idle',
        );
        assert.equal(
          query(
            'SELECT COUNT(DISTINCT trace_id) n FROM fonepay_checkout_intents',
          ).n,
          3,
        );
      } finally {
        await f.dispose();
      }
    },
  );
