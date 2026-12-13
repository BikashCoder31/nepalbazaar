import assert from 'node:assert/strict';
import test from 'node:test';
import { readOrderQueue } from '../app/admin/orders/read-order-queue';
import { orderDeadline, orderQueueHref } from '../app/admin/orders/order-queue-presentation';
import { countOrdersForOperations } from '../lib/db/repositories/orders';
import { marketplaceSummaryRange } from '../lib/admin/marketplace-period';
import { manualOrderFixture } from './helpers/manual-payment-fixture';

void test('order views match Today across Nepal midnight and preserve saved filters and payment totals', async () => {
  const f = await manualOrderFixture();
  try {
    const now = Date.parse('2026-12-12T00:08:00+05:45');
    const today = marketplaceSummaryRange('today', now);
    const read = (view: string, q = f.order.orderNumber) =>
      readOrderQueue(f.db, { view, q, sort: 'oldest' }, {
        now, isSuperAdmin: true, canViewFinanceFollowups: true,
      });
    for (const at of [today.start! - 1, today.start!, now, now + 1]) {
      f.sqlite.prepare('UPDATE orders SET placed_at=? WHERE id=?').run(at, f.orderId);
      const results = await read('today');
      const expected = await countOrdersForOperations(f.db, { q: f.order.orderNumber }, {
        by: 'placedAt', from: today.start!, through: now,
      });
      assert.equal(results.total, expected);
      assert.equal(results.orders.length, expected);
      assert.equal(results.viewCounts.today, expected);
      if (expected) {
        assert.equal(results.orders[0].id, f.orderId);
        assert.equal(results.orders[0].grandTotalPaisa, f.order.grandTotalPaisa);
        const url = new URL(orderQueueHref(results.filters, 1, f.orderId), 'https://fixture.test');
        assert.equal(url.searchParams.get('view'), 'today');
        assert.equal(url.searchParams.get('q'), f.order.orderNumber);
        assert.equal(url.searchParams.get('sort'), 'oldest');
        assert.equal(url.searchParams.get('order'), f.orderId);
      }
    }
    for (const [stage, view] of [['ready_for_pickup', 'pickup'], ['dispatched', 'courier']] as const) {
      f.sqlite.prepare('UPDATE orders SET status=? WHERE id=?').run(stage, f.orderId);
      const results = await read(view);
      assert.equal(results.total, 1);
      assert.equal(results.orders[0].status, stage);
      assert.equal(results.viewCounts.transit, 1);
      assert.equal(results.viewCounts[view === 'pickup' ? 'courier' : 'pickup'], 0);
    }
    assert.equal((await read('all', '%')).total, 0);
  } finally { f.dispose(); }
});

void test('late orders show an absolute Nepal deadline alongside the delay', () => {
  const due = Date.parse('2026-12-11T18:15:00Z');
  assert.equal(orderDeadline(null, due), null);
  assert.match(orderDeadline(due, due + 5 * 60_000)!, /12 Dec 2026.*5 min/);
  assert.match(orderDeadline(due, due + 86400_000)!, /12 Dec 2026.*1 day/);
});
