import { AdminPageTitle } from '@/components/admin/page-help';
import { ReturnCaseQueue, caseQueueFilter } from '@/components/admin/return-case-queue';
import { can } from '@/lib/marketplace/permissions';
import { env } from 'cloudflare:workers';
import Link from 'next/link';
import { requireStaffPage } from '@/lib/auth/staff';
import { requireDatabase } from '@/lib/db/d1';
import {readCareQueue} from '@/lib/admin/care-queue';
export const dynamic = 'force-dynamic';

export default async function AdminCasesPage({ searchParams }: {
  searchParams?: Promise<{ view?: string;sort?:string;page?:string }>;
}) {
  const staff=await requireStaffPage('/admin/cases', 'case.manage');
  const database = requireDatabase(env as unknown as { DB?: D1Database });
  const query=await searchParams;
  const filter = caseQueueFilter(query?.view);
  const queue=await readCareQueue(database,filter,query?.sort==='oldest',Number(query?.page));
  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <AdminPageTitle>
          <h1 className="section-title">Returns and complaints</h1>
        </AdminPageTitle>
        {can(staff,'support.manage')&&<Link href="/admin/cases/intake" className="inline-flex min-h-11 items-center text-sm font-semibold text-primary underline underline-offset-4">
          Add a request from email or support
        </Link>}
      </header>
      <ReturnCaseQueue queue={queue} actorId={staff.id} filter={filter} />
    </div>
  );
}

export const metadata = { title: 'Returns and complaints · Admin' };
