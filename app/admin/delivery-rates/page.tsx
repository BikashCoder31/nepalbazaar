import Link from 'next/link';
import { env } from 'cloudflare:workers';
import { AdminPageTitle } from '@/components/admin/page-help';
import { DeliveryRateSettings } from '@/components/admin/delivery-rate-settings';
import { taskTime } from '@/lib/admin/task-time';
import { requireStaffPage } from '@/lib/auth/staff';
import { ncmRateCheckout } from '@/lib/delivery/ncm-checkout';
import { deliveryChargeForStores } from '@/lib/checkout/delivery-rates';
import { requireDatabase } from '@/lib/db/d1';
import { getDeliveryRates } from '@/lib/db/repositories/delivery-rates';
import { formatPaisaExact } from '@/lib/marketplace/money-display';

export const dynamic = 'force-dynamic';

export default async function DeliveryRatesPage() {
  const staff = await requireStaffPage('/admin/delivery-rates');
  if (staff.role !== 'super_admin') return <p>Only the Super Admin can manage delivery rates.</p>;
  const db = requireDatabase(env as unknown as { DB?: D1Database });
  const rates = await getDeliveryRates(db);
  const history = await db.prepare(
    'SELECT id,reason,created_at AS createdAt FROM delivery_rate_versions ORDER BY created_at DESC LIMIT 20',
  ).all<{id: string; reason: string; createdAt: number}>();
  const valley = rates.zones.valley;

  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <AdminPageTitle><h1 className="section-title">Delivery charges</h1></AdminPageTitle>
      <Link className="section-link inline-flex min-h-11 items-center" href="/admin/orders/delivery-partners">Couriers and booking settings</Link>
    </div>
    <p>Changes apply to new orders only. Existing totals and seller payments stay the same.</p>
    <section className="space-y-2 rounded-2xl border bg-card p-5">
      {ncmRateCheckout(env) ? <>
        <h2 className="font-heading text-xl">Nepal Can Move sets the delivery fees</h2>
        <p>Each shop sends one parcel. Checkout checks the price from each shop to the buyer. If a price is missing, checkout waits.</p>
        <p>The rates below apply only to manual delivery. Changing them will not change Nepal Can Move prices.</p>
      </> : <>
      <h2 className="font-heading text-xl">How much will the buyer pay?</h2>
      <p>At the current Kathmandu Valley rate, one shop costs <strong>{formatPaisaExact(valley)}</strong> and
        two cost <strong>{formatPaisaExact(deliveryChargeForStores(valley, 2))}</strong>.
        More items from the same shop add no extra charge.</p>
      <details className="text-sm text-muted-foreground">
        <summary className="inline-flex min-h-11 cursor-pointer items-center font-semibold text-primary">How we calculate delivery</summary>
        <p>A district rate replaces the zone rate for that district. The first distinct store uses this rate in full.
          Each additional distinct store adds 50% of the same rate.</p>
      </details>
      </>}
    </section>
    <DeliveryRateSettings key={rates.version} rates={rates} />
    <section className="rounded-2xl border bg-card" aria-label="Rate history">
      <h2 className="border-b px-5 py-4 font-heading text-xl">Rate history</h2>
      <ul className="divide-y">
        {history.results.map(v => <li key={v.id} className="grid gap-1 px-5 py-4 sm:grid-cols-[14rem_minmax(0,1fr)]">
          <span className="text-sm text-muted-foreground">{v.createdAt ? taskTime(v.createdAt) : 'Initial rate'}</span>
          <span className="wrap-anywhere">{v.reason}</span>
        </li>)}
      </ul>
      {!history.results.length && <p className="px-5 py-4 text-muted-foreground">No saved changes yet.</p>}
    </section>
  </div>;
}
