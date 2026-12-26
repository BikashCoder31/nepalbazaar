import Link from 'next/link';
import { nepalDayIso } from '@/lib/dates/nepal-calendar';
import { AdminPageTitle } from '@/components/admin/page-help';
import {env} from 'cloudflare:workers';
import {requireStaffPage} from '@/lib/auth/staff';
import {requireDatabase} from '@/lib/db/d1';
import {RecordedProgressSection} from '@/components/admin/recorded-progress';
export const dynamic='force-dynamic';
export default async function StaffProgressPage({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
 const staff=await requireStaffPage('/admin/progress','audit_log.view');const params=await searchParams;const filters=Object.fromEntries(['from','to','action','actor','type','calendar'].map(key=>[key,typeof params[key]==='string'?params[key]:undefined]));
 const today = nepalDayIso(new Date().getTime());
 const calendar = filters.calendar === 'bs' ? 'bs' : 'ad';
 const todayQuery = new URLSearchParams({ from: today, to: today, calendar });
 for (const key of ['action', 'actor', 'type']) if (filters[key]) todayQuery.set(key, filters[key]);
 return <div className="space-y-5">
   <header className="flex flex-wrap items-center justify-between gap-3">
     <AdminPageTitle><h1 className="section-title">{staff.role === 'super_admin' ? 'Work by person' : 'My recorded work'}</h1></AdminPageTitle>
     <Link className="admin-button" href={'/admin/progress?' + todayQuery}>Work done today</Link>
   </header>
   {staff.role === 'admin' && <p className="text-sm text-muted-foreground">You can see your own work in areas you still have access to.</p>}
   <RecordedProgressSection db={requireDatabase(env as unknown as {DB?:D1Database})} staff={staff} filters={filters} form />
 </div>;
}

export const metadata = { title: 'Work progress · Admin' };
