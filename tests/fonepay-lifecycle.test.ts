import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commerceOrderFixture } from './helpers/commerce-order-fixture';
import { executeFixtureRefund } from './helpers/execute-fixture-refund';
import {
  cancellationPreview,
  cancelSelectedParcels,
} from '../lib/cancellation/repository';
import { closeUnpaidFonepay } from '../lib/payments/manual-payment-lifecycle';
import {
  readFonepayIntent,
  requestFonepayQr,
  checkFonepayPayment,
  checkOutstandingFonepay,
  retryFonepay,
} from '../lib/payments/fonepay-checkout-orders';

const target = {
  publicCheckout: true,
  buyerId: 'checkout-buyer',
  productId: '',
  terminalId: 'LOCALHBTEST',
  autoRelease: true,
  maxAmountPaisa: 999999900,
};
const pending = {
  async authenticate() {},
  async generateQr({ referenceLabel }: { referenceLabel: string }) {
    return { qrString: referenceLabel, displayName: 'Fictional' };
  },
  async getStatus() {
    return { status: 'pending' as const };
  },
};
const failed = {
  ...pending,
  async getStatus() {
    return { status: 'failed' as const };
  },
};
const paid = {
  ...pending,
  async getStatus() {
    return { status: 'success' as const, traceId: '990215' };
  },
};
async function fixture() {
  const f = await commerceOrderFixture(true, 3000, true, target);
  const db = f.database,
    number = f.placed.orderNumber;
  const value = (sql: string) => Object.values(f.sqlite.prepare(sql).get()!)[0];
  const expire = () => {
    f.sqlite.function('strftime', { varargs: true }, (...args) =>
      String(args[0]) === '%s'
        ? String(Math.floor(Date.now() / 1000) + 4000)
        : '00.000',
    );
  };
  return { ...f, db, number, value, expire };
}
for (const mode of ['unused', 'failed', 'customer', 'uncertain'])
  void test(
    'public QR closes only safe unpaid orders and restores credit and stock once · ' +
      mode,
    async () => {
      const f = await fixture();
      try {
        const { number, db, value } = f;
        const close = (buyer?: string) =>
          closeUnpaidFonepay(db, f.orderId, target.terminalId, buyer);
        assert.equal(await close('another-buyer'), false);
        assert.equal(await close(), false);
        if (mode === 'failed' || mode === 'uncertain') {
          assert.ok(await requestFonepayQr(db, target, number, pending));
          assert.equal(await close(target.buyerId), false);
          await checkFonepayPayment(
            db,
            target,
            number,
            mode === 'failed' ? failed : pending,
          );
        }
        if (mode === 'customer')
          assert.equal(await close(target.buyerId), true);
        f.expire();
        assert.equal(await requestFonepayQr(db, target, number, pending), null);
        const state = await checkOutstandingFonepay(db, target, pending);
        if (mode === 'uncertain') {
          assert.equal(state, 'pending');
          assert.equal(await close(), false);
          assert.equal(await retryFonepay(db, target, number, pending), null);
          assert.equal(await checkOutstandingFonepay(db, target, paid), 'paid');
          assert.equal(value('SELECT status FROM orders'), 'confirmed');
          return;
        }
        assert.equal(state, 'idle');
        assert.equal(await close(target.buyerId), false);
        assert.equal(value('SELECT status FROM orders'), 'cancelled');
        assert.equal(value('SELECT status FROM payments'), 'cancelled');
        assert.equal(
          (await readFonepayIntent(db, target, number))?.paymentStatus,
          'cancelled',
        );
        assert.equal(
          value(
            "SELECT balance_paisa FROM wallet_accounts WHERE user_id='checkout-buyer'",
          ),
          3000,
        );
        assert.equal(
          value('SELECT COUNT(*) FROM order_cancellation_events'),
          1,
        );
        assert.equal(
          value(
            "SELECT SUM(inventory_quantity) FROM products WHERE id IN('product-a','product-b')",
          ),
          20,
        );
        assert.equal(
          value(
            'SELECT COUNT(*) FROM order_fulfillment_holds WHERE ended_at IS NULL',
          ),
          0,
        );
      } finally {
        await f.dispose();
      }
    },
  );
