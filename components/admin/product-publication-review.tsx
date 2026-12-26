'use client';
import { askBeforeChange } from '@/components/ui/ask-before-change';
import {SellerDeskProduct} from './seller-desk-product';
import {ProductReviewConfirmation} from './product-review-confirmation';
import {UnverifiedDiscountNotice} from './discount-omission-option';
import {ProductScopeBoundary,useDenyProductScope} from '@/components/products/product-scope-boundary';
import {ProductAccessNotice,ProductOutcomeCheck} from '@/components/products/product-access-notice';
import {ProductOrderablePriceHistory} from './product-orderable-price-history';
import {ProductLegacyStockMapping} from './product-legacy-stock-mapping';
import {ProductAvailabilityPanel} from '@/components/products/product-availability-panel';
import {useCallback,useEffect,useState} from 'react';
import {Eye} from 'lucide-react';
import {CatalogProductPhoto} from '@/app/admin/products/intakes/catalog-product-photo';
import {formatPaisaExact} from '@/lib/marketplace/money-display';
import type {getProductPublicationReview,PublicationDecisionInput} from '@/lib/products/publication';
import {publicPublicationSnapshot} from '@/lib/products/publication-view';
import {verifiedPrice} from '@/lib/products/review-choices';
import {SubmissionSummary} from './product-submission-summary';
import {DiscountReview} from './product-discount-review';
import {PublicationHistory, PublishingChecks} from './product-publishing-checks';
import {ProductIntakeQuestionSummary} from '@/components/seller/product-intake-questions';

