'use client';

import { PaymentReceipts, type Receipt, type SavedReceipt } from './payment-receipts';
import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';

import { CustomerActingChip, type CustomerActor } from '@/components/storefront/customer-acting-chip';
import { useBrowserReady } from '@/hooks/use-browser-ready';
import { usePaymentAttempt } from '@/hooks/use-payment-attempt';
import { formatPaisaExact } from '@/lib/marketplace/money-display';
import type { getCustomerManualPayment } from '@/lib/payments/manual-receipts';
import { MANUAL_BANK_TRANSFER_WINDOW_MS, MANUAL_PAYMENT_REVIEW_WITHOUT_DEADLINE } from '@/lib/payments/manual-payment-deadline';
import type { BankTransferQr } from '@/lib/payments/staging-bank-transfer-qr';

type Payment = NonNullable<Awaited<ReturnType<typeof getCustomerManualPayment>>>;
type Draft = { amount: string; date: string; reference: string; note: string; files: Receipt[] };
type ClaimProps = { payment: Payment; actorId: string; orderSummary?: ReactNode; transferQrs?: BankTransferQr[] };

const card = 'account-surface min-w-0 rounded-2xl border border-[#E3D6C3] bg-[#FDFAF5] p-6';
const control = 'min-h-11 w-full min-w-0 rounded-xl border border-[#D6C3A6] bg-white px-3.5 py-2.5 text-base text-[#14213D] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#14213D]';
const secondaryButton = 'inline-flex min-h-11 items-center justify-center rounded-lg border border-[#D6C3A6] px-3 text-sm font-semibold text-[#14213D] hover:bg-[#F5EFE3] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#14213D] disabled:opacity-60';
const primaryButton = 'inline-flex min-h-[50px] w-full items-center justify-center rounded-xl bg-[#14213D] px-5 text-sm font-semibold text-white hover:bg-[#243656] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#14213D] disabled:opacity-60 sm:w-auto sm:min-w-[220px]';
const textLink = 'inline-flex min-h-11 items-center font-semibold text-[#A8232E] underline underline-offset-4 focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#14213D]';
const timestamp = new Intl.DateTimeFormat('en-NP', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kathmandu' });
const deadline = new Intl.DateTimeFormat('en-NP', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kathmandu' });
const hours = new Intl.NumberFormat('en-NP', { style: 'unit', unit: 'hour', unitDisplay: 'long' });

const statuses: Readonly<Record<string, { label: string; actor: CustomerActor } | undefined>> = {
  awaiting_payment: { label: 'Waiting to pay', actor: 'you' },
  partially_paid: { label: 'Partial payment verified', actor: 'you' },
  under_review: { label: 'Checking payment', actor: 'hastabazaar' },
  paid: { label: 'Paid', actor: 'done' },
  paid_pending_release: { label: 'Paid · preparing the order for release', actor: 'hastabazaar' },
  expired: { label: 'Payment window closed', actor: 'done' },
  cancelled: { label: 'Order cancelled', actor: 'done' },
  reconciliation_required: { label: 'Hastabazaar is checking a payment discrepancy', actor: 'hastabazaar' },
};

const claimLabels: Record<string, string> = {
  submitted: 'Submitted for review',
  clarified: 'Updated information sent',
  needs_information: 'More information requested',
  rejected: 'Transfer could not be verified',
  withdrawn: 'Report withdrawn',
  matched: 'Matched to a verified payment',
};
const claimSavedNotice = 'Payment details sent. We’ll let you know when we’ve checked your payment.';

function networkMessage(message: string) {
  if (message.startsWith('The original outcome remains unconfirmed.')) return 'We couldn’t confirm your report. Check again before sending it.';
  return /^(Failed to fetch|Load failed|NetworkError)/i.test(message)
    ? 'The connection was lost. Check what was saved before trying again.'
    : message;
}

function amount(text: string) {
  if (!/^\d{1,13}(?:\.\d{1,2})?$/.test(text.trim()))
    throw new Error('Enter a positive NPR amount with no more than two decimal places.');
  const [rupees, paise = ''] = text.trim().split('.');
  const value = Number(BigInt(rupees) * BigInt(100) + BigInt(paise.padEnd(2, '0')));
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error('Enter a valid positive payment amount.');
  return value;
}

const money = (paisa: number) => formatPaisaExact(paisa).replace(/\.00$/, '');
const transferAmount = (paisa: number) => money(paisa).replace(/^NPR |,/g, '');

function useTransferTime(payment: Payment, waiting: boolean) {
  const remaining = Math.max(0, payment.deadlineAt - payment.now);
  const [tick, setTick] = useState({ deadline: payment.deadlineAt, anchor: payment.now, elapsed: 0 });
  useEffect(() => {
    if (!waiting || !Number.isFinite(remaining) || remaining <= 0) return;
    const start = performance.now();
    const timer = window.setInterval(() => {
      const elapsed = performance.now() - start;
      setTick({ deadline: payment.deadlineAt, anchor: payment.now, elapsed });
      if (elapsed >= remaining) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [payment.deadlineAt, payment.now, remaining, waiting]);
  const elapsed = tick.anchor === payment.now && tick.deadline === payment.deadlineAt ? tick.elapsed : 0;
  return Math.max(0, remaining - elapsed);
}

function TransferCountdown({ remaining }: { remaining: number }) {
  const minutes = Math.floor(remaining / 60_000);
  const boxes = [
    ['hours', Math.floor(minutes / 60)],
    ['minutes', minutes % 60],
  ] as const;
  return (
    <div role="timer" aria-label="Time left to pay and report" className="flex shrink-0 flex-wrap gap-2.5">
      {minutes === 0 ? <p className="rounded-xl bg-white/10 px-3 py-2 text-sm">Less than one minute</p> :
        boxes.map(([unit, value]) => (
          <div key={unit} className="grid min-w-16 place-items-center rounded-xl bg-white/10 px-2 py-2.5">
            <strong className="font-heading text-[2rem] leading-none tabular-nums">{String(value).padStart(2, '0')}</strong>
            <span className="mt-1 text-xs text-[#D9E0EC]">{unit}</span>
          </div>
        ))}
    </div>
  );
}

function BankInstructions({ payment, active }: { payment: Payment; active: boolean }) {
  const [feedback, setFeedback] = useState('');
  const { instruction, remainingPaisa } = payment;
  const account = instruction.account;
  const due = active ? remainingPaisa : instruction.amountPaisa;
  const rows = [
    { label: 'Account name', value: account.holder },
    { label: 'Bank & branch', value: [account.bank, account.branch].filter(Boolean).join(' · ') },
    { label: 'Account number', value: account.accountNumber, copy: account.accountNumber },
    { label: 'Amount', value: money(due), copy: transferAmount(due) },
    { label: 'Remarks', value: instruction.reference, copy: instruction.reference },
  ];

  async function copy(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setFeedback(`Copied ${label.toLowerCase()}. Paste it into your bank app.`);
    } catch {
      setFeedback(`Select the ${label.toLowerCase()} shown above and copy it manually.`);
    }
  }

  return (
    <>
      <dl className="divide-y divide-[#E9DECE] text-sm leading-relaxed">
        {rows.map(({ label, value, copy: copyValue }) => (
          <div key={label} className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,2fr)] items-center gap-3 py-2.5">
            <dt className="text-[#465573]">{label}</dt>
            <dd className="flex min-w-0 items-center justify-end gap-2">
              <span className="min-w-0 text-right font-semibold [overflow-wrap:anywhere]">{value}</span>
              {active && copyValue ? <button type="button" aria-label={`Copy ${label.toLowerCase()}`} className={secondaryButton + ' shrink-0'} onClick={() => void copy(label, copyValue)}>Copy</button> : null}
            </dd>
          </div>
        ))}
      </dl>
      <output className="block text-sm font-medium empty:hidden">{feedback}</output>
    </>
  );
}

export function ManualPaymentClaim(props: ClaimProps) {
  const ready = useBrowserReady();
  return ready
    ? <ManualPaymentClaimScope key={JSON.stringify([props.actorId, props.payment.orderId])} {...props} />
    : <output className="block py-6">Loading your payment…</output>;
}

function ManualPaymentClaimScope({ payment, actorId, orderSummary, transferQrs = [] }: ClaimProps) {
  const router = useRouter();
  const key = `hastabazaar:payment-claim:${actorId}:${payment.orderId}`;
  const claim = usePaymentAttempt({ actorId, sourceId: payment.orderId, action: 'claim', storageKey: key, endpoint: `/api/account/payments/${payment.orderId}/claim` });
  const evidence = usePaymentAttempt({ actorId, sourceId: payment.orderId, action: 'upload', storageKey: key + ':upload', legacyKey: key, endpoint: `/api/account/payments/${payment.orderId}/files` });
  const [draft, setDraft] = useState<Draft>(() => ({
    amount: payment.claim ? transferAmount(payment.claim.amountPaisa) : '',
    date: payment.claim?.paymentDate ?? '',
    reference: payment.claim?.bankReference ?? '',
    note: payment.claim?.note ?? '',
    files: payment.claim?.evidenceFiles ?? payment.claim?.evidenceIds.map((id, i) => ({ id, name: `Saved receipt ${i + 1}` })) ?? [],
  }));
  const [fileError, setFileError] = useState('');
  const [referenceError, setReferenceError] = useState('');
  const [recovered, setRecovered] = useState<SavedReceipt | null>(null);
  const referenceInput = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const uploading = useRef<File | null>(null);
  const sending = useRef(false);
  const busy = claim.busy || evidence.busy;
  const verified = payment.state === 'paid' || payment.state === 'paid_pending_release';
  const editable = !payment.replacement && !verified && payment.state !== 'reconciliation_required';
  const locked = busy || claim.pending || evidence.pending;
  const waiting = payment.state === 'awaiting_payment' || payment.state === 'partially_paid';
  const oneHourWindow = payment.deadlineAt - payment.issuedAt === MANUAL_BANK_TRANSFER_WINDOW_MS;
  const reviewHold = payment.cutoffAt === MANUAL_PAYMENT_REVIEW_WITHOUT_DEADLINE;
  const remainingTime = useTransferTime(payment, waiting);
  const refreshedDeadline = useRef<number | null>(null);
  useEffect(() => {
    if (!oneHourWindow || !waiting || remainingTime > 0 || refreshedDeadline.current === payment.deadlineAt) return;
    refreshedDeadline.current = payment.deadlineAt;
    router.refresh();
  }, [oneHourWindow, payment.deadlineAt, remainingTime, router, waiting]);
  const transferOpen = waiting && remainingTime > 0 && payment.remainingPaisa > 0 && !payment.instruction.requiresAccountReview;
  const durationHours = (payment.deadlineAt - payment.issuedAt) / 3_600_000;
  const transferWindowLabel = transferOpen && payment.state === 'awaiting_payment' &&
    Number.isInteger(durationHours) && durationHours > 0 ? (oneHourWindow ? 'Pay and report within 1 hour' : `Transfer within ${hours.format(durationHours)}`) : null;
  const closedOrder = payment.state === 'expired' || payment.state === 'cancelled';
  const needsInformation = payment.state === 'under_review' && payment.claim?.state === 'needs_information';
  const status = needsInformation ? { label: 'More information needed', actor: 'you' as const } :
    waiting && payment.instruction.requiresAccountReview ? { label: 'Bank details need review', actor: 'hastabazaar' as const } :
    waiting && remainingTime === 0 ? { label: 'Transfer deadline passed', actor: 'hastabazaar' as const } :
      statuses[payment.state] ?? { label: 'Payment status unavailable', actor: 'hastabazaar' as const };
  const amountToShow = verified ? payment.receivedPaisa : waiting ? payment.remainingPaisa : payment.duePaisa;
  const orderHref = '/orders/' + encodeURIComponent(payment.orderNumber);
  const change = (field: 'amount' | 'date' | 'reference' | 'note', value: string) => setDraft(d => ({ ...d, [field]: value }));

  function setFiles(files: Receipt[]) {
    setDraft(d => ({ ...d, files }));
    setFileError('');
    evidence.setMessage('');
    claim.setMessage('');
  }

  async function upload(file: File | null, recover?: 'check' | 'resume') {
    const saved = await (recover === 'resume' ? evidence.resumeUpload() : recover === 'check' ? evidence.recover() : evidence.send(requestId => {
      if (!file) throw new Error('Choose a receipt.');
      const form = new FormData();
      form.set('requestId', requestId);
      form.set('file', file);
      return form;
    }));
    if (!saved) return null;
    const receipt = { id: String(saved.result.id), name: String(saved.result.name) };
    evidence.setMessage('');
    uploading.current = null;
    return receipt;
  }

  async function recoverUpload(resume = false) {
    const original = uploading.current;
    const receipt = await upload(original, resume ? 'resume' : 'check');
    if (!receipt) return;
    if (!editable) {
      evidence.setMessage('We found your receipt. Check your payment status above.');
    } else if (original) {
      setFiles(draft.files.map(item => item === original ? receipt : item));
    } else if (!draft.files.some(item => 'id' in item && item.id === receipt.id)) {
      // A reload loses the replacement choice. Never guess which saved receipt to remove.
      setRecovered(receipt);
    }
  }

  async function submit() {
    if (sending.current || recovered || !editable) return;
    sending.current = true;
    try {
      const ids: string[] = [];
      let amountPaisa = 0;
      // Retries reuse the exact original payload held by usePaymentAttempt.
      if (!claim.pending) {
        if (!draft.reference.trim()) {
          setReferenceError('Enter the reference number from your bank receipt.');
          referenceInput.current?.focus();
          return;
        }
        if (!draft.files.length || fileError) {
          if (!fileError) setFileError('Add your bank receipt or a screenshot of your payment.');
          picker.current?.focus();
          return;
        }
        try { amountPaisa = amount(draft.amount); }
        catch (error) {
          claim.setMessage(error instanceof Error ? error.message : 'Check the amount paid.');
          return;
        }
        claim.setMessage('');
        // Only send the report once every file has a confirmed, private upload ID.
        for (const file of draft.files) {
          if ('id' in file) {
            ids.push(file.id);
            continue;
          }
          uploading.current = file;
          const receipt = await upload(file);
          if (!receipt) return;
          ids.push(receipt.id);
          setDraft(d => ({ ...d, files: d.files.map(item => item === file ? receipt : item) }));
        }
      }
      const saved = await claim.send(requestId => JSON.stringify({
        requestId,
        expectedRevision: payment.claim ? String(payment.claim.revision) : null,
        input: {
          amountPaisa,
          paymentDate: draft.date,
          bankReference: draft.reference.trim(),
          note: draft.note,
          evidenceIds: ids,
        },
      }));
      if (saved) {
        claim.setMessage(claimSavedNotice);
        router.refresh();
      }
    } finally {
      sending.current = false;
    }
  }

  async function recoverClaim() {
    if (await claim.recover()) {
      claim.setMessage('We found your report. Check its status above.');
      router.refresh();
    }
  }

  const recovery = !busy && claim.pending ? <button type="button" disabled={busy} onClick={() => void recoverClaim()} className={secondaryButton}>Check if we got your report</button> : null;
  const uploadButton = !busy && evidence.pending ? <button type="button" disabled={busy} className={secondaryButton} onClick={() => void recoverUpload()}>Check if we got your receipt</button> : null;
  if (claim.denied || evidence.denied) {
    return (
      <section className={card + ' space-y-3'}>
        <output aria-live="polite" className="block">{claim.denied ? claim.message : evidence.message}</output>
        {recovery}
        {uploadButton}
      </section>
    );
  }

  return (
    <section aria-labelledby="payment-title" className="grid min-w-0 gap-7 text-[#14213D] lg:grid-cols-[minmax(0,2.06fr)_minmax(0,1fr)] lg:gap-10">
      <div className="min-w-0 space-y-[18px]">
        <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-x-2.5 text-sm text-[#655848] [overflow-wrap:anywhere]">
          <Link href="/account/orders" prefetch={false} className="inline-flex min-h-11 items-center text-[#465573] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#14213D]">My orders</Link>
          <span aria-hidden="true">/</span><span aria-current="page">Pay {payment.orderNumber}</span>
        </nav>

        <div className="flex min-w-0 flex-col gap-5 rounded-[18px] bg-[#14213D] p-7 text-white sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <h1 id="payment-title" className="sr-only">Payment for {payment.orderNumber}</h1>
            <div className="flex flex-wrap items-center gap-2">
              <CustomerActingChip actor={status.actor} yourTurn />
              <p className="text-sm text-[#D9E0EC]">{transferWindowLabel ?? status.label}</p>
            </div>
            <p className="mt-1.5 font-heading text-[2.5rem] leading-none tabular-nums">{money(amountToShow)}</p>
            <p className="mt-2 text-sm text-[#D9E0EC]">
              Order {payment.orderNumber} · {waiting ? 'by ' : 'original deadline '}
              <time dateTime={new Date(payment.deadlineAt).toISOString()} title="Nepal time">{deadline.format(payment.deadlineAt)}</time>
            </p>
          </div>
          {transferOpen ? <TransferCountdown remaining={remainingTime} /> : null}
        </div>

        {payment.state === 'under_review' && !needsInformation ? (
          <section className={card + ' space-y-1'}>
            <h2 className="font-semibold">We’re checking your transfer</h2>
            <p className="text-sm leading-relaxed text-[#465573]">{reviewHold
              ? 'Your order stays open while we verify your transfer. You don’t need to pay again.'
              : 'We’ll verify that the money reached Hastabazaar before the seller starts preparing your order. You don’t need to pay again.'}</p>
          </section>
        ) : null}
        {verified ? (
          <section className={card + ' space-y-1'}>
            <h2 className="font-semibold">Payment received</h2>
            <p className="text-sm leading-relaxed text-[#465573]">{payment.state === 'paid'
              ? 'Your payment is verified. There’s nothing to pay on delivery.'
              : 'Your payment is verified. Hastabazaar is checking the order before the seller can prepare it.'}</p>
            <Link href={orderHref} prefetch={false} className={textLink}>Track this order</Link>
          </section>
        ) : null}
        {payment.replacement ? <section className={card + ' space-y-2 text-sm leading-relaxed'}>
          <h2 className="font-semibold">Your payment was used for a replacement</h2>
          <Link href={'/orders/' + encodeURIComponent(payment.replacement.orderNumber)} className={textLink}>
            View order {payment.replacement.orderNumber}
          </Link>
        </section> : closedOrder ? <section className={card + ' space-y-2 text-sm leading-relaxed'}>
          <h2 className="font-semibold">This order is cancelled</h2>
          <p>If you already paid, tell support about the transfer below before making another payment.</p>
          <p>If you haven’t paid, <Link href="/cart" className={textLink}>place a new order</Link>.</p>
        </section> : null}
        {payment.state === 'reconciliation_required' ? <p className={card + ' text-sm leading-relaxed'}>Your recorded payment stays in your order history. <Link href="/help" className={textLink}>Contact support</Link> about this order before making another payment.</p> : null}

        {transferOpen ? (
          <section className={card + ' space-y-2'} aria-labelledby="transfer-title">
            <h2 id="transfer-title" className="text-lg font-bold">1 · Transfer to Hastabazaar</h2>
            <p className="text-sm leading-relaxed text-[#465573]">Pay from your bank app or at the counter. Use the details saved for this order.</p>
            {transferQrs.length > 0 ? (
              <div className="space-y-3 border-t border-[#E9DECE] pt-4">
                <h3 className="font-semibold">Company bank QR codes</h3>
                <p className="text-sm leading-relaxed text-[#465573]">Scan either QR code with your banking app. Check the merchant name shows Hasta Bazaar Private Limited before you pay.</p>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-1 sm:gap-4 xl:grid-cols-2">
                  {transferQrs.map(({ name, src, width, height }) => (
                    <figure key={name} className="min-w-0 space-y-2 rounded-xl border border-[#E9DECE] bg-white p-3">
                      <figcaption className="font-semibold">{name}</figcaption>
                      <div data-media-frame="contain" className="mx-auto aspect-[2/3] w-full max-w-[368px] overflow-hidden">
                        {/* oxlint-disable-next-line next/no-img-element -- Use the exact private PNG bytes without sending them to an image optimizer. */}
                        <img data-media-mode="contain" src={src} alt={name + ' QR code for Hastabazaar'} width={width} height={height} className="size-full object-contain" />
                      </div>
                      <a href={src} download={name + ' QR.png'} className={textLink}>Save {name} QR</a>
                    </figure>
                  ))}
                </div>
              </div>
            ) : null}
            <p className="rounded-xl bg-[#F1E4C5] px-3 py-2.5 text-sm leading-relaxed text-[#344766]">
              <strong className="block">{oneHourWindow ? 'Pay and report your transfer within 1 hour.' : 'We check every bank transfer by hand.'}</strong>{' '}
              {oneHourWindow
                ? "We check every bank transfer by hand. After you report it, confirmation can take a few hours. Payments reported late in the evening are confirmed the next morning. Your order stays open while we check, so you don't need to pay again. We'll update this order and email you once it's confirmed."
                : "After you pay, it can take a few hours to confirm your order. Payments made late in the evening are confirmed the next morning. You don't need to pay again. We'll update this order and email you as soon as your payment is confirmed."}
            </p>
            <BankInstructions payment={payment} active />
          </section>
        ) : (
          <details className={card}>
            <summary className="flex min-h-11 cursor-pointer items-center font-semibold underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#14213D]">Original company bank instructions</summary>
            {payment.instruction.requiresAccountReview ? <p className="pb-2 text-sm leading-relaxed">Hastabazaar needs to check these bank details. Contact us before sending another transfer.</p> : null}
            <BankInstructions payment={payment} active={false} />
          </details>
        )}

        {payment.receivedPaisa > 0 || payment.duePaisa !== payment.instruction.amountPaisa || !reviewHold && payment.cutoffAt > payment.deadlineAt ? (
          <section className={card + ' space-y-2'} aria-labelledby="payment-amount-details">
            <h2 id="payment-amount-details" className="font-semibold">Payment details</h2>
            <p className="text-sm leading-relaxed text-[#465573]">Originally due {money(payment.instruction.amountPaisa)} · Verified {money(payment.receivedPaisa)}</p>
            <p className="text-sm leading-relaxed text-[#465573]">Current order amount {money(payment.duePaisa)} · Still unpaid {money(payment.remainingPaisa)}</p>
            {payment.duePaisa !== payment.instruction.amountPaisa ? <p className="text-sm">An approved cancellation changed the amount due. Hastabazaar reviews any excess payment separately.</p> : null}
            {!reviewHold && payment.cutoffAt > payment.deadlineAt ? <p className="text-sm">Recorded review cutoff {timestamp.format(payment.cutoffAt)} Nepal time.</p> : null}
          </section>
        ) : null}

        {payment.claim ? (
          <section className={card + ' space-y-2'} aria-labelledby="saved-claim-title">
            <h2 id="saved-claim-title" className="font-semibold">Your payment report</h2>
            <p className="text-sm">{money(payment.claim.amountPaisa)} · {payment.claim.paymentDate} · {claimLabels[payment.claim.state] ?? 'Awaiting an update'}</p>
            <p className="text-sm text-[#465573]">First submitted {timestamp.format(payment.claim.firstSubmittedAt)} Nepal time</p>
            {payment.claim.reviewReason ? <p className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{payment.claim.reviewReason}</p> : null}
            {payment.claim.nextUpdateAt ? <p className="text-sm">Next review update by {timestamp.format(payment.claim.nextUpdateAt)} Nepal time.</p> : null}
          </section>
        ) : null}

        {editable ? (
          <form data-form-id="commerce.bank-transfer-claim" className={card + ' space-y-3.5'} onSubmit={event => {
            event.preventDefault();
            if (!busy && (!claim.pending || claim.canRetry) && (!evidence.pending || evidence.canRetry)) void submit();
          }} aria-labelledby="claim-title">
            <h2 id="claim-title" className="text-lg font-bold">{payment.claim ? 'Update your payment details' : transferOpen ? '2 · Tell us you’ve paid' : 'Tell us about a transfer'}</h2>
            <fieldset disabled={locked} className="grid min-w-0 gap-x-3 gap-y-3.5 sm:grid-cols-2">
              <label className="min-w-0 space-y-1.5 text-sm font-semibold"><span>Amount paid (NPR)</span>
                <input required inputMode="decimal" placeholder={transferAmount(payment.remainingPaisa)} value={draft.amount} onChange={e => change('amount', e.target.value)} className={control} />
              </label>
              <label className="min-w-0 space-y-1.5 text-sm font-semibold"><span>Date paid</span>
                <input required type="date" value={draft.date} onChange={e => change('date', e.target.value)} className={control + ' block min-h-11'} />
              </label>
              <div className="min-w-0 space-y-1.5 text-sm sm:col-span-2">
                <label htmlFor="bank-reference" className="font-semibold">Bank reference number <span aria-hidden="true">(required)</span></label>
                <input ref={referenceInput} required id="bank-reference" aria-label="Bank reference number"
                  aria-describedby="reference-help reference-error" aria-invalid={!!referenceError}
                  value={draft.reference} maxLength={160} placeholder="From your bank receipt"
                  onChange={e => { change('reference', e.target.value); setReferenceError(''); }}
                  onInvalid={() => setReferenceError('Enter the reference number from your bank receipt.')} className={control} />
                <p id="reference-help" className="text-[#655848]">Look for “Reference” or “Transaction ID” on your bank receipt.</p>
                <p id="reference-error" role="alert" className="font-semibold text-[#A8232E] empty:hidden">{referenceError}</p>
              </div>
              <PaymentReceipts files={draft.files} onChange={setFiles} error={fileError} onError={setFileError}
                pickerRef={picker} updating={!!payment.claim?.evidenceIds.length} />
              {recovered && <div className="space-y-2 text-sm sm:col-span-2">
                <p className="[overflow-wrap:anywhere]">We found your earlier upload. <a href={`/api/account/payment-files/${encodeURIComponent(recovered.id)}`} className={textLink} target="_blank" rel="noreferrer">{recovered.name}</a></p>
                <button type="button" className={secondaryButton} onClick={() => { setFiles([recovered]); setRecovered(null); }}>Use only this receipt</button>
                <button type="button" className={textLink + ' ml-3'} onClick={() => setRecovered(null)}>Leave it out</button>
              </div>}
              <label className="min-w-0 space-y-1.5 text-sm font-semibold sm:col-span-2"><span>Note <span className="font-normal text-[#655848]">(optional)</span></span>
                <textarea rows={1} value={draft.note} maxLength={2000} onChange={e => change('note', e.target.value)} className={control + ' block min-h-11'} />
              </label>
            </fieldset>
            {busy || (!recovered && (!claim.pending || claim.canRetry) && (!evidence.pending || evidence.canRetry)) ?
              <button type="submit" disabled={busy} className={primaryButton}>{busy ? 'Sending…' : claim.pending ? 'Retry the same report' : evidence.pending ? 'Retry the same upload' : payment.claim ? 'Send update' : 'Send payment details'}</button> :
              <p className="text-sm">{recovered ? 'Choose whether to include the file we found.' : 'Check what was saved before sending your details again.'}</p>}
            <p className="text-sm leading-relaxed text-[#655848]">We’ll check your payment with the bank and let you know.</p>
          </form>
        ) : null}

        {uploadButton ? <div className={card + ' space-y-3 text-sm'}>
          <p>We couldn’t confirm the upload. Check whether we received the receipt.</p>
          {uploadButton}
          {editable && evidence.canResumeUpload && !claim.pending && (
            <div className="space-y-2">
              <p>Try to finish the same upload. You can check the receipt before sending your report.</p>
              <button type="button" disabled={busy} className={secondaryButton} onClick={() => void recoverUpload(true)}>Resume receipt upload</button>
            </div>
          )}
        </div> : null}
        {!busy && (claim.pending || evidence.pending) && <p className="text-sm">
          Still stuck? <Link href="/help" className={textLink}>Contact support</Link> with order number {payment.orderNumber}. Please don’t pay again.
        </p>}
        {recovery}
        {!busy && claim.message && (!verified || claim.message !== claimSavedNotice) ?
          <output aria-live="polite" className="block rounded-xl border border-[#E3D6C3] bg-[#FDFAF5] p-3">{networkMessage(claim.message)}</output> : null}
        {!busy && evidence.message && !evidence.message.startsWith('The original outcome remains unconfirmed.') ? <output aria-live="polite" className="block rounded-xl border border-[#E3D6C3] bg-[#FDFAF5] p-3">{networkMessage(evidence.message)}</output> : null}
        <button type="button" onClick={() => router.refresh()} className={textLink}>Refresh saved payment status</button>
      </div>

      <aside aria-label="Order and bank transfer help" className="min-w-0 space-y-3.5">
        {orderSummary}
        <section className={card + ' space-y-2'}>
          <h2 className="font-semibold">If the time runs out</h2>
          <p className="text-sm leading-relaxed text-[#465573]">{oneHourWindow
            ? 'Pay and report your transfer by the deadline shown above. If you report it on time, your order stays open while we check it by hand. Confirmation can take a few hours. If the deadline passes without a report, your order is cancelled. If you already paid, contact support before paying again.'
            : 'Use the deadline shown in your payment instructions. If the order closes after you have paid, contact support before paying again.'}</p>
          <Link href="/help#bank-transfer" className={textLink}>Paying by bank transfer</Link>
          <Link href={orderHref} prefetch={false} className={textLink + ' ml-3'}>Order details</Link>
        </section>
      </aside>
    </section>
  );
}
