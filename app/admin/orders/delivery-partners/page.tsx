import { env } from 'cloudflare:workers';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AutomaticPickup } from '@/components/admin/automatic-pickup';
import { DeliveryPartners } from '@/components/admin/delivery-partners';
import { AdminPageHelpProvider, AdminPageTitle } from '@/components/admin/page-help';
import { requireStaffPage } from '@/lib/auth/staff';
import { nepalDayIso } from '@/lib/dates/nepal-calendar';
import { requireDatabase } from '@/lib/db/d1';
import { listDeliveryPartners } from '@/lib/delivery/partners';
import { ncmPartnerName, ncmSettingsView } from '@/lib/delivery/ncm-settings';
import { automaticPickupView } from '@/lib/delivery/pickup-policy';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Delivery partners', robots: { index: false, follow: false } };
const path = '/admin/orders/delivery-partners';
const observedAt = () => Date.now();

export default async function DeliveryPartnersPage() {
  const staff = await requireStaffPage(path, 'order.manage');
  if (staff.role !== 'super_admin') redirect('/staff-access-denied');
  const db = requireDatabase(env as unknown as { DB?: D1Database });
  const monthStart = Date.parse(nepalDayIso(observedAt()).slice(0, 7) + '-01T00:00:00+05:45');
  const partners = await listDeliveryPartners(db, { monthStart });
  const ncmPartner = partners?.find(partner => ncmPartnerName(partner.name));
  const [ncm, pickup] = ncmPartner ? await Promise.all([
    ncmSettingsView(db, ncmPartner.id, env, observedAt()),
    automaticPickupView(db, env, ncmPartner.id),
  ]) : [null, null];

  return <div className="min-w-0 space-y-4 text-[#14213D]">
    <AdminPageHelpProvider help={{
      pathname: path, title: 'How delivery partners work',
      sentences: ['Choose which couriers appear in Dispatch and which one is selected first. Turn automatic pickup on or off for Nepal Can Move.'],
      procedureHref: '/admin/legal-policies/active',
    }}>
      <AdminPageTitle><h1 className="section-title">Couriers and booking settings</h1></AdminPageTitle>
    </AdminPageHelpProvider>
    <p className="max-w-3xl text-sm leading-relaxed text-[#46536F]">
      Choose the couriers you use to{' '}
      <Link href="/admin/orders/dispatch" className="section-link font-semibold underline underline-offset-4">book pickups</Link>.
      Book by phone or on the courier’s website until their connection is tested. Set what customers pay in{' '}
      <Link href="/admin/delivery-rates" className="section-link font-semibold underline underline-offset-4">Delivery charges</Link>.
    </p>
    {ncmPartner && pickup && <AutomaticPickup key={JSON.stringify([staff.id, ncmPartner.id, pickup])}
      actorId={staff.id} partnerId={ncmPartner.id} initial={pickup} />}
    {partners === null
      ? <p className="rounded-xl border border-[#E2D6C2] bg-white p-4 text-sm">Delivery partners will appear after the database update. You can keep booking couriers in Dispatch.</p>
      : <DeliveryPartners key={staff.id} actorId={staff.id} partners={partners} ncm={ncm} />}
  </div>;
}
