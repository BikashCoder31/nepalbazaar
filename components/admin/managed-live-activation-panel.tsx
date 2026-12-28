'use client';
import {formText} from '@/lib/http/bounded-body';
import {useEffect,useLayoutEffect,useRef,useState,type SubmitEvent,type ReactNode} from 'react';
import type {ManagedLiveActivationReview} from '@/lib/managed-commerce/live-activation';
import {companyConfirmationPrefix} from '@/lib/managed-commerce/company-evidence-names';
import {notifySessionReference,useSessionReference} from '@/hooks/use-session-reference';
import {useCaseCommand} from './use-case-command';
import {RecoveryAttempt} from '@/components/commerce/recovery-action';
import {clearSessionAttempt,getOrCreateSessionAttempt,hasSessionAttempt,sessionAttemptKey} from '@/lib/forms/client-attempt';

const formId='system.managed-live-activation',uploadFormId='system.managed-live-evidence';
const inputClass='mt-1 block min-h-11 w-full min-w-0 max-w-full rounded-lg border p-2';
type Review=ManagedLiveActivationReview;
function Field({name,label,type='text',optional=false,minLength,maxLength=1500}:{name:string;label:string;minLength?:number;maxLength?:number;type?:'text'|'number'|'datetime-local';optional?:boolean}){return <label>{label}{optional?' (optional)':''}<input className={inputClass} name={name} type={type} required={!optional} min={type==='number'?1:undefined} step={type==='number'?1:undefined} minLength={minLength} maxLength={maxLength}/></label>;}
function ReviewNote({name,label,minLength=10,company=false}:{name:string;label:string;minLength?:number;company?:boolean}){
 return <label>{label}<textarea className={inputClass} name={name} required rows={company?4:undefined} minLength={minLength} maxLength={1500}
  onInput={company?event=>event.currentTarget.setCustomValidity(/[\p{Cc}<>]/u.test(event.currentTarget.value)?'Use a single paragraph with no line breaks or angle brackets.':''):undefined}/></label>;
}
function Decision({actorId,sellerId,action,identity=action,label,revision,input,read,disabled=false,recoveryOnly=false,expanded,onSaved,children}:{actorId:string;sellerId:string;action:string;identity?:string;label:string;revision:string|null;input:Record<string,unknown>;read?:(form:FormData)=>Record<string,unknown>;disabled?:boolean;recoveryOnly?:boolean;expanded?:boolean;onSaved:()=>void;children?:ReactNode}){
 const command=useCaseCommand(formId,actorId,identity,sellerId,`/api/admin/managed-makers/${encodeURIComponent(sellerId)}/live`,{created:true,onSuccess:onSaved});
 // A saved decision may change which form is needed before the browser receives its reply.
 if(recoveryOnly)return command.saved||command.message?<div className="text-sm">{command.saved?<strong>{label}</strong>:null}<RecoveryAttempt command={command}/></div>:null;
 async function submit(event:SubmitEvent<HTMLFormElement>){event.preventDefault();try{const data=new FormData(event.currentTarget);await command.submit({sourceFormId:formId,action,expectedRevision:revision,input:{...input,...read?.(data),reason:formText(data,'reason')}});}catch(error){command.setMessage(error instanceof Error?error.message:'Review the exact decision fields.');}}
 return <details data-decision={action} open={expanded} className="scroll-mt-28 rounded-lg border p-4"><summary className="cursor-pointer font-semibold">{label}</summary><RecoveryAttempt command={command}/><form aria-label={label} data-form-id={formId} onSubmit={submit}><fieldset disabled={disabled||command.busy||command.saved} className="mt-4 grid min-w-0 grid-cols-1 gap-4">{children}<ReviewNote name="reason" label="Reason for this decision" company={action.endsWith('_company')} minLength={action==='apply_company'?20:10}/><button className="min-h-11 rounded bg-primary px-4 py-2 text-primary-foreground">{label}</button></fieldset></form></details>;
}
function EvidenceUpload({actorId,sellerId,digest,onSaved,company=false,hasUpload=false}:{actorId:string;sellerId:string;digest:string;onSaved:()=>void;company?:boolean;hasUpload?:boolean}){
 const key=sessionAttemptKey(uploadFormId,`${actorId}:${sellerId}:${digest}`),ref=useRef<HTMLFormElement>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const storedAttempt=useSessionReference(key),pending=storedAttempt!==null,hydrated=storedAttempt!==undefined;
 const active=useRef(true);useLayoutEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
 async function send(recover:boolean){setBusy(true);try{
  const selected=ref.current?new FormData(ref.current).get('file'):null;
  if(!recover&&(!(selected instanceof File)||!selected.size))throw new Error('Choose the original external PDF, JPEG or PNG document.');
  if(recover&&!hasSessionAttempt(key))throw new Error('No saved upload reference exists in this browser session.');
  const body=new FormData();body.set('requestId',getOrCreateSessionAttempt(key));body.set('materialScopeDigest',digest);if(!recover)body.set('file',selected as File);notifySessionReference(key);
  const response=await fetch(`/api/admin/managed-makers/${encodeURIComponent(sellerId)}/live-evidence`,{method:'POST',body}),result=await response.json() as {id?:string;error?:string};
  if(!active.current)return;if(!response.ok||!result.id)throw new Error(result.error??'Check the original upload before retrying.');
  clearSessionAttempt(key);notifySessionReference(key);ref.current?.reset();setMessage('The original private file is retained and available for review.');onSaved();
 }catch(error){if(active.current)setMessage(error instanceof Error?error.message:'The upload could not be confirmed.');}finally{if(active.current)setBusy(false);}}
 const form=<>
  <p className="my-2 text-sm">{company?'Use the original legal and tax review for all eligible makers. Keep personal details and shop documents out of this file.':'Use the document that covers this seller, the company issuing invoices and who earns from each sale. Review the document after uploading it.'}</p>
  <form ref={ref} data-form-id={uploadFormId} aria-label={company?'Upload company review':'Upload external clearance evidence'} onSubmit={event=>{event.preventDefault();void send(false);}}>
   <fieldset disabled={busy||!hydrated} className="grid min-w-0 grid-cols-1 gap-3">
    <label>{company?'Company review':'Private document'} (PDF, JPG or PNG)<input name="file" type="file" accept="application/pdf,image/jpeg,image/png" className={inputClass} required/></label>
    <button className="min-h-11 rounded border px-4 py-2">{pending?'Retry original file upload':company?'Upload company review':'Upload private file'}</button>
   </fieldset>
  </form>
 </>;
 return <div id={company?'maker-company-evidence':'maker-clearance-evidence'} tabIndex={-1} className="scroll-mt-28 rounded-lg border p-4">
  {company&&hasUpload&&!pending?<details><summary className="cursor-pointer">Upload a different company review</summary>{form}</details>
   :<><h4 className="font-semibold">{company?'Upload the company review once':'Upload the business clearance document'}</h4>{form}</>}
  {pending?<button type="button" disabled={busy||!hydrated} onClick={()=>void send(true)} className="mt-3 min-h-11 rounded border px-4 py-2">Check saved upload</button>:null}
  {message?<output aria-live="polite" className="mt-3 block">{message}</output>:null}
 </div>;
}
const date=(data:FormData,key:string,optional=false)=>{const value=formText(data,key);return optional&&!value?null:Date.parse(value+'+05:45');};
const attestations=[['externalAuthenticityConfirmed','I independently checked the authenticity and scope of the external source.'],['supplierRegistrationTaxAssessmentConfirmed','The source explicitly assesses this supplier’s registration and tax position.'],['invoiceIssuerConfirmed','The source clears the actual company commercial invoice issuer and model shown here.'],['payoutBeneficiaryConfirmed','The source clears the verified payout legal identity shown here.']] as const;

