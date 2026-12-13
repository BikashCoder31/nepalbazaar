import { SellerOrderNextStep } from '../products/product-order-checks';
import Link from 'next/link';
import type {SellerReadiness} from '@/lib/sellers/readiness';
const simpleLabels={dashboard:'Open Seller Studio',submitProducts:'Send products for review',publicListings:'Show products to customers',newOrders:'Take orders',payouts:'Request a payout'} as const;
const labels={dashboard:'Seller Studio access',submitProducts:'Product submission',publicListings:'Public listings',newOrders:'Live order acceptance',payouts:'Payout review eligibility'} as const;
export function SellerReadinessSummary({readiness,audience='owner',compact=false}:{readiness:SellerReadiness|null;audience?:'owner'|'staff';compact?:boolean}){
 if(!readiness)return <section className="rounded-xl border p-5" aria-live="polite" aria-atomic="true"><h2 className="font-heading text-xl">Readiness unavailable</h2><p>The current checks could not be loaded. Saved records remain available in their own sections. Refresh to retry; no approval or zero pending count is assumed.</p></section>;
 const pending=readiness.checks.filter(check=>check.status!=='ready');
 const items=<ul className="space-y-3">{pending.map(check=><ReadinessItem key={check.id} check={check} audience={audience}/>)}</ul>;
 return <section aria-label="Independent seller readiness" className="space-y-4 rounded-xl border p-5"><div><h2 className="font-heading text-2xl">Seller readiness</h2><p className="mt-1 text-sm">Application: {readiness.stage.replaceAll('_',' ')} · Checked {new Intl.DateTimeFormat('en-NP',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kathmandu'}).format(readiness.observedAt)} Nepal time</p></div>
  {audience==='owner' && !readiness.newOrders && <div className="rounded-lg bg-[#FFF6E4] p-3 text-sm">
   <p className="font-semibold">Your shop can’t take new orders yet.</p>
   <SellerOrderNextStep checks={readiness.blockers.filter(item=>item.capability==='newOrders')}/>
  </div>}
  <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{Object.entries(audience==='owner'?simpleLabels:labels).map(([key,label])=><div key={key} className="rounded-lg bg-muted/50 p-3"><dt className="text-sm">{label}</dt><dd className="font-semibold">{readiness[key as keyof typeof labels]?'Available':audience==='owner'?'Not yet':'Not currently available'}</dd></div>)}</dl>
  {readiness.simulationRecorded?<p className="text-sm">A test order was recorded. Shops still need approval before taking customer orders.</p>:null}
  {!compact?<>
   {pending.length>0&&(audience==='owner'?<details>
    <summary className="min-h-11 cursor-pointer py-2 font-semibold">See all remaining checks</summary>
    {items}
   </details>:<><h3 className="font-semibold">Next actions</h3>{items}</>)}
   <details><summary className="cursor-pointer font-medium">Completed checks</summary><ul className="mt-3 space-y-3">{readiness.checks.filter(check=>check.status==='ready').map(check=><ReadinessItem key={check.id} check={check} audience={audience}/>)}</ul></details></>:null}
  <p className="text-sm text-muted-foreground">After shop approval, check that your products are published and have stock. Payouts have their own checks.</p>
 </section>;
}
function ReadinessItem({check,audience}:{check:SellerReadiness['checks'][number];audience:'owner'|'staff'}){
 return <li className="rounded-lg border p-3"><h4 className="font-semibold">{check.label} · {check.status.replaceAll('_',' ')}</h4><p className="text-sm">{check.detail}</p><p className="text-sm">Next: {check.nextActor}</p>{check.reviewedAt!==null?<p className="text-sm">Review recorded {new Intl.DateTimeFormat('en-NP',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kathmandu'}).format(check.reviewedAt)} Nepal time{audience==='staff'&&check.reviewedBy?` · Reviewer ${check.reviewedBy}`:''}</p>:null}<Link className="section-link" href={audience==='staff'?check.staffHref:check.ownerHref}>Open {check.label.toLowerCase()} →</Link></li>;
}