void test('confirmed failure allows one new QR reference, never another order or second capture', async () => {
  const f = await fixture();
  try {
    const { number, db, value } = f;
    const first = await requestFonepayQr(db, target, number, pending);
    assert.ok(first);
    assert.equal(await retryFonepay(db, target, number, pending), null);
    assert.equal(
      (await checkFonepayPayment(db, target, number, failed))?.status,
      'failed',
    );
    const second = await retryFonepay(db, target, number, pending);
    assert.ok(second);
    assert.notEqual(first.qrString, second.qrString);
    assert.equal(await retryFonepay(db, target, number, pending), null);
    assert.equal(
      await closeUnpaidFonepay(
        db,
        f.orderId,
        target.terminalId,
        target.buyerId,
      ),
      false,
    );
    assert.equal(await checkOutstandingFonepay(db, target, paid), 'paid');
    assert.equal(
      value(
        "SELECT COUNT(*) FROM audit_logs WHERE action='payment.fonepay_captured'",
      ),
      1,
    );
    assert.equal(value('SELECT COUNT(*) FROM payments'), 1);
  } finally {
    await f.dispose();
  }
});
for (const split of [false, true])
  void test(
    'reviewed Fonepay cancellations refund the exact cash via finance and preserve the service fee · ' +
      (split ? 'in two parts' : 'full order'),
    async () => {
      const f = await fixture();
      try {
        const { number, db, value } = f;
        await assert.rejects(cancellationPreview(db, f.access, ['seller-a']));
        await requestFonepayQr(db, target, number, pending);
        await checkFonepayPayment(db, target, number, paid);
        for (const sellerIds of split
          ? [['seller-a'], ['seller-b']]
          : [['seller-a', 'seller-b']]) {
          const requestId = 'buyer-review-' + sellerIds[0];
          const p = await cancellationPreview(db, f.access, sellerIds);
          assert.equal(p.reviewRequired, true);
          await cancelSelectedParcels(db, f.access, {
            sellerIds,
            fingerprint: p.fingerprint,
            requestId,
            note: 'Cancel the selected items before they ship.',
            now: Date.now(),
          });
          const staff = { orderNumber: number, actorId: 'owner' },
            fresh = await cancellationPreview(db, staff, sellerIds);
          await cancelSelectedParcels(db, staff, {
            sellerIds,
            fingerprint: fresh.fingerprint,
            requestId: requestId + '-approved',
            reviewId: requestId,
            note: 'Approve this cancellation and return the verified payment.',
            now: Date.now(),
          });
          await executeFixtureRefund(db, {
            actorId: 'owner',
            kind: 'cancellation',
            sourceId: requestId + '-approved',
            customerId: target.buyerId,
          });
        }
        assert.equal(
          value(
            "SELECT SUM(cash_paisa) FROM cancellation_refund_sources WHERE state='paid'",
          ),
          f.placed.grandTotalPaisa -
            Number(value('SELECT buyer_platform_fee_paisa FROM orders')),
        );
        assert.equal(
          value(
            "SELECT balance_paisa FROM wallet_accounts WHERE user_id='checkout-buyer'",
          ),
          3000,
        );
        assert.equal(
          (await readFonepayIntent(db, target, number))?.traceId,
          '990215',
        );
      } finally {
        await f.dispose();
      }
    },
  );

void test('a slow payment run leaves the unchecked order for the next tick', async context => {
  const f = await fixture();
  try {
    assert.ok(await requestFonepayQr(f.db, target, f.number, pending));
    let first = true;
    const clock = context.mock.method(performance, 'now', () => {
      if (!first) return 32_000;
      first = false;
      return 0;
    });
    try {
      assert.equal(await checkOutstandingFonepay(f.db, target, paid), 'pending');
      assert.equal(f.value('SELECT trace_id FROM fonepay_checkout_intents'), null);
    } finally {
      clock.mock.restore();
    }
    assert.equal(await checkOutstandingFonepay(f.db, target, paid), 'paid');
    assert.equal(await checkOutstandingFonepay(f.db, target, paid), 'idle');
  } finally {
    await f.dispose();
  }
});
