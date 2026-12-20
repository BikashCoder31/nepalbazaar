import Link from 'next/link';
import { AdminPageTitle } from '@/components/admin/page-help';
import type { ReactNode } from 'react';
import { ArrowRight, Check, Clock3, Store } from 'lucide-react';
import { sellerDocumentLabel } from '@/components/admin/seller-document-label';
import { taskTime } from '@/lib/admin/task-time';
import { withAdminReturnTo } from '@/lib/admin/return-context';
import type { SellerStaffNote } from '@/lib/admin/seller-notes';
import type { SellerApplicationSubmission } from '@/lib/admin/seller-application-review';
import type { SellerApplicationDetail } from '@/lib/db/repositories/seller-applications';
import type { SellerRestrictionRow } from '@/lib/db/repositories/seller-governance';
import type { getManagedMakerDetailsForReview } from '@/lib/db/repositories/managed-maker-details';
import { formatPaisaExact } from '@/lib/marketplace/money-display';
import type { PublicProfileValues } from '@/lib/sellers/public-profile-types';
import type { SellerReadiness } from '@/lib/sellers/readiness';
import type { SellerChecklist } from '@/lib/sellers/shop-checklist';
import { MoneyPanel, SellerStanding } from './seller-record';
import { recordPageSize, type RecordListItem, type readSellerMoney, type readSellerStanding } from './seller-record-data';
import type { readOverviewData } from './overview-data';

type Data = Awaited<ReturnType<typeof readOverviewData>>;
type Props = {
  application: SellerApplicationDetail; submission: SellerApplicationSubmission;
  managed: Awaited<ReturnType<typeof getManagedMakerDetailsForReview>>;
  data: Data; checklist: SellerChecklist; readiness: SellerReadiness | null;
  bank: { label:string; status:string } | null; currentProfile?: PublicProfileValues;
  documents: SellerApplicationDetail['documents']; checkedAt:number; dueAt:number|null;
  backHref:string; recordHref:string; standing:Awaited<ReturnType<typeof readSellerStanding>>;
  money: Awaited<ReturnType<typeof readSellerMoney>> | null; work: RecordListItem[];
  history: RecordListItem[]; staffNotes: SellerStaffNote[] | null; workLimited:boolean;
  workUnavailable:boolean; restriction: SellerRestrictionRow | null;
};

const link='inline-flex min-h-11 items-center gap-1 font-semibold text-[#A8232E] underline-offset-4 hover:underline';
const muted='text-sm leading-6 text-[#46536F]';
const grid='grid min-w-0 gap-x-5 gap-y-4 sm:grid-cols-2 lg:grid-cols-3';
const words=(s:string)=>s.replaceAll('_',' ').replace(/^./,c=>c.toUpperCase());
function Panel({id,title,children,action}:{id:string;title:string;children:ReactNode;action?:ReactNode}) {
  return <section id={id} aria-labelledby={id+'-title'} className="min-w-0 scroll-mt-32 space-y-4 rounded-2xl border border-[#e5daca] bg-card p-4 sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-x-3">
      <h2 id={id+'-title'} className="font-heading text-xl">{title}</h2>{action}
    </div>{children}
  </section>;
}
function Field({name,children}:{name:string;children?:ReactNode}) {
  return <div className="min-w-0"><dt className={muted}>{name}</dt>
    <dd className="whitespace-pre-line font-semibold">{children || <span className="font-normal text-[#81500e]">Not provided</span>}</dd></div>;
}
function ListingStatus({row:p}:{row:Data['products'][number]}) {
  const label=p.hidden?'Hidden':p.status!=='published'?words(p.status):p.paused?'Orders paused':
    p.qty>0?'Listed':p.pending?'Check stock':'Sold out';
  return <span className="rounded-md bg-muted px-2 py-1 text-sm font-medium">{label}</span>;
}

