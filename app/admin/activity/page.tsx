import { taskTime } from '@/lib/admin/task-time';
import { describeAction } from '@/lib/admin/action-words';
import { AdminPageTitle } from '@/components/admin/page-help';
import {RecordedDateRangeFields} from '@/components/admin/recorded-date-range-fields';
import {RecordedTime} from '@/components/admin/recorded-time';
import {dateCalendar} from '@/lib/dates/nepal-calendar';
import {Field,FieldLabel,FieldDescription} from '@/components/ui/field';
import {Input} from '@/components/ui/input';
import {Button} from '@/components/ui/button';
import {RecordedProgressSection} from '@/components/admin/recorded-progress';
import { env } from 'cloudflare:workers';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireStaffPage } from '@/lib/auth/staff';
import { requireDatabase } from '@/lib/db/d1';
import { activityAreas,groupActivity,listBusinessActivity, auditDestination, type BusinessActivity } from '@/lib/db/repositories/business-activity';
import { getAdminWorkSummary } from '@/lib/db/repositories/admin-workspace';
import { loadQueryPresentationConfig, queryFieldPresentation } from '@/lib/catalog/shop-query';
export const metadata={title:'Who changed what'};
export const dynamic='force-dynamic';

function OwnRecord({event}:{event:BusinessActivity}){
 return <>{event.ownOrder===1?' · own order':event.ownRequest===1?' · own request':''}{event.ownShop===1?' · own shop':''}</>;
}
function ActivityRecord({ event }: { event: BusinessActivity }) {
 const href = auditDestination(event.subjectType, event.subjectId);
 return href
  ? <Link className="section-link wrap-anywhere min-w-11 underline" href={href} prefetch={false}>{event.subjectType}: {event.subjectId}</Link>
  : <span className="wrap-anywhere">{event.subjectType} · {event.subjectId}</span>;
}