function evidenceHref(sellerId:string,fileId:string){
 return `/api/admin/managed-makers/${encodeURIComponent(sellerId)}/live-evidence?file=${encodeURIComponent(fileId)}`;
}
function ConfirmationLink({sellerId,evidenceIds}:{sellerId:string;evidenceIds:string}){
 const ids:unknown=JSON.parse(evidenceIds);
 const confirmation=Array.isArray(ids)&&ids.find(id=>typeof id==='string'&&id.startsWith(companyConfirmationPrefix));
 return confirmation?<a className="mb-2 inline-block text-sm underline" href={evidenceHref(sellerId,confirmation)} target="_blank" rel="noopener noreferrer">Open Super Admin confirmation</a>:null;
}
function nepalTime(value:number){
 return new Date(value).toLocaleString('en-GB',{timeZone:'Asia/Kathmandu',dateStyle:'medium',timeStyle:'short'});
}
function Confirm({name,children}:{name:string;children:ReactNode}){
 return <label className="flex items-start gap-3"><input type="checkbox" name={name} required className="mt-1 h-4 w-4 shrink-0"/><span>{children}</span></label>;
}

function CompanyReview({actorId,sellerId,review,onSaved}:ActivationProps & {review:Review;onSaved:()=>void}){
 const company=review.companyReview;
 const [choice,setChoice]=useState<'confirm'|'upload'>();
 const pendingUpload=useSessionReference(sessionAttemptKey(uploadFormId,`${actorId}:${sellerId}:${company?.scopeDigest}`));
 const pendingApproval=useSessionReference(sessionAttemptKey(formId,`${actorId}:approve_company:${sellerId}`));
 if(!company)return null;
 const {scopeDigest,approval,uploads,unavailable,sellerBlockers,linkedShops}=company;
 const canSetUp=Boolean(scopeDigest&&!approval&&!unavailable);
 // A pending or completed upload always resumes on the upload path. Only the
 // admin can choose to confirm an original held outside the site.
 const source=choice??(pendingUpload||uploads.length?'upload':undefined);
 const withoutUpload=source==='confirm';
 const maker=review.scope.seller.legalName;
 const decision={actorId,sellerId,revision:null,onSaved};
 const documentKey=approval?.id??scopeDigest;
 return <div id="maker-company-review" tabIndex={-1} className="min-w-0 scroll-mt-28 space-y-3 rounded-lg border bg-background p-4 text-sm wrap-anywhere">
  <h4 className="text-base font-semibold">Company approval for individual makers</h4>
  {unavailable?<p>{unavailable}</p>:null}
  {canSetUp||approval?<p>Hastabazaar keeps <strong>12%</strong> and the maker earns <strong>88%</strong> of the agreed product price after maker discounts. The split excludes delivery and separately listed tax.</p>:null}
  {canSetUp&&scopeDigest?<div className="space-y-3">
   <p>One review can cover makers who meet the same terms. Check each shop before turning on orders.</p>
   <fieldset disabled={Boolean(pendingApproval)} className="min-w-0 space-y-2">
    <legend className="font-semibold">How will you record the completed external review?</legend>
    <p>Uploading a copy is optional. Only continue if you have checked the original.</p>
    <div className="grid min-w-0 gap-2 sm:grid-cols-2">
     <label className="flex min-h-12 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 has-checked:border-primary has-checked:bg-muted">
      <input type="radio" name="companyReviewSource" value="confirm" checked={withoutUpload} onChange={()=>setChoice('confirm')} className="h-4 w-4 shrink-0"/>
      Confirm without uploading
     </label>
     <label className="flex min-h-12 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 has-checked:border-primary has-checked:bg-muted">
      <input type="radio" name="companyReviewSource" value="upload" checked={source==='upload'} onChange={()=>setChoice('upload')} className="h-4 w-4 shrink-0"/>
      Use an uploaded copy
     </label>
    </div>
   </fieldset>
   {source==='upload'?<EvidenceUpload key={scopeDigest} actorId={actorId} sellerId={sellerId} digest={scopeDigest} onSaved={()=>{setChoice('upload');onSaved();}} company hasUpload={uploads.length>0}/>:null}
  </div>:null}
  <Decision {...decision} key={`approve:${scopeDigest}`} action="approve_company" label="Save company approval"
   recoveryOnly={!canSetUp||(!withoutUpload&&!uploads.length)} input={{scopeDigest}} expanded={withoutUpload||Boolean(pendingApproval)}
   read={data=>({
    ...(withoutUpload?{originalOnFileConfirmed:data.has('originalOnFileConfirmed')}:{evidenceId:formText(data,'evidenceId')}),
    issuer:formText(data,'issuer'),externalReference:formText(data,'externalReference'),
    issuedAt:date(data,'issuedAt'),effectiveFrom:date(data,'effectiveFrom'),validUntil:date(data,'validUntil',true),
    eligibility:formText(data,'eligibility'),externalAuthenticityConfirmed:data.has('externalAuthenticityConfirmed'),
    individualModelConfirmed:data.has('individualModelConfirmed'),invoiceIssuerConfirmed:data.has('invoiceIssuerConfirmed'),
   })}>
   {withoutUpload?<div className="space-y-2">
    <Confirm name="originalOnFileConfirmed">I checked the completed external review. Hastabazaar keeps the original on file.</Confirm>
    <p>We’ll save your Super Admin confirmation and the time you made it. No copy of the review will be uploaded.</p>
   </div>:<fieldset className="min-w-0 space-y-2"><legend className="font-semibold">Choose the company review you checked</legend>
    {uploads.map(file=><div key={file.id} className="flex flex-wrap items-center gap-3">
     <label className="flex min-w-0 items-center gap-2"><input type="radio" name="evidenceId" value={file.id} required className="h-4 w-4 shrink-0"/>{file.originalName}</label>
     <a href={evidenceHref(sellerId,file.id)} target="_blank" rel="noopener noreferrer" className="underline">Open document</a>
    </div>)}
   </fieldset>}
   <div className="grid min-w-0 gap-4 sm:grid-cols-2">
    <Field name="issuer" label="Who issued the review?" minLength={4} maxLength={191}/>
    <Field name="externalReference" label="Company review reference" minLength={4} maxLength={191}/>
   </div>
   <p>Enter the dates on the document in Nepal time. Leave the expiry blank only if there is no end date.</p>
   <div className="grid min-w-0 gap-4 lg:grid-cols-3">
    <Field name="issuedAt" label="Review issued" type="datetime-local"/>
    <Field name="effectiveFrom" label="Valid from" type="datetime-local"/>
    <Field name="validUntil" label="Valid until" type="datetime-local" optional/>
   </div>
   <ReviewNote name="eligibility" label="Which makers qualify? Include the registration and tax rules in the review." minLength={20} company/>
   <div className="space-y-4" key={source}>
    <Confirm name="externalAuthenticityConfirmed">I verified that the review is genuine and covers eligible individuals without a registered business.</Confirm>
    <Confirm name="individualModelConfirmed">The review covers the 12% and 88% split. The maker owns the goods until purchase. The review explains when ownership and risk pass to Hastabazaar.</Confirm>
    <Confirm name="invoiceIssuerConfirmed">The review confirms that {review.scope.currentOffer.snapshot.company.legalName} can sell the goods and issue the customer invoice under these terms.</Confirm>
   </div>
   <p>Saving this approval makes it available for other eligible shops. Orders stay off until each shop passes its own checks.</p>
  </Decision>
  {approval?<div className="space-y-2" aria-live="polite">
   <p className="font-semibold">Company review · {approval.externalReference}</p>
   <p>{approval.issuer} · Issued {nepalTime(approval.issuedAt)} · Valid from {nepalTime(approval.effectiveFrom)}{approval.validUntil?` to ${nepalTime(approval.validUntil)}`:' · No expiry'} (Nepal time)</p>
   {approval.reviewSource==='super_admin_confirmation'
    ?<p><strong>Confirmed by Super Admin</strong>{approval.confirmedAt?` · ${nepalTime(approval.confirmedAt)} (Nepal time)`:''}. Hastabazaar keeps the original on file. No copy was uploaded.</p>
    :approval.evidenceId?<a className="inline-block underline" target="_blank" rel="noopener noreferrer" href={evidenceHref(approval.sourceSellerId,approval.evidenceId)}>Open company review</a>:null}
   <p><strong>Who qualifies</strong></p><p>{approval.eligibility}</p>
   {review.clearance?<p>This shop already has a business and tax check on file.</p>:sellerBlockers.length?<><p>Finish these checks before using the approval for {maker}.</p>
    <ul className="list-disc space-y-1 pl-5">{sellerBlockers.map(reason=><li key={reason}>{reason}</li>)}</ul>
    {company.earlierClearanceId?<a className="font-semibold underline" href={'#clearance-'+company.earlierClearanceId}>Review the earlier check</a>:null}
   </>:null}
  </div>:null}
  <Decision {...decision} key={`apply:${documentKey}:${review.scope.materialScopeDigest}`} action="apply_company" label="Use company approval for this shop"
   recoveryOnly={!approval||Boolean(unavailable||review.clearance||!scopeDigest||sellerBlockers.length)}
   input={{scopeDigest:review.scope.materialScopeDigest,approvalId:approval?.id}}
   read={data=>({supplierRegistrationTaxAssessmentConfirmed:data.has('supplierRegistrationTaxAssessmentConfirmed'),
    ownershipConfirmed:data.has('ownershipConfirmed'),payoutBeneficiaryConfirmed:data.has('payoutBeneficiaryConfirmed')})}>
   <Confirm name="supplierRegistrationTaxAssessmentConfirmed">I checked that {maker} meets the registration and tax rules in this review.</Confirm>
   <Confirm name="ownershipConfirmed">I checked the product price and the agreement. The maker owns the goods until purchase. The transfer of ownership and risk matches the review.</Confirm>
   <Confirm name="payoutBeneficiaryConfirmed">I checked that {review.scope.material.beneficiaryIdentity.holder} is entitled to the maker’s 88% share.</Confirm>
   <p>Record how this maker qualifies and where the ownership and risk terms are saved. You can turn on orders after all checks pass.</p>
  </Decision>
  <Decision {...decision} key={`withdraw:${documentKey}`} action="revoke_company" label="Withdraw company approval" recoveryOnly={!approval}
   input={{approvalId:approval?.id}} read={data=>({withdrawalConfirmed:data.has('withdrawalConfirmed')})}>
   <p><strong>Linked shops · {linkedShops}</strong></p>
   <p>Withdrawing this approval blocks new orders for every shop that relies on it. Existing orders and records stay in place. A new approval and shop checks will be needed.</p>
   <Confirm name="withdrawalConfirmed">I want to withdraw the company approval for all linked shops.</Confirm>
  </Decision>
 </div>;
}

