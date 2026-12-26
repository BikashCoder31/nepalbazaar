import Link from 'next/link';
import { NextStepBox } from '@/components/ui/next-step-box';
import type { StepLineStep } from '@/components/ui/step-line';
import type { WhoseTurnStatus } from '@/components/ui/whose-turn';
import type { getRefundFinanceWorkspace, RefundPacketSummary } from '@/lib/payments/refund-workspace';
import { withAdminReturnTo } from '@/lib/admin/return-context';
import { RefundDetailHeading, RefundDetails, RefundReviewButton } from './refund-recovery-layout';

type Workspace = Awaited<ReturnType<typeof getRefundFinanceWorkspace>>;
type Obligation = Workspace['obligations'][number];
type Destination = Workspace['destinations'][number];

const reasons: Record<string, string> = {
  return_refund: 'Approved return',
  cancellation: 'Approved cancellation refund',
  service_fee: 'Authorized service fee refund',
  receipt_return: 'Return of an unused payment',
};

export const refundMoney = (paisa: number) => new Intl.NumberFormat('en-NP', { style: 'currency', currency: 'NPR' }).format(paisa / 100);
export const refundDate = (epoch: number) => new Date(epoch).toLocaleString('en-NP', { timeZone: 'Asia/Kathmandu' });

export function refundReason(kind: string) {
  return reasons[kind] ?? 'Authorized refund';
}

export function refundStatus(row: Obligation, packet?: RefundPacketSummary): { status: WhoseTurnStatus; label: string } {
  if (row.state === 'completed') return { status: 'done' as const, label: 'Confirmed' };
  if (row.state === 'uncertain') return { status: 'with-hastabazaar' as const, label: 'Bank outcome uncertain' };
  if (row.state === 'processing') return { status: 'with-hastabazaar' as const, label: packet?.privateReview?.submission ? 'Bank confirming' : 'In progress' };
  if (row.state === 'blocked') return { status: 'with-hastabazaar' as const, label: 'Funding review' };
  return { status: 'with-hastabazaar' as const, label: 'Approved' };
}

export function refundDestination(row: Obligation, destination?: Destination) {
  if (row.fonepay?.kind === 'recorded') return 'Original Fonepay account';
  if (row.fonepay?.kind === 'available' && !destination) return 'Original payer · Check how the refund was sent';
  const wallet = row.walletPaisa > 0 ? 'Hastabazaar wallet' : null;
  const cash = row.cashPaisa > 0 ? destination?.status === 'verified' ? destination.label
    : destination?.status === 'submitted' ? `${destination.label} (verification pending)` : 'Bank destination needed' : null;
  const bankReturn = row.bankSatisfiedPaisa > 0 ? 'Original payer (returned by the bank)' : null;
  return [wallet, cash, bankReturn].filter(Boolean).join(' and ') || 'See the original refund record';
}

