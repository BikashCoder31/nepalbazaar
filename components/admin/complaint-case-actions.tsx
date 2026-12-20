'use client';
import {ACTOR_INTENT_HEADER} from '@/lib/http/actor-intent';

import { FormGuide } from '@/components/forms/form-guide';
import {useOwnedFormScope} from '@/components/forms/use-owned-form-scope';
import { useRouter } from 'next/navigation';
import {cloneElement,useId,useRef,useState} from 'react';
import { ConfiguredFields, focusConfiguredField } from '@/components/forms/configured-fields';
import { usePublishedFormConfig } from '@/components/forms/form-config-client';
import { configuredJsonPayload, readConfiguredSubmission } from '@/lib/forms/client-submission';
import { clearSessionAttempt, getOrCreateSessionAttempt, sessionAttemptKey } from '@/lib/forms/client-attempt';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

import type { ComplaintAdminAction } from '@/lib/db/repositories/complaints';

const choices: Record<ComplaintAdminAction, {label: string; help: string; button: string}> = {
  investigate: {
    label: 'Reply to customer',
    help: 'Share an update. The complaint stays under review.',
    button: 'Send reply',
  },
  request_customer: {
    label: 'Ask the customer a question',
    help: 'The customer can reply in their order. The case will wait for their answer.',
    button: 'Send question',
  },
  resolve: {
    label: 'Mark as resolved',
    help: 'Explain what fixed the problem. This only updates the complaint. No money moves and delivery stays the same.',
    button: 'Send reply and resolve',
  },
  assign_to_me: {
    label: 'Assign to me',
    help: 'You will own the next step. This sends an update and leaves the case open.',
    button: 'Send update and assign to me',
  },
  escalate: {
    label: 'Ask Super Admin to review',
    help: 'Tell the customer why a Super Admin needs to review this complaint.',
    button: 'Send update and escalate',
  },
  close: {
    label: 'Close resolved complaint',
    help: 'Send a final message. You cannot reopen a closed complaint.',
    button: 'Send final reply and close',
  },
  reopen: {
    label: 'Reopen for review',
    help: 'Explain why this complaint needs another review. It will return to the open list.',
    button: 'Send reply and reopen',
  },
};

function caseActions(status: string): ComplaintAdminAction[] {
  switch (status) {
    case 'closed': return [];
    case 'resolved': return ['close','reopen'];
    case 'open': return ['investigate','resolve','assign_to_me','escalate'];
    case 'waiting_customer': return ['investigate','resolve','escalate'];
    case 'investigating':
    case 'assigned':
    case 'escalated':
      return ['investigate','request_customer','resolve','assign_to_me','escalate'];
    default: return [];
  }
}