function openDecision(action:'financial_scope'|'review_clearance'|'activate'|'approve_company'|'apply_company',label:string){return (
  <button type="button" className="font-semibold underline" onClick={event=>{
   const panel=event.currentTarget.closest('section')?.querySelector<HTMLDetailsElement>(`details[data-decision="${action}"]`);
   if(!panel)return;
   panel.open=true;
   panel.querySelector('summary')?.focus({preventScroll:true});
   panel.scrollIntoView({block:'start'});
  }}>{label}</button>
 );
}

function ReviewAction({blocker,review}:{blocker:Review['blockers'][number];review:Review}){
 switch(blocker.id){
  case 'program':return <a href={blocker.href} className="font-semibold underline">Open programme settings</a>;
  case 'actual_invoice_scope':return review.localInvoiceTest?<span>Refresh checks. If this continues, ask the site owner to check the saved test series.</span>:openDecision('financial_scope','Enter approved invoice details');
  case 'external_clearance':
   if(review.companyReview?.scopeDigest&&!review.companyReview.unavailable){
    const {approval,sellerBlockers,uploads}=review.companyReview;
    if(approval&&!sellerBlockers.length)return openDecision('apply_company','Check this shop');
    if(!approval&&uploads.length)return openDecision('approve_company','Review company document');
    return <a href="#maker-company-review" className="font-semibold underline">{approval?'View missing checks':'Set up company approval'}</a>;
   }
   if(!review.uploads.length)return <a href="#maker-clearance-evidence" className="font-semibold underline">Upload clearance document</a>;
   if(!(review.financial||review.localInvoicePlan)||!review.scope.orderStorageReady)return <span>Document on file. Finish the order setup and invoice checks before reviewing it.</span>;
   return openDecision('review_clearance','Review uploaded clearance');
  case 'identity':return <a href="#seller-evidence" className="font-semibold underline">Review seller documents</a>;
  case 'order_storage':
  case 'current_terms':return null;
  default:
   if(blocker.id.startsWith('document:'))return <a href="#seller-evidence" className="underline">Review seller documents</a>;
   return blocker.href.startsWith('/admin/')?<a href={blocker.href} className="underline">View seller checks</a>:null;
 }
}

