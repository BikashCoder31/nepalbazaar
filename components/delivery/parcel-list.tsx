import Link from 'next/link';
import type { customerParcel } from '@/lib/operations/parcels';
import { sellerSupportHref } from '@/lib/sellers/workspace-navigation';

export function ParcelList({
  parcels, sellerView = false,
}: {
  sellerView?: boolean;
  parcels: ReturnType<typeof customerParcel>[];
}) {
  return parcels.length ? (
    <section className="my-6 space-y-4 rounded-xl border p-5">
      <h2 className="text-xl font-semibold">{sellerView ? 'Your delivery' : 'Your seller parcels'}</h2>
      {sellerView ? (parcels.some(p => p.codDuePaisa > 0) ? <p>The courier collects the customer’s total. Check Earnings for your share.</p> : null) : <p>
        Each seller’s parcel can arrive separately. The delivery amount shown in
        your order summary follows the pricing policy saved when you checked
        out.
      </p>}
      {parcels.map((p) => (
        <article key={p.id} className="space-y-2 rounded border p-4">
          <h3 className="font-semibold">{p.sellerName}</h3>
          <p>
            {p.status.replaceAll('_', ' ')} ·{' '}
            {p.courierName ??
              (p.method ? 'Delivery service' : 'Assignment pending')}
          </p>
          {p.codDuePaisa > 0 ? <p>
            Cash on delivery · NPR {(p.codDuePaisa / 100).toFixed(2)} · Collected by courier · NPR {(p.collectedPaisa / 100).toFixed(2)}
          </p> : null}
          {p.trackingCode ? <p>Reference: {p.trackingCode}</p> : null}
          {p.trackingUrl ? (
            <a
              href={p.trackingUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="underline"
            >
              Courier tracking website
            </a>
          ) : null}
          {['delivery_failed', 'returning', 'returned', 'cancelled'].includes(
            p.status,
          ) ? sellerView ? (
            <div className="space-y-2">
              <Link href="/seller/cases" className="section-link min-h-11 underline">
                View returns and complaints
              </Link>
              <p>
                New problem? <Link href={sellerSupportHref} className="underline">Ask Hastabazaar for help</Link>.
                Include the order number and tell us what happened.
              </p>
              <p>This delivery status does not confirm a refund.</p>
            </div>
          ) : (
            <p>
              Please contact support using this order’s complaint form. An
              exception does not automatically confirm a refund.
            </p>
          ) : null}
        </article>
      ))}
    </section>
  ) : null;
}
