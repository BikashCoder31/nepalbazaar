import { AdminPageTitle } from '@/components/admin/page-help';
import Link from 'next/link';
import {env} from 'cloudflare:workers';
import {notFound} from 'next/navigation';
import {requireStaffPage} from '@/lib/auth/staff';
import {requireDatabase} from '@/lib/db/d1';
import {reviewTaskAssignmentHistory,ReviewTaskConflict} from '@/lib/workflows/review-tasks';
import {sellerTaskTimestamp as sellerDate} from '@/lib/seller/task-presentation';
import {safeAdminReturnTo} from '@/lib/admin/return-context';
export const dynamic='force-dynamic';
export default async function AssignmentHistoryPage({params,searchParams}:{params:Promise<{id:string}>;searchParams?:Promise<{returnTo?:string}>}){
 const{id}=await params,actor=await requireStaffPage('/admin/review-tasks/'+encodeURIComponent(id)+'/history','account.self.manage');
 let history;try{history=await reviewTaskAssignmentHistory(requireDatabase(env),actor.id,id);}catch(error){if(error instanceof ReviewTaskConflict)notFound();throw error;}
 return <div className="mx-auto max-w-4xl space-y-5">
  <Link className="section-link" href={safeAdminReturnTo((await searchParams)?.returnTo,'/admin#seller-review-queue')}>Back to tasks</Link>
  <AdminPageTitle><h1 className="section-title">Work assignment history</h1></AdminPageTitle>
  <p className="text-muted-foreground">This shows who took responsibility for the task. Check the original record for approvals, payments, reviews and repairs.</p>
  {history.length ? <ol className="divide-y rounded-2xl border bg-card">
    {history.map(item => <li key={item.id} className="space-y-2 p-5 [overflow-wrap:anywhere]">
      <p className="font-semibold">{item.system ? 'The system updated the assignment' : 'A staff member changed the assignment'}</p>
      <p className="text-sm text-muted-foreground">
        <time dateTime={new Date(item.occurredAt).toISOString()}>{sellerDate(item.occurredAt)}</time> · {item.actorId ?? 'System'}
      </p>
      <p className="text-sm">From {item.previousOwnerId ?? 'unassigned'} to {item.ownerId ?? 'unassigned'}</p>
      <p>{item.reason}</p>
    </li>)}
  </ol> : <p>No one has changed this assignment yet.</p>}
  {history.length === 100 ? <p className="text-sm">Showing the first 100 changes.</p> : null}
 </div>;
}

export const metadata = { title: 'Task history · Admin' };
