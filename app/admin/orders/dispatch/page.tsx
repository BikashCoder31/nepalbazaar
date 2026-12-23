import { env } from 'cloudflare:workers';
import { DispatchWorkspace } from '@/components/admin/dispatch-workspace';
import {
  AdminPageHelpProvider,
  AdminPageTitle,
} from '@/components/admin/page-help';
import { requireStaffPage } from '@/lib/auth/staff';
import { requireDatabase } from '@/lib/db/d1';
import { can } from '@/lib/marketplace/permissions';
import { listDeliveryPartners } from '@/lib/delivery/partners';
import { ncmDispatchState } from '@/lib/delivery/ncm-booking';
import { activeNcmConnection, ncmPartnerName, ncmSchemaAvailable } from '@/lib/delivery/ncm-settings';
import { pickupOptions } from './pickup-window';
import { dispatchLanes, readDispatchParcels } from './read-dispatch';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Book pickups',
  robots: { index: false, follow: false },
};
const observedAt = () => Date.now();
const pathname = '/admin/orders/dispatch';

export default async function DispatchPage({ searchParams }: { searchParams?: Promise<{ lane?: string }> } = {}) {
  const staff = await requireStaffPage(pathname, 'order.manage');
  const db = requireDatabase(env as unknown as { DB?: D1Database });
  const [parcels, query, partners] = await Promise.all([
    readDispatchParcels(db), searchParams, listDeliveryPartners(db, { activeOnly: true }),
  ]);
  const ncmPartner = partners?.find(partner => partner.bookingMode === 'api' && ncmPartnerName(partner.name));
  const activeNcm = ncmPartner ? await activeNcmConnection(db,ncmPartner.id,env) : null;
  const ncm = activeNcm || await ncmSchemaAvailable(db) ? await ncmDispatchState(db,observedAt(),parcels.map(parcel => parcel.jobId)) : null;
  const dispatchParcels = ncm ? parcels.map(parcel => ({
    ...parcel, ncmBooking: parcel.jobId ? ncm.byJob.get(parcel.jobId) : undefined,
  })) : parcels;
  const initialLane = dispatchLanes.find(({ id }) => id === query?.lane)?.id;
  return (
    <div className="min-w-0 space-y-4">
      <AdminPageHelpProvider
        help={{
          pathname,
          title: 'How dispatch works',
          sentences: [
            'A shop parcel may be booked as soon as it is marked ready. Check “Booked, waiting for courier” before you book.',
            'If a request was interrupted, check with Nepal Can Move (NCM) first. Only book parcels that still need a courier.',
            'Confirm pickup when the courier collects the parcels. Check the cash they collect in Payments.',
          ],
          procedureHref: can(staff, 'support.manage')
            ? '/admin/legal-policies/active'
            : undefined,
        }}
      >
        <AdminPageTitle>
          <h1 className="section-title">Book pickups</h1>
        </AdminPageTitle>
      </AdminPageHelpProvider>
      <DispatchWorkspace
        key={initialLane}
        initialLane={initialLane}
        parcels={dispatchParcels}
        ncm={activeNcm && ncm ? {partnerId:activeNcm.partner.id,usedToday:ncm.usedToday,limit:ncm.limit} : null}
        actorId={staff.id}
        options={pickupOptions(observedAt())}
        partners={partners?.map(({ id, name, collectsCod, trackingPattern }) =>
          ({ id, name, collectsCod, hasTrackingPattern: Boolean(trackingPattern) })) ?? null}
        canManagePartners={staff.role === 'super_admin'}
      />
    </div>
  );
}
