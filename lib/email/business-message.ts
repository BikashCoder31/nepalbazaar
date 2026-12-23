import { emailDate, emailMoney, type EmailActor, type EmailFact, type EmailLayout } from './message-layout';
import { MANUAL_BANK_TRANSFER_WINDOW_MS } from '../payments/manual-payment-deadline';
import { BANK_TRANSFER_CONFIRMATION_NOTICE, BANK_TRANSFER_REPORT_REQUIREMENTS, ONE_HOUR_BANK_TRANSFER_NOTICE } from '../commerce/order-presentation';
import { bankTransferSubjects, reviewMessages } from '../operations/message-event-catalog';

export interface BusinessEmailData {
  template?: string;
  guestOrderId?: string | null;
  orderNumber?: string | null;
  productStatus?: string | null;
  requiredPermission?: string | null;
  email: string;
  subject: string;
  subjectNe?: string | null;
  body: string;
  bodyNe?: string | null;
  audience: string;
  relatedType: string | null;
  relatedId: string | null;
  reference?: string | null;
  amountPaisa?: number;
  receivedPaisa?: number;
  awaitingBankVerification?: boolean;
  issuedAt?: number;
  deadlineAt?: number;
  paidAt?: number;
  released?: boolean;
  currentStatus?: string;
  courier?: { name: string; trackingCode?: string | null; pickupAt?: number | null };
  failureReason?: string;
  question?: { id: string; sellerName: string; readyAt: number; itemNames?: string };
  itemNames?: string;
}

const paymentReportUpdates: Readonly<Record<string, { actor: EmailActor; paragraph: string; action: string }>> = {
  [bankTransferSubjects.late_claim_received]: {
    actor:'Hastabazaar', paragraph:'We received your payment report after the window closed. We saved it for support to review. Check the payment page for the next step before paying again.',
    action:'View payment report',
  },
  [bankTransferSubjects.needs_information]: {
    actor:'Your turn', paragraph:`We need more information to match your bank transfer. Open the payment page to read our request and add the requested details. ${BANK_TRANSFER_REPORT_REQUIREMENTS} Notes are optional.`,
    action:'Update payment report',
  },
  [bankTransferSubjects.rejected]: {
    actor:'Your turn', paragraph:'We could not match the transfer to your order. Open the payment page to check the reason. If you already transferred the money, contact support before paying again.',
    action:'See the decision',
  },
  [bankTransferSubjects.withdrawn]: {
    actor:'Hastabazaar', paragraph:'Your payment report was withdrawn. Open the payment page to see the current order status and options.',
    action:'View payment status',
  },
  [bankTransferSubjects.reconciliation_required]: {
    actor:'Hastabazaar', paragraph:'We are reviewing a change to your verified payment. Check the payment page or contact support before sending any additional money.',
    action:'View payment status',
  },
};

function bankPaymentTimeLeft(issuedAt?: number | null, deadlineAt?: number | null) {
  const hours = deadlineAt != null && issuedAt != null ? (deadlineAt - issuedAt) / MANUAL_BANK_TRANSFER_WINDOW_MS : 0;
  return Number.isInteger(hours) && hours > 0 ? ' within ' + hours + (hours === 1 ? ' hour' : ' hours') : '';
}

export function bankPaymentInstructionsSubject(issuedAt?: number | null, deadlineAt?: number | null) {
  const window = bankPaymentTimeLeft(issuedAt, deadlineAt);
  if (deadlineAt != null && issuedAt != null && deadlineAt - issuedAt === MANUAL_BANK_TRANSFER_WINDOW_MS) return 'Pay and report' + window;
  return window ? 'Pay' + window : 'Pay by bank transfer';
}

