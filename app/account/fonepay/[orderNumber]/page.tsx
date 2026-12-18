import { env } from 'cloudflare:workers';
import Image from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import QRCode from 'qrcode';
import { customerDateTime } from '@/lib/orders/customer-parcel-state';
import { PaymentWatcher, PaymentWindow } from './payment-watcher';
import { requireCustomerPage } from '@/lib/auth/customer';
import { requireDatabase } from '@/lib/db/d1';
import { formatPaisaExact } from '@/lib/marketplace/money-display';
import { checkoutFonepay } from '@/lib/payments/fonepay-service';
import { readFonepayIntent } from '@/lib/payments/fonepay-checkout-orders';
import { canRecoverCompanyQr } from '@/lib/payments/fonepay-company-recovery';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Fonepay payment' };

export default async function FonepayPaymentPage({ params, searchParams }: {
  params: Promise<{ orderNumber: string }>;
  searchParams: Promise<{ notice?: string }>;
}) {
  const { orderNumber } = await params;
  const encoded = encodeURIComponent(orderNumber);
  const viewer = await requireCustomerPage(`/account/fonepay/${encoded}`);
  const db = requireDatabase(env as unknown as { DB?: D1Database });
  const config = checkoutFonepay(db,viewer.userId,true);
  if (!config) notFound();
  const [intent, { notice }] = await Promise.all([readFonepayIntent(db, config, orderNumber), searchParams]);
  if (!intent) notFound();
  const paid = intent.orderPaymentStatus === 'paid' && intent.paymentStatus === 'captured' && Boolean(intent.traceId);
  const pending = intent.orderStatus === 'pending_payment' && intent.orderPaymentStatus === 'pending';
  const expired = intent.deadline!==null && intent.checkedAt>=intent.deadline;
  const failed=Boolean(intent.failed);
  const canClose=pending && intent.deadline!==null && (intent.qrRequestedAt===null || failed);
  const cancelled=intent.paymentStatus==='cancelled';
  const refunded=['refunded','part_refunded'].includes(intent.orderPaymentStatus);
  const paused = config.paused || Boolean(config.stagingUntil &&
    (intent.checkedAt >= config.stagingUntil || intent.amountPaisa > config.maxAmountPaisa));
  const payUntil = config.stagingUntil ?? intent.deadline;
  const canRecover = pending && !failed && !expired && !paused && await canRecoverCompanyQr(db, config, intent);
  const qr = !expired && !config.simulated && !paused && pending && intent.qrPayload && intent.qrBlockedAt === null && notice !== 'verify'
    ? await QRCode.toDataURL(intent.qrPayload, { errorCorrectionLevel: 'M', width: 280, margin: 4 }) : null;

  return (
    <section className="account-surface mx-auto grid max-w-lg gap-4 rounded-2xl border border-[#E3D6C3] bg-white p-6">
      <h1 className="font-heading text-3xl">Fonepay payment</h1>
      {config.stagingUntil ? <p className="font-semibold text-[#A8232E]">This test uses real money. We won’t ship this order. If you’ve paid, don’t pay again.</p> : null}
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm [overflow-wrap:anywhere]">
        <dt>Order</dt><dd className="font-semibold">{orderNumber}</dd>
        <dt>Amount</dt><dd className="font-semibold">{formatPaisaExact(intent.amountPaisa)}</dd>
        <dt>Payment status</dt><dd className="font-semibold">{cancelled ? 'Cancelled' : refunded ? intent.orderPaymentStatus==='refunded'?'Refunded':'Partly refunded' : paid ? 'Paid' : failed ? 'Failed' : pending ? 'Pending' : 'Needs review'}</dd>
        <dt>Fonepay reference</dt><dd className="break-all">{intent.referenceLabel}</dd>
        {intent.traceId && <><dt>Transaction trace</dt><dd>{intent.traceId}</dd></>}
      </dl>
      <PaymentWindow key={pending && !expired && !paused ? intent.referenceLabel : 'closed'} remainingMs={pending && payUntil!==null && !expired && !paused ? payUntil-intent.checkedAt : null}>
      {pending && config.stagingUntil && !paused ? <p>This test closes at {customerDateTime(config.stagingUntil)} Nepal time.</p> : null}
      {pending && intent.deadline && !expired ? <p>Pay by {customerDateTime(intent.deadline)} Nepal time.</p> : null}
      {pending && expired ? <p>{canClose?'Time to pay has ended. This order will close automatically.':'Time to pay has ended. We’re still checking your payment. Please don’t pay again.'}</p> : null}
      {pending && failed && !expired ? <p>Fonepay says the payment failed. If your bank took money, contact us before trying again.</p> : null}
      {cancelled ? <p>This order was cancelled. Any shopping credit you used is back in your account.</p> : null}
      {paid && intent.orderStatus!=='cancelled' ? <p>{config.stagingUntil ? 'Fonepay confirmed your payment. The test order will stay on hold.' : intent.orderStatus === 'placed' ? 'Payment received. We’ll check the order before packing.' : 'Payment received. View your order to follow delivery.'}</p> : null}
      {pending && !config.simulated && intent.qrRequestedAt !== null && intent.qrBlockedAt === null ?
        <PaymentWatcher action={`/api/account/fonepay/${encoded}`} /> : null}
      {pending && !failed && (notice === 'pending' || notice === 'verify' || intent.qrBlockedAt !== null) ?
        <output>Fonepay has not confirmed this payment yet. If your bank took money or shows a pending payment, do not pay again. Use Check payment status.</output> : null}
      {pending && !failed && intent.qrBlockedAt !== null && !canRecover ?
        <p>We can’t show this QR safely. Keep this order and contact support with your order number. Please don’t place it again.</p> : null}
      {pending && notice === 'unavailable' ? <output>Fonepay is temporarily unavailable. Check your payment status again in a moment.</output> : null}
      {qr ? <>
        <p>Scan with your banking app. Confirm the merchant is <strong>{intent.qrDisplayName}</strong> and the amount is {formatPaisaExact(intent.amountPaisa)} before paying.</p>
        <Image
          src={qr}
          width={280}
          height={280}
          unoptimized
          alt="Scan this Fonepay QR with your banking app"
          data-media-mode="contain"
          className="mx-auto h-auto max-w-full object-contain"
        />
      </> : null}
      {(pending || paid) ? <form data-form-id="commerce.fonepay-payment" action={`/api/account/fonepay/${encoded}`} method="post" className="flex flex-wrap gap-3">
        {pending && paused ? <p>New payments are paused. If you already paid, check the payment below.</p> : null}
        {pending && !expired && !paused && config.simulated && intent.qrBlockedAt===null ? <button name="action" value="simulate" className="min-h-11 rounded-lg bg-[#14213d] px-4 text-white">Complete test payment</button> : null}
        {pending && !expired && !config.simulated && !paused && intent.qrRequestedAt === null ? <button className="min-h-11 rounded-lg bg-[#14213d] px-4 text-white" name="action" value="qr">Generate payment QR</button> : null}
        {canRecover ? <fieldset className="grid min-w-0 w-full gap-3">
          <legend className="font-semibold">Get your QR back</legend>
          <p>We can ask Fonepay once for the same payment reference. This keeps your order and does not take money.</p>
          <label className="flex items-start gap-2 py-2">
            <input type="checkbox" name="bankCheck" value="clear" required className="mt-1 size-5 shrink-0" />
            I checked my bank. There is no charge or pending payment for this order.
          </label>
          <button name="action" value="recover" className="min-h-11 rounded-lg bg-[#14213d] px-4 text-white">Show the same QR</button>
        </fieldset> : null}
        {pending && failed && config.publicCheckout && !paused && !config.simulated && !expired ? <button name="action" value="retry" className="min-h-11 rounded-lg bg-[#14213d] px-4 text-white">Try a new QR code</button> : null}
        {canClose ? <details className="w-full"><summary className="cursor-pointer py-3 underline">Cancel unpaid order</summary>
          <p>This will cancel all items and return any shopping credit you used.</p>
          <button name="action" value="cancel" className="mt-2 min-h-11 rounded-lg border px-4 text-[#9e1d2c]">Yes, cancel this order</button>
        </details> : null}
        {intent.qrRequestedAt !== null && !failed ? <button formNoValidate className="min-h-11 rounded-lg border border-[#14213d] px-4" name="action" value="status">Check payment status</button> : null}
      </form> : null}
      </PaymentWindow>
      <Link href={`/orders/${encoded}`} className="text-sm underline">View order</Link>
    </section>
  );
}