export default async function BusinessActivityPage({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}) {
 const staff=await requireStaffPage('/admin/activity','audit_log.view');if(staff.role!=='super_admin'&&!staff.permissions?.includes('job.reports'))notFound();
 const db=requireDatabase(env as unknown as {DB?:D1Database});const params=await searchParams;const filters=Object.fromEntries(['action','actor','type','from','to','calendar','q','area','page','subject'].map(k=>[k,typeof params[k]==='string'?params[k]:undefined]));
 const page=Number.isSafeInteger(Number(filters.page))&&Number(filters.page)>0&&Number(filters.page)<1e7?Number(filters.page):1;
 function pageHref(value:number) {
   const params=new URLSearchParams();
   for(const [key,filter] of Object.entries(filters))if(filter)params.set(key,filter);
   params.set('page',String(value));return '/admin/activity?'+params;
 }
 const presentationPromise=loadQueryPresentationConfig(db,'staff.activity-filter');
 let events:BusinessActivity[]=[];let error='';try{events=await listBusinessActivity(db,staff,filters,20);}catch(e){error=e instanceof Error&&/date|Filters/.test(e.message)?e.message:'Business activity is unavailable. Refresh and try again.';}
 const work=await getAdminWorkSummary(db,staff.role,staff.permissions,staff.id);
 const presentation=await presentationPromise;
 const queues=[['Seller applications awaiting review',work.sellers,'/admin/sellers'],['Products awaiting review',work.products,'/admin/products'],['Orders with items ready for pickup',work.readyOrders,'/admin/orders'],['Active returns',work.returns,'/admin/cases'],['Active complaints',work.complaints,'/admin/cases'],['Seller payout requests awaiting preparation',work.payoutRequests,'/admin/payouts'],['Payouts awaiting Super Admin decision',work.approvals?.payouts??0,'/admin/payouts'],['Returns awaiting high-value decision',work.approvals?.highValueRefunds??0,'/admin/cases']] as const;
 return <div className="space-y-5">
 <header className="flex flex-wrap items-center justify-between gap-3">
   <AdminPageTitle><h1 className="section-title">Who changed what</h1></AdminPageTitle>
   {staff.role==='super_admin'?<Link className="section-link min-h-11 content-center" href="/admin/staff-form-history">Staff form answers</Link>:null}
 </header>
 <section className="rounded-2xl border bg-card px-4 py-2 sm:px-6">
 <div className="flex flex-wrap items-center justify-between gap-3 py-3">
   <h2 className="font-heading text-[23px]">Latest changes</h2>
   <p className="text-sm text-muted-foreground">Up to 20 matching actions per page · Nepal time</p>
 </div>


 <form key={JSON.stringify(filters)} data-form-id="staff.activity-filter" className="mt-4 space-y-4" action="/admin/activity" method="get">
  <div className="flex flex-wrap items-end gap-3">
    <label htmlFor="search-activity" className="min-w-0 flex-1 basis-64">Search all changes
      <Input id="search-activity" type="search" name="q" defaultValue={filters.q} className="mt-1 min-h-12" maxLength={160} placeholder="Name, order number or action"/>
    </label>
    <label className="grid gap-1">Show<select name="area" defaultValue={filters.area} className="min-h-12 rounded-xl border bg-white px-4">
      <option value="">All changes</option>{Object.keys(activityAreas).map(area=><option key={area}>{area}</option>)}
    </select></label>
    <Button variant="workspace-primary" size="workspace" type="submit">Search</Button>
    <Link href="/admin/activity" className="section-link inline-flex min-h-12 items-center underline">Clear filters</Link>
  </div>
  {filters.subject && <input type="hidden" name="subject" value={filters.subject}/>}
  <details open={Boolean(filters.action||filters.actor||filters.from||filters.to||filters.type)} className="border-t pb-2">
  <summary className="min-h-12 cursor-pointer content-center font-semibold">Filter by date, person or action</summary>
  <RecordedDateRangeFields from={filters.from??''} to={filters.to??''} initialCalendar={dateCalendar(filters.calendar)}
    fromField={queryFieldPresentation('staff.activity-filter',presentation.config,'from',{label:'From date'})}
    toField={queryFieldPresentation('staff.activity-filter',presentation.config,'to',{label:'Through date'})}
    emptyDateHelp="Leave this date empty to include earlier or later changes.">
    {(['action','actor','type'] as const).map(key=>{const field=queryFieldPresentation('staff.activity-filter',presentation.config,key,{label:({action:'Exact action',actor:'Staff account ID',type:'Exact record type'})[key]});return <Field className="min-w-0" key={key}><FieldLabel htmlFor={'activity-'+key}>{field.label}</FieldLabel><Input id={'activity-'+key} type="text" name={key} maxLength={160} defaultValue={filters[key]??''} placeholder={field.placeholder} aria-describedby={field.helpText?'activity-'+key+'-help':undefined}/>{field.helpText?<FieldDescription id={'activity-'+key+'-help'}>{field.helpText}</FieldDescription>:null}</Field>;})}
  </RecordedDateRangeFields>
  <div className="flex flex-wrap items-center gap-3"><Button variant="workspace-primary" size="workspace" type="submit">Filter recorded actions</Button><Link href="/admin/activity" className="section-link underline">Clear filters</Link></div>
 </details>
 </form>{presentation.unavailable?<output className="mt-2 block text-sm text-muted-foreground">Custom filter labels could not load. You can still use the filters.</output>:null}
 {error ? <p role="alert" className="mt-4">{error}</p> : events.length === 0 ? (
  <p className="mt-4 p-3">No recorded actions match these filters.</p>
 ) : <>
  <ul className="divide-y" aria-label="Recorded actions">
    {groupActivity(events).map(event => <li key={event.id}>
      <details className="group">
        <summary className="min-h-11 cursor-pointer py-4 wrap-anywhere">
          <strong>{describeAction(event.action)}</strong> · {event.subjectId==='workspace'?'Hastabazaar':event.subjectName || event.subjectId || 'Not recorded'}<OwnRecord event={event}/>
          <span className="mt-1 block text-sm text-muted-foreground">{event.actorName ?? (!event.actorId && /^(system|cron|automation|job)[._]/.test(event.action)?'Done automatically':'Not recorded')} · {taskTime(event.createdAt)}</span>
        </summary>
        <dl className="grid gap-3 pb-4 text-sm wrap-anywhere sm:grid-cols-2">
          <div><dt className="font-semibold">Date and time</dt><dd><RecordedTime timestamp={event.createdAt} /></dd></div>
          <div><dt className="font-semibold">Record</dt><dd><ActivityRecord event={event} /></dd></div>
          <div><dt className="font-semibold">Staff account ID</dt><dd>{event.actorId ?? 'Not recorded'}</dd></div>
          {event.related?.map(item=><div key={item.id}><dt className="font-semibold">Also recorded</dt><dd>{describeAction(item.action)}<OwnRecord event={item}/> · {taskTime(item.createdAt)}</dd></div>)}
          <div><dt className="font-semibold">Exact action</dt><dd>{event.action}</dd></div>
        </dl>
      </details>
    </li>)}
  </ul>
  <nav aria-label="Changes" className="flex items-center gap-5 py-3">
    {page>1&&<Link className="inline-flex min-h-12 items-center underline" href={pageHref(page-1)}>Newer</Link>}
    <span>Page {page}</span>
    {events.length===20&&<Link className="inline-flex min-h-12 items-center underline" href={pageHref(page+1)}>Older</Link>}
  </nav>
 </>}
 <details className="border-t text-sm">
   <summary className="min-h-11 cursor-pointer content-center font-semibold">What this history includes</summary>
   <p className="pb-3">Each entry records one action. Other steps may still be open. Private notes and before-and-after data stay private.
     Earlier parcel updates may appear only in the original delivery record.</p>
 </details>
 </section>
 <details className="rounded-2xl border bg-card px-5 py-2">
  <summary className="min-h-11 cursor-pointer content-center font-semibold">Open work and completed steps by person</summary>
  <p className="text-sm text-muted-foreground">Open work shows what needs attention now. The filters above apply to completed steps only.</p>
 <section aria-label="Current work" className="my-4 grid gap-3 sm:grid-cols-2">{queues.map(([label,count,href])=><Link key={label} href={href} className="rounded-xl border p-4"><strong className="text-2xl">{count}</strong><span className="block mt-2">{label}</span><span className="mt-2 block text-sm underline">Open review queue</span></Link>)}</section>
 <RecordedProgressSection db={db} staff={staff} filters={filters}/>
 </details>
 </div>;
}
