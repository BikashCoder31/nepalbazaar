import { SellerOrderControls } from './[id]/seller-order-controls';
import { getCurrentSellerRestriction,restrictionIsActive,sellerOpenBalances } from '@/lib/db/repositories/seller-governance';
import { bankReviewSummary, bankReviewOptions } from '@/lib/sellers/bank-details';
import { readApplicationDocumentProblems, readSellerPayoutFixes } from '@/lib/sellers/payout-fixes';
import { BankCheck } from './bank-check';
import { AddSeller } from '@/components/admin/add-seller';
import { BankReveal } from '@/components/admin/bank-reveal';
import { AdminPageTitle } from '@/components/admin/page-help';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, ChevronRight, Mail, Phone, Search, Store } from 'lucide-react';
import { StaffReviewAccessBoundary } from '@/components/admin/staff-review-access-boundary';
import { WorkStatus } from '@/components/ui/work-progress';
import { getSellerApplicationForReview, getSellerRegistryCounts, listSellerRegistry } from '@/lib/db/repositories/seller-applications';
import { ManagedMakerAuthorityError } from '@/lib/db/repositories/managed-maker-details';
import { readSellerRequestedChanges } from '@/lib/admin/seller-requested-changes';
import { normalizeQueueFilters, sellerQueueStatuses } from '@/lib/admin/queue-filters';
import { getSellerReadiness } from '@/lib/sellers/readiness';
import { SellerRequestedChanges } from './[id]/seller-requested-changes';

type Query = { seller?:string; bank?:string; q?:string; page?:string };
const panel = 'min-w-0 divide-y rounded-2xl border bg-card';
const button = 'inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-[#b7b1a9] bg-white px-4 font-semibold';
const title = 'px-4 py-3 text-xl font-semibold';

function Line({label, value, href, action='Review'}: {label:string; value:string; href?:string; action?:string}) {
  return <div className="seller-detail-line mx-4">
    <span>{label}</span><strong>{value || 'Not added yet'}</strong>
    {href && <Link className="section-link inline-flex min-h-12 items-center justify-end underline" href={href}>{action}</Link>}
  </div>;
}

async function readRestriction(db:D1Database,id:string){
  const value=await getCurrentSellerRestriction(db,id);
  return {value,active:restrictionIsActive(value,Date.now())};
}