export function SellerOverview(props:Props) {
  const {application:a,submission:s,data:d,readiness,managed,currentProfile:profile,bank,recordHref,backHref,checklist}=props;
  const base=withAdminReturnTo(recordHref+'?tab=overview',backHref);
  const review=withAdminReturnTo(recordHref,base);
  const href=(url:string)=>url.startsWith('#')?review+url:withAdminReturnTo(url,base);
  const maker=a.participationRoute==='managed_maker';
  const agreement=maker?managed?.agreementAcceptedAt:a.sellerAgreementAcceptedAt;
  const groups={sell:'Selling',shop:'Shop profile',payouts:'Seller payments'};
  const checks=checklist.groups.flatMap(g=>g.items.map(item=>({...item,group:groups[g.id]})));
  const issues=checks.filter(x=>x.status!=='ok');
  const state={ok:'Done',missing:'Missing',wrong:'Needs a fix',expiring:'Expires soon',waiting:'Waiting'};
  const address=(kind:string)=>{
    const row=d.addresses.find(x=>x.purpose===kind);
    return row && [row.locality,row.ward?'Ward '+row.ward:'',row.municipality,row.district,row.province].filter(Boolean).join(', ');
  };
  const recent=[
    ...props.history.map(x=>({at:x.at,title:x.title,href:href(x.href)})),
    ...a.documents.map(x=>({at:x.uploadedAt,title:sellerDocumentLabel(x.kind)+' uploaded',href:'#documents'})),
    ...d.addresses.map(x=>({at:x.updatedAt,title:x.purpose==='pickup'?'Pickup address saved':'Return address saved',href:'#details'})),
    ...d.products.map(x=>({at:x.at,title:x.name+' · '+(x.visibilityAt===x.at?'Visibility changed':x.stockAt===x.at?'Stock updated':'Product saved'),href:href('/admin/products/'+encodeURIComponent(x.id))})),
    ...d.orders.map(x=>({at:x.at,title:'Order received · '+x.title,href:href(x.href)})),
    ...(props.staffNotes??[]).map(x=>({at:x.createdAt,title:'Staff note by '+x.author,href:'#notes'})),
    {at:a.updatedAt,title:'Seller record saved',href:'#details'},
  ].sort((x,y)=>y.at-x.at);
  function pages(kind:'products'|'orders'){
    const page=kind==='products'?d.productPage:d.orderPage, last=Math.max(1,Math.ceil(d.totals[kind]/recordPageSize));
    const go=(value:number)=>base+'&productsPage='+(kind==='products'?value:d.productPage)+'&ordersPage='+(kind==='orders'?value:d.orderPage)+'#'+kind;
    if(last===1&&page===1)return null;
    return <nav className="flex flex-wrap items-center gap-4" aria-label={words(kind)+' pages'}>
      {page>1&&<Link className={link} href={go(Math.min(last,page-1))}>Previous</Link>}
      <span>{page<=last?'Page '+page+' of '+last:'No more results'}</span>
      {page<last&&<Link className={link} href={go(page+1)}>Next</Link>}
    </nav>;
  }
  function items(rows:RecordListItem[]) {
    return <ul className="divide-y">{rows.map(row=><li key={row.id}>
      <Link href={href(row.href)} className="flex flex-wrap items-center justify-between gap-2 py-3 hover:underline">
        <div className="min-w-0 flex-1 basis-52"><strong>{row.title}</strong><p className={muted}>{row.detail}</p><p className={muted}>{taskTime(row.at)}</p></div>
        <span className="flex items-center gap-1 font-semibold">{words(row.status)} <ArrowRight aria-hidden className="size-4"/></span>
      </Link>
    </li>)}</ul>;
  }
  const metrics=[
    ['New orders',readiness?readiness.newOrders?'Allowed':'On hold':'Check unavailable','#attention'],
    ['Seller payments',readiness?readiness.payouts?'Ready for review':'On hold':'Check unavailable','#payments'],
    ['Products',d.totals.products,'#products'],['Orders',d.totals.orders,'#orders'],
  ] as const;
  return <div className="min-w-0 space-y-5 text-sm text-[#14213D] [overflow-wrap:anywhere]">
    <div className="flex flex-wrap justify-between gap-x-4">
      <Link className={link} href={backHref}>← Back to sellers</Link>
      <span className={'inline-flex items-center gap-2 '+muted}><Clock3 aria-hidden className="size-4"/>Checked {taskTime(props.checkedAt)} · Nepal time</span>
    </div>
    <header className="flex flex-wrap items-center justify-between gap-4">
      <div className="flex min-w-0 flex-1 basis-64 items-start gap-3">
        <span className="hidden rounded-xl bg-[#ece3d3] p-3 sm:block"><Store aria-hidden/></span>
        <div className="min-w-0"><p className="font-semibold text-[#8a4912]">Seller overview</p>
          <AdminPageTitle><h1 className="font-heading text-3xl sm:text-4xl">{readiness?.displayName||a.tradingName||a.legalName}</h1></AdminPageTitle>
          <p className={'mt-1 '+muted}>{a.applicationReference} · {maker?'Managed maker':'Registered seller'} · {words(a.applicationStage||a.status)}</p>
        </div>
      </div>
      <Link className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#14213D] px-4 font-semibold text-white" href={review}>Open seller record <ArrowRight aria-hidden className="size-4"/></Link>
    </header>
    <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">{metrics.map(([name,value,url])=><div key={name} className="rounded-xl border bg-card">
      <dt className={'px-4 pt-3 '+muted}>{name}</dt><dd><a className="flex min-h-11 items-center justify-between gap-2 px-4 pb-2 text-lg font-bold hover:underline" href={url}>
        {value}<ArrowRight aria-hidden className="size-4 shrink-0"/></a></dd>
    </div>)}</dl>
    <nav aria-label="Seller overview sections" className="flex flex-wrap gap-x-5 border-b">
      {Object.entries({attention:'What needs attention',details:'Shop details',documents:'Documents',products:'Products',orders:'Orders',payments:'Payments',notes:'Notes',activity:'Activity'}).map(([id,label])=>
        <a className={link} key={id} href={'#'+id}>{label}</a>)}
    </nav>
    <Panel id="attention" title="What needs attention" action={<Link className={link} href={review+'#seller-readiness'}>Open seller checks</Link>}>
      {!readiness&&<output>We couldn’t check this shop. Open the seller record and try again.</output>}
      {props.restriction&&<p className="rounded-xl bg-[#fff2dc] p-3"><strong>New orders on hold</strong> · {words(props.restriction.reasonCode)}
        {props.restriction.suspendedUntil?' until '+taskTime(props.restriction.suspendedUntil):''}</p>}
      {props.dueAt&&<p className="font-semibold">Review {props.dueAt<=props.checkedAt?'overdue since':'due'} {taskTime(props.dueAt)}</p>}
      {issues.length>0?<ul className="divide-y">{issues.map(x=><li key={x.group+x.id} className="flex flex-wrap items-center justify-between gap-x-4 py-3">
        <div className="min-w-0 flex-1 basis-60"><p className="text-xs font-semibold text-[#8a4912]">{x.group} · {state[x.status]}{x.turn==='seller'?' · Seller’s turn':x.turn==='staff'?' · Staff’s turn':''}</p>
          <h3 className="mt-1 font-bold">{x.label}</h3><p className={muted}>{x.detail}</p>
          {x.note&&<p>{x.note}</p>}{x.expiry&&<p>Expiry · {taskTime(x.expiry)}</p>}</div>
        {x.staffAction&&<Link className={link} href={href(x.staffAction.href)}>{x.staffAction.label}</Link>}
      </li>)}</ul>:readiness&&<p className="flex items-center gap-2 text-[#176046]"><Check aria-hidden className="size-4"/>No missing items on the shop checklist.</p>}
      {!!s.missing.length&&<details open={a.status!=='approved'}><summary className="min-h-11 cursor-pointer py-3 font-semibold">Missing on the registration form</summary>
        <ul className="ml-5 list-disc space-y-1">{s.missing.map(x=><li key={x}>{x}</li>)}</ul></details>}
      <details><summary className="min-h-11 cursor-pointer py-3 font-semibold">All checks and next steps</summary>
        {checklist.onboarding.steps.map(x=><p key={x.id} className="py-2"><strong>{x.title} · {x.status}</strong><br/>{x.detail}</p>)}
        {readiness?.checks.map(x=><p key={x.id} className="border-t py-2"><strong>{x.label} · {words(x.status)}</strong><br/>{x.detail}</p>)}
      </details>
      <h3 className="font-semibold">Open tasks</h3>
      {props.workUnavailable&&<p>Some review tasks could not load. Check the seller record.</p>}
      {props.work.length?items(props.work):!props.workUnavailable&&<p className={muted}>No tasks waiting.</p>}
      {props.workLimited&&<Link className={link} href={review}>See more work</Link>}
    </Panel>
    <Panel id="details" title="Shop and contact details" action={<Link className={link} href={review+'#seller-registration'}>Open registration</Link>}>
      <dl className={grid}>
        <Field name="Account owner">{d.owner.name}</Field><Field name="Account email">{d.owner.email}</Field><Field name="Account status">{words(d.owner.status)}</Field>
        <Field name="Contact person">{a.representativeName||a.legalName}</Field><Field name="Shop phone">{a.supportPhone}</Field><Field name="Shop email">{a.supportEmail}</Field>
        <Field name="Pickup address">{address('pickup')||s.pickupAddress}</Field><Field name="Return address">{address('returns')||s.returnAddress}</Field>
        <Field name="Registered address">{[a.locality,a.ward?'Ward '+a.ward:null,a.municipality,a.district,a.province].filter(Boolean).join(', ')}</Field>
        <Field name="Public shop name">{profile?.publicName||a.publicName||a.tradingName}</Field><Field name="Public city">{profile?.publicCity||a.publicCity}</Field>
        <Field name="Crafts">{profile?.specialties||a.productCategories}</Field>
      </dl>
      <dl><Field name="Public shop description">{profile?.about}</Field>
        {a.businessDescription && a.businessDescription!==profile?.about && <Field name="Description on file">{a.businessDescription}</Field>}</dl>
      <Link className={link} href={review+'#seller-corrections'}>Edit details for the seller</Link>
      <details><summary className="min-h-11 cursor-pointer py-3 font-semibold">Registration, agreement and other answers</summary>
        <dl className={grid}>
          <Field name="Registered on">{taskTime(a.createdAt)}</Field><Field name="Legal name">{a.legalName}</Field><Field name="Trading name">{a.tradingName}</Field>
          <Field name="Registration email">{s.email}</Field>
          <Field name={s.registrationTypeLabel?'Registration type':'Applicant'}>{s.registrationTypeLabel ?? (a.applicantType&&words(a.applicantType))}</Field>
          {!maker&&<><Field name="Registration office">{a.registrationAuthority}</Field><Field name="Registration number">{a.registrationNumber}</Field></>}
          <Field name="Tax type">{a.taxMode}</Field><Field name="Tax number">{a.taxRegistrationNumber}</Field>
          <Field name="Agreement">{managed?.agreementVersion||a.sellerAgreementVersion||s.agreementVersion}</Field>
          <Field name="Accepted on">{agreement&&taskTime(agreement)}</Field>
          {s.pickupPin&&<Field name="Submitted pickup pin">{s.pickupPin}</Field>}{s.returnPin&&<Field name="Submitted return pin">{s.returnPin}</Field>}
          {s.extra.map((x,i)=><Field key={i} name={x.label}>{x.value}</Field>)}
          {Object.entries(profile?.socialLinks??{}).map(([key,v])=><Field key={key} name={words(key)}>{v}</Field>)}
        </dl>
        {a.reviewNote&&<p className="mt-3">Last review · {a.reviewNote}</p>}
        <Link href={review+(maker?'#seller-identity':'#seller-registration')} className={link}>Check identity and agreement</Link>
      </details>
    </Panel>
    <Panel id="documents" title="Documents" action={<Link href={review+'#seller-evidence'} className={link}>Review documents</Link>}>
      {!props.documents.length?<p>No documents received.</p>:<ul className="divide-y">{props.documents.map(doc=><li key={doc.id} className="flex flex-wrap justify-between gap-2 py-3">
        <div><strong>{sellerDocumentLabel(doc.kind)}</strong> · {words(doc.status)}<p className={muted}>Uploaded {taskTime(doc.uploadedAt)}
          {doc.validUntil?' · Expiry '+taskTime(doc.validUntil):''}</p></div>
        <a className={link} href={'/api/admin/seller-documents/'+encodeURIComponent(doc.id)} target="_blank" rel="noreferrer">Open {sellerDocumentLabel(doc.kind)}</a>
      </li>)}</ul>}
    </Panel>
    <Panel id="products" title={'Products ('+d.totals.products+')'} action={<Link className={link} href={href(recordHref+'?tab=products')}>Open product records</Link>}>
      {!d.totals.products?<p>No products recorded yet.</p>:<ul className="divide-y">{d.products.map(p=><li key={p.id}>
        <Link href={href('/admin/products/'+encodeURIComponent(p.id))} className="flex flex-wrap items-center justify-between gap-3 py-4">
          <div className="min-w-0 flex-1 basis-52"><strong className="hover:underline">{p.name}</strong>
            <p className={muted}>{p.sku && p.sku+' · '}Seller price {formatPaisaExact(p.price)}</p><p className={muted}>Updated {taskTime(p.at)}</p></div>
          <div className="flex flex-wrap items-center gap-3"><ListingStatus row={p}/><span>{p.qty} available{p.pending?' · '+p.pending+' to check':''}</span><ArrowRight className="size-4" aria-hidden/></div>
        </Link>
      </li>)}</ul>}{pages('products')}
    </Panel>
    <Panel id="orders" title={'Orders ('+d.totals.orders+')'} action={<Link className={link} href={href(recordHref+'?tab=orders')}>Open order records</Link>}>
      {d.totals.orders?items(d.orders):<p>No orders yet.</p>}{pages('orders')}
      <SellerStanding standing={props.standing}/>
    </Panel>
    <Panel id="payments" title="Seller payments" action={<Link className={link} href={review+'#seller-bank'}>Check bank details</Link>}>
      <p>{bank?.label||'Bank account'} · {bank?words(bank.status):'No details available'}</p>
      {maker?<><p>{a.commercialModel?words(a.commercialModel):'Payment plan not selected'}</p>
        <Link className={link} href={review+'#seller-managed-program'}>Open maker payments and agreement</Link></>:
        <MoneyPanel money={props.money} registered payoutsHref={href('/admin/payouts?sellerId='+encodeURIComponent(a.id))} recoveryHref={href('/admin/payments/recoveries')}/>}
    </Panel>
    <Panel id="notes" title="Staff notes" action={<Link href={review+'#seller-notes'} className={link}>Manage notes</Link>}>
      {props.staffNotes===null?<p>Staff notes could not load.</p>:!props.staffNotes.length?<p>No staff notes yet.</p>:
        props.staffNotes.map(n=><div key={n.id}><strong>{n.pinned?'Pinned · ':''}{n.author}</strong> · {taskTime(n.createdAt)}<p className="whitespace-pre-line">{n.body}</p></div>)}
    </Panel>
    <Panel id="activity" title="Recent activity" action={<Link href={href(recordHref+'?tab=history')} className={link}>Open history</Link>}>
      <ul className="divide-y">{recent.slice(0,12).map((x,i)=><li key={i}><Link className="flex min-h-12 flex-wrap items-center justify-between gap-2 py-2 hover:underline" href={x.href}>
        <span className="font-semibold">{x.title}</span><span className={muted}>{taskTime(x.at)}</span>
      </Link></li>)}</ul>
    </Panel>
  </div>;
}