function OrderSteps({review}:{review:Review}){
 // Show invoice setup before clearance. Its saved issuer is required for the document review.
 const steps=[...review.blockers.filter(step=>step.id!=='external_clearance'),
  ...review.blockers.filter(step=>step.id==='external_clearance')];
 const labels:Record<string,string>={
  owner:'Check the shop owner’s account.',application:'Finish reviewing the seller’s application.',
  identity:'Check the owner’s identity documents.',restriction:'Review the hold on this shop.',
  new_order_hold:'Review the hold on new orders.',order_storage:'The site owner needs to finish setting up orders.',
  current_terms:'The seller needs to open Documents & agreement and accept the current terms.',
  reviewed_product:'The seller needs at least one product that has passed review.',
  actual_invoice_scope:review.localInvoiceTest?'We couldn’t verify the existing invoice series.':'Check the company name and save the first invoice number.',
  external_clearance:review.companyReview?.scopeDigest&&!review.companyReview.unavailable
   ?review.companyReview.approval?'Check that this maker meets the approved terms.':'Confirm the external review once for eligible makers. Uploading a copy is optional.'
   :'Check the business, tax and invoice documents.',
 };
 return <div className="space-y-3 rounded-lg border bg-background p-4 text-sm">
  <output aria-live="polite" className="block text-base font-semibold">{review.enabled?'Orders are on for this shop.':review.readyForActivation?'Checks passed. You can now turn on orders.':'Orders are off. Finish these steps first.'}</output>
  {review.enabled?<p>Customers can order published products with available stock when the product and delivery checks pass.</p>:
   review.readyForActivation?openDecision('activate','Go to the final step'):
   <ol className="space-y-2">
    {steps.map((blocker,index)=><li key={blocker.id} className="wrap-anywhere">
     <strong>{index===0?'Next step':('Step '+(index+1))}</strong>
     <p>{labels[blocker.id]??blocker.detail} <ReviewAction blocker={blocker} review={review}/></p>
    </li>)}
    <li>Last step · Turn on orders after all checks pass.</li>
   </ol>}
  {steps.some(step=>labels[step.id])&&<details><summary className="cursor-pointer py-2 underline">Full check details</summary>
   <ul className="list-disc space-y-2 pl-5">{steps.filter(step=>labels[step.id]).map(step=><li key={step.id} className="wrap-anywhere">{step.detail}</li>)}</ul>
  </details>}
 </div>;
}

