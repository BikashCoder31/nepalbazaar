import assert from 'node:assert/strict';
import type { SQLInputValue } from 'node:sqlite';
import test from 'node:test';
import { readBusinessReport } from '../app/admin/analytics/business-report-data';
import { businessReportRange } from '../app/admin/analytics/business-report-range';
import { parseAccountingQuery } from '../lib/accounting/filters';
import { readAccountingSources } from '../lib/accounting/source-queries';
import { getCommissionReport } from '../lib/db/repositories/commission-reporting';
import { readOrderMarketplaceFees } from '../lib/db/repositories/fee-waivers';
import { buildEarningsAccrualStatements, getSellerFinanceSummary } from '../lib/db/repositories/payouts';
import { getSellerReturnDetail, reviewReturnAsAdmin } from '../lib/db/repositories/returns';
import { COMPANY_OWNED_RULE, COMPANY_SALE_PRICE } from '../lib/payments/company-owned';
import { readSellerRecoverySource } from '../lib/payments/seller-recovery';
import { accountingFixture } from './helpers/accounting-fixture';

const now = Date.parse('2026-11-12T00:00:00Z');

// A permissive, in-memory copy exercises application filters independently of
// the insert guards that also reject inconsistent ownership or ledger entries.
async function financeFixture() {
  const f = await accountingFixture();
  const db = {
    prepare(sql: string) {
      if (/^\s*(SELECT|WITH)\b/i.test(sql)) return f.db.prepare(sql);
      const statement = f.sqlite.prepare(sql);
      let values: SQLInputValue[] = [];
      return {
        bind(...bindings: SQLInputValue[]) { values = bindings; return this; },
        async all() { return { results: statement.all(...values) }; },
        async run() { return statement.run(...values); },
      };
    },
    async batch(statements: D1PreparedStatement[]) {
      for (const statement of statements) await statement.run();
    },
  } as unknown as D1Database;
  f.insert('seller_profiles', {id: 'shop', trading_name: 'Shop', user_id: 'shop-owner', created_at: now - 1000});
  for (const id of ['company', 'ordinary']) {
    const company = id === 'company';
    f.insert('orders', {
      id, order_number: id, customer_id: 'buyer', payment_mode: 'prepaid', payment_status: 'paid',
      status: 'delivered', created_at: now - 500, placed_at: now - 500, delivered_at: now - 100,
      grand_total_paisa: company ? COMPANY_SALE_PRICE.maximumPaisa : 10_000,
    });
    f.insert('order_items', {
      id, order_id: id, seller_id: 'shop', seller_name_snapshot: 'Shop', fulfillment_status: 'delivered',
      commission_rule_version: company ? COMPANY_OWNED_RULE : 'ordinary-v1',
      quantity: 1, commission_bps: company ? 0 : 900, commission_paisa: company ? 0 : 900,
      seller_discount_paisa: 0, line_total_paisa: company ? COMPANY_SALE_PRICE.sellerBasePaisa : 10_000,
    });
  }
  return {...f, writer: db};
}

void test('company stock earns no seller money or fees, including later accrual and reports for the same shop', async t => {
  const f = await financeFixture();
  t.after(() => f.dispose());
  await f.writer.batch(buildEarningsAccrualStatements(f.writer, {orderId: 'company', now}));
  await f.writer.batch(buildEarningsAccrualStatements(f.writer, {now}));
  const entries = f.sqlite.prepare('SELECT order_item_id AS item, type FROM seller_ledger_entries').all();
  assert.ok(entries.some(row => row.item === 'ordinary' && row.type === 'sale'));
  assert.ok(entries.every(row => row.item !== 'company'));
  const report = await getCommissionReport(f.db, {});
  assert.deepEqual(report.rows.map(row => row.orderId), ['ordinary']);
  const fees = await readOrderMarketplaceFees(f.db, ['company', 'ordinary']);
  assert.deepEqual([...fees.keys()], ['ordinary']);
  // The permissive fixture copies tables only. Neither order has cash due.
  f.sqlite.exec('CREATE VIEW cod_reconciliation_balances AS SELECT shipping_job_id, 0 AS remaining_paisa FROM shipping_parcels');
  const business = await readBusinessReport(f.writer, businessReportRange('1', now), {id: 'reviewer', role: 'super_admin'});
  assert.equal(business.commerce?.grossPaisa, COMPANY_SALE_PRICE.maximumPaisa + 10_000);
  assert.equal(business.topSellers[0]?.amountPaisa, 10_000);

  // Even a stray imported ledger row cannot become a balance or a commission.
  const before = await getSellerFinanceSummary(f.db, 'shop', now + 100 * 86_400_000);
  assert.equal(before.grossSalesPaisa, 10_000);
  for (const [id, amount] of [['sale', 6000], ['refund', -1000], ['commission', -100]] as const) {
    f.insert('seller_ledger_entries', {
      id, seller_id: 'shop', order_item_id: 'company', type: id, amount_paisa: amount,
      available_at: now, created_at: now,
    });
  }
  assert.deepEqual(await getSellerFinanceSummary(f.db, 'shop', now + 100 * 86_400_000), before);
  const query = parseAccountingQuery(new URLSearchParams('period=all&section=sellers'), now);
  const records = await readAccountingSources(f.db, query, now, 'local_staging');
  assert.equal(records.metrics.find(row => row.key === 'seller_commission_earned')?.amountPaisa, '900');
  assert.ok(!records.rows.some(row => ['company', 'sale', 'refund', 'commission'].includes(row.sourceId)));
});

void test('staff cannot assign a company return or open a debt against the shop', async t => {
  const f = await financeFixture();
  t.after(() => f.dispose());
  f.insert('users', {id: 'reviewer', status: 'active'});
  f.insert('user_roles', {user_id: 'reviewer', role: 'super_admin'});
  f.insert('return_requests', {
    id: 'case', order_item_id: 'company', status: 'requested', requested_by: 'buyer', quantity: 1,
  });
  assert.equal(await getSellerReturnDetail(f.db, 'case', 'shop'), null);
  await assert.rejects(reviewReturnAsAdmin(f.writer, {
    actorId: 'reviewer', actorRole: 'super_admin', returnRequestId: 'case', action: 'approve',
    outcome: 'refund', responsibility: 'seller', requestId: 'bad-charge', now,
    note: 'Review a company item.', publicMessageEn: 'We reviewed your return.', publicMessageNe: '',
  }), /Hastabazaar owns this item/);
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM refunds').get()?.n, 0);
  f.insert('refunds', {
    id: 'paid', order_id: 'company', return_request_id: 'case', status: 'paid', liability: 'platform',
    item_amount_paisa: COMPANY_SALE_PRICE.customerUnitPaisa,
  });
  await assert.rejects(readSellerRecoverySource(f.db, {kind: 'refund', id: 'paid'}), /source was not found/);
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM seller_recovery_cases').get()?.n, 0);
});
