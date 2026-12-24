import { env } from 'cloudflare:workers';
import Link from 'next/link';
import { adminSections } from '@/components/admin/admin-sections';
import { notFound } from 'next/navigation';
import { requireDatabase } from '@/lib/db/d1';
import { requireStaffPage } from '@/lib/auth/staff';
import { AdminPageTitle } from '@/components/admin/page-help';
import { FinancialNoticeRecord } from '@/components/commerce/financial-notice-record';
import {
  readFinancialNoticeDestination,
  FinancialNoticeAccessError,
} from '@/lib/operations/financial-notice-destination';
export const dynamic = 'force-dynamic';
export default async function FinancialNoticePage({
  params,
}: {
  params: Promise<{ type: string; id: string }>;
}) {
  const { type, id } = await params,
    path =
      '/admin/financial-notices/' +
      encodeURIComponent(type) +
      '/' +
      encodeURIComponent(id),
    actor = await requireStaffPage(path, 'account.self.manage');
  let record: Awaited<ReturnType<typeof readFinancialNoticeDestination>>;
  try {
    record = await readFinancialNoticeDestination(
      requireDatabase(env as unknown as { DB?: D1Database }),
      { actorId: actor.id, audience: 'staff', type, id },
    );
    if (!record) notFound();
  } catch (error) {
    if (error instanceof FinancialNoticeAccessError) notFound();
    throw error;
  }
  const alerts = adminSections(actor.role, actor.permissions)
    .find(section => section.id === 'money')?.tabs.find(tab => tab.href === '/admin/notifications?view=money-notices');
  return <FinancialNoticeRecord record={record} heading={<>
    {alerts ? <Link href={alerts.href} className="section-link inline-flex min-h-11 items-center">Back to payment alerts</Link> : null}
    <AdminPageTitle><h1 className="font-heading text-3xl">{record.title}</h1></AdminPageTitle>
  </>} />;
}

export const metadata = { title: 'Payment update · Admin' };
