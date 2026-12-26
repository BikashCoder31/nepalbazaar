'use client';
import {useRef,useState,type SyntheticEvent} from 'react';
import {ConfiguredFields} from '@/components/forms/configured-fields';
import {usePublishedFormConfig} from '@/components/forms/form-config-client';
import {configuredJsonPayload,readConfiguredSubmission} from '@/lib/forms/client-submission';
import {useCaseCommand} from './use-case-command';
import {useOwnedFormScope} from '@/components/forms/use-owned-form-scope';
import type {ReturnHandlingWorkspace,HandlingAction} from '@/lib/returns/handling';

const formId='staff.return-case-action';
const baseKeys=['decision','outcome','responsibility','itemRefundPaisa','deliveryRefundPaisa','reference','restockQuantity','note','publicMessageEn','publicMessageNe','returnRequestId','refundId','amountPaisa','action','requestId','expectedRevision','occurredAt','publicMessage','privateNote','evidenceReference','quantity','disposition','destination','method','packaging','safeHandlingConfirmed','shipmentId','carrierReference','customerAgreementReference','promisedAt','availabilityAt','amendInstructions','formVersion','customAnswers'];
const labels:Record<HandlingAction,string>={
 instructions:'Send return instructions',
 arrange:'Agree on a pickup time',
 handoff:'Customer handed over the item',
 receive:'We received the item',
 inspect:'Check the returned item',
 waive_return:'Let the customer keep the item',
 sufficient_evidence:'We have enough proof',
 prepare_replacement:'Reserve a replacement',
 dispatch_replacement:'Send a replacement',
 deliver_replacement:'Replacement delivered',
 cancel_replacement:'Cancel a reserved replacement',
 lost_replacement:'Replacement lost',
};
const effects:Record<HandlingAction,string>={
 instructions:'The customer will see where to send the item and how to pack it. Check the return terms to see who pays.',
 arrange:'Save the time the customer agreed to. This does not book a courier.',
 handoff:'Record when the customer gave the item to the courier or shop.',
 receive:'Count only items that arrived. Check their condition before adding any back to stock.',
 inspect:'Choose what to do with the items you checked. Adding them to stock makes them available for sale.',
 waive_return:'Only a Super Admin can let the customer keep these items. They will stay out of stock.',
 sufficient_evidence:'Save the time you had enough proof to decide. You can record this only once.',
 prepare_replacement:'This sets aside stock for the replacement the customer agreed to.',
 dispatch_replacement:'Record this only after the courier takes the replacement. This does not book a courier.',
 deliver_replacement:'Check the delivery proof before marking the replacement as delivered.',
 cancel_replacement:'This puts the reserved items back in stock. Only cancel if they have not been sent.',
 lost_replacement:'Ask the courier to confirm the loss before you save it.',
};
const control='mt-1 block min-h-11 w-full min-w-0 max-w-full rounded-lg border bg-background px-3 py-2 text-base';
const nepalInput=(time:number)=>new Date(time+20700000).toISOString().slice(0,19);
const parseNepal=(value:FormDataEntryValue|null)=>typeof value==='string'?Date.parse(value+'+05:45'):NaN;
type Props={currentInstructions?:NonNullable<import('@/lib/returns/handling').PublicReturnHandling>['instructions'];workspace:NonNullable<ReturnHandlingWorkspace>;actorId:string;superAdmin:boolean;exchangeLabel?:string|null};
export function ReturnHandlingActions(props:Props){
 const scope=useOwnedFormScope(JSON.stringify([props.actorId,props.workspace.state.caseId]));
 return <ScopedReturnHandlingActions key={scope.key} {...props}/>;
}
function ScopedReturnHandlingActions({workspace,actorId,superAdmin,currentInstructions,exchangeLabel}:Props){
 const {state,shipments}=workspace,catalog=usePublishedFormConfig(formId),formRef=useRef<HTMLFormElement>(null);
 const stepRef=useRef<HTMLSelectElement>(null);
 const outstanding = state.quantity-state.receivedQuantity-state.waivedQuantity;
 const unchecked = state.receivedQuantity-state.inspectedQuantity;
 const canInstruct = state.instructionsAt===null && ['approved','pending_high_value_approval'].includes(state.caseStatus);
 const [action,setAction]=useState<HandlingAction|''>(canInstruct?'instructions':''),[amendInstructions,setAmendInstructions]=useState(false),command=useCaseCommand(formId,actorId,'physical-return',state.caseId,`/api/admin/returns/${encodeURIComponent(state.caseId)}/handling`,{onResponse:(response,code)=>catalog.handleSubmissionResponse(response,code),onSuccess:()=>{formRef.current?.reset();setAction('');setAmendInstructions(false);}}),{busy,saved,message}=command;
 const exchangeHeld = exchangeLabel && state.outcome==='replacement' && ['approved','received','in_transit'].includes(state.caseStatus)
   && !shipments.some(s=>['reserved','dispatched','delivered'].includes(s.state));
 const needsReserved = action==='dispatch_replacement'||(action==='cancel_replacement'&&!exchangeHeld);
 const needsShipment = needsReserved||action==='deliver_replacement'||action==='lost_replacement';
 const matches=shipments.filter(s=>s.state===(needsReserved?'reserved':'dispatched'));
 const maxQuantity=action==='inspect'?unchecked:outstanding;
 function blockedReason(){
  if(!action)return 'Choose the step you want to record.';
  if(action==='instructions'&&!canInstruct)return state.instructionsAt!==null
    ? 'Instructions have already been sent. To change them before handover, choose “Agree on a pickup time”.'
    : 'Ask a staff member with refund approval access to review the return first.';
  if(action==='arrange'||action==='handoff'){
   if(exchangeLabel&&!['approved','received','pending_high_value_approval'].includes(state.caseStatus))return 'Staff must review the exchange again before arranging a return.';
   if(!state.instructionsAt)return 'Send return instructions first.';
   if(state.handedAt!==null)return 'The customer has already handed over the item. You can record its arrival next.';
  }
  if(['arrange','receive','waive_return'].includes(action)&&outstanding<=0)return 'All items have already arrived or the customer can keep them.';
  if(action==='inspect'&&unchecked<=0)return state.receivedQuantity?'All items received so far have been checked.':'Record the items you received first.';
  if(action==='sufficient_evidence'&&state.sufficientEvidenceAt!==null)return 'Staff already recorded when they had enough proof. Review the case history.';
  if(action==='prepare_replacement'&&(state.outcome!=='replacement'||!['approved','received'].includes(state.caseStatus)))return 'Check that a replacement is approved. If the return is on the way, record its arrival first.';
  if(action==='prepare_replacement'&&exchangeLabel&&!exchangeHeld)return 'This exchange already has a shipment. Check the shipment history.';
  if(needsShipment&&!matches.length)return needsReserved?'There is no reserved replacement. Check the shipment history before reserving stock.':'There is no replacement on the way. Check the shipment history and record when it was sent.';
  return '';
 }
 const blocked=blockedReason();
 async function submit(event:SyntheticEvent<HTMLFormElement>){
  event.preventDefault();if(!action||blocked||busy||saved||!catalog.config||!catalog.canSubmit||!formRef.current)return;
  for(const field of formRef.current.querySelectorAll<HTMLInputElement|HTMLTextAreaElement>('input[minlength],textarea[minlength]')){
   if(!field.required&&!field.value)continue;
   if(field.value.trim().length<field.minLength){
    field.setCustomValidity('Enter at least '+field.minLength+' characters. Leave out extra spaces.');
    field.focus();field.reportValidity();return;
   }
  }
  try{
   const data=new FormData(formRef.current);
   const occurredAt=parseNepal(data.get('occurredAt'));
   const eventTime=formRef.current.querySelector<HTMLInputElement>('input[name="occurredAt"]');
   const pickupTime=formRef.current.querySelector<HTMLInputElement>('input[name="availabilityAt"]');
   const earliest=action==='inspect'?state.receivedAt:action==='receive'?state.handedAt:
    action==='deliver_replacement'||action==='lost_replacement'?matches.find(s=>s.id===data.get('shipmentId'))?.dispatchedAt:null;
   if(eventTime&&earliest&&occurredAt<earliest){
    eventTime.setCustomValidity('Use the actual time of this step. It must be after the previous handover.');
    eventTime.focus();eventTime.reportValidity();return;
   }
   if(pickupTime&&parseNepal(data.get('availabilityAt'))<=state.now){
    pickupTime.setCustomValidity('Choose a future time that the customer agreed to.');
    pickupTime.focus();pickupTime.reportValidity();return;
   }
   const configured=readConfiguredSubmission(formRef.current,catalog.config,baseKeys);
   await command.submit({action,expectedRevision:String(state.revision),occurredAt,publicMessage:data.get('publicMessage'),privateNote:data.get('privateNote'),evidenceReference:data.get('evidenceReference'),
    ...(['receive','inspect','waive_return'].includes(action)?{quantity:Number(data.get('quantity'))}:{}),...(action==='inspect'?{disposition:data.get('disposition')}:{}),
    ...(action==='instructions'||action==='arrange'&&amendInstructions?{instructions:{destination:data.get('destination'),method:data.get('method'),packaging:data.get('packaging'),safeHandlingConfirmed:data.get('safeHandlingConfirmed')==='on'}}:{}),
    ...(action==='arrange'?{availabilityAt:parseNepal(data.get('availabilityAt')),customerAgreementReference:data.get('customerAgreementReference')}:{}),
    ...(action==='prepare_replacement'?{customerAgreementReference:data.get('customerAgreementReference'),promisedAt:parseNepal(data.get('promisedAt'))}:{}),
    ...(needsShipment?{shipmentId:data.get('shipmentId')}:{}),...(action==='dispatch_replacement'?{carrierReference:data.get('carrierReference')}:{}),
    ...configuredJsonPayload(catalog.config,configured.answers,baseKeys)});
  }catch(error){command.setMessage(error instanceof Error?error.message:'Review the current action form.');}
 }
 if(command.accessDenied)return <section role="alert" className="space-y-3 rounded border p-4">
  <p>Your access changed. We hid the private details. Sign in with the account that saved this step.</p>
  <button type="button" className="underline" disabled={busy} onClick={()=>void command.recover()}>Check what was saved</button>
  <button type="button" className="block underline" onClick={()=>window.location.reload()}>Reload this return</button>
 </section>;
 const timeField=(name:string,label:string)=><label className="block min-w-0" key={name}>{label}
  <input name={name} type="datetime-local" required className={control} step={1} defaultValue={name==='occurredAt'?nepalInput(state.now):undefined}/>
 </label>;
 const field=(name:string,label:string,minLength:number,maxLength:number,defaultValue?:string)=><div key={name} className="min-w-0">
  <label className="block">{label}<input name={name} required minLength={minLength} maxLength={maxLength} className={control} defaultValue={defaultValue}/></label>
  <p className="mt-1 text-xs text-muted-foreground">At least {minLength} characters</p>
 </div>;
 const closed=['resolved','rejected'].includes(state.caseStatus);
 return <section id="return-handling" className="min-w-0 scroll-mt-24 space-y-3 text-sm leading-6">
  <h2 className="text-xl font-semibold">Return and replacement</h2>
  {exchangeHeld && <p className="font-semibold">Set aside for this exchange · {state.quantity} × {exchangeLabel}</p>}
  <p>Received {state.receivedQuantity} of {state.quantity} · Checked {state.inspectedQuantity} · Back in stock {state.restockedQuantity}</p>
  {state.waivedQuantity>0&&<p>The customer can keep {state.waivedQuantity}.</p>}
  {saved?<div className="space-y-2 rounded-lg bg-muted p-3">
    <p>Check whether this step was saved before trying again.</p>
    <button type="button" className="block min-h-11 font-semibold underline" disabled={busy} onClick={()=>void command.recover()}>Check what was saved</button>
    {command.canRetry?<button type="button" className="block min-h-11 underline" disabled={busy} onClick={()=>void command.retry()}>Retry the same step</button>:null}
    {command.unrecorded?<button type="button" className="block min-h-11 underline" disabled={busy} onClick={command.restart}>Start again after checking</button>:null}
  </div>:null}
  {!closed?<form ref={formRef} aria-label="Record a return step" data-form-id={formId} onSubmit={submit} onInput={e=>{
    const input=e.target;
    if(input instanceof HTMLInputElement||input instanceof HTMLTextAreaElement)input.setCustomValidity('');
  }} className="min-w-0 space-y-3">
   <fieldset disabled={busy||saved} className="min-w-0 space-y-4">
    <label className="block">What happened?
      <select ref={stepRef} required className={control} value={action} onChange={event=>{setAction(event.target.value as HandlingAction);setAmendInstructions(false);}}>
        <option value="" disabled>Choose a step</option>
        {Object.entries(labels).filter(([key])=>key!=='waive_return'||superAdmin).map(([key,label])=><option key={key} value={key}>{exchangeLabel && key==='prepare_replacement'?'Prepare the exchange':label}</option>)}
      </select>
    </label>
    {action && !blocked ? <p className="rounded-lg bg-muted p-3">{
      exchangeLabel && action==='prepare_replacement'?'The item is already set aside. Save the delivery date agreed with the customer.':
      exchangeLabel && action==='cancel_replacement'?'Only cancel before sending. This releases the stock and asks staff to review the exchange again.':
      exchangeLabel && action==='lost_replacement'?'Confirm the loss with the courier. Staff will review the exchange again. The lost item stays out of stock.':
      effects[action]}</p>:null}
    {action && !blocked ? <div className="min-w-0 space-y-3" key={action}>
      {timeField('occurredAt','When did this happen? (Nepal time)')}
      {action==='arrange'?<>
       {timeField('availabilityAt','Agreed pickup time (Nepal time)')}
       {field('customerAgreementReference','Where did the customer agree to this time?',8,2000)}
       <label className="flex items-start gap-2"><input className="mt-1 size-4 shrink-0" type="checkbox" checked={amendInstructions} onChange={event=>setAmendInstructions(event.target.checked)}/> Change the return address or method before handover</label>
      </>:null}
      {action==='instructions'||action==='arrange'&&amendInstructions?<div className="space-y-3">
       {field('destination','Where should the item go?',10,2000,currentInstructions?.destination)}
       {field('method','How should the customer send it?',4,200,currentInstructions?.method)}
       {field('packaging','How should the customer pack it safely?',10,1500,currentInstructions?.packaging)}
       <label className="flex items-start gap-2"><input className="mt-1 size-4 shrink-0" name="safeHandlingConfirmed" type="checkbox" required/> I checked that this is safe for the item.</label>
      </div>:null}
      {['receive','inspect','waive_return'].includes(action)?<label className="block">How many items? (1–{maxQuantity})<input name="quantity" type="number" min={1} max={maxQuantity} defaultValue={maxQuantity===1?1:undefined} required className={control}/></label>:null}
      {action==='inspect'?<label className="block">What should happen to these items?
       <select name="disposition" className={control} defaultValue="" required>
        <option value="" disabled>Choose after checking</option>
        <option value="quarantine">Keep aside for review</option>
        <option value="scrap">Discard damaged items</option>
        <option value="restock">Safe to sell again</option>
       </select>
      </label>:null}
      {action==='prepare_replacement'?<>
       {field('customerAgreementReference','Where did the customer agree to this replacement?',8,2000)}
       {timeField('promisedAt','Promised delivery time (Nepal time)')}
      </>:null}
      {needsShipment?<label className="block">Which replacement?
       <select name="shipmentId" className={control} required defaultValue={matches.length===1?matches[0].id:''}>
        <option value="" disabled>Choose a replacement</option>
        {matches.map(s=><option value={s.id} key={s.id}>{s.carrierReference||s.id} · {s.quantity} {s.quantity===1?'item':'items'}</option>)}
       </select>
      </label>:null}
      {action==='dispatch_replacement'?field('carrierReference','Courier tracking number',4,100):null}
    </div>:null}
    {field('evidenceReference','Proof reference',8,500)}
    <p className="text-sm text-muted-foreground">Use a receipt number or a link to the proof you checked. Write at least 10 characters in each message below.</p>
    <label className="block rounded-xl bg-emerald-50 p-3">Customer message<textarea name="publicMessage" placeholder="Tell the customer what happened and what to do next." required minLength={10} maxLength={1500} className={control}/></label>
    <label className="block rounded-xl bg-amber-50 p-3">Private note<textarea name="privateNote" placeholder="Tell staff what you checked and why." required minLength={10} maxLength={3000} className={control}/></label>
    {catalog.config?<ConfiguredFields config={catalog.config} baseKeys={baseKeys}/>:null}
    {blocked?<output className="block rounded-lg bg-muted px-3"><button type="button" className="min-h-11 py-2 text-left underline" onClick={()=>stepRef.current?.focus()}>{blocked}</button></output>:null}
    {!catalog.canSubmit?<output className="block">{catalog.message||'Loading the return form…'}</output>:null}
    <button disabled={!catalog.canSubmit||Boolean(blocked)} className="min-h-11 w-full rounded-lg bg-primary px-4 py-2 font-semibold text-primary-foreground disabled:opacity-50">{busy?'Saving…':'Save this step'}</button>
   </fieldset>
  </form>:null}
  {message?<output className="block break-words">{message}</output>:null}
 </section>;
}
