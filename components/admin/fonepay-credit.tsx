'use client';
import Link from 'next/link';
import { useState } from 'react';
import { customerDateTime } from '@/lib/orders/customer-parcel-state';
import { formatPaisaExact } from '@/lib/marketplace/money-display';
import type { fonepaySettlement } from '@/lib/payments/fonepay-settlement';
import {
  useIncomingRecovery,
  type IncomingCommand,
} from './use-incoming-recovery';

type Props = {
  actorId: string;
  orderId: string;
  amount: number;
  traceId: string;
  state: Awaited<ReturnType<typeof fonepaySettlement>>;
};

export function FonepayCredit({
  actorId,
  orderId,
  amount,
  traceId,
  state,
}: Props) {
  const [pending, onPending] = useState<IncomingCommand | null>(null);
  const [checked, setChecked] = useState('');
  const [matched, setMatched] = useState(false);
  const journal = useIncomingRecovery({
    actorId,
    storageKey: `hastabazaar:fonepay:${actorId}:${orderId}`,
    pending,
    onPending,
    onRecorded: () => setMatched(true),
  });
  const locked =
    !journal.ready || journal.busy || journal.accessDenied || journal.saved;
  return (
    <div className="mt-4 grid gap-3 border-t pt-4 text-sm">
      <h3 className="font-semibold">Company bank account</h3>
      {state.review ? (
        <p role="alert">
          The bank credit needs another check. Review the bank statement before
          paying the seller.
        </p>
      ) : state.settled || matched ? (
        <output className="font-semibold text-[#23634d]">
          Bank credit matched to this payment.
        </output>
      ) : (
        <>
          <p>
            The customer paid. Check that the company received{' '}
            {formatPaisaExact(amount)} before paying the seller.
          </p>
          {state.credits.length === 0 ? (
            <p>
              There is no matching bank credit yet. In{' '}
              <Link href="/admin/payments?view=incoming" className="underline">
                Incoming payments
              </Link>
              , open More actions and record the bank credit. Use the Fonepay
              reference or transaction trace as the payer reference. Then return
              to this order.
            </p>
          ) : null}
          {state.credits.map((credit) => (
            <div
              key={credit.id}
              className="grid gap-2 rounded-xl border p-3 [overflow-wrap:anywhere]"
            >
              <p className="font-semibold">
                {formatPaisaExact(amount)} · {credit.transaction}
              </p>
              <p>{customerDateTime(credit.bankAt)} Nepal time</p>
              <label className="flex min-h-11 items-center gap-3">
                <input
                  type="checkbox"
                  disabled={locked}
                  checked={checked === credit.id}
                  onChange={(e) =>
                    setChecked(e.target.checked ? credit.id : '')
                  }
                />{' '}
                I checked this credit against the bank statement and Fonepay
                transaction {traceId}.
              </label>
              <button
                type="button"
                disabled={locked || checked !== credit.id}
                className="min-h-11 justify-self-start rounded-lg bg-[#14213d] px-4 text-white disabled:opacity-50"
                onClick={() =>
                  void journal.send('match_fonepay', String(credit.revision), {
                    orderId,
                    traceId,
                    receiptId: credit.id,
                    confirmed: true,
                  })
                }
              >
                Match bank credit
              </button>
            </div>
          ))}
        </>
      )}
      {journal.message && !matched ? <output>{journal.message}</output> : null}
      {journal.saved ? (
        <button
          type="button"
          className="min-h-11 justify-self-start underline"
          disabled={journal.busy || journal.accessDenied}
          onClick={() => void journal.recover()}
        >
          Check if the match was saved
        </button>
      ) : null}
      {journal.unrecorded ? (
        <button
          type="button"
          className="min-h-11 justify-self-start underline"
          disabled={journal.busy}
          onClick={journal.restart}
        >
          Review the bank credit again
        </button>
      ) : null}
    </div>
  );
}