export async function SellerDetails({db, actorId, allowOwnShop, canClose, query}:{db:D1Database; canClose?:boolean; allowOwnShop?:boolean; actorId:string; query:Query}) {
  const filters=normalizeQueueFilters({q:query.q},sellerQueueStatuses);
  const size=12;
  const counts=await getSellerRegistryCounts(db,filters);
  const last=Math.max(1,Math.ceil(counts.total/size));
  const page=Math.min(last,Math.max(1,Number.parseInt(query.page??'1',10)||1));
  const shops=await listSellerRegistry(db,page,size,filters);
  const id=query.seller;
  if (id !== undefined && (typeof id !== 'string' || !id || id.length>191)) notFound();
  function href(current:number, selected?:string) {
    const params=new URLSearchParams({workspace:'details'});
    if(filters.q) params.set('q',filters.q);
    if(current>1) params.set('page',String(current));
    if(selected) params.set('seller',selected);
    return '/admin/sellers?'+params;
  }
  const application=id ? await getSellerApplicationForReview(db,id,actorId).catch(error=>{
    if(error instanceof ManagedMakerAuthorityError) notFound();
    throw error;
  }) : null;
  if(id && (!application || (!allowOwnShop && application.userId===actorId))) notFound();
  // A bookmarked shop can be outside the current search page.
  const listed=shops.find(shop=>shop.id===id);
  const [details, readiness, selected, restriction, balances]=application ? await Promise.all([
    readSellerRequestedChanges(db,application.id,actorId),
    getSellerReadiness(db,application.id).catch(()=>null),
    listed ?? listSellerRegistry(db,1,1,{},application.id).then(rows=>rows[0]),
    canClose ? readRestriction(db,application.id):null,
    canClose ? sellerOpenBalances(db,application.id):null,
  ]) : [null,null,null,null,null];
  const path='/admin/sellers/'+encodeURIComponent(id??'');
  const name=application?.publicName || application?.tradingName || application?.legalName;
  const phone=application?.supportPhone.replace(/[ ()-]/g,'');
  const edit=(field:keyof NonNullable<typeof details>['values'])=>id && details &&
    <SellerRequestedChanges key={id+field} sellerId={id} actorId={actorId} details={{...details,history:[]}} field={field}/>;
  // Only load the staff review when requested. No account numbers enter the page props.
  const reviewing=application && query.bank==='review';
  const registered=reviewing && application.participationRoute!=='managed_maker';
  const [summary,fixes,problems]=reviewing ? await Promise.all([
    bankReviewSummary(db,application.id,actorId),
    registered && application.status==='approved' ? readSellerPayoutFixes(db,application.id) : [],
    registered && application.status==='under_review' ? readApplicationDocumentProblems(db,application.id) : [],
  ]) : [null,[],[]] as const;
  const bank=summary?.status??readiness?.bankStatus;
  const latest=new Map<string,string>();
  for(const doc of [...(application?.documents??[])].sort((a,b)=>a.uploadedAt-b.uploadedAt || a.id.localeCompare(b.id))) latest.set(doc.kind,doc.status);
  const pending=[...latest.values()].filter(status=>status==='pending').length;
  return <div className="work-screen space-y-5 text-[#14213d]">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div><AdminPageTitle><h1 className="section-title">Seller details</h1></AdminPageTitle>
        <p className="mt-2 text-muted-foreground">Choose a shop to check its details and make changes.</p></div>
      <Link href="/admin/sellers?workspace=directory" className="section-link inline-flex min-h-12 items-center">All shops</Link>
    </header>
    <div className="seller-details-view grid min-w-0 items-start gap-6" data-selected={Boolean(id)}>
      <aside className="min-w-0 space-y-4" aria-label="Choose a shop">
        <search><form data-form-id="staff.seller-registry-filter" action="/admin/sellers" className="flex gap-2">
          <input type="hidden" name="workspace" value="details"/>
          <input key={filters.q} className="min-w-0 flex-1 rounded-xl border bg-white px-3" type="search" name="q"
            defaultValue={filters.q} aria-label="Shop, person, phone or email" placeholder="Shop, person, phone or email"/>
          <button type="submit" className={button} aria-label="Search shops"><Search className="size-5" /></button>
        </form></search>
        <ul className={panel}>{shops.map(shop=><li key={shop.id}>
          <Link href={href(page,shop.id)} prefetch={false} aria-current={id===shop.id?'page':undefined}
            className="flex min-h-16 items-center gap-3 p-3 first:rounded-t-2xl last:rounded-b-2xl hover:bg-secondary aria-current:bg-[#e9edf6]">
            <Store aria-hidden="true" className="size-5 shrink-0"/>
            <span className="min-w-0 flex-1 wrap-anywhere"><strong>{shop.publicName||shop.tradingName||shop.legalName}</strong>
              <span className="block text-sm text-muted-foreground">{!shop.documentCount?'No papers on file':!shop.productCount?'No products yet':shop.ownerName+' · '+shop.district}</span>
            </span><ChevronRight aria-hidden="true" className="size-4 shrink-0"/>
          </Link>
        </li>)}
          {!shops.length && <li className="p-4">No shops found. Try another name or phone number.</li>}
        </ul>
        {last>1 && <nav aria-label="Shop pages" className="flex flex-wrap items-center gap-3">
          {page>1 && <Link className={button} href={href(page-1)}>Previous</Link>}
          {page} of {last}
          {page<last && <Link className={button} href={href(page+1)}>Next</Link>}
        </nav>}
        <AddSeller />
        <Link className={button+' w-full'} href="/admin/sellers">Seller applications</Link>
      </aside>
      {application && details && id ? <StaffReviewAccessBoundary key={id} actorId={actorId} sourceId={id}>
        <article className="min-w-0 space-y-5">
          <Link href={href(page)} className="section-link inline-flex min-h-12 items-center gap-2"><ArrowLeft size={18}/>Back to shops</Link>
          <div className="flex flex-wrap items-center gap-3">
            <div className="min-w-0 flex-1 basis-64 space-y-2"><h2 className="wrap-anywhere text-3xl font-semibold">{name}</h2>
              <WorkStatus state={readiness?.newOrders?'done':'waiting'}>{readiness?.newOrders?'Open for orders':readiness?'Not taking orders':'Check shop status'}</WorkStatus>
            </div>
            {phone && /^\+?\d{7,16}$/.test(phone) && <a className={button} href={'tel:'+phone}><Phone size={18}/>Call</a>}
            {/^[^\s?@]+@[^\s?@]+$/.test(application.supportEmail) && <a className={button} href={'mailto:'+application.supportEmail}><Mail size={18}/>Message</a>}
          </div>
          <SellerRequestedChanges key={id} sellerId={id} actorId={actorId} details={details}/>
          <section className={panel}><h2 className={title}>Shop page</h2>
            {edit('publicName')}
            {edit('description')}
            {edit('publicCity')}
          </section>
          <section className={panel}><h2 className={title}>Owner</h2>
            <Line label="Full name" value={application.representativeName} href={path+'#seller-registration'}/>
            {selected && <Line label="Sign-in email" value={selected.ownerEmail} href={path+'#seller-account'} action="Account"/>}
            {edit('phone')}{edit('email')}
          </section>
          <section id="seller-bank" className={panel+" scroll-mt-28"}><h2 className={title}>Money</h2>
            <Line label="Bank account" value={bank==='missing'?'Not added yet':bank==='verified'?'Checked':bank?'Needs a check':'Check status'} action={reviewing?'Close review':'Review'}
              href={href(page,id)+(reviewing?'':'&bank=review')+'#seller-bank'}/>
            {(summary ? summary.current||summary.proposed : bank && bank!=='missing') &&
              <BankReveal key={id+(summary?.revision??'')} actorId={actorId} sellerId={id} revision={summary?.revision}/>}
            {summary && <>
              <BankCheck actorId={actorId} sellerId={id} revision={summary.revision}
                hasAccount={!!summary.current} options={bankReviewOptions(summary,fixes,problems)}/>
              <Link className="section-link inline-flex min-h-12 items-center px-4 underline" href={path+'#seller-bank'}>Open bank record</Link>
            </>}
          </section>
          <section className={panel}><h2 className={title}>Papers</h2>
            <Line label="ID and business papers" value={pending?pending+' waiting for review':latest.size?latest.size+' on file':'Not added yet'} href={path+'#seller-evidence'}/>
          </section>
          <section className={panel}><h2 className={title}>Sending parcels</h2>{edit('pickupAddress')}{edit('returnAddress')}</section>
          <nav aria-label="Shop records" className={panel}>
            {([['Orders','?tab=orders',selected?.orderCount],['Products','?tab=products',selected?.productCount],['Notes for staff','#seller-notes'],['History','?tab=history']] as const).map(([label,tail,count])=>
              <Link key={label} className="flex min-h-14 items-center justify-between gap-3 p-4 font-semibold hover:underline" href={path+tail}>
                {label}{count!==undefined?' · '+count:''}<ChevronRight size={18}/>
              </Link>)}
          </nav>
          <div className="flex flex-wrap gap-3"><Link href={path} className={button}>Open seller record</Link>
            {canClose && <Link href={path+'#seller-order-controls'} className="section-link inline-flex min-h-12 items-center underline">Review order limits</Link>}
            {canClose && balances && <SellerOrderControls sellerId={id} sellerName={name||'this shop'} restriction={restriction?.value??null}
              restricted={!!restriction?.active} closeShop={restriction?.value?.mode!=='disabled'} balances={balances}/>}
          </div>
        </article>
      </StaffReviewAccessBoundary> : <p className="seller-choose rounded-2xl border bg-card p-6">Choose a shop from the list to see its details.</p>}
    </div>
  </div>;
}
