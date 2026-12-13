import type { AccountingWorkspace } from './types';
import { formatPaisa } from './money';
import { SIMULATED_RECORD_LABEL } from '../staging/environment';
import { accountingEnvironment } from './environment';

// Only saved, attributable seller movements. Estimates, payout instructions,
// customer details and company-book entries have no representation here.
const types = new Map([
  ['sale', 'Sale'], ['commission', 'Commission'], ['refund', 'Refund'],
  ['commission_reversal', 'Commission returned'], ['reserve_hold', 'Reserve held'],
  ['reserve_release', 'Reserve released'],
]);
const deductions = new Set(['commission', 'refund', 'reserve_hold']);

function validAmount(kind: string, amount: string | null) {
  if (!types.has(kind) || amount === null || !/^-?(0|[1-9]\d*)$/.test(amount)) return false;
  return deductions.has(kind) ? BigInt(amount) <= 0 : BigInt(amount) >= 0;
}

export function sellerLedgerReview(workspace: AccountingWorkspace) {
  const { query, rows, issues, coverage } = workspace;
  const entries = rows.filter(row => row.sourceKind === 'seller_ledger_entry');
  if (query.section !== 'sellers' || !entries.length) return null;
  if (!coverage.some(c => c.source === 'sellers' && c.available) ||
      issues.length || coverage.some(c => !c.available) ||
      entries.some(row => row.model !== 'independent_seller' || !Number.isSafeInteger(row.recordedAt) ||
        !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,190}$/.test(row.sourceId) ||
        !validAmount(row.state, row.amountPaisa) || row.points !== null ||
        row.recordedAt < query.fromAt || row.recordedAt >= query.toExclusive ||
        row.recordedAt > workspace.observedAt) ||
      new Set(entries.map(row => row.sourceId)).size !== entries.length) {
    return { error: 'Check the source records and any issues before downloading this ledger.' } as const;
  }
  const records = entries.map(row => [row.sourceId, row.state, row.amountPaisa!, row.recordedAt] as const);
  return { records, scope: JSON.stringify([workspace.environment, query.period, query.fromAt,
    query.period === 'all' ? null : query.toExclusive, query.pageSize, query.cursor, records]) };
}

export async function ledgerTag(scope: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(scope));
  return '"' + Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('') + '"';
}

export function sellerLedgerCsv(workspace: AccountingWorkspace,
  review: Extract<ReturnType<typeof sellerLedgerReview>, { records: unknown }>) {
  const date = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kathmandu', dateStyle: 'medium', timeStyle: 'medium',
  });
  const columns = ['Use', 'Source', 'Checked in Nepal', 'Recorded in Nepal', 'Entry reference', 'Activity', 'Signed amount'];
  const label = workspace.environment === accountingEnvironment({ HASTABAZAAR_RUNTIME_ENV: 'local_staging' })
    ? 'Seller ledger review only · ' + SIMULATED_RECORD_LABEL
    : 'Seller ledger review only';
  const records = review.records.map(([id, kind, amount, at]) => [
    label, workspace.environment, date.format(workspace.observedAt),
    date.format(at), 'Entry ' + id, types.get(kind)!,
    formatPaisa(amount).replace(/^-NPR /, 'NPR -'),
  ]);
  return '\ufeff' + [columns, ...records].map(row =>
    row.map(cell => '"' + cell.replaceAll('"', '""') + '"').join(',')).join('\r\n');
}