import {productPreviewPath} from '@/lib/products/preview-path';
import {ProductPublicationFacts} from '@/components/products/product-publication-facts';
import {usePublicationCommand} from '@/components/products/use-publication-command';
import {useProductScope} from '@/components/products/use-product-scope';
type Review=Awaited<ReturnType<typeof getProductPublicationReview>>;
type ApprovalSummary={title:string;sellerName:string;photoId?:string;approvedAt:number;pricePaisa:number;hasPreviousVersion:boolean};
const publicationDate=new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kathmandu'});
const button='inline-flex min-h-11 max-w-full items-center justify-center rounded-lg border px-4 py-2 text-sm font-semibold hover:bg-muted disabled:opacity-50';
const primaryButton=button+' border-[#A8232E] bg-[#A8232E] text-white hover:bg-[#8e1d28]';
const field='min-h-11 min-w-0 w-full rounded-lg border bg-background p-3';
export function ProductPublicationReview(props:Parameters<typeof ProductPublicationReviewBody>[0]){return <ProductScopeBoundary workspace="staff" key={JSON.stringify([props.initial?.actorId??props.actorId??'current',props.caseId])} actorId={props.initial?.actorId??props.actorId??null}><ProductPublicationReviewBody {...props}/></ProductScopeBoundary>;}
function ProductPublicationReviewBody({caseId,initial=null,blocked=false,onRecorded,actorId,approval,desk=false}:{desk?:boolean;approval?:ApprovalSummary;caseId:string;initial?:Review|null;blocked?:boolean;onRecorded?:()=>Promise<void>;actorId?:string}){
 const denyProduct=useDenyProductScope();
 const [view,setView]=useState(initial),[loadError,setLoadError]=useState(''),[unavailable,setUnavailable]=useState(false),[reviewedAll,setReviewedAll]=useState(false),[evidence,setEvidence]=useState<Record<string,string>>({}),[reason,setReason]=useState('');
 const [readerDenied,setReaderDenied]=useState(false),{capture:readCapture}=useProductScope(JSON.stringify([initial?.actorId??actorId??'loading',caseId]));
 const expectedActor=view?.actorId??actorId;
 const load=useCallback(async()=>{const current=readCapture();if(!current())return null;const response=await fetch('/api/admin/product-publications?caseId='+encodeURIComponent(caseId),{cache:'no-store',headers:expectedActor?{'X-Hastabazaar-Actor':expectedActor}:undefined});if(current()&&[401,403].includes(response.status))denyProduct?.();const data=await response.json() as Review&{error?:string};return current()?{response,data,current}:null;},[readCapture,caseId,expectedActor,denyProduct]);
 const accept=useCallback((result:Awaited<ReturnType<typeof load>>)=>{if(!result?.current())return;const{response,data}=result;if(!response.ok){if([401,403,404].includes(response.status))setView(null);if([401,403].includes(response.status)){denyProduct?.();setReaderDenied(true);}setUnavailable(response.status===404);throw new Error(data.error??'Publication review is unavailable.');}if(expectedActor&&data.actorId!==expectedActor){setView(null);denyProduct?.();setReaderDenied(true);throw new Error('The signed-in Product account changed. Open this record again.');}if(view&&view.candidate.versionId!==data.candidate.versionId){setReviewedAll(false);setReason('');setEvidence({});}setView(data);setUnavailable(false);setReaderDenied(false);setLoadError('');},[expectedActor,view,denyProduct]);
 const read=useCallback(()=>load().then(accept),[load,accept]);
 const command=usePublicationCommand('/api/admin/product-publications','hb:publication:'+(view?.actorId??'loading')+':'+caseId,async current=>{await read();if(!current())return;if(desk)window.dispatchEvent(new Event('seller-desk-decided'));await onRecorded?.();},{kind:'publication_review',sourceId:caseId,actorId:view?.actorId??actorId??'loading'});
 useEffect(()=>{if(initial||view||loadError||readerDenied)return;let active=true;void load().then(result=>{if(active)accept(result);}).catch(error=>{if(active)setLoadError(error instanceof Error?error.message:'Publication review unavailable.');});return()=>{active=false;};},[initial,view,loadError,readerDenied,load,accept]);
 if(readerDenied||command.accessDenied)return <ProductAccessNotice command={command} onRead={read}/>;
 if(!view)return <section className="space-y-3 rounded-xl border p-4"><h2 className="font-heading text-xl">Publication review</h2><p className="text-sm">{unavailable?'You can help the seller now. Approval starts when they send a complete listing.':loadError||command.status||'Loading the submitted product…'}</p><button type="button" className={button} onClick={()=>void read().catch(error=>setLoadError(String(error)))}>Refresh submitted product</button></section>;
 const actionable=view.pendingVersionId===view.candidate.versionId&&['submitted','in_review','ready_for_decision'].includes(view.caseState);
 const claims=view.candidate.snapshot.offers.offers.filter(row=>row.included&&row.compareAt!=='');

 const unverifiedOfferIds=claims.filter(row=>verifiedPrice(row,view.priceReferences)===null).map(row=>row.id);
 const unverifiedPriceCount=unverifiedOfferIds.length;
 const omitDiscounts=view.canManageAvailability&&unverifiedPriceCount>0;
 const recordedPricesReady=unverifiedOfferIds.every(id=>view.approvedOmittedDiscountOfferIds.includes(id));
 const requirements=view.category.contract?.eligibilityRequirements??[];
 const approvalNote=reason.trim();
 const reviewReady=reviewedAll&&requirements.every(key=>(evidence[key]?.trim().length??0)>=4)&&(!unverifiedPriceCount||omitDiscounts)&&!view.categoryChanged&&!view.presentation.occasionsUnavailable;
 const publishReady=view.inventoryMapped&&view.presentation.sellerCanPublish&&view.presentation.variantPricing!==null;
 const disabled=blocked||command.blocked||!actionable;
 async function decide(action:PublicationDecisionInput['action']){
  const approving=action==='approve_only'||action==='approve_and_publish';
  if(!view||disabled||(approving&&!reviewReady)||((action==='approve_and_publish'||action==='publish_approved')&&!publishReady))return;
  const decisionNote=approving&&approvalNote.length<10
    ? ['Reviewed all product details and confirmed the cover and offers match the submitted listing.',approvalNote].filter(Boolean).join(' ')
    : reason;
  await command.run({action,requestId:crypto.randomUUID(),expectedRevision:String(view.revision),caseId,versionId:view.candidate.versionId,expectedCaseRevision:String(view.caseRevision),reason:decisionNote,checks:approving?{sameItem:reviewedAll,accurateCover:reviewedAll,eligibilityEvidence:requirements.map(requirement=>({requirement,reference:evidence[requirement]??''}))}:null,...(approving&&omitDiscounts?{omitDiscountOfferIds:unverifiedOfferIds}:{})},action==='approve_and_publish'||action==='publish_approved'?'The exact publication decision is recorded. Review the current availability below.':action==='approve_only'?'The exact version is approved and awaits a separate publishing action.':action==='reject'?'The candidate rejection and next step are recorded.':'The requested corrections are recorded for the owner.');}
 // This existing capability is issued only after the server proves Super Admin and product.review.
 const canApproveAndPublish = view.canReview && view.canPublish && view.canManageAvailability;
 async function observePrice(offerId:string,reason:string){if(!view||!view.currentVersionId)return;await command.run({action:'observe_price',requestId:crypto.randomUUID(),expectedRevision:String(view.offerRevision),caseId,versionId:view.candidate.versionId,expectedCaseRevision:String(view.caseRevision),publicVersionId:view.currentVersionId,offerId,reason},'The current buyer price was saved for review.');}
 const preview=view.canReview&&view.currentVersionId!==view.candidate.versionId?<a href={productPreviewPath(caseId,'publication')} className={button}>Open preview</a>:null;
 if(desk) return <>
  <SellerDeskProduct key={view.candidate.versionId} view={view} caseId={caseId} disabled={disabled||!view.canReview} reason={reason} setReason={setReason} reviewedAll={reviewedAll} setReviewedAll={setReviewedAll} evidence={evidence} setEvidence={setEvidence} unverifiedPriceCount={unverifiedPriceCount} reviewReady={reviewReady} canPublish={canApproveAndPublish} publishReady={publishReady} decide={decide}/>
  {command.status&&<output className="block whitespace-pre-wrap text-sm">{command.status}</output>}
  {command.pending&&<button type="button" className={button} disabled={command.busy} onClick={()=>void command.retry()}>Retry same publication decision</button>}
  <ProductOutcomeCheck command={command}/>
 </>;
 if(approval){
  const published=view.currentVersionId===view.candidate.versionId;
  const held=view.availability.ownerWithdrawn||view.availability.staffWithdrawn||view.availability.ownerPaused;
  const approved=view.canPublish&&Boolean(view.approvedDecisionId)&&actionable;
  const submitted=view.candidate.snapshot;
  const approvedSnapshot={...submitted,offers:{...submitted.offers,offers:submitted.offers.offers.map(offer=>
    view.approvedOmittedDiscountOfferIds.includes(offer.id)?{...offer,compareAt:''}:offer)}};
  return <section aria-label="Approved product publication" className="min-w-0 space-y-3.5 rounded-[14px] border border-[#E4DACA] bg-white p-[22px] text-[#14213D]">
   <header className="flex min-w-0 items-center gap-3.5">
    <CatalogProductPhoto caseId={caseId} photoId={approval.photoId} large/>
    <div className="min-w-0 [overflow-wrap:anywhere]">
     <p className="text-sm text-[#46536F]">{approval.sellerName}</p>
     <h2 className="font-heading text-[24px] font-medium leading-[1.12]">{approval.title}</h2>
    </div>
   </header>
   <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 text-sm">
    <dt className="text-[#46536F]">Approved</dt><dd>{publicationDate.format(approval.approvedAt)}</dd>
    <dt className="text-[#46536F]">Seller base price</dt><dd>{formatPaisaExact(approval.pricePaisa)}</dd>
    <dt className="text-[#46536F]">Change</dt><dd>{approval.hasPreviousVersion?'New product version':'New product'}</dd>
   </dl>
   <div className="flex items-start gap-3 rounded-xl bg-[#E3E9F4] px-4 py-3.5 text-sm leading-relaxed text-[#1E3566]">
    <Eye aria-hidden="true" className="mt-0.5 size-4 shrink-0"/>
    <p>{published?held?'This version was published. Existing listing restrictions still apply.':'This exact version is published.':approved?'Publish this approved version. Existing stock and listing restrictions still apply.':'A current approval is needed to publish this version.'}</p>
   </div>
   <PublishingChecks view={view} canApproveAndPublish={canApproveAndPublish}/>
   {!recordedPricesReady&&<p className="text-sm text-[#A8232E]">The recorded original-price evidence needs review.</p>}
   {view.approvedOmittedDiscountOfferIds.length>0&&<p className="text-sm">The approval leaves out {view.approvedOmittedDiscountOfferIds.length} unverified {view.approvedOmittedDiscountOfferIds.length===1?'discount':'discounts'}.</p>}
   {approved&&<div className="space-y-3.5">
    <label className="grid gap-2 text-sm font-semibold">Review note<textarea rows={2} className={field+' border-[#D3C5AD] bg-white font-normal'} value={reason} minLength={10} maxLength={1000} required disabled={disabled} onChange={event=>setReason(event.target.value)} placeholder="Explain the publication decision."/></label>
    <button type="button" className={primaryButton} disabled={disabled||reason.trim().length<10||!recordedPricesReady||view.categoryChanged||!publishReady||view.presentation.occasionsUnavailable} onClick={()=>void decide('publish_approved')}>Publish now</button>
   </div>}
   <details className="rounded-xl border border-[#E4DACA] px-3.5">
    <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold">Preview approved details</summary>
    <div className="min-w-0 space-y-3 pb-3.5"><SubmissionSummary view={view} caseId={caseId} compact approved/><ProductPublicationFacts title="Approved product details" snapshot={approvedSnapshot} uploads={view.uploads} caseId={caseId} priceReferences={view.priceReferences} variantPricing={view.presentation.variantPricing}/></div>
   </details>
   <div className="flex flex-wrap gap-2">{preview}<a className={button} href={'/admin/products/publications/'+encodeURIComponent(caseId)}>Open publication record</a></div>
   <div className="flex flex-wrap gap-2">
    {command.pending&&<button type="button" className={button} disabled={command.busy||blocked} onClick={()=>void command.retry()}>Retry same publication decision</button>}
    {loadError&&<p role="alert" className="text-sm">{loadError}</p>}
    {command.status&&<output className="block whitespace-pre-wrap text-sm">{command.status}</output>}
    <ProductOutcomeCheck command={command}/>
   </div>
  </section>;
 }
 const published=view.currentVersionId===view.candidate.versionId;
 const priceHistory=view.canReview&&<ProductOrderablePriceHistory view={view} disabled={blocked||command.blocked} onCapture={observePrice}/>;
 const withdrawn=view.availability.ownerWithdrawn||view.availability.staffWithdrawn;
 return <section aria-label="Product review" className="min-w-0 space-y-4">
  <SubmissionSummary key={view.candidate.versionId} view={view} caseId={caseId}
   photoReview={!disabled&&view.canReview?{note:reason,onChange:note=>{setReason(note);setReviewedAll(false);}}:undefined} actions={
    view.canReview && actionable && unverifiedPriceCount>0
      ? <UnverifiedDiscountNotice count={unverifiedPriceCount} canOmit={view.canManageAvailability}/> : undefined
  }/>
  {published && <p className="text-sm">{withdrawn?'This version was published. The listing is still withdrawn.':view.availability.ownerPaused?'This version was published. New orders are paused.':'This exact version is published.'}</p>}
  {view.caseState==='resolved'&&!published&&<p className="text-sm">This review is closed. You can still check the original submission and decisions.</p>}
  {!published&&actionable&&view.approvedDecisionId&&<p className="text-sm">{view.currentVersionId?'This update is approved. The previous version is still on the shop page.':'Approved. Publish this version when it is ready.'}</p>}
  {!actionable && view.approvedOmittedDiscountOfferIds.length>0 && <p className="text-sm">The approval left out {view.approvedOmittedDiscountOfferIds.length} unverified {view.approvedOmittedDiscountOfferIds.length===1?'discount':'discounts'}.</p>}
  <div className="flex flex-wrap items-start gap-3">
    {preview}
    <details className="min-w-[min(100%,16rem)] flex-1 rounded-xl border bg-white px-4">
      <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold">
        <h3 className="inline">{view.canReview?'Submitted product details':'Approved facts for publication'}</h3> · Photos, materials and options
      </summary>
      <div className="space-y-3 pb-4">
        <ProductPublicationFacts title="All product details" snapshot={view.candidate.snapshot} uploads={view.uploads} caseId={caseId} priceReferences={view.priceReferences} variantPricing={view.presentation.variantPricing} showSubmittedStock={view.canReview} stock={view.canReview?view.operationalStock:undefined}/>
        {view.canReview && <ProductIntakeQuestionSummary context={view.candidate.snapshot.formContext}/>}
      </div>
    </details>
  </div>
  {actionable && <PublishingChecks view={view} canApproveAndPublish={canApproveAndPublish}/>}
  {actionable && <fieldset disabled={disabled} className="min-w-0 space-y-4 rounded-[17px] border bg-white p-4 sm:p-5">
    {view.canReview && <legend className="px-1 font-semibold">Approve product</legend>}
 {view.canReview&&requirements.length>0&&<section aria-label="Category evidence" className="space-y-3 rounded-xl border bg-card p-4">
 <h3 className="font-bold">Category evidence</h3><div className="divide-y border-y">{requirements.map(requirement=><label key={requirement} className="grid gap-2 py-2 text-sm">Evidence for {requirement.replaceAll('_', ' ')}<textarea className={field} maxLength={2000} value={evidence[requirement]??''} onChange={event=>setEvidence(old=>({...old,[requirement]:event.target.value}))}/></label>)}</div>
 </section>}
 <label className="grid gap-2 text-sm font-semibold">Review note<textarea rows={3} className={field+' font-normal'} value={reason} maxLength={1000} onChange={event=>setReason(event.target.value)} placeholder="Optional for approval. Add a note to record evidence or request a change."/></label>

    {view.canReview && claims.length>0 && <DiscountReview key={view.candidate.versionId} view={view} caseId={caseId} reason={reason} priceHistory={priceHistory} save={async payload=>{
      await command.run(payload,'Discount check saved. Selling prices are unchanged.');
    }}/>}
    {view.canReview && <>
      <ProductReviewConfirmation checked={reviewedAll} onChange={setReviewedAll}/>
      <div className="flex flex-wrap items-center gap-2">
        {canApproveAndPublish && <button type="button" className={primaryButton} disabled={!reviewReady||!publishReady} onClick={()=>void decide('approve_and_publish')}>Approve &amp; publish</button>}
        <button type="button" className={canApproveAndPublish?button:primaryButton} disabled={!reviewReady} onClick={()=>void decide('approve_only')}>Approve for later</button>
        <button type="button" className={button} disabled={reason.trim().length<10} onClick={()=>void decide('request_changes')}>Ask for changes</button>
        <button type="button" className={button+' border-transparent text-[#A8232E]'} disabled={reason.trim().length<10} onClick={async ()=>{if((await askBeforeChange('Reject this product? The seller will receive your reason.')))void decide('reject');}}>Reject…</button>
      </div>
    </>}
  </fieldset>}
  {!actionable && view.canReview && claims.length>0 && <DiscountReview key={view.candidate.versionId} view={view} caseId={caseId} reason={reason} priceHistory={priceHistory}/>}

  <PublicationHistory view={view}/>
 {!published&&actionable&&view.canPublish&&view.approvedDecisionId&&<button type="button" className={primaryButton} disabled={disabled||reason.trim().length<10||!recordedPricesReady||view.categoryChanged||!publishReady||view.presentation.occasionsUnavailable} onClick={()=>void decide('publish_approved')}>Publish the recorded approved version</button>}
 {view.current&&<details className="rounded-xl border p-4"><summary className="min-h-11 cursor-pointer font-semibold">Compare current published facts</summary><ProductPublicationFacts title="Current published facts" snapshot={publicPublicationSnapshot(view.current)} uploads={view.currentUploads} publicMedia/></details>}
 {view.currentVersionId&&!view.canManageAvailability&&<p className="text-sm">
  {view.availability.ownerPaused&&'The seller paused new orders. '}
  {view.availability.ownerWithdrawn&&'The seller hid the product. '}
  {view.availability.staffWithdrawn&&'Hastabazaar hid the product. '}
  {!view.availability.ownerPaused&&!view.availability.ownerWithdrawn&&!view.availability.staffWithdrawn&&'The seller and staff have no holds on this product.'}
 </p>}
 {view.currentVersionId&&view.canManageAvailability&&<div id="current-order-checks" className="scroll-mt-36"><ProductAvailabilityPanel productId={view.productId} scope="admin" actorId={view.actorId} onRecorded={async()=>{await read();if(!command.isCurrent())return;await onRecorded?.();}}/></div>}
 {view.canReview&&!view.canManageAvailability&&<details className="rounded border p-4"><summary className="cursor-pointer font-medium">Current operational stock</summary><dl className="mt-3 space-y-3 text-sm">{view.operationalStock.map(row=><div key={row.offerId}><dt className="break-words font-medium">{row.platformSku} · {row.unitsPerOffer} {row.baseUnit} per offer</dt><dd>Available: {row.available} · Reserved: {row.reserved}{row.paused?' · Paused':''}{row.needsReconfirmation?' · Count confirmation required':''}{row.current?'':' · Retained allocation'}</dd></div>)}</dl></details>}
 {view.canReview&&Object.keys(view.candidate.snapshot.privateReview).length>0&&<details className="rounded border p-4"><summary>Private product-review references</summary><dl className="mt-3 space-y-3 text-sm">{Object.entries(view.candidate.snapshot.privateReview).map(([key,value])=><div key={key}><dt className="font-medium">{key==='originEvidenceReference'?'Origin evidence':key==='licenceReference'?'Licence reference':'Review note'}</dt><dd className="whitespace-pre-wrap break-words">{value}</dd></div>)}</dl></details>}
 {claims.length===0 && priceHistory}
 <ProductLegacyStockMapping view={view} caseId={caseId} disabled={disabled} onRecorded={async()=>{await read();if(!command.isCurrent())return;await onRecorded?.();}}/>
 <div className="flex flex-wrap gap-3"><button type="button" className={button} disabled={command.busy} onClick={()=>void read().catch(error=>setLoadError(String(error)))}>Compare current recorded version</button>{command.pending&&<button type="button" className={button} disabled={command.busy||blocked} onClick={()=>void command.retry()}>Retry same publication decision</button>}{view.canReview&&<a className={button} href={'/admin/products/intakes/'+encodeURIComponent(caseId)}>Seller help and history</a>}</div>{loadError&&<p role="alert" className="text-sm">{loadError}</p>}{command.status&&<output className="block whitespace-pre-wrap text-sm">{command.status}</output>}<ProductOutcomeCheck command={command}/></section>;
}
