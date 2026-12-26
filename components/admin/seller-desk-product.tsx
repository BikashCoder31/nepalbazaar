'use client';
import { askBeforeChange } from '@/components/ui/ask-before-change';
import { useState } from 'react';
import Link from 'next/link';
import { SubmissionSummary } from './product-submission-summary';
import { PublishingChecks, PublicationHistory } from './product-publishing-checks';
import type { getProductPublicationReview, PublicationDecisionInput } from '@/lib/products/publication';
import { ProductPublicationFacts } from '@/components/products/product-publication-facts';
import { UnverifiedDiscountNotice } from './discount-omission-option';
import { ProductReviewConfirmation } from './product-review-confirmation';
import { toggleSellerDeskFix } from './seller-desk-fix-note';
import { unrelatedPhotoCorrection } from '@/lib/products/guided-product-steps';

type Review = Awaited<ReturnType<typeof getProductPublicationReview>>;
const primary = 'admin-decision min-h-11';
const secondary = 'admin-button min-h-11';

export function SellerDeskProduct({ view, caseId, disabled, reason, setReason, reviewedAll, setReviewedAll,
  evidence, setEvidence, unverifiedPriceCount, reviewReady, canPublish, publishReady, decide }: {
  view:Review; caseId:string; disabled:boolean; reason:string; setReason:(value:string)=>void;
  reviewedAll:boolean; setReviewedAll:(value:boolean)=>void;
  evidence:Record<string,string>; setEvidence:(value:Record<string,string>)=>void; unverifiedPriceCount:number;
  reviewReady:boolean; canPublish:boolean; publishReady:boolean; decide:(action:PublicationDecisionInput['action'])=>Promise<void>;
}) {
  const [marked,setMarked]=useState<string[]>([]);
  const candidate=view.candidate.snapshot;
  const readyNote=reason.trim().length>=10 && reason.length<=1000;
  const checks=[
    {title:'Product details and choices',sentence:'Please check the product details and offers so they describe the same item.'},
    {title:'Cover photo',sentence:'Please add a cover photo that shows the actual product.'},
    ...candidate.mediaIds.filter(id=>view.uploads.some(file=>file.id===id&&file.mimeType.startsWith('image/')))
      .map((_,index)=>({title:`Photo ${index+1} shows a different product`,sentence:unrelatedPhotoCorrection(index+1)})),
  ];
  function fixButton(sentence:string) {
    const active=marked.includes(sentence);
    return <button type="button" aria-pressed={active} className={'min-h-11 shrink-0 rounded-lg border px-3 text-sm font-semibold '+(active?'border-[#A8232E] bg-[#F8E1DE] text-[#861923]':'border-[#D3C5AD]')} onClick={()=>{
      const next=toggleSellerDeskFix(marked,reason,sentence);setMarked(next.marked);setReason(next.note);setReviewedAll(false);
    }}>{active?'Will ask to fix':'Ask to fix'}</button>;
  }
  const fullReview='/admin/products/publications/'+encodeURIComponent(caseId);
  return <section aria-label="Product review" className="min-w-0 space-y-3 rounded-xl border border-[#E4DACA] bg-white p-3 md:p-5">
    <SubmissionSummary view={view} caseId={caseId} compact actions={unverifiedPriceCount > 0
      ? <UnverifiedDiscountNotice count={unverifiedPriceCount} canOmit={view.canManageAvailability} />
      : undefined}/>
    <PublishingChecks view={view} canApproveAndPublish={canPublish}/>
    <fieldset disabled={disabled} className="flex min-w-0 flex-wrap items-center gap-2">
      <legend className="sr-only">Approve product</legend>
      <ProductReviewConfirmation checked={reviewedAll} onChange={setReviewedAll} />
      {canPublish
        ? <button type="button" data-desk-action="approve" className={(marked.length?secondary:primary)+' disabled:opacity-50'} disabled={!reviewReady||!publishReady} onClick={()=>void decide('approve_and_publish')}>{marked.length?'Approve anyway':'Approve & publish'}</button>
        : <p className="text-sm">Publication requires an independent reviewer with publishing access.</p>}
      <button type="button" className={secondary+' disabled:opacity-50'} disabled={!reviewReady} onClick={()=>void decide('approve_only')}>Approve for later</button>
    </fieldset>
    <details className="min-w-0 rounded-lg border border-[#E4DACA] px-3">
      <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold">Review all product details</summary>
      <div className="pb-3">
        <ProductPublicationFacts title="Submitted product details" snapshot={candidate} uploads={view.uploads}
          caseId={caseId} priceReferences={view.priceReferences} variantPricing={view.presentation.variantPricing} showSubmittedStock stock={view.operationalStock} />
      </div>
    </details>
    <Link className="inline-flex min-h-11 items-center text-sm font-semibold underline" href={fullReview}>Open full moderation review</Link>
    <fieldset disabled={disabled} className="min-w-0 space-y-3">
      <details className="border-b border-[#E4DACA]">
        <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold">Ask the seller to fix a detail</summary>
        {checks.map(check=><div key={check.sentence} className="flex flex-wrap items-center justify-between gap-2 border-t py-2">
          <p className="text-sm">{check.title}</p>{fixButton(check.sentence)}
        </div>)}
      </details>
      {(view.category.contract?.eligibilityRequirements??[]).map(requirement=>{
        const label=requirement.replaceAll('_',' ');
        return <div key={requirement} className="grid min-w-0 gap-2 border-t py-2">
          <label className="grid gap-1 text-sm">Evidence for {label}<input className="min-h-11 rounded-lg border px-3" maxLength={2000} value={evidence[requirement]??''} onChange={event=>setEvidence({...evidence,[requirement]:event.target.value})}/></label>
          <div>{fixButton('Please provide evidence for '+label+'.')}</div>
        </div>;
      })}
      {candidate.offers.offers.some(offer=>offer.included&&offer.compareAt)&&<Link href={fullReview+'#original-price-evidence'} className="inline-flex min-h-11 items-center text-sm font-semibold underline">Review previous price evidence</Link>}
      <label className="grid gap-2 text-sm font-semibold">Note to the seller<textarea className="min-h-20 rounded-lg border p-3 font-normal" value={reason} onChange={event=>setReason(event.target.value)} minLength={10} maxLength={1000} placeholder="Optional for approval. Use at least 10 characters if you add a note."/></label>
      <div className="flex flex-wrap items-center gap-2">
        {!marked.length&&<button type="button" data-desk-action="change" className={secondary} disabled={!readyNote} onClick={()=>void decide('request_changes')}>Ask for changes</button>}
        {marked.length>0&&<button type="button" data-desk-action="change" className={primary} disabled={!readyNote} onClick={()=>void decide('request_changes')}>Send back with {marked.length} {marked.length===1?'fix':'fixes'}</button>}
        <button type="button" className="min-h-11 px-2 text-sm font-semibold text-[#A8232E]" disabled={!readyNote} onClick={async ()=>{if((await askBeforeChange('Reject this product? The seller will receive your reason.')))void decide('reject');}}>Reject…</button>
      </div>
    </fieldset>
    <PublicationHistory view={view}/>
  </section>;
}
