import { env } from 'cloudflare:workers';
import Link from 'next/link';
import { ApplicantSection } from '@/components/seller/applicant-section';
import { SellerShippingWorkspace } from '@/components/seller/shipping-workspace';
import { requireSellerPage } from '@/lib/auth/seller';
import { requireSellerCenterPage } from '@/lib/auth/seller-center';
import { requireDatabase } from '@/lib/db/d1';
import { listOrdersForSeller } from '@/lib/db/repositories/orders';
import { listShippingJobs } from '@/lib/db/repositories/operations';
export const dynamic = 'force-dynamic';
export default async function SellerShippingPage() {
  const viewer = await requireSellerCenterPage('/seller/shipping');
  if (!viewer.approvedSeller || !viewer.sellerId) return <ApplicantSection viewer={viewer} section="shipping" />;
  const seller = await requireSellerPage('/seller/shipping');
  const db = requireDatabase(env as unknown as { DB?: D1Database });
  const [jobs, orders] = await Promise.all([
    listShippingJobs(db, seller.sellerId),
    listOrdersForSeller(db, seller.sellerId),
  ]);
  return (
    <div className="space-y-6">
      <div>
        <p className="eyebrow">Delivery & returns</p>
        <h1 className="section-title">Shipping</h1>
        <p className="mt-3 max-w-2xl text-base leading-7 text-muted-foreground">
          Request a pickup for a customer delivery or a return. Check Shipping
          records below for the confirmed pickup time and tracking details.
        </p>
        <p className="mt-3 flex flex-wrap gap-4 text-sm">
          <Link className="section-link text-[#A8232E] underline" href="/seller/form-history?kind=shipping-request">Shipping request answers</Link>
          <Link className="section-link text-[#A8232E] underline" href="/seller/form-history?kind=shipping-action">Shipping action answers</Link>
        </p>
      </div>
      <SellerShippingWorkspace
        sellerId={seller.sellerId}
        jobs={jobs}
        orders={orders.map(({ id, orderNumber }) => ({ id, orderNumber }))}
      />
    </div>
  );
}

export const metadata = { title: 'Shipping · Seller Studio' };
