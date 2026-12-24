import {pendingCodCallsSql} from '../../orders/first-cod-review';
import { sellerApplicationFromSql, sellerAwaitingReviewSql } from '../../admin/queue-filters';
import { can, type Permission } from '@/lib/marketplace/permissions';
import type { StaffRole } from '@/lib/auth/staff';
import { pendingProductCount } from '@/lib/products/review-queue';

export interface AdminWorkSummary {
  sellers: number;
  products: number;
  readyOrders: number;
  returns: number;
  complaints: number;
  payoutRequests: number;
  approvals: null | {
    payouts: number;
    highValueRefunds: number;
    promotions: number;
  };
}

/** Complete queue counts, independent of capped lists. Call after staff authorization. */
export async function getAdminWorkSummary(
  database: D1Database,
  role: StaffRole,
  permissions?: readonly Permission[],
  actorId?: string,
): Promise<AdminWorkSummary> {
  if (role !== 'admin' && role !== 'super_admin')
    throw new Error('Staff access required.');
  const allowed = (permission: Permission) => can({role, permissions}, permission);
  const reviewSellers = allowed('seller.application.review');
  const excludedOwner = reviewSellers && role !== 'super_admin' ? actorId : undefined;
  const products = allowed('product.review') ? pendingProductCount(actorId) : null;
  const query = database
    .prepare(`SELECT
    ${reviewSellers ? `(SELECT COUNT(*) ${sellerApplicationFromSql} WHERE ${sellerAwaitingReviewSql}
      ${excludedOwner ? 'AND seller_profiles.user_id <> ?' : ''})` : '0'} AS sellers,
    ${products?.sql ?? '0'} AS products,
    ${allowed('order.manage') ?  `(SELECT COUNT(*) FROM (SELECT order_id FROM order_items WHERE fulfillment_status='ready_for_pickup'
      UNION SELECT o.id ${pendingCodCallsSql}) orders_needing_work)` : '0'} AS readyOrders,
    ${allowed('support.manage') ? "(SELECT COUNT(*) FROM return_requests WHERE status IN ('requested', 'under_investigation', 'needs_customer_changes', 'pending_high_value_approval', 'approved', 'in_transit', 'received'))" : '0'} AS returns,
    ${allowed('support.manage') ? "(SELECT COUNT(*) FROM complaints WHERE status IN ('open', 'assigned', 'investigating', 'waiting_customer', 'escalated'))" : '0'} AS complaints,
    ${allowed('payout.prepare') ? "(SELECT COUNT(*) FROM payout_requests WHERE status = 'submitted')" : '0'} AS payoutRequests
  `);
  const bindings = [...(excludedOwner ? [excludedOwner] : []), ...(products?.bindings ?? [])];
  const work = await (bindings.length ? query.bind(...bindings) : query)
    .first<Omit<AdminWorkSummary, 'approvals'>>();
  const approvals =
    role === 'super_admin'
      ? await database
          .prepare(`SELECT
    (SELECT COUNT(*) FROM payouts WHERE status IN ('prepared', 'scheduled')) AS payouts,
    (SELECT COUNT(*) FROM return_requests WHERE status = 'pending_high_value_approval') AS highValueRefunds,
    (SELECT COUNT(*) FROM promotions WHERE status = 'pending_approval') AS promotions
  `)
          .first<NonNullable<AdminWorkSummary['approvals']>>()
      : null;
  return {
    sellers: 0,
    products: 0,
    readyOrders: 0,
    returns: 0,
    complaints: 0,
    payoutRequests: 0,
    ...work,
    approvals,
  };
}
