'use client';
import {formText} from '@/lib/forms/form-text';
import {useRef,useState,type SyntheticEvent} from 'react';
import {useRouter} from 'next/navigation';
import {ConfiguredFields} from '@/components/forms/configured-fields';
import {usePublishedFormConfig} from '@/components/forms/form-config-client';
import {configuredJsonPayload,readConfiguredSubmission} from '@/lib/forms/client-submission';
import {customerRequestReason} from '@/components/commerce/customer-request-presentation';
import {CaseField, CaseFormHelp, CaseSaveStatus, caseButton, caseInput, useCaseIssue} from './case-form-help';
import {returnReasons} from '@/lib/returns/validation';
import {useCaseCommand} from './use-case-command';
import {useOwnedFormScope} from '@/components/forms/use-owned-form-scope';
const baseKeys=['sourceType','orderNumber','orderItemId','quantity','reason','requestedResolution','originalSealIntact','category','subject','detail','locale','receivedAt','channel','sourceReference','requestId','idempotencyKey','evidence','photos','formVersion','customAnswers'];
type Props={actorId:string;orderNumber:string;items:readonly {id:string;name:string;quantity:number;status:string}[]};
export function SupportedCaseIntake(props:Props){
 const scope=useOwnedFormScope(JSON.stringify([props.actorId,props.orderNumber]));
 return <ScopedSupportedCaseIntake key={scope.key} {...props}/>;
}
function ScopedSupportedCaseIntake({actorId,orderNumber,items}:Props){
 const [type,setType]=useState<'return_request'|'complaint'>('complaint'),formId=type==='return_request'?'commerce.return-request':'commerce.complaint',catalog=usePublishedFormConfig(formId),ref=useRef<HTMLFormElement>(null),router=useRouter();
 const command=useCaseCommand(formId,actorId,'supported-intake-'+type,orderNumber,`/api/admin/cases/intake?sourceType=${type}&order=${encodeURIComponent(orderNumber)}`,{created:true,onSuccess:id=>router.push(`/admin/cases/${type==='return_request'?'returns':'complaints'}/${encodeURIComponent(id)}`),onResponse:(response,code)=>catalog.handleSubmissionResponse(response,code)});
  const {issue, flag, clear} = useCaseIssue();
  const [itemId, setItemId] = useState('');
  const isReturn = type === 'return_request';
  const available = items.filter(item => !isReturn || item.status === 'delivered');
  const quantityLimit = Math.min(1000, available.find(item => item.id === itemId)?.quantity ?? 1000);
  const noDelivery = isReturn && !available.length;

  async function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    if (command.saved || command.busy || noDelivery || !catalog.canSubmit || !catalog.config) return;
    const data = new FormData(form);
    const receivedAt = Date.parse(formText(data, 'receivedAt') + '+05:45');
    if (!Number.isSafeInteger(receivedAt) || receivedAt <= 0 || receivedAt > Date.now())
      return flag(form, 'receivedAt', 'Check the first message. Enter the date and time you received it, in Nepal time. It can’t be in the future.');
    if (formText(data, 'sourceReference').trim().length < 8)
      return flag(form, 'sourceReference', 'Enter at least 8 characters so staff can find the original message.');
    if (!isReturn && formText(data, 'subject').trim().length < 5)
      return flag(form, 'subject', 'Describe the problem in at least 5 characters.');
    if (formText(data, 'detail').trim().length < 20)
      return flag(form, 'detail', 'Tell us what happened and what help the customer asked for. Use at least 20 characters.');
    try {
      const configured = readConfiguredSubmission(form,catalog.config,baseKeys);
      await command.submit({
        sourceType:type, orderNumber, orderItemId:data.get('orderItemId') || null,
        detail:data.get('detail'), locale:data.get('locale'), receivedAt,
        channel:data.get('channel'), sourceReference:data.get('sourceReference'),
        ...(isReturn ? {
          quantity:Number(data.get('quantity')), reason:data.get('reason'),
          requestedResolution:data.get('requestedResolution'), originalSealIntact:data.get('originalSealIntact')==='on',
        } : {category:data.get('category'), subject:data.get('subject')}),
        ...configuredJsonPayload(catalog.config,configured.answers,baseKeys),
      });
    } catch {
      command.setMessage('We couldn’t read the form. Check your answers and refresh the form if needed.');
    }
  }

  if (command.accessDenied) return <CaseSaveStatus command={command}/>;
  return <section className="min-w-0 space-y-5 rounded-xl border bg-card p-4 sm:p-6">
    <h2 className="wrap-anywhere text-xl font-semibold">Order {orderNumber}</h2>
    <CaseField label="What does the customer need?" hint="If the item hasn’t arrived, choose Complaint.">
      <select name="caseType" className={caseInput} disabled={command.busy || command.saved} value={type}
        onChange={event => {
          clear();
          setItemId('');
          setType(event.target.value as typeof type);
        }}>
        <option value="complaint">Complaint</option>
        <option value="return_request">Return or replacement</option>
      </select>
    </CaseField>
    {noDelivery && <p role="alert" className="rounded-lg border bg-secondary/50 p-3 text-sm">
      No items are marked as delivered. Choose Complaint above to report a missing delivery.
      If the customer received the parcel, ask the delivery team to check the order status first.
    </p>}
    <form ref={ref} data-form-id={type==='return_request'?'commerce.return-request':'commerce.complaint'}
      aria-label="Customer request" hidden={noDelivery} onInput={() => {
        clear();
        if (!command.saved && !command.busy) command.setMessage('');
      }} onSubmit={submit}>
      <fieldset disabled={command.busy || command.saved || noDelivery} className="min-w-0 space-y-4">
        <div className="grid min-w-0 gap-4 sm:grid-cols-2">
          <CaseField label="How did they contact us?">
            <select name="channel" required defaultValue="" className={caseInput}>
              <option value="" disabled>Choose one</option>
              <option value="email">Email</option>
              <option value="support">Support team</option>
            </select>
          </CaseField>
          <CaseField label="First contact (Nepal time)" issue={issue}>
            <input type="datetime-local" name="receivedAt" required className={caseInput}/>
          </CaseField>
        </div>
        <CaseField label="Where can staff find the first message?" issue={issue}
          hint="Enter the email subject and date or a support ticket number. Use at least 8 characters.">
          <input name="sourceReference" required minLength={8} maxLength={500} className={caseInput}/>
        </CaseField>
        <CaseField label={isReturn ? 'Which delivered item?' : 'Which item is this about?'}>
          <select name="orderItemId" required={isReturn} value={itemId} className={caseInput} onChange={event => setItemId(event.target.value)}>
            <option value="">{isReturn ? 'Choose an item' : 'The whole order'}</option>
            {available.map(item => <option key={item.id} value={item.id}>
              {item.name} · {item.quantity} ordered · {item.status.replaceAll('_',' ')}
            </option>)}
          </select>
        </CaseField>
        {isReturn ? <>
          <CaseField label="How many are they returning?" hint={itemId ? `Up to ${quantityLimit} from this order. Check for earlier returns.` : undefined}>
            <input name="quantity" type="number" required min={1} max={quantityLimit} defaultValue={1} className={caseInput}/>
          </CaseField>
          <CaseField label="Why do they want to return it?">
            <select name="reason" required defaultValue="" className={caseInput}>
              <option value="" disabled>Choose a reason</option>
              {returnReasons.map(reason => <option key={reason} value={reason}>
                {reason === 'damaged' ? 'Arrived damaged' : reason === 'defective' ? 'Doesn’t work properly' : customerRequestReason(reason)}
              </option>)}
            </select>
          </CaseField>
          <CaseField label="What did they ask for?">
            <select name="requestedResolution" required defaultValue="" className={caseInput}>
              <option value="" disabled>Choose one</option>
              <option value="refund">Refund</option>
              <option value="replacement">Replacement</option>
            </select>
          </CaseField>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" name="originalSealIntact" className="size-4 shrink-0"/>
            The customer confirmed the original seal is unbroken.
          </label>
        </> : <>
          <CaseField label="What is the complaint about?">
            <select name="category" required defaultValue="" className={caseInput}>
              <option value="" disabled>Choose a topic</option>
              {['product','delivery','seller','refund','service','safety','other'].map(value =>
                <option key={value} value={value}>{customerRequestReason(value)}</option>)}
            </select>
          </CaseField>
          <CaseField label="Short title" issue={issue} hint="Use 5 to 200 characters.">
            <input name="subject" required minLength={5} maxLength={200} className={caseInput}/>
          </CaseField>
        </>}
        <CaseField label="What did the customer say?" issue={issue} hint="Describe the problem and the help they asked for. Use 20 to 2,000 characters.">
          <textarea name="detail" required rows={4} minLength={20} maxLength={2000} className={caseInput}/>
        </CaseField>
        <CaseField label="Customer’s language">
          <select name="locale" className={caseInput}><option value="en-NP">English</option><option value="ne-NP">Nepali</option></select>
        </CaseField>
        {catalog.config && <ConfiguredFields config={catalog.config} baseKeys={baseKeys}/>}
        <p className="text-sm text-muted-foreground">Saving opens a case for review. It won’t issue a refund or send a replacement.</p>
        <CaseFormHelp catalog={catalog}/>
        <button type="submit" disabled={!catalog.canSubmit} className={caseButton}>{isReturn ? 'Save return request' : 'Save complaint'}</button>
      </fieldset>
    </form>
    <CaseSaveStatus command={command}/>
  </section>;
}
