'use client';
import { taskDuration, taskTime } from '@/lib/admin/task-time';
import {formText} from '@/lib/forms/form-text';
import {useRef,useState,type SyntheticEvent} from 'react';
import {ConfiguredFields} from '@/components/forms/configured-fields';
import {usePublishedFormConfig} from '@/components/forms/form-config-client';
import {configuredJsonPayload,readConfiguredSubmission} from '@/lib/forms/client-submission';
import {CaseField, CaseFormHelp, CaseSaveStatus, caseButton, caseInput, useCaseIssue} from './case-form-help';
import {useCaseCommand} from './use-case-command';
import {useOwnedFormScope} from '@/components/forms/use-owned-form-scope';
import type {AftercareSource,aftercareFollowup} from '@/lib/returns/followup';
const baseKeys=['sourceType','sourceId','ownerId','backupId','waitingFor','nextUpdateAt','nextAction','publicMessage','privateNote','newClarification','requestId','expectedRevision','formVersion','customAnswers','action','decision','outcome','responsibility','itemRefundPaisa','deliveryRefundPaisa','reference','restockQuantity','note','publicMessageEn','publicMessageNe','returnRequestId','refundId','amountPaisa','resolutionEn','resolutionNe','complaintId'];
type Props={sourceType:AftercareSource;source:NonNullable<Awaited<ReturnType<typeof aftercareFollowup>>>;actorId:string};
export function AftercareFollowupActions(props:Props){
 const scope=useOwnedFormScope(JSON.stringify([props.actorId,props.sourceType,props.source.id]));
 return <ScopedAftercareFollowupActions key={scope.key} {...props}/>;
}
function ScopedAftercareFollowupActions({sourceType,source,actorId}:Props){
 const formId=sourceType==='return_request'?'staff.return-case-action':'staff.complaint-case-action',catalog=usePublishedFormConfig(formId),ref=useRef<HTMLFormElement>(null),command=useCaseCommand(formId,actorId,sourceType+'-followup',source.id,`/api/admin/cases/followup?sourceType=${sourceType}&sourceId=${encodeURIComponent(source.id)}`,{onSuccess:()=>ref.current?.reset(),onResponse:(response,code)=>catalog.handleSubmissionResponse(response,code)});
 const open = !['resolved','closed','rejected'].includes(source.status);
 const clarifying = ['customer','seller'].includes(source.waitingFor) && source.clarificationAt != null;

  const {issue, flag, clear} = useCaseIssue();
  const [waitingFor, setWaitingFor] = useState(source.waitingFor);
  const asking = waitingFor === 'seller' || waitingFor === 'customer';
  const sameQuestion = asking && clarifying && source.waitingFor === waitingFor;
  const isBackup = actorId === source.backupId;

  async function submit(event:SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!open || isBackup || command.saved || command.busy || !catalog.canSubmit || !catalog.config) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const nextUpdateAt = Date.parse(formText(data, 'nextUpdateAt')+'+05:45');
    const now = Date.now();
    if (!Number.isSafeInteger(nextUpdateAt) || nextUpdateAt <= now)
      return flag(form, 'nextUpdateAt', 'Choose a future date and time in Nepal.');
    if (!asking && nextUpdateAt > now + 86_400_000)
      return flag(form, 'nextUpdateAt', 'Choose a time within the next 24 hours for staff or courier updates.');
    for (const [name, message] of [
      ['nextAction', 'Describe your next step in at least 10 characters.'],
      ['publicMessage', 'Write an update for the customer in at least 10 characters.'],
      ['privateNote', 'Tell staff what you checked in at least 10 characters.'],
    ]) {
      if (formText(data, name).trim().length < 10) return flag(form, name, message);
    }
    try {
      const configured = readConfiguredSubmission(form, catalog.config, baseKeys);
      await command.submit({
        sourceType, sourceId:source.id, ownerId:actorId, backupId:source.backupId,
        expectedRevision:String(source.revision), waitingFor:data.get('waitingFor'), nextUpdateAt,
        nextAction:data.get('nextAction'), publicMessage:data.get('publicMessage'),
        privateNote:data.get('privateNote'), newClarification:data.get('newClarification')==='on',
        ...configuredJsonPayload(catalog.config, configured.answers, baseKeys),
      });
    } catch {
      command.setMessage('We couldn’t read the form. Check your answers and refresh the form if needed.');
    }
  }

  if (command.accessDenied) return <CaseSaveStatus command={command}/>;
  return <section className="mt-4 min-w-0 space-y-4 rounded-xl border p-4">
    <h2 className="text-xl font-semibold">{open ? 'Plan the next update' : 'Past updates'}</h2>
    <div className="space-y-1 text-sm text-muted-foreground">
      <p>Received {taskTime(source.firstReceivedAt)}{open && source.firstReceivedAt <= source.now ? ' · Open for ' + taskDuration(source.now - source.firstReceivedAt) : ''}</p>
      {source.firstActionAt != null ? <p>First update on {taskTime(source.firstActionAt)}</p> : open && <p>Review by {taskTime(source.firstDueAt)}</p>}
      {open && <p>{source.ownerId === actorId ? 'You’re handling this case.' : source.ownerId ? 'Another staff member is handling this case.' : 'No one is handling this case yet.'}</p>}
      {source.nextUpdateAt != null && <p>{open ? 'Next update due' : 'Last update was due'} {taskTime(source.nextUpdateAt)}</p>}
      {open && clarifying && source.clarificationDueAt != null &&
        <p>Check for a reply from {source.waitingFor === 'customer' ? 'the customer' : 'the seller'} by {taskTime(source.clarificationDueAt)}
          {source.clarificationDueAt < source.now && <strong className="text-red-800"> · {taskDuration(source.now - source.clarificationDueAt)} overdue</strong>}
        </p>}
    </div>
    {open && <form ref={ref} data-form-id={sourceType==='return_request'?'staff.return-case-action':'staff.complaint-case-action'}
      aria-label="Plan the next update" onInput={() => {
        clear();
        if (!command.saved && !command.busy) command.setMessage('');
      }} onSubmit={submit}>
      <fieldset disabled={command.busy || command.saved || isBackup} className="min-w-0 space-y-4">
        <CaseField label="Who needs to act next?">
          <select name="waitingFor" className={caseInput} value={waitingFor} onChange={event => setWaitingFor(event.target.value)}>
            <option value="none">I can continue now</option>
            <option value="platform">Hastabazaar staff</option>
            <option value="carrier">The courier</option>
            <option value="customer">The customer</option>
            <option value="seller">The seller</option>
          </select>
        </CaseField>
        <CaseField label="Next update (Nepal time)" issue={issue}
          hint={asking ? 'Check for a reply after 24 hours. Review the case after 48 hours, even if no one replies.' : 'Choose a time within the next 24 hours.'}>
          <input type="datetime-local" name="nextUpdateAt" required className={caseInput}/>
        </CaseField>
        <CaseField label="What will you do next?" issue={issue} hint="Write the next step for staff. Use 10 to 1,500 characters.">
          <textarea name="nextAction" required minLength={10} maxLength={1500} rows={2} className={caseInput}/>
        </CaseField>
        {sameQuestion && <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" name="newClarification" className="size-4 shrink-0"/>
          I’m asking a new question. Start a new 48-hour reply period.
        </label>}
        <div className="min-w-0 rounded-xl bg-emerald-50 p-3">
          <CaseField label="Customer message" issue={issue} hint="The customer can read this. Tell them what happens next and when to expect news. Use 10 to 1,500 characters.">
            <textarea name="publicMessage" required rows={3} minLength={10} maxLength={1500} className={caseInput}/>
          </CaseField>
        </div>
        <div className="min-w-0 rounded-xl bg-amber-50 p-3">
          <CaseField label="Private staff note" issue={issue} hint="Only staff can read this. Write what you checked and why. Use 10 to 3,000 characters.">
            <textarea name="privateNote" required rows={3} minLength={10} maxLength={3000} className={caseInput}/>
          </CaseField>
        </div>
        {catalog.config && <ConfiguredFields config={catalog.config} baseKeys={baseKeys}/>}
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" required className="size-4 shrink-0"/>
          I’ll handle this case and update the customer.
        </label>
        {isBackup ? <p role="alert" className="text-sm text-destructive">
          You’re the backup for this case. Ask the staff member handling it to save the update, or ask a Super Admin for help.
        </p> : <>
          <CaseFormHelp catalog={catalog}/>
          <p className="text-sm">Saving assigns the case to you and adds your message to the customer’s order.</p>
        </>}
        <button type="submit" disabled={!catalog.canSubmit} className={caseButton}>Save update</button>
      </fieldset>
    </form>}
    <CaseSaveStatus command={command}/>
  </section>;
}