type Props={actorId:string;id:string;status:string};
export function ComplaintCaseActions(props:Props){
  const scope=useOwnedFormScope(JSON.stringify([props.actorId,props.id]));
  return <ScopedComplaintCaseActions key={scope.key} {...props} isCurrent={scope.isCurrent}/>;
}
function ScopedComplaintCaseActions({
  actorId,isCurrent,
  id,
  status,
}:Props&{isCurrent:()=>boolean}) {
  const router = useRouter();
  const actionId=useId();
  const catalog = usePublishedFormConfig('staff.complaint-case-action');
  const formRef = useRef<HTMLFormElement>(null);
  const actions = caseActions(status);
  const [selected, setSelected] = useState<ComplaintAdminAction>('investigate');
  const action = actions.includes(selected) ? selected : actions[0];
  const [useReply, setUseReply] = useState(true);
  const [saved, setSaved] = useState(false);
  const [note, setNote] = useState('');
  const [messageEn, setMessageEn] = useState('');
  const [resolutionEn, setResolutionEn] = useState('');
  const [failedAttemptKey, setFailedAttemptKey] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [accessDenied,setAccessDenied]=useState(false);
  if(accessDenied)return <section role="alert" className="space-y-3 rounded border p-4"><p>The current account or case access changed. Private complaint fields are hidden.</p><Button type="button" onClick={()=>window.location.reload()}>Reload current case</Button></section>;
  if (!action) return <output className="block text-sm text-muted-foreground">
    {status === 'closed' ? 'This complaint is closed. You can still read its history.' : 'Refresh to check the current case status.'}
  </output>;
  const choice = choices[action];
  const missing = messageEn.trim().length < 8 ? 'customer message'
    : action === 'resolve' && !useReply && resolutionEn.trim().length < 8 ? 'resolution'
    : note.trim().length < 8 ? 'internal case note' : null;
  async function submit() {
    if(!isCurrent() || pending || missing)return;
    if (!catalog.canSubmit || !catalog.config || !formRef.current) {
      setError(catalog.message || 'Complaint form configuration is unavailable.');
      return;
    }
    setPending(true);
    setError('');
    setFailedAttemptKey(null);
    let attemptKey: string | null = null;
    try {
      const builtIns = ['action', 'note', 'publicMessageEn', 'publicMessageNe',
        'resolutionEn', 'resolutionNe', 'idempotencyKey', 'formVersion'];
      const configured = readConfiguredSubmission(formRef.current, catalog.config, builtIns);
      attemptKey = sessionAttemptKey('staff.complaint-case-action', JSON.stringify([actorId,id,action]));
      const requestId = getOrCreateSessionAttempt(attemptKey);
      const resolution = action === 'resolve' ? (useReply ? messageEn : resolutionEn) : undefined;
      const response = await fetch(
        `/api/admin/complaints/${encodeURIComponent(id)}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', [ACTOR_INTENT_HEADER]: actorId },
          body: JSON.stringify({
            action,
            note,
            publicMessageEn: messageEn,
            publicMessageNe: messageEn,
            resolutionEn: resolution,
            resolutionNe: resolution,
            sourceFormId: 'staff.complaint-case-action',
            ...configuredJsonPayload(catalog.config, configured.answers, builtIns),
            idempotencyKey: requestId,
          }),
        },
      );
      const result = (await response.json().catch(() => null)) as { ok?: boolean; error?: string; code?: string; fieldId?: string } | null;
      if(!isCurrent())return;
      if(response.status===401||response.status===403){setNote('');setMessageEn('');setResolutionEn('');formRef.current?.reset();setAccessDenied(true);router.refresh();throw new Error('The current account or case access changed. Reopen this original record.');}
      if (result?.code === 'stale_version') catalog.handleSubmissionResponse(response, result.code);
      if (!response.ok && result?.fieldId && formRef.current) {
        const fieldId = result.fieldId;
        requestAnimationFrame(() => {
          if (isCurrent() && formRef.current) focusConfiguredField(formRef.current, fieldId);
        });
      }
      if (!response.ok)
        throw new Error(result?.error || 'Complaint could not be updated.');
      if (result?.ok !== true) throw new Error('The complaint action could not be confirmed. Retry the same attempt.');
      clearSessionAttempt(attemptKey);
      setMessageEn('');
      setNote('');
      setResolutionEn('');
      setUseReply(true);
      setSelected('investigate');
      formRef.current?.reset();
      setSaved(true);
      router.refresh();
    } catch (cause) {
      if(!isCurrent())return;
      setFailedAttemptKey(attemptKey);
      setError(
        cause instanceof Error
          ? cause.message
          : 'Complaint could not be updated.',
      );
    } finally {
      if(isCurrent())setPending(false);
    }
  }
  return (
    <form ref={formRef} data-form-id="staff.complaint-case-action" className="min-w-0 space-y-3"
      onChange={() => setSaved(false)}
      onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      {saved && <output className="block rounded-lg bg-emerald-50 p-3 text-sm text-emerald-950">
        Update saved. The customer can read your message in their order.
      </output>}
      <fieldset disabled={pending} className="min-w-0 space-y-3">
        <div className="space-y-2">
          <Label htmlFor={actionId}>What do you want to do?</Label>
          <select id={actionId} aria-describedby={actionId+'-effect'}
            value={action} onChange={(event) => setSelected(event.target.value as ComplaintAdminAction)}
            className="min-h-11 w-full min-w-0 rounded-lg border bg-background px-3 text-sm font-semibold"
          >
            {actions.map(value => <option key={value} value={value}>{choices[value].label}</option>)}
          </select>
          <p id={actionId+'-effect'} className="text-sm leading-6 text-muted-foreground">
            {action === 'investigate' && status === 'waiting_customer'
              ? 'This resumes the review. The customer will no longer see a request for their reply.'
              : action === 'investigate' && status === 'open'
                ? 'Send an update to start the review. If you need more details, you can then choose “Ask the customer a question”.'
                : choice.help}
          </p>
        </div>
        <Field label="Customer message" hint="The customer and any seller linked to this complaint can read this." tone="customer">
          <Textarea value={messageEn} required onChange={(event) => setMessageEn(event.target.value)}
            placeholder={action === 'resolve' ? 'Explain how you solved the problem.' :
              action === 'request_customer' ? 'What do you need the customer to tell you?' : 'What did you find? What happens next?'}
            minLength={8} maxLength={1000} className="min-h-24 bg-white" />
        </Field>
        {action === 'resolve' && <>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" checked={useReply} onChange={event=>setUseReply(event.target.checked)} />
            Use this customer message as the resolution
          </label>
          {!useReply && <Field label="Resolution" hint="The customer and any linked seller can read this too." tone="customer">
            <Textarea value={resolutionEn} required onChange={(event)=>setResolutionEn(event.target.value)}
              minLength={8} maxLength={1000} className="bg-white" />
          </Field>}
        </>}
        <Field label="Internal case note" hint="Private. Only staff can read this." tone="private">
          <Textarea value={note} required onChange={(event)=>setNote(event.target.value)}
            placeholder="What did you check or decide?" minLength={8} maxLength={2000} className="bg-white" />
        </Field>
        {catalog.config ? <ConfiguredFields config={catalog.config} baseKeys={['action', 'note',
          'publicMessageEn', 'publicMessageNe', 'resolutionEn', 'resolutionNe',
          'idempotencyKey', 'formVersion']} /> : null}
      </fieldset>
      {catalog.message ? <p role="alert" className="text-sm text-destructive">{catalog.message}</p> : null}
      {error ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      ) : null}
      {failedAttemptKey ? <Button type="button" variant="outline" disabled={pending}
        onClick={() => {
          if (!window.confirm('This case action may already have succeeded. Check its latest history before starting a new attempt, which could duplicate the action. Continue?')) return;
          clearSessionAttempt(failedAttemptKey);
          if (catalog.status === 'stale') catalog.refresh();
          setFailedAttemptKey(null);
          setError('New attempt ready. Review the latest case history before submitting again.');
        }}>Start a new attempt</Button> : null}
      <p id={actionId+'-required'} className="text-sm text-muted-foreground" aria-live="polite">
        {missing ? 'Write at least 8 characters in the '+missing+'.' :
          !catalog.canSubmit ? 'Wait for this form to load before sending.' : 'Check the customer message before sending.'}
      </p>
      <Button size="workspace" variant="workspace-primary" type="submit" className="w-full"
        aria-describedby={actionId+'-required'} disabled={pending || !catalog.canSubmit || Boolean(missing)}>
        {pending ? 'Saving…' : choice.button}
      </Button>
      <details>
        <summary className="min-h-11 cursor-pointer content-center text-sm font-medium">Help with this form</summary>
        <FormGuide formId="staff.complaint-case-action" />
      </details>
    </form>
  );
}
function Field({
  label,
  hint,
  tone,
  children,
}: {
  label: string;
  hint: string;
  tone?: 'private' | 'customer';
  children: React.ReactElement<{id?:string;'aria-describedby'?:string}>;
}) {
  const generatedId=useId(),controlId=children.props.id??generatedId;
  return (
    <div className={'space-y-2 ' + (tone === 'private' ? 'rounded-xl bg-amber-50 p-3' :
      tone === 'customer' ? 'rounded-xl bg-emerald-50 p-3' : '')}>
      <Label htmlFor={controlId}>{label}</Label>
      <p className="text-sm" id={controlId+'-hint'}>{hint}</p>
      {cloneElement(children,{id:controlId,'aria-describedby':controlId+'-hint'})}
    </div>
  );
}
