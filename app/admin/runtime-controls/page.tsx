import { env } from 'cloudflare:workers';
import { redirect } from 'next/navigation';
import { AdminPageTitle } from '@/components/admin/page-help';
import { RuntimeControls } from '@/components/admin/runtime-controls';
import { requireStaffPage } from '@/lib/auth/staff';
import { requireDatabase } from '@/lib/db/d1';
import { readMaintenanceWindow, readStaffIdleControl } from '@/lib/operations/runtime-controls';

export const dynamic = 'force-dynamic';

async function readControls(database: D1Database, actorId: string) {
  const [maintenance, idle] = await Promise.all([
    readMaintenanceWindow(database),
    readStaffIdleControl(database, actorId),
  ]);
  return { maintenance, idle, now: Date.now() };
}

export default async function RuntimeControlsPage() {
  const staff = await requireStaffPage('/admin/runtime-controls', 'account.self.manage');
  if (staff.role !== 'super_admin') redirect('/staff-access-denied');
  const database = requireDatabase(env as { DB?: D1Database });
  const { maintenance, idle, now } = await readControls(database, staff.id);
  return <div className="space-y-5">
    <AdminPageTitle><h1 className="section-title">Maintenance &amp; sign-in</h1></AdminPageTitle>
    <RuntimeControls key={staff.id} actorId={staff.id} initialWindow={maintenance} initialIdle={idle} initialNow={now} />
  </div>;
}

export const metadata = { title: 'Maintenance and sign-in · Admin' };
