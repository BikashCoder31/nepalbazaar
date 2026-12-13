'use client';
import {formText} from '@/lib/http/bounded-body';
import {useEffect,useLayoutEffect,useRef,useState,type SubmitEvent,type ReactNode} from 'react';
import type {ManagedLiveActivationReview} from '@/lib/managed-commerce/live-activation';
import {notifySessionReference,useSessionReference} from '@/hooks/use-session-reference';
import {useCaseCommand} from './use-case-command';
import {RecoveryAttempt} from '@/components/commerce/recovery-action';
import {clearSessionAttempt,getOrCreateSessionAttempt,hasSessionAttempt,sessionAttemptKey} from '@/lib/forms/client-attempt';

const formId='system.managed-live-activation',uploadFormId='system.managed-live-evidence';
const inputClass='mt-1 block min-h-11 w-full min-w-0 max-w-full rounded-lg border p-2';
type Review=ManagedLiveActivationReview;
function Field({name,label,type='text',optional=false,minLength,maxLength=1500}:{name:string;label:string;minLength?:number;maxLength?:number;type?:'text'|'number'|'datetime-local';optional?:boolean}){return <label>{label}{optional?' (optional)':''}<input className={inputClass} name={name} type={type} required={!optional} min={type==='number'?1:undefined} step={type==='number'?1:undefined} minLength={minLength} maxLength={maxLength}/></label>;}
function Reason(){return <label>Reason for this decision<textarea className={inputClass} name="reason" required minLength={10} maxLength={1500}/></label>;}
function Decision({actorId,sellerId,action,identity=action,label,revision,input,read,disabled=false,onSaved,children}:{actorId:string;sellerId:string;action:string;identity?:string;label:string;revision:string|null;input:Record<string,unknown>;read?:(form:FormData)=>Record<string,unknown>;disabled?:boolean;onSaved:()=>void;children?:ReactNode}){
 const command=useCaseCommand(formId,actorId,identity,sellerId,`/api/admin/managed-makers/${encodeURIComponent(sellerId)}/live`,{created:true,onSuccess:onSaved});
 async function submit(event:SubmitEvent<HTMLFormElement>){event.preventDefault();try{const data=new FormData(event.currentTarget);await command.submit({sourceFormId:formId,action,expectedRevision:revision,input:{...input,...read?.(data),reason:formText(data,'reason')}});}catch(error){command.setMessage(error instanceof Error?error.message:'Review the exact decision fields.');}}
 return <details data-decision={action} className="scroll-mt-28 rounded-lg border p-4"><summary className="cursor-pointer font-semibold">{label}</summary><RecoveryAttempt command={command}/><form aria-label={label} data-form-id={formId} onSubmit={submit}><fieldset disabled={disabled||command.busy||command.saved} className="mt-4 grid min-w-0 grid-cols-1 gap-4">{children}<Reason/><button className="min-h-11 rounded bg-primary px-4 py-2 text-primary-foreground">{label}</button></fieldset></form></details>;
}
function EvidenceUpload({actorId,sellerId,digest,onSaved}:{actorId:string;sellerId:string;digest:string;onSaved:()=>void}){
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
 return <div id="maker-clearance-evidence" tabIndex={-1} className="scroll-mt-28 rounded-lg border p-4"><h4 className="font-semibold">Upload the business clearance document</h4><p className="my-2 text-sm">Use the document that covers this seller, the company issuing invoices and who earns from each sale. Review the document after uploading it.</p><form ref={ref} data-form-id={uploadFormId} aria-label="Upload external clearance evidence" onSubmit={event=>{event.preventDefault();void send(false);}}><fieldset disabled={busy||!hydrated} className="grid min-w-0 grid-cols-1 gap-3"><label>Private document (PDF, JPG or PNG)<input name="file" type="file" accept="application/pdf,image/jpeg,image/png" className={inputClass} required/></label><button className="min-h-11 rounded border px-4 py-2">{pending?'Retry original file upload':'Upload private file'}</button></fieldset></form>{pending?<button type="button" disabled={busy||!hydrated} onClick={()=>void send(true)} className="mt-3 min-h-11 rounded border px-4 py-2">Check saved upload</button>:null}{message?<output aria-live="polite" className="mt-3 block">{message}</output>:null}</div>;
}
const date=(data:FormData,key:string,optional=false)=>{const value=formText(data,key);return optional&&!value?null:Date.parse(value+'+05:45');};
const attestations=[['externalAuthenticityConfirmed','I independently checked the authenticity and scope of the external source.'],['supplierRegistrationTaxAssessmentConfirmed','The source explicitly assesses this supplier’s registration and tax position.'],['invoiceIssuerConfirmed','The source clears the actual company commercial invoice issuer and model shown here.'],['payoutBeneficiaryConfirmed','The source clears the verified payout legal identity shown here.']] as const;