export function businessEmailLayout(data: BusinessEmailData, link: URL): EmailLayout & { subject: string } {
  const registeredSellerApproval = data.audience === 'seller' &&
    ['seller_registered_application','seller_registered_payout_fixes'].includes(data.relatedType ?? '');
  const sellerApplication = registeredSellerApproval || data.relatedType === 'seller_application' && data.audience !== 'staff';
  const customer = data.audience === 'customer' && !sellerApplication;
  const seller = data.audience === 'seller' || sellerApplication;
  const why = sellerApplication
    ? 'You got this because you applied to sell on Hastabazaar.'
    : seller
      ? 'You got this because you sell on Hastabazaar.'
      : customer
        ? 'You got this because you have an order or account on Hastabazaar.'
        : 'You got this because your staff role has access to this update.';
  const help = data.template === 'delivery.authorization'
    ? 'This single-use code authorizes only this parcel handover. It does not provide account, invoice, or order-history access. Contact the purchaser or support if the delivery details are wrong.'
    : data.relatedType?.startsWith('account_status_')
      ? 'Contact support if you have questions about this account update. Opening the support page does not change your account.'
      : data.guestOrderId
        ? 'Use your checkout email to track this order. For a case reply, open the receipt in the browser used at checkout.'
        : 'Sign in to view the current details.';

  const reference = data.orderNumber ?? data.reference;
  const amount = data.amountPaisa == null ? undefined : emailMoney(data.amountPaisa);
  const orderPath = () => data.orderNumber
    ? new URL('/orders/' + encodeURIComponent(data.orderNumber), link)
    : link;
  const facts: EmailFact[] = reference ? [[data.orderNumber ? 'Order' : 'Reference', reference]] : [];
  const layout = (
    actor: EmailActor, subject: string, headline: string, paragraph: string, actionLabel: string,
    options: { url?: URL; note?: string; rows?: readonly EmailFact[]; navy?: boolean } = {},
  ) => ({
    actor, subject, headline, paragraph, preheader: paragraph,
    action: { label: actionLabel, url: options.url ?? link, ...(options.navy ? { tone: 'navy' as const } : {}) },
    help: options.note ?? help, why, facts: [...facts, ...(options.rows ?? [])],
  });

  const oneHourWindow = data.deadlineAt != null && data.issuedAt != null &&
    data.deadlineAt - data.issuedAt === MANUAL_BANK_TRANSFER_WINDOW_MS;
  if (customer && data.template === 'business.payment.reminder') {
    return layout('Your turn', 'Bank transfer reminder', 'Your bank transfer is due',
      (oneHourWindow ? 'Complete the transfer and report it before the order’s payment deadline.'
        : 'Open the payment page to see the remaining balance and payment instructions.') + ' ' + BANK_TRANSFER_REPORT_REQUIREMENTS,
      'Open payment page', { navy:true, rows: data.deadlineAt == null ? [] : [[oneHourWindow ? 'Pay and report by' : 'Pay by',emailDate(data.deadlineAt,true)]] });
  }
  if (customer && data.template === 'business.payment.order') {
    const update = paymentReportUpdates[data.subject];
    if (update) return layout(update.actor,data.subject,data.subject,update.paragraph,update.action,{navy:true});
    if (data.subject === bankTransferSubjects.claim_received) {
      return layout('Hastabazaar','Payment report received','We received your payment report',
        data.awaitingBankVerification
          ? 'Your order stays open while we check the transfer. You don’t need to pay again.'
          : 'We’ll check the company bank statement. Open the payment page for the current order status.',
        'View payment report',{navy:true});
    }
    if (data.subject === bankTransferSubjects.replacement_paid) {
      return layout('Seller',data.subject,'Your replacement order is paid',
        'We applied your previously verified bank transfer to this replacement order. There’s nothing to pay on delivery.',
        'Track your replacement order',{url:orderPath(),rows:amount ? [['Paid',amount]] : []});
    }
    if (data.subject === bankTransferSubjects.issued) {
      const window = bankPaymentTimeLeft(data.issuedAt, data.deadlineAt);
      const confirmationNotice = data.paidAt == null && !data.released
        ? ' ' + (oneHourWindow ? ONE_HOUR_BANK_TRANSFER_NOTICE : BANK_TRANSFER_CONFIRMATION_NOTICE) : '';
      return layout('Your turn', bankPaymentInstructionsSubject(data.issuedAt, data.deadlineAt),
        oneHourWindow ? 'Pay and report your bank transfer' : amount ? 'Please transfer ' + amount + window : 'Pay by bank transfer',
        oneHourWindow ? confirmationNotice.trim() || 'Open your payment page for the latest status.'
          : 'Sellers start preparing after the transfer is matched and the order is released. Pay by the deadline to keep your order.' + confirmationNotice,
        'See bank details', { navy: true, note: 'Find your bank reference number on the receipt. Notes are optional.',
          rows: [
            ...(amount ? [['Amount', amount] as const] : []),
            ...(data.deadlineAt != null ? [[oneHourWindow ? 'Pay and report by' : 'Pay by', emailDate(data.deadlineAt, true)] as const] : []),
            ...(reference ? [['Transfer remarks', reference] as const] : []),
            ['Bank details', 'On the payment page'],
          ] });
    }
    if (data.released && ['Order payment updated', 'Payment verified', 'Payment received'].includes(data.subject)) {
      return layout('Seller', 'Payment received', 'Payment received',
        'We matched your bank transfer and released this order to the seller. Nothing is due on delivery.',
        'Track your order', { url: orderPath(), rows: amount ? [['Paid', amount + (data.paidAt != null ? ' · ' + emailDate(data.paidAt) : '')]] : [] });
    }
    if (data.subject === bankTransferSubjects.paid_review_release) {
      return layout('Hastabazaar', 'Bank transfer verified', 'We verified your bank transfer',
        'Hastabazaar will check that your order is ready to release. Your seller can start preparing after release.',
        'View payment', { navy: true });
    }
    if (data.subject === bankTransferSubjects.partial_payment_received) {
      const outstanding = data.amountPaisa != null && data.receivedPaisa != null ? Math.max(0,data.amountPaisa-data.receivedPaisa) : null;
      return layout('Hastabazaar', 'Part of your payment received', 'We verified part of your payment',
        'Open the payment page to check the remaining balance and what to do next.',
        'See payment balance', { navy: true, rows: outstanding === null ? [] : [['Remaining balance',emailMoney(outstanding)]] });
    }
    if (data.subject === bankTransferSubjects.expired) {
      return layout('Done', 'Payment window expired', 'Your payment window closed',
        `Your order was cancelled when the payment window closed. If you paid, report the transfer on the payment page for support to review. ${BANK_TRANSFER_REPORT_REQUIREMENTS} If you haven’t paid, place a new order.`,
        'View payment status', { navy: true });
    }
  }

  if (customer && data.question) {
    const { id, sellerName, readyAt, itemNames } = data.question;
    return layout('Your turn', 'Your answer is needed', sellerName + ' needs until ' + emailDate(readyAt),
      'Do you still want this seller’s items on the new date? Open the question to keep them or cancel the seller’s parcel.',
      'Keep it or cancel', { url: new URL('/account/order-responses/' + encodeURIComponent(id), link),
        rows: [...(itemNames ? [['Items', itemNames] as const] : []), ['New ready date', emailDate(readyAt)]] });
  }
  if (customer && data.template === 'business.parcel.delivery_missed') {
    return layout('Courier', 'Delivery missed', 'The courier couldn’t deliver your parcel',
      'Check your order for the next delivery update. Contact support if your address or phone number needs correcting.',
      'View your order', { url: data.guestOrderId ? link : orderPath(), navy: true,
        rows: [
          ...(data.failureReason ? [['What happened', data.failureReason] as const] : []),
          ...(data.courier ? [['Courier', data.courier.name] as const] : []),
          ...(data.courier?.trackingCode ? [['Tracking', data.courier.trackingCode] as const] : []),
        ] });
  }
  if (customer && data.template === 'business.parcel.customer_courier_booked') {
    return layout('Courier', data.subject, 'A courier is booked for your parcel',
      data.body, 'View your order', { url: data.guestOrderId ? link : orderPath(), rows: data.courier ? [['Courier', data.courier.name]] : [] });
  }
  if (seller && data.template === 'business.parcel.courier_booked') {
    return layout('Courier', 'Courier pickup booked', data.courier ? data.courier.name + ' will collect your parcel' : 'Your courier pickup is booked',
      'Have the packed parcel ready at your pickup address.', 'View the order',
      { navy: true, rows: [
        ...(data.courier ? [['Courier', data.courier.name] as const] : []),
        ...(data.courier?.pickupAt != null ? [['Pickup', emailDate(data.courier.pickupAt, true)] as const] : []),
      ] });
  }
  if (seller && data.template === 'business.order.response' && ['New preparation work', reviewMessages.newSellerOrder].includes(data.subject)) {
    return layout('Your turn', reviewMessages.newSellerOrder, 'You have a new order',
      'Your items are ready to prepare. Once they’re packed, mark the parcel ready for pickup.',
      'Start preparing', {
        rows: [...(data.itemNames ? [['Items', data.itemNames] as const] : []), ['Your earnings', 'Shown in Seller Studio']] });
  }
  if (sellerApplication && data.template === 'business.seller_application.result') {
    if (registeredSellerApproval) {
      const [paragraph, ...fixes] = data.body.split('\n');
      return layout('Your turn', data.subject, 'Your shop is approved', paragraph,
        fixes.length ? 'See what to fix' : 'Add your first product',
        { rows: fixes.map(fix => ['Fix before payout',fix]) });
    }
    if (['Seller application approved', 'Seller application approved for activation'].includes(data.subject)) {
      return layout('Your turn', 'Your seller application is approved', 'Welcome to Hastabazaar',
        data.body, 'Open Seller Studio');
    }
    if (data.subject === 'Seller application needs changes') {
      const [paragraph, ...fixes] = data.body.split('\n');
      return layout('Your turn', 'Changes requested', 'Your application needs an update',
        fixes.length ? paragraph : 'Hastabazaar requested changes. Review the request and add the requested document or reply.', 'Open your application',
        { rows: [['Where', 'Seller Studio · Your application'], ...fixes.map(fix => ['Fix requested', fix] as const)] });
    }
  }
  if (seller && ['business.seller.document.review', 'business.seller.document.change'].includes(data.template ?? '') && data.subject.startsWith('Please fix your ')) {
    return layout('Your turn', data.subject, data.subject, data.body, 'Open the document');
  }
  if (customer && data.template === 'business.finance.refund' && data.currentStatus === 'packet_paid') {
    return layout('Done', 'Refund sent', 'Your refund is on its way',
      'Hastabazaar recorded the completed refund transfer. Your bank may take time to show it.',
      'See your request', { navy: true, rows: amount ? [['Refund', amount]] : [] });
  }
  if (seller && ((data.template === 'business.finance.payout' && data.currentStatus === 'packet_paid') ||
    (data.template === 'business.payout.result' && data.currentStatus === 'paid'))) {
    return layout('Done', 'Payout sent', 'Your payout was sent',
      'Hastabazaar recorded the completed payout. You can review the payment in Seller Studio.',
      'See your earnings', { navy: true, rows: [
        ...(amount ? [['Amount', amount] as const] : []),
        ...(data.paidAt != null ? [['Paid', emailDate(data.paidAt)] as const] : []),
      ] });
  }
  if (data.template === 'business.return_request.update') {
    if (seller && data.currentStatus === 'requested') {
      return layout('Your turn', 'A customer needs your reply', 'A customer asked for help',
        'Review the customer’s request and reply. Hastabazaar will decide after reading your response.',
        'Reply now');
    }
    if (customer) {
      return layout(data.currentStatus === 'needs_customer_changes' ? 'Your turn' : 'Hastabazaar',
        data.subject, data.subject, data.body, 'See your request', { navy: true });
    }
  }
  if (customer && data.template === 'business.cancellation.updated') {
    return layout('Done', 'Cancellation update', data.subject, data.body, 'View your order', { navy: true });
  }
  if (seller && data.template === 'business.seller.payout_fix_ready') {
    return layout('Your turn', data.subject, 'Fix a document to receive your earnings', data.body, 'Open document fixes', { navy: true });
  }
  const label = data.template === 'delivery.authorization' || data.relatedType?.startsWith('account_status_') ? 'Get help' : 'Open record';
  return layout('Hastabazaar', data.subject, data.subject, data.body, label, { navy: true });
}
