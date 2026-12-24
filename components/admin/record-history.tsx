import Link from 'next/link';
import { can } from '@/lib/marketplace/permissions';
import { describeAction } from '@/lib/admin/action-words';
import { taskTime } from '@/lib/admin/task-time';
import { groupActivity, listBusinessActivity } from '@/lib/db/repositories/business-activity';
import type { PermissionSubject } from '@/lib/marketplace/permissions';

export async function RecordHistory({ db, staff, type, id }:{
  db:D1Database; staff:PermissionSubject; type:'seller'|'user'|'product'; id:string;
}){
  if(!can(staff,'job.reports'))return null;
  const filters={type,subject:id};
  const events=await listBusinessActivity(db,staff,filters).catch(()=>null);
  return <details className="rounded-xl border bg-card px-5 py-2">
    <summary className="min-h-12 cursor-pointer content-center font-semibold">Who changed what</summary>
    {events ? events.length ? <ol className="divide-y">{groupActivity(events).slice(0,10).map(event=>
      <li className="py-3 text-sm wrap-anywhere" key={event.id}><strong>{describeAction(event.action)}</strong>{event.ownShop===1?' · own shop':''}{event.ownOrder===1?' · own order':''}
        <p>{event.actorName || (!event.actorId && /^(system|cron|automation|job)[._]/.test(event.action)?'Done automatically':'Not recorded')} · {taskTime(event.createdAt)}</p>
      </li>)}</ol> : <p>No changes recorded.</p> : <p role="alert">We couldn’t load the history. Try again.</p>}
    <Link className="inline-flex min-h-12 items-center underline" href={'/admin/activity?'+new URLSearchParams(filters)}>All recorded changes</Link>
  </details>;
}
