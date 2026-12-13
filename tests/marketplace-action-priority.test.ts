import './helpers/written-guidance-runtime';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { CustomerOrderSummary } from '../lib/orders/customer-order-list';
import type { SellerWorkspaceTask } from '../lib/seller/workspace-tasks';

const due = Date.UTC(2026, 11, 12, 13, 25);

void test('ratings stay below orders and only an open payment needs the shopper', async () => {
  const { CustomerOrderList } = await import('../components/account/order-list');
  const past: CustomerOrderSummary = {
    id: 'past', orderNumber: 'PAST', placedAt: due, status: 'delivered', paymentMode: 'cod',
    paymentStatus: 'paid', grandTotalPaisa: 10000, paymentDeadline: null, paymentCutoff: null,
    paymentClosed: null, paymentVerified: null, paymentReleased: null, claimStatus: null,
    remainingPaisa: 0, paymentException: 0, firstCodPending: false, hasAftercare: false,
    bankAction: false, bankReview: false, fonepay: false, questions: [],
    parcels: [{
      sellerId: 'seller', sellerName: 'Test shop', status: 'delivered', courierName: null,
      trackingReference: null, trackingUrl: null, failureReason: null, codPaisa: null,
      estimatedMinDays: null, estimatedMaxDays: null, stageTimes: {},
      items: [{ id: 'item', name: 'Tray', mediaId: null, productId: 'tray', quantity: 1, status: 'delivered', reviewable: true }],
    }],
  };
  const render = (orders: CustomerOrderSummary[]) => renderToStaticMarkup(
    createElement(CustomerOrderList, { orders, tab: 'active', query: '' }),
  );
  const optional = render([past]);
  assert.doesNotMatch(optional, /orders-your-turn/);
  assert.match(optional, /Order list[\s\S]*Rate past orders · Optional[\s\S]*href="\/account\/reviews\/PAST"/);
  const payment = { ...past, id: 'due', orderNumber: 'DUE', paymentMode: 'bank_transfer',
    paymentStatus: 'pending', status: 'pending_payment', bankAction: true, remainingPaisa: 10000, parcels: [] };
  assert.match(render([past, payment]), /1 thing needs you[\s\S]*payments\/due[\s\S]*optional-reviews/);
});

void test('a late staff review keeps its original Nepal time without asking the seller to resend', async () => {
  const { SellerWorkspaceTaskList } = await import('../components/seller/workspace-task-list');
  const review: SellerWorkspaceTask = {
    key: 'review', sourceId: 'review', family: 'review', reference: 'REF123', title: 'Check pouch',
    status: 'under_review', nextActor: 'Hastabazaar', sellerActionRequired: false, group: 'waiting',
    severity: 'normal', startedAt: due - 3600000, updatedAt: due - 3600000, dueAt: null,
    nextUpdateAt: due, href: '/seller/products/intakes/review',
  };
  const render = (observedAt: number) => renderToStaticMarkup(createElement(SellerWorkspaceTaskList, {
    model: { view: 'active', tasks: [review], hasMore: false, nextCursor: null, unavailableFamilies: [], observedAt },
  }));
  assert.match(render(due - 1), /Next update 12 Dec 2026 at 7:10 pm Nepal time/);
  const late = render(due + 1);
  assert.match(late, /Our review is late[\s\S]*Reference[\s\S]*REF123/);
  assert.match(late, /Update was due 12 Dec 2026 at 7:10 pm Nepal time/);
  assert.doesNotMatch(late, /Next update/);
});
