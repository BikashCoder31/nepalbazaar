'use client';
import { askBeforeChange } from '@/components/ui/ask-before-change';
import { formatPaisaExact as money } from '@/lib/marketplace/money-display';
import { FormGuide } from '@/components/forms/form-guide';
import Link from 'next/link';
import {incomingParcelHref} from '@/lib/payments/incoming-links';
import { useRef, useState, useSyncExternalStore, type SyntheticEvent } from 'react';
import { useRouter } from 'next/navigation';
import { nprToPaisa } from '@/lib/incentives/presentation';
import type { AdminOrderParcel as Parcel } from '@/lib/operations/parcels';
import { ConfiguredFields } from '@/components/forms/configured-fields';
import { usePublishedFormConfig } from '@/components/forms/form-config-client';
import { configuredJsonPayload, readConfiguredSubmission } from '@/lib/forms/client-submission';
import { clearSessionAttempt, getOrCreateSessionAttempt, hasSessionAttempt, sessionAttemptKey } from '@/lib/forms/client-attempt';
import { ACTOR_INTENT_HEADER } from '@/lib/http/actor-intent';
import { DeliveryFailureReasonField } from './delivery-failure-reason-field';
import type { CancellationCause } from '@/lib/cancellation/causes';
import { CancellationCauseField } from './cancellation-cause-field';
const BASE_KEYS = ['jobId','version','action','note','method','riderEmail','courierName','trackingCode',
  'trackingUrl','reference','amount','amountPaisa','cashRecordId','failureReason','cause','requestId'];
// Hydrate the absent server snapshot; own attempt mutations rerender the client.
const subscribeToAttempt = () => () => undefined;