type ActivationProps={actorId:string;sellerId:string};
function ShopReview({review,children}:{review:Review;children:ReactNode}){
 if(!review.companyReview?.scopeDigest||review.companyReview.unavailable)return <>{children}</>;
 return <details className="rounded-lg border p-4">
  <summary className="cursor-pointer font-semibold">Separate review for this shop only</summary>
  <div className="mt-3 space-y-3">
   <p className="text-sm">Use this option if a separate document covers only this shop. For a shared review, use the company approval above.</p>
   {children}
  </div>
 </details>;
}
export function ManagedLiveActivationPanel(props:ActivationProps){return <ManagedLiveActivationScope key={JSON.stringify([props.actorId,props.sellerId])} {...props}/>;}
function ManagedLiveActivationScope({actorId,sellerId}:ActivationProps){
 const [review,setReview]=useState<Review|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(false),endpoint=`/api/admin/managed-makers/${encodeURIComponent(sellerId)}/live`;
 const invoice=review?.financial??review?.localInvoicePlan;
 const [readVersion,setReadVersion]=useState(0);
 const refresh=()=>{setLoading(true);setReadVersion(version=>version+1);};
 useEffect(()=>{let current=true;async function load(){try{const response=await fetch(endpoint,{cache:'no-store'}),value=await response.json() as {review?:Review;error?:string};if(!current)return;if(!response.ok||!value.review)throw new Error(value.error??'Current live readiness is unavailable.');setReview(value.review);setError('');}catch(problem){if(current){setReview(null);setError(problem instanceof Error?problem.message:'Current live readiness is unavailable.');}}finally{if(current)setLoading(false);}}void load();return()=>{current=false;};},[endpoint,readVersion]);
 return <section aria-labelledby="managed-live-heading" className="space-y-4 rounded-xl border bg-card p-5"><div className="flex flex-wrap items-center justify-between gap-3"><h3 id="managed-live-heading" className="text-lg font-semibold">Open the shop for orders</h3><button type="button" disabled={loading} onClick={refresh} className="min-h-11 rounded border px-4">Refresh checks</button></div><p>A shop can take orders and earn money before it adds a bank account. We only send payouts to a verified account.</p>{error?<p role="alert">{error}</p>:null}{!review&&!error?<output aria-live="polite">Loading current evidence…</output>:null}{review?<>
  <OrderSteps review={review}/>
  <dl className="grid gap-3 sm:grid-cols-2"><div><dt className="text-sm text-muted-foreground">Invoice issuer</dt><dd>{review.scope.currentOffer.snapshot.company.legalName}</dd></div><div><dt className="text-sm text-muted-foreground">Invoice model</dt><dd>Company commercial invoice · PAN · Not a tax invoice</dd></div><div><dt className="text-sm text-muted-foreground">{review.scope.beneficiary?'Verified beneficiary identity':'Maker who earns from orders'}</dt><dd>{review.scope.material.beneficiaryIdentity.holder}</dd></div><div><dt className="text-sm text-muted-foreground">Accepted platform share</dt><dd>{review.scope.acceptedTerms?`${review.scope.acceptedTerms.retentionBps/100}%`:'Current terms must be accepted by the owner'}</dd></div></dl>
  {review.localInvoiceTest?<div className="space-y-1 rounded-lg border bg-muted/40 p-4 text-sm wrap-anywhere">
   {review.localInvoicePlan?<><h4 className="font-semibold">Test invoice numbers are automatic</h4>
    <p>When you save the first business document review, we’ll set up this company’s test numbers. The first invoice will be <strong>{review.localInvoicePlan.seriesPrefix}-01</strong>.</p>
    <p>All shops share a single count. This only applies on this computer.</p></>
   :review.financial?<><h4 className="font-semibold">Automatic invoice numbering is on</h4>
    <p>Each new invoice gets the next number in <strong>{review.financial.seriesPrefix}</strong>. The count continues across all shops and years.</p></>
   :<p>We couldn’t confirm the saved company series. We’ve kept the existing numbers. Refresh checks before continuing.</p>}
  </div>:<>
  {review.financial?<p>Automatic invoice numbering is on · {review.financial.seriesPrefix} · {review.financial.seriesVersion}</p>:null}<Decision actorId={actorId} sellerId={sellerId} action="financial_scope" disabled={Boolean(review.financial)} label="Save invoice details" revision={null} input={{companyScopeDigest:review.scope.companyScopeDigest,issuerModel:'company_commercial_invoice_v1',taxMode:'PAN'}} read={data=>({seriesPrefix:formText(data,'seriesPrefix'),seriesVersion:formText(data,'seriesVersion'),openingNumber:Number(data.get('openingNumber')),evidenceReference:formText(data,'evidenceReference')})} onSaved={refresh}><p>{review.financial?'Invoice details are already saved.':'Use the approved invoice records. HB starts at 1 and prints as HB-01. Each shop gets its own invoice. The count continues across all shops and years.'}</p><label>Invoice prefix<input className={inputClass} name="seriesPrefix" value="HB" readOnly/></label><Field name="seriesVersion" minLength={3} maxLength={191} label="Approved invoice series version"/><label>Starting number<input className={inputClass} name="openingNumber" value="1" readOnly/></label><Field name="evidenceReference" minLength={10} maxLength={1000} label="Document reference for the company and invoice numbers (at least 10 characters)"/></Decision>
  </>}
  <CompanyReview key={review.companyReview?.scopeDigest} review={review} actorId={actorId} sellerId={sellerId} onSaved={refresh}/>
  <ShopReview review={review}>
  <EvidenceUpload key={review.scope.materialScopeDigest} actorId={actorId} sellerId={sellerId} digest={review.scope.materialScopeDigest} onSaved={refresh}/>
  <Decision actorId={actorId} sellerId={sellerId} action="review_clearance" label="Check business and tax documents" revision={null} disabled={!review.scope.orderStorageReady||!invoice||!review.uploads.length} input={{scopeDigest:review.scope.materialScopeDigest,financialScopeId:invoice?.id??'',issuerModel:'company_commercial_invoice_v1',issuerScopeDigest:invoice?.issuerScopeDigest??''}} read={data=>({evidenceIds:data.getAll('evidenceIds').filter((value):value is string=>typeof value==='string'),issuer:formText(data,'issuer'),externalReference:formText(data,'externalReference'),issuedAt:date(data,'issuedAt'),effectiveFrom:date(data,'effectiveFrom'),validUntil:date(data,'validUntil',true),...Object.fromEntries(attestations.map(([key])=>[key,data.has(key)]))})} onSaved={refresh}>
   <p>{!review.scope.orderStorageReady?'Finish setting up orders first.':!invoice?(review.localInvoiceTest?'Check the saved invoice series first.':'Save the invoice details first.'):!review.uploads.length?'Upload the clearance document first.':'Choose the documents that support each check.'} All times are in Nepal time.</p>{review.uploads.map(file=><label key={file.id} className="flex items-start gap-3"><input type="checkbox" name="evidenceIds" value={file.id} className="mt-1 h-4 w-4"/><span><a className="wrap-anywhere underline" href={`/api/admin/managed-makers/${encodeURIComponent(sellerId)}/live-evidence?file=${encodeURIComponent(file.id)}`} target="_blank" rel="noopener noreferrer">{file.originalName}</a> ({Math.ceil(file.sizeBytes/1024)} KB)</span></label>)}<Field name="issuer" label="Who issued the document?"/><Field name="externalReference" label="Document reference number"/><Field name="issuedAt" label="When was it issued?" type="datetime-local"/><Field name="effectiveFrom" label="Effective from" type="datetime-local"/><Field name="validUntil" label="Expiry date and time" type="datetime-local" optional/>{attestations.map(([name,label])=><label key={name} className="flex items-start gap-3"><input name={name} type="checkbox" required className="mt-1 h-4 w-4"/>{name==='payoutBeneficiaryConfirmed'&&!review.scope.beneficiary?'The source confirms this maker is entitled to the earnings. Bank details will be checked separately before payout.':label}</label>)}
  </Decision>
  </ShopReview>
  <Decision actorId={actorId} sellerId={sellerId} action="activate" label="Turn on orders" revision={String(review.participationVersion)} disabled={review.enabled||!review.readyForActivation} input={{readinessDigest:review.readinessDigest,clearanceId:review.clearance?.id??''}} onSaved={refresh}><p>{review.enabled?'Orders are already on.':!review.readyForActivation?'Finish the steps above before turning on orders.':'This opens the shop for orders. Products must still be published and have stock. All order checks still apply.'}</p></Decision>
  {review.evidence.length?<details className="rounded-lg border p-4"><summary className="cursor-pointer font-semibold">Business clearance history</summary><ol className="mt-4 space-y-4">{review.evidence.map(record=><li id={'clearance-'+record.clearanceId} className="scroll-mt-28" key={record.clearanceId}>
   <p>{record.issuer} · {record.externalReference} · {record.state}{record.clearanceId===review.clearance?.id?' · current scope':''}</p>
   <p className="my-2 text-sm">{record.reason}</p>
   <ConfirmationLink sellerId={sellerId} evidenceIds={record.evidenceIds}/>
   {record.state==='active'?<Decision actorId={actorId} sellerId={sellerId} action="revoke_clearance" identity={`revoke:${record.clearanceId}`} label="Withdraw this clearance" revision={String(record.revision)} input={{clearanceId:record.clearanceId}} onSaved={refresh}/>:null}
  </li>)}</ol></details>:null}
 </>:null}</section>;
}