export function RefundReviewSummary({ row, destinations, live, funding, canOpenOrder, superAdmin, canManageRefunds = true, currentHref }: {
  row: Obligation;
  destinations: Destination[];
  live?: RefundPacketSummary;
  funding: Workspace['funding'];
  canOpenOrder: boolean;
  superAdmin: boolean;
  canManageRefunds?: boolean;
  currentHref: string;
}) {
  const destination = destinations.find(item => item.current);
  const retainedDestination = destinations.find(item => item.id === live?.destinationVersionId);
  const acknowledgedAt = live?.privateReview?.submission?.acknowledgedAt;
  const completed = row.state === 'completed';
  const sent = completed || acknowledgedAt !== undefined;
  const checked=sent || live?.state==='approved' || live?.state==='processing' || live?.state==='uncertain';
  const transfer=row.originalCashPaisa>0;
  const steps: StepLineStep[] = [
    {id:'check',label:'1. Check',state:checked?'complete':'current'},
    {id:'send',label:transfer?'2. Pay in the bank':'2. Return wallet credit',state:sent?'complete':checked?'current':'upcoming'},
    {id:'confirm',label:transfer?'3. Enter the bank reference':'3. Confirm wallet credit',state:completed?'complete':sent?'current':'upcoming',
      detail:acknowledgedAt===undefined?undefined:refundDate(acknowledgedAt)},
  ];
  const amount = refundMoney(row.originalCashPaisa + row.walletPaisa);
  let status = refundStatus(row, live);
  let next = 'Review the original records and current refund status below.';
  let action: { label: string; id: string } | undefined;

  if (completed) {
    next = row.fonepay?.kind === 'recorded' ? 'The Fonepay refund is recorded. Do not send another payment.' :
      'The original refund is recorded as complete. See the payment and any later bank return below.';
  } else if (!canManageRefunds) {
    next = 'This refund is waiting for Finance to confirm the next step.';
  } else if (live && ['processing', 'uncertain'].includes(live.state)) {
    next = live.state === 'uncertain'
      ? 'Ask the bank if the money went through. Do not pay again until you know.'
      : live.amountPaisa ? 'Check the bank result. Enter the bank reference only when the transfer is confirmed.' : 'Confirm the original wallet credit has been restored.';
    if (live.privateReview) {
      action = live.amountPaisa && !live.privateReview.submission && live.state === 'processing'
        ? { label: 'Review bank acknowledgment', id: `refund-action-${live.id}-submission` }
        : { label: live.state === 'uncertain' ? 'Review uncertain bank outcome' : live.amountPaisa ? 'Confirm completed transfer' : 'Confirm wallet credit restoration', id: `refund-action-${live.id}-${live.state === 'uncertain' ? 'outcomes' : 'paid'}` };
    }
  } else if (row.state === 'blocked') {
    next = 'Check how much money is available before you pay.';
    action = { label: 'Review company funds', id: 'refund-company-funding' };
  } else if (row.independentReviewer && superAdmin && live?.state === 'prepared') {
    next = 'Check the amount and the account you’ll pay from.';
    action = { label: 'Review refund for approval', id: `refund-action-${live.id}-approve` };
  } else if (row.independentReviewer && superAdmin && live?.state === 'approved') {
    next = live.amountPaisa ? 'Start the payment here, then send it in your bank. Come back with the bank reference.' : 'Open the approved instruction to begin restoring the original wallet credit.';
    action = { label: live.amountPaisa ? 'Start bank payment' : 'Begin wallet credit restoration', id: `refund-action-${live.id}-start` };
  } else if (!live && row.state === 'open' && row.independentReviewer) {
    if (row.cashPaisa > 0 && destination?.status === 'submitted') {
      next = 'Verify that the submitted bank details belong to the authorized recipient.';
      if (superAdmin) action = { label: 'Review submitted bank details', id: `refund-action-${destination.id}-verify` };
    } else if (row.cashPaisa > 0 && destination?.status !== 'verified') {
      status = {status: 'with-hastabazaar', label: 'Waiting for bank details'};
      next = 'The customer needs to add bank details before you can prepare a transfer.';
    } else if (row.cashPaisa > 0 && !funding.some(account => account.statementId && account.availablePaisa !== null)) {
      status = {status: 'with-hastabazaar', label: 'Waiting for proof'};
      next = 'Check the latest company bank statement before preparing this transfer.';
      action = { label: 'Review company funds', id: 'refund-company-funding' };
    } else {
      next = row.cashPaisa ? 'Review the verified destination and company funding for the exact refund.' : 'Prepare the restoration of the wallet credit recorded on the original payment.';
      action = { label: row.cashPaisa ? 'Prepare refund for review' : 'Prepare wallet credit restoration', id: `refund-action-${row.id}-prepare` };
    }
  }
  if (row.fonepay?.kind === 'available' && superAdmin && canManageRefunds && !live) {
    next = 'If Fonepay already returned the money, record the receipt below. For a bank refund, use the bank steps only.';
    action = { label: 'Review Fonepay refund', id: 'fonepay-refund-' + row.id };
  }
  if (action && action.id !== 'refund-company-funding') status = { status: 'your-turn', label: 'Review needed' };

  return <>
    <RefundDetailHeading reference={row.orderNumber ?? row.id}
      title={`${amount} back to ${row.customerName}`} status={status} steps={steps} progressLabel="Refund progress" />
    <RefundDetails rows={[
      { label: 'Why', value: refundReason(row.sourceKind) },
      { label: 'Goes to', value: refundDestination(row, retainedDestination ?? destination) },
      { label: 'Amount', value: amount },
    ]} />
    <NextStepBox>{next}</NextStepBox>
    <div className="flex flex-wrap gap-2">
      {action ? <RefundReviewButton targetId={action.id}>{action.label}</RefundReviewButton> : null}
      {canOpenOrder && row.orderId ? <Link href={withAdminReturnTo(`/admin/orders/${encodeURIComponent(row.orderId)}`, currentHref)}
        className="inline-flex min-h-11 items-center rounded-[10px] border border-[#D3C5AD] px-4 py-2.5 text-sm font-semibold text-[#14213D] hover:bg-[#F7F3EC]">
        Open order {row.orderNumber}
      </Link> : null}
    </div>
  </>;
}