type Cash = {
  id: string;
  jobId: string;
  kind: string;
  amountPaisa: number;
  reference: string;
  status: string;
  maker: string;
  dueAt: number | null;
  outstandingPaisa: number | null;
  riderId: string | null;
};
type Compensation = {
  id: string;
  jobId: string;
  riderId: string;
  outcome: string;
  ratePaisa: number;
  amountPaisa: number;
  status: string;
  createdAt: number;
};
export function ParcelControls({
  orderId,
  parcels,
  records,
  compensation,
  actorId,
  isSuperAdmin = false,
  canReviewIncoming = false,
  returnTo,
  canPrepare,
  failureReasonsAvailable = false,
  cancellationCausesBySeller,
}: {
  orderId: string;
  parcels: Parcel[];
  records: Cash[];
  compensation: Compensation[];
  actorId: string;
  isSuperAdmin?: boolean;
  canReviewIncoming?: boolean;
  returnTo?: string;
  canPrepare: boolean;
  failureReasonsAvailable?: boolean;
  cancellationCausesBySeller?: Record<string, CancellationCause | null>;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState('');
  async function send(body: Record<string, unknown>): Promise<{ response: Response; code?: string; confirmed: boolean } | null> {
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch(`/api/admin/orders/${orderId}/parcels`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(body.failureReason || body.cause ? { [ACTOR_INTENT_HEADER]: actorId } : {}) },
        body: JSON.stringify({ ...body, requestId: typeof body.requestId === 'string' ? body.requestId : crypto.randomUUID() }),
      });
      const result = (await response.json().catch(() => null)) as { error?: string; code?: string; ok?: boolean } | null;
      if (!response.ok) {
        setMessage(result?.error ?? 'Update failed.');
        return { response, code: result?.code, confirmed: false };
      }
      if (result?.ok !== true) {
        setMessage('The response could not be verified. Retry with the same request.');
        return { response, code: result?.code, confirmed: false };
      }
      setMessage(body.action === 'deliver' ? 'Parcel marked as delivered.' : 'Parcel record updated.');
      router.refresh();
      return { response, code: result.code, confirmed: true };
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Update failed.');
      return null;
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="min-w-0 space-y-4 rounded-2xl border bg-card p-3 [overflow-wrap:anywhere] sm:p-5">
      <h2 className="font-heading text-2xl">Parcels and cash on delivery</h2>
      <Link className="text-sm underline" href="/admin/staff-form-history?kind=parcel-control">View parcel form history</Link>
      <p className="text-sm">
        Each shop has its own parcel. Record delivery first, then the cash the customer paid.
        Check money received from the courier separately. The order total stays the same.
      </p>
      {!parcels.length ? (
        canPrepare ? (
          <button
            className="rounded-lg bg-primary p-3 text-primary-foreground"
            disabled={busy}
            onClick={() => void send({ action: 'setup' })}
          >
            Prepare seller parcels
          </button>
        ) : (
          <p>This historical order keeps its existing fulfillment records.</p>
        )
      ) : (
        parcels.map((p) => (
          <article className="space-y-3 rounded-xl border p-4" key={p.id}>
            <h3 className="font-semibold">
              {p.sellerName} · {p.status.replaceAll('_', ' ')}
            </h3>
            <Link className="text-sm underline" href={`/admin/staff-form-history?kind=parcel-control&id=${encodeURIComponent(p.id)}`}>View this parcel’s form history</Link>
            <dl className="grid gap-3 rounded-xl bg-muted p-3 text-sm sm:grid-cols-2 xl:grid-cols-4 [&_dd]:font-semibold [&_dd]:tabular-nums">
              <div><dt>Customer paid</dt><dd>{money(p.collectedPaisa)}</dd></div>
              <div><dt>Left to collect</dt><dd>{money(p.codDuePaisa - p.collectedPaisa)}</dd></div>
              <div><dt>Received from courier</dt><dd>{money(p.actualCashPaisa)}</dd></div>
              <div><dt>With courier</dt><dd>{p.remainingPaisa < 0 ? 'Needs review' : money(p.remainingPaisa)}</dd></div>
              {p.approvedDeductionsPaisa > 0 ? <div className="sm:col-span-2"><dt>Approved costs taken out by the courier</dt><dd>{money(p.approvedDeductionsPaisa)}</dd></div> : null}
              {p.remittedPaisa !== p.actualCashPaisa ? <div className="sm:col-span-2"><dt>Reported by courier before receipt checks</dt><dd>{money(p.remittedPaisa)}</dd></div> : null}
            </dl>
            {p.method === 'own_rider' ? (
              <p className="text-sm">
                Open-box assignment:{' '}
                {p.openBoxRequired
                  ? 'required for this snapshotted parcel'
                  : 'not required for this snapshotted parcel'}
                .
              </p>
            ) : null}
            {['delivery_failed', 'returning', 'returned', 'cancelled'].includes(
              p.status,
            ) ? (
              <p role="alert">
                Delivery exception: review the order’s complaint/aftercare case
                before any refund or credit decision. Financial release remains
                on hold.
              </p>
            ) : null}
            <p className="text-sm">
              Cash due on delivery · {money(p.codDuePaisa)}. Courier costs · {money(p.courierCostPaisa)}.
              These costs do not change what the customer pays or the seller earns.
            </p>
            <ParcelForm key={p.version} parcel={p} busy={busy} send={send}
              pendingReport={records.some(record => record.jobId === p.id && record.kind === 'remittance' && record.status === 'pending')}
              cancellationCause={cancellationCausesBySeller && (cancellationCausesBySeller[p.sellerId] ?? null)}
              recordFailureReason={failureReasonsAvailable && p.method === 'courier' && p.riderUserId === null} />
            {records
              .filter((r) => r.jobId === p.id)
              .map((r) => (
                <div key={r.id} className="rounded-lg bg-muted p-3 text-sm">
                  <p>
                    {r.kind} · {money(r.amountPaisa)} · {r.reference} ·{' '}
                    {r.status}
                  </p>
                  {r.dueAt !== null ? (
                    <p
                      className={
                        r.outstandingPaisa && r.dueAt < Date.now()
                          ? 'text-destructive'
                          : ''
                      }
                    >
                      Remittance expected by{' '}
                      {new Date(r.dueAt).toLocaleString('en-NP', {
                        timeZone: 'Asia/Kathmandu',
                      })}{' '}
                      Nepal time · still due {money(r.outstandingPaisa ?? 0)}
                    </p>
                  ) : null}
                  {r.status === 'pending' ? (
                    <div className="mt-2 flex flex-wrap gap-3">
                      {r.kind === 'remittance' && canReviewIncoming && (isSuperAdmin || (r.riderId !== actorId && r.maker !== actorId)) ? (
                        <Link className="rounded border p-2 underline" href={incomingParcelHref(orderId,p.id,r.id,returnTo??'/admin/orders/'+encodeURIComponent(orderId))}>Review exact remittance in Incoming payments</Link>
                      ) : <span>Actual company receipt and allocation require an eligible Finance reviewer in Incoming payments.</span>}
                      <button
                        className="min-h-11 rounded border p-2"
                        disabled={busy || (p.method !== 'own_rider' && !isSuperAdmin) || r.riderId === actorId || (r.maker === actorId && !isSuperAdmin)}
                        onClick={() =>
                          void send({
                            jobId: p.id,
                            version: p.version,
                            action: 'reject_remittance',
                            cashRecordId: r.id,
                            note: 'Staff review rejected the remittance evidence.',
                          })
                        }
                      >
                        Reject
                      </button>
                      {p.method !== 'own_rider' && !isSuperAdmin ? (
                        <span>Super Admin confirmation required.</span>
                      ) : r.riderId === actorId || (r.maker === actorId && !isSuperAdmin) ? (
                        <span>
                          Rejecting this claim requires another eligible reviewer.
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ))}
            {compensation
              .filter((entry) => entry.jobId === p.id)
              .map((entry) => (
                <div
                  key={entry.id}
                  className="rounded-lg border border-dashed p-3 text-sm"
                >
                  <p>
                    Historical simulated delivery compensation · {entry.outcome} ·{' '}
                    {money(entry.amountPaisa)} · {entry.status}
                  </p>
                  <p>
                    Separate ledger only; it does not offset COD, delivery
                    charges, or seller/maker balances.
                  </p>
                </div>
              ))}
          </article>
        ))
      )}
      <output className="block" aria-live="polite">
        {message}
      </output>
      <p className="text-sm text-muted-foreground">
        Save proof of money that changed hands. This form does not send money or pay the seller.
        Failed or returned deliveries do not automatically release payments or rewards.
      </p>
    </section>
  );
}
function ParcelForm({
  pendingReport,
  parcel: p,
  busy,
  send,
  recordFailureReason,
  cancellationCause,
}: {
  parcel: Parcel;
  pendingReport: boolean;
  busy: boolean;
  recordFailureReason: boolean;
  cancellationCause?: CancellationCause | null;
  send: (body: Record<string, unknown>) => Promise<{ response: Response; code?: string; confirmed: boolean } | null>;
}) {
  const cashLeft = p.codDuePaisa - p.collectedPaisa;
  const withCourier = p.remainingPaisa;
  const checkCorrection = Boolean(p.correctionHeld) || withCourier < 0;
  const [action, setAction] = useState(
    p.method === 'courier' && p.status === 'delivered' && cashLeft > 0 ? 'collect'
    : p.method === 'courier' && p.status === 'dispatched' ? 'deliver'
    : p.status === 'delivered' ? '' : 'assign',
  );
  const reportPayment = action === 'propose_remittance';
  const recordingDelivery = action === 'deliver' && p.status === 'dispatched' && p.method === 'courier';
  const fingerprint = useRef<string | null>(null);
  const attemptKey = sessionAttemptKey('staff.parcel-control', p.id);
  const [, setAttemptRevision] = useState(0);
  const attemptPresent = useSyncExternalStore(subscribeToAttempt,
    () => hasSessionAttempt(attemptKey), () => false);
  const [localError, setLocalError] = useState('');
  const catalog = usePublishedFormConfig('staff.parcel-control');
  const field = (name: string) => p.id + '-' + name;
  async function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !action || !catalog.config || !catalog.canSubmit) return;
    let configured: ReturnType<typeof configuredJsonPayload>;
    try {
      const submission = readConfiguredSubmission(event.currentTarget, catalog.config, BASE_KEYS);
      configured = configuredJsonPayload(catalog.config, submission.answers, BASE_KEYS);
    } catch (error) { setLocalError(error instanceof Error ? error.message : 'Review the configured fields.'); return; }
    const form = new FormData(event.currentTarget);
    const value = (name: string) => {
      const v = form.get(name);
      return typeof v === 'string' ? v : '';
    };
    const amount = value('amount');
    let amountPaisa: number | undefined;
    if (amount) {
      try { amountPaisa = nprToPaisa(amount, 'the amount in NPR'); }
      catch (error) {
        setLocalError(error instanceof Error ? error.message : 'Check the amount in NPR.');
        return;
      }
    }
    const payload = {
      jobId: p.id,
      version: p.version,
      action,
      note: value('note'),
      method: value('method'),
      riderEmail: value('riderEmail'),
      courierName: value('courierName'),
      trackingCode: value('trackingCode'),
      trackingUrl: value('trackingUrl'),
      reference: value('reference'),
      ...(action === 'cancel' && value('cause') ? { cause: value('cause') } : {}),
      ...(action === 'fail' && recordFailureReason ? { failureReason: value('failureReason') } : {}),
      ...(amountPaisa !== undefined ? { amountPaisa } : {}),
      ...configured,
    };
    const currentFingerprint = JSON.stringify(payload);
    if (fingerprint.current && fingerprint.current !== currentFingerprint) {
      setLocalError('This differs from the prior attempt. Check its outcome, then explicitly start a new attempt.');
      return;
    }
    try {
      const requestId = getOrCreateSessionAttempt(attemptKey);
      setAttemptRevision((revision) => revision + 1); fingerprint.current = currentFingerprint; setLocalError('');
      const outcome = await send({ ...payload, requestId });
      if (outcome?.code === 'stale_version') catalog.handleSubmissionResponse(outcome.response, outcome.code);
      if (outcome?.confirmed) {
        clearSessionAttempt(attemptKey); setAttemptRevision((revision) => revision + 1); fingerprint.current = null;
      }
    } catch (error) { setLocalError(error instanceof Error ? error.message : 'Parcel update failed.'); }
  }
  return (
    <form
      data-form-id="staff.parcel-control"
      onSubmit={(e) => void submit(e)}
      className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 [&_label]:min-w-0"
    >
      {pendingReport ? <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950 sm:col-span-2">
        A courier payment is waiting for review. Check the report below before entering another payment.
      </p> : null}
      {checkCorrection ? <output className="text-sm sm:col-span-2">Check the payment correction in Incoming payments before reporting more money.</output> : null}
      {!action && !attemptPresent && !pendingReport && !checkCorrection && p.method === 'courier' && withCourier > 0 ? (
        <div className="rounded-xl bg-[#E3E9F4] p-3 text-sm text-[#14213D] sm:col-span-2">
          <p><strong>The customer has paid.</strong> If the courier has sent money, report it here for a separate check.</p>
          <button type="button" disabled={busy} className="mt-2 min-h-11 rounded-lg bg-primary px-4 font-semibold text-primary-foreground"
            onClick={() => setAction('propose_remittance')}>Report a courier payment</button>
        </div>
      ) : null}
      <FormGuide formId="staff.parcel-control" />

      <p className="text-xs text-muted-foreground">* Required field</p>
      <label htmlFor={field('action')}>
        Action
        <select
          id={field('action')}
          className="mt-1 block min-h-11 w-full rounded border bg-background p-2"
          value={action}
          onChange={(e) => setAction(e.target.value)}
        >
          <option value="" disabled>Choose what to record</option>
          {Object.entries({
            record_cost: 'Record actual courier cost',
            assign: 'Assign or reassign',
            cancel: 'Cancel before handoff',
            dispatch: 'Dispatch prepared parcel',
            deliver: 'Record delivery',
            fail: 'Record failed delivery',
            retry: 'Retry delivery',
            return_to_origin: 'Return to origin',
            receive_return: 'Confirm return received',
            collect: 'Record cash paid by the customer',
            ...(p.method === 'own_rider'
              ? {}
              : { propose_remittance: 'Report a courier payment for review' }),
          }).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </label>
      {!action ? <p className="text-sm text-muted-foreground sm:col-span-2">Choose an action to see what to enter before you save.</p> : null}
      {reportPayment && !checkCorrection ? <output className="text-sm sm:col-span-2">
        {withCourier > 0 ? `There is ${money(withCourier)} left to check. Enter only the amount the courier sent. ` : 'There is no courier balance left to check. '}
        Saving sends a report for review. Confirm the receipt separately in Incoming payments.
      </output> : null}
      {action === 'fail' && recordFailureReason ? <DeliveryFailureReasonField /> : null}
      {action === 'cancel' && cancellationCause !== undefined ? <CancellationCauseField inferred={cancellationCause} /> : null}
      {action === 'assign' ? (
        <>
          <label htmlFor={field('method')}>
            Delivery method
            <select
              name="method"
              id={field('method')}
              className="mt-1 block w-full rounded border bg-background p-2"
            >
              <option value="courier">Courier</option>
            </select>
          </label>
          {[
            ['courierName', 'Courier company'],
            ['trackingCode', 'Tracking / handover reference'],
            ['trackingUrl', 'Optional HTTPS tracking link'],
          ].map(([name, label]) => (
            <label key={name} htmlFor={field(name)}>
              {label}
              <input
                className="mt-1 block w-full rounded border p-2"
                id={field(name)}
                name={name}
                maxLength={name === 'trackingUrl' ? 500 : 120}
              />
            </label>
          ))}
        </>
      ) : null}
      {['collect', 'propose_remittance', 'record_cost'].includes(action) ? (
        <>
          {action === 'collect' ? (
            <p className="sm:col-span-2 text-sm">
              {cashLeft > 0 ? `Enter only the new payment. Up to ${money(cashLeft)} is still due.`
                : 'There is no more cash to collect for this parcel.'}
            </p>
          ) : null}
          <label htmlFor={field('amount')}>
            Amount in NPR <span aria-hidden="true">*</span>
            <input
              className="mt-1 block w-full rounded border p-2"
              id={field('amount')}
              name="amount"
              type="number"
              min="0.01"
              max={attemptPresent ? undefined : action === 'collect' ? (cashLeft / 100).toFixed(2)
                : reportPayment && withCourier > 0 ? (withCourier / 100).toFixed(2) : undefined}
              step="0.01"
              required
            />
          </label>
          <label htmlFor={field('reference')}>Supporting document or reference <span aria-hidden="true">*</span>
            <input
              className="mt-1 block w-full rounded border p-2"
              id={field('reference')}
              name="reference"
              minLength={4}
              maxLength={120}
              required
            />
          </label>
        </>
      ) : null}
      <label className="sm:col-span-2" htmlFor={field('note')}>
        {recordingDelivery ? 'Delivery note' : 'Operational note'} <span aria-hidden="true">*</span>
        <textarea
          className="mt-1 block w-full rounded border p-2 text-base"
          name="note"
          id={field('note')}
          aria-describedby={field('note-help')}
          minLength={8}
          maxLength={500}
          required
        />
        <span id={field('note-help')} className="mt-1 block text-sm text-muted-foreground">
          {recordingDelivery
            ? 'Write how the courier confirmed the customer received this parcel. Use at least 8 characters. If it is still on the way, leave it with the courier.'
            : 'Write what happened in at least 8 characters.'}
        </span>
      </label>
      {catalog.config ? <div className="sm:col-span-2"><ConfiguredFields config={catalog.config} baseKeys={BASE_KEYS} /></div> : null}
      {!catalog.canSubmit ? <output aria-live="polite" className="sm:col-span-2 text-sm">{catalog.message || 'Form configuration is loading.'}</output> : null}
      {attemptPresent ? <p className="sm:col-span-2 text-xs text-muted-foreground">A prior parcel action may have succeeded. Retry only identical details, or check the parcel before starting a new attempt.</p> : null}
      {attemptPresent ? <button type="button" disabled={busy} className="min-h-11 rounded border p-2 text-sm"
        onClick={async () => { if ((await askBeforeChange('A parcel action may already have succeeded. Check the parcel first. Start a new request reference?'))) {
          clearSessionAttempt(attemptKey); setAttemptRevision((revision) => revision + 1); fingerprint.current = null; setLocalError('');
          if (catalog.status === 'stale') catalog.refresh();
        } }}>Start a new attempt</button> : null}
      {localError ? <p role="alert" className="sm:col-span-2 text-sm text-destructive">{localError}</p> : null}
      <button
        disabled={busy || !action || !catalog.canSubmit || (!attemptPresent && ((action === 'collect' && cashLeft <= 0) || (reportPayment && (checkCorrection || withCourier <= 0))))}
        className="min-h-12 rounded-lg bg-primary p-3 text-primary-foreground"
      >
        {busy ? 'Saving…' : recordingDelivery ? 'Mark parcel as delivered' : 'Save parcel action'}
      </button>
    </form>
  );
}