function openDecision(action:'financial_scope'|'review_clearance'|'activate',label:string){return (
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
  external_clearance:'Check the business, tax and invoice documents.',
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
    <p>When you save the first business document review, we’ll set up this company’s test numbers. The first invoice will be <strong>{review.localInvoicePlan.seriesPrefix}-1</strong>.</p>
    <p>All managed shops using this company share the same numbers. This only applies on this computer.</p></>
   :review.financial?<><h4 className="font-semibold">Automatic invoice numbering is on</h4>
    <p>Each new invoice gets the next number in <strong>{review.financial.seriesPrefix}</strong>. The count continues across this company’s managed shops.</p></>
   :<p>We couldn’t confirm the saved company series. We’ve kept the existing numbers. Refresh checks before continuing.</p>}
  </div>:<>
  {review.financial?<p>Automatic invoice numbering is on · {review.financial.seriesPrefix} · {review.financial.seriesVersion}</p>:null}<Decision actorId={actorId} sellerId={sellerId} action="financial_scope" disabled={Boolean(review.financial)} label="Save invoice details" revision={null} input={{companyScopeDigest:review.scope.companyScopeDigest,issuerModel:'company_commercial_invoice_v1',taxMode:'PAN'}} read={data=>({seriesPrefix:formText(data,'seriesPrefix'),seriesVersion:formText(data,'seriesVersion'),openingNumber:Number(data.get('openingNumber')),evidenceReference:formText(data,'evidenceReference')})} onSaved={refresh}><p>{review.financial?'Invoice details are already saved.':'Use the approved invoice records. The prefix is the first part of the invoice number. Use 3 to 60 capital letters, numbers or hyphens. Start with a letter or number. Prefixes starting with SIM are reserved for tests.'}</p><Field name="seriesPrefix" minLength={3} maxLength={60} label="Invoice prefix"/><Field name="seriesVersion" minLength={3} maxLength={191} label="Approved invoice series version"/><Field name="openingNumber" label="First unused invoice number" type="number"/><Field name="evidenceReference" minLength={10} maxLength={1000} label="Document reference for the company and invoice numbers (at least 10 characters)"/></Decision>
  </>}
  <EvidenceUpload key={review.scope.materialScopeDigest} actorId={actorId} sellerId={sellerId} digest={review.scope.materialScopeDigest} onSaved={refresh}/>
  <Decision actorId={actorId} sellerId={sellerId} action="review_clearance" label="Check business and tax documents" revision={null} disabled={!review.scope.orderStorageReady||!invoice||!review.uploads.length} input={{scopeDigest:review.scope.materialScopeDigest,financialScopeId:invoice?.id??'',issuerModel:'company_commercial_invoice_v1',issuerScopeDigest:invoice?.issuerScopeDigest??''}} read={data=>({evidenceIds:data.getAll('evidenceIds').filter((value):value is string=>typeof value==='string'),issuer:formText(data,'issuer'),externalReference:formText(data,'externalReference'),issuedAt:date(data,'issuedAt'),effectiveFrom:date(data,'effectiveFrom'),validUntil:date(data,'validUntil',true),...Object.fromEntries(attestations.map(([key])=>[key,data.has(key)]))})} onSaved={refresh}>
   <p>{!review.scope.orderStorageReady?'Finish setting up orders first.':!invoice?(review.localInvoiceTest?'Check the saved invoice series first.':'Save the invoice details first.'):!review.uploads.length?'Upload the clearance document first.':'Choose the documents that support each check.'} All times are in Nepal time.</p>{review.uploads.map(file=><label key={file.id} className="flex items-start gap-3"><input type="checkbox" name="evidenceIds" value={file.id} className="mt-1 h-4 w-4"/><span><a className="wrap-anywhere underline" href={`/api/admin/managed-makers/${encodeURIComponent(sellerId)}/live-evidence?file=${encodeURIComponent(file.id)}`} target="_blank" rel="noopener noreferrer">{file.originalName}</a> ({Math.ceil(file.sizeBytes/1024)} KB)</span></label>)}<Field name="issuer" label="Who issued the document?"/><Field name="externalReference" label="Document reference number"/><Field name="issuedAt" label="When was it issued?" type="datetime-local"/><Field name="effectiveFrom" label="Effective from" type="datetime-local"/><Field name="validUntil" label="Expiry date and time" type="datetime-local" optional/>{attestations.map(([name,label])=><label key={name} className="flex items-start gap-3"><input name={name} type="checkbox" required className="mt-1 h-4 w-4"/>{name==='payoutBeneficiaryConfirmed'&&!review.scope.beneficiary?'The source confirms this maker is entitled to the earnings. Bank details will be checked separately before payout.':label}</label>)}
  </Decision>
  <Decision actorId={actorId} sellerId={sellerId} action="activate" label="Turn on orders" revision={String(review.participationVersion)} disabled={review.enabled||!review.readyForActivation} input={{readinessDigest:review.readinessDigest,clearanceId:review.clearance?.id??''}} onSaved={refresh}><p>{review.enabled?'Orders are already on.':!review.readyForActivation?'Finish the steps above before turning on orders.':'This opens the shop for orders. Products must still be published and have stock. All order checks still apply.'}</p></Decision>
  {review.evidence.length?<details className="rounded-lg border p-4"><summary className="cursor-pointer font-semibold">Business clearance history</summary><ol className="mt-4 space-y-4">{review.evidence.map(record=><li key={record.clearanceId}><p>{record.issuer} · {record.externalReference} · {record.state}{record.clearanceId===review.clearance?.id?' · current scope':''}</p><p className="my-2 text-sm">{record.reason}</p>{record.state==='active'?<Decision actorId={actorId} sellerId={sellerId} action="revoke_clearance" identity={`revoke:${record.clearanceId}`} label="Withdraw this clearance" revision={String(record.revision)} input={{clearanceId:record.clearanceId}} onSaved={refresh}/>:null}</li>)}</ol></details>:null}
 </>:null}</section>;
}
