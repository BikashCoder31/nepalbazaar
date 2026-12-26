import Link from 'next/link';
import {
  ArrowRight,
  Banknote,
  Clock3,
  HandCoins,
  ReceiptText,
} from 'lucide-react';
import { SellerMetric } from './workspace-ui';
import { sellerTaskTimestamp } from '@/lib/seller/task-presentation';
import { sellerMoney } from '@/lib/seller/presentation';
import type { SellerEarnings } from '@/lib/seller/earnings';

export function SellerEarningsSummary({
  earnings,
  compact = false,
}: {
  earnings: SellerEarnings;
  compact?: boolean;
}) {
  const { registered, commission, managed } = earnings;
  const simulation = managed?.recordKind === 'simulation';
  const showRegistered =
    earnings.participationRoute !== 'managed_maker' ||
    earnings.hasRegisteredRecords;
  return (
    <div className="flex flex-col gap-6">
      {managed ? (
        <section
          aria-labelledby="managed-earnings-title"
          className="flex flex-col gap-4"
        >
          <div>
            <h2 id="managed-earnings-title" className="font-heading text-2xl">
              {simulation ? 'Managed Maker examples · no money paid' : 'Managed Maker earnings'}
            </h2>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              {simulation ? 'Retained simulation records do not authorize an actual payment.' : 'Actual sale-linked earnings.'}{' '}
              These are separate from Registered Seller earnings and fixed supplier payments.
            </p>
            {managed.recordKind === 'live' ? (
              <div className="mt-3 space-y-1 rounded-xl bg-[#E3E9F4] p-3 text-sm leading-6 text-[#14213D]">
                {managed.summary.nextHoldUntil ? (
                  <p><strong>Next hold ends {sellerTaskTimestamp(managed.summary.nextHoldUntil)}.</strong> This is when we can check the order for payment.</p>
                ) : null}
                <p>Hastabazaar arranges your payment. You don’t need to request it.
                  We check any open returns and your <Link href="/seller/finance#seller-bank-evidence" className="font-semibold underline">bank details</Link> first.</p>
              </div>
            ) : null}
            {managed.commercialModel === 'managed_sale_linked_percentage_v1' ? (
              <p className="mt-2 text-sm leading-6">
                {managed.retentionBps !== null ? (
                  <>
                    Saved terms for new sales:{' '}
                    <strong>
                      {managed.retentionBps / 100}% selling fee
                    </strong>
                    . Historical amounts keep their recorded terms.
                  </>
                ) : managed.offeredRetentionBps !== null && managed.offeredRetentionBps !== undefined ? (
                  <>
                    Current offer for new sales:{' '}
                    <strong>{managed.offeredRetentionBps / 100}% selling fee</strong>.
                    {' '}Review and accept these terms in{' '}
                    <Link href="/seller#managed-program" className="font-semibold text-primary underline">Managed Maker program details</Link>
                    {' '}before new sales. Historical amounts keep their recorded terms.
                  </>
                ) : (
                  'Current accepted sale-linked terms need review. Recorded earnings are shown without applying a replacement rate.'
                )}
              </p>
            ) : managed.commercialModel ===
              'managed_fixed_supplier_price_v1' ? (
              <p className="mt-2 text-sm leading-6">
                Fixed supplier prices are separate from the sale-linked totals
                below. View your existing supply history in{' '}
                <Link
                  className="font-semibold text-primary underline"
                  href="/seller#managed-program"
                >
                  Managed Maker program details
                </Link>
                . No percentage is applied to fixed supplier prices.
              </p>
            ) : (
              <p className="mt-2 text-sm leading-6">
                Current sale-linked terms are not available for this route.
                Historical maker amounts keep their recorded terms.
              </p>
            )}
          </div>
          <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-4">
            <SellerMetric
              label={simulation ? 'Simulated eligible amount' : 'Eligible for payment'}
              value={sellerMoney(managed.summary.payablePaisa)}
              detail="This amount has passed our checks and is waiting for payment."
              icon={HandCoins}
              href={compact ? '/seller/finance' : undefined}
            />
            <SellerMetric
              label={simulation ? 'Simulated held amount' : 'Held or blocked'}
              value={sellerMoney(managed.summary.blockedPaisa)}
              detail="Waiting for the hold to end or for us to finish a check. This may include money set aside for payment."
              icon={Clock3}
            />
            <SellerMetric
              label={simulation ? 'Simulated allocations' : 'Allocated to payouts'}
              value={sellerMoney(managed.summary.reservedPaisa)}
              detail="Set aside for a payment. We have not confirmed that it reached your bank."
              icon={ReceiptText}
            />
            <SellerMetric
              label={simulation ? 'Simulated recorded payments' : 'Recorded paid'}
              value={sellerMoney(managed.summary.paidPaisa)}
              detail="Payments marked as paid by Hastabazaar."
              icon={Banknote}
            />
          </div>
          {managed.summary.needsReconciliation ? (
            <output className="block rounded-xl border border-destructive/40 p-4 text-sm text-destructive">
              We need to check your balance before we can pay you.
            </output>
          ) : null}
          {managed.simulationHistory ? (
            <details className="rounded-xl border p-4">
              <summary className="cursor-pointer font-semibold">Retained examples · no money paid</summary>
              <p className="my-3 text-sm">These records remain separate from actual earnings and payment eligibility.</p>
              <dl className="grid gap-3 text-sm sm:grid-cols-3">
                <div><dt>Simulated unpaid ledger balance</dt><dd className="tabular-nums">{sellerMoney(managed.simulationHistory.balancePaisa)}</dd></div>
                <div><dt>Simulated eligible amount</dt><dd className="tabular-nums">{sellerMoney(managed.simulationHistory.payablePaisa)}</dd></div>
                <div><dt>Simulated recorded payments</dt><dd className="tabular-nums">{sellerMoney(managed.simulationHistory.paidPaisa)}</dd></div>
              </dl>
            </details>
          ) : null}
          {!compact ? (
            <p className="text-sm leading-6 text-muted-foreground">
              Unpaid ledger balance: {sellerMoney(managed.summary.balancePaisa)}
              . Refund offsets: {sellerMoney(managed.summary.refundOffsetPaisa)}
              . Some amounts appear in more than one group. Please don’t add them together.
            </p>
          ) : null}
        </section>
      ) : null}
      {showRegistered ? (
        <section
          aria-labelledby="registered-earnings-title"
          className="flex flex-col gap-4"
        >
          <div>
            <h2
              id="registered-earnings-title"
              className="font-heading text-2xl"
            >
              Registered Seller earnings
            </h2>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              From the existing Registered Seller ledger and payout records.
              Managed Maker amounts are excluded.
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-4">
            <SellerMetric
              label="Available for payout"
              value={sellerMoney(registered.availablePaisa)}
              detail="Net released entries, excluding amounts already allocated to payouts. Not yet paid."
              icon={HandCoins}
              href={compact ? '/seller/finance' : undefined}
            />
            <SellerMetric
              label="Awaiting release"
              value={sellerMoney(registered.pendingPaisa)}
              detail="Net unallocated entries with a future release date. Unscheduled holds remain in the ledger."
              icon={Clock3}
            />
            <SellerMetric
              label="Recorded paid"
              value={sellerMoney(registered.paidPaisa)}
              detail="Payouts whose recorded status is paid. A payout request does not transfer money."
              icon={Banknote}
            />
            <SellerMetric
              label="Recorded gross sales"
              value={sellerMoney(registered.grossSalesPaisa)}
              detail="Sale entries before commission and seller-liable refunds. This is not your payout balance."
              icon={ReceiptText}
            />
          </div>
          {commission ? <p className="text-sm leading-6">
            {commission.acceptedAt !== null ? 'Accepted fee supplement for new orders: ' : earnings.commissionAccepted === false ? 'Current rate offered for new orders: ' : 'Current saved commission for new orders: '}
            <strong>{commission.basisPoints / 100}% selling fee</strong>. Historical entries
            keep their recorded commission.
          </p> : null}
          {earnings.marketplaceFees ? <div className="space-y-2 rounded-xl border p-4">
            <h3 className="font-semibold">Original marketplace fees</h3>
            <dl className="grid gap-3 text-sm sm:grid-cols-3">
              <div><dt>Original standard fees</dt><dd>{sellerMoney(earnings.marketplaceFees.originalStandardPaisa)}</dd></div>
              <div><dt>Original fees waived</dt><dd>{sellerMoney(earnings.marketplaceFees.originalWaivedPaisa)}</dd></div>
              <div><dt>Original net fees</dt><dd>{sellerMoney(earnings.marketplaceFees.originalNetPaisa)}</dd></div>
            </dl>
            <p className="text-xs text-muted-foreground">Includes original orders before cancellations and refunds. These are not remaining fees or payout balances. Open an order to see its recorded campaign.</p>
          </div> : null}
          {earnings.currentRateUnavailable ? <output className="block text-sm leading-6">Current commission terms are unavailable. New orders require configured, accepted terms. Recorded earnings below keep their original amounts.</output> : earnings.commissionAccepted === false && commission ? (
            <p className="text-sm leading-6 text-amber-800 dark:text-amber-200">
              {earnings.offeredCommissionBps !== undefined && earnings.offeredCommissionBps !== commission.basisPoints ? (
                <>Current terms offered: <strong>{earnings.offeredCommissionBps / 100}% selling fee</strong>.{' '}</>
              ) : null}
              Acceptance is required before new orders.{' '}
              <Link href="/seller" className="font-semibold underline">Review and accept the current seller terms</Link>.
            </p>
          ) : null}
          {!compact ? (
            <dl className="grid gap-4 rounded-2xl border bg-card p-5 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-muted-foreground">
                  Recorded commission deductions
                </dt>
                <dd className="mt-1 font-semibold tabular-nums">
                  {sellerMoney(registered.commissionPaisa)}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">
                  Recorded commission reversals
                </dt>
                <dd className="mt-1 font-semibold tabular-nums">
                  {sellerMoney(registered.commissionReversalPaisa)}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">
                  Recorded seller-liable refunds
                </dt>
                <dd className="mt-1 font-semibold tabular-nums">
                  {sellerMoney(registered.refundPaisa)}
                </dd>
              </div>
            </dl>
          ) : null}
        </section>
      ) : null}
      {compact ? (
        <Link
          href="/seller/finance"
          className="section-link min-h-11 self-start"
        >
          View earnings and payout history
          <ArrowRight aria-hidden="true" className="size-4" />
        </Link>
      ) : null}
    </div>
  );
}
