'use client';
import { askBeforeChange } from '@/components/ui/ask-before-change';
import { FormGuide } from '@/components/forms/form-guide';
import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { ConfirmOperation } from '@/components/admin/confirm-operation';
import { sendJson } from '@/lib/http/client-request';
import { clearSessionAttempt, getOrCreateSessionAttempt, hasSessionAttempt, sessionAttemptKey } from '@/lib/forms/client-attempt';
import { ConfiguredFields, focusConfiguredField } from '@/components/forms/configured-fields';
import { usePublishedFormConfig } from '@/components/forms/form-config-client';
import { configuredJsonPayload, readConfiguredSubmission } from '@/lib/forms/client-submission';

const BASE_KEYS=['action','note','requestId'];

export function PrivacyActions({
  id,
  canDecide,
  status,
  requestType,
  assignedToCurrentStaff,
}: {
  id: string;
  canDecide: boolean;
  status: string;
  requestType: string;
  assignedToCurrentStaff: boolean;
}) {
  const router=useRouter();
  const [pending,setPending]=useState(false),[error,setError]=useState('');
  const decisionKey=sessionAttemptKey('staff.privacy-action',id);
  const exportKey=sessionAttemptKey('staff.privacy-export',id);
  const eraseKey=sessionAttemptKey('staff.privacy-erase',id);
  const [decisionRetry,setDecisionRetry]=useState(false),[exportRetry,setExportRetry]=useState(false),[eraseRetry,setEraseRetry]=useState(false);
  useEffect(() => { const timer = window.setTimeout(() => { setDecisionRetry(hasSessionAttempt(decisionKey)); setExportRetry(hasSessionAttempt(exportKey)); setEraseRetry(hasSessionAttempt(eraseKey)); }, 0); return () => window.clearTimeout(timer); }, [decisionKey, exportKey, eraseKey]);
  const catalog=usePublishedFormConfig('staff.privacy-action');
  const [fieldError,setFieldError]=useState('');
  const formRef = useRef<HTMLFormElement>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const decisionPayload=useRef<ReturnType<typeof configuredJsonPayload>|null>(null);
  const [action, setAction] = useState('assign');
  const [note, setNote] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [done, setDone] = useState(false);
  const [exportPending, setExportPending] = useState(false);
  const [exportError, setExportError] = useState('');
  const [exportDone, setExportDone] = useState(false);
  const [eraseConfirm, setEraseConfirm] = useState(false);
  const [eraseDone, setEraseDone] = useState(false);
  const fieldId = useId();
  const customerCanRead = action === 'reject' || action === 'complete';
  const decisionLabel = action === 'approve' ? 'Approve request' : action === 'reject' ? 'Reject request' : 'Mark complete';
  useEffect(() => {
    const invalid = Object.keys(fieldErrors)[0];
    if (invalid && !pending && !confirm && formRef.current) focusConfiguredField(formRef.current, invalid);
  }, [fieldErrors, pending, confirm]);
  async function save() {
    if (!decisionPayload.current) return;
    setDone(false);
    if(pending)return;
    setPending(true);setError('');
    try{
      const requestId=getOrCreateSessionAttempt(decisionKey);setDecisionRetry(true);
      const response=await fetch('/api/admin/privacy/'+encodeURIComponent(id),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action,note,...decisionPayload.current,requestId})});
      const result=await response.json().catch(()=>null) as {error?:string;code?:string;ok?:boolean;fieldId?:string}|null;
      if (!response.ok) {
        if (response.status === 409 && result?.code === 'stale_version') catalog.handleSubmissionResponse(response, result.code);
        if (typeof result?.fieldId === 'string' && catalog.config?.fields.some(field => field.id === result.fieldId && field.status === 'active')) {
          setConfirm(false);
          setFieldErrors({ [result.fieldId]: result.error || 'Check this answer and try again.' });
          return;
        }
        throw new Error(result?.error || 'We could not save the decision. Check the request and try again.');
      }
      if(result?.ok!==true)throw new Error('We could not confirm the change. Check the request before trying again.');
      clearSessionAttempt(decisionKey);setDecisionRetry(false);
      setNote('');
      setConfirm(false);
      setDone(true);
      decisionPayload.current=null;
      router.refresh();
    }catch(cause){setError(cause instanceof Error?cause.message:'We could not save the decision. Check the request and try again.');}
    finally{setPending(false);}
  }
  async function exportAnswers() {
    if (exportPending) return;
    setExportPending(true);
    setExportError('');
    setExportDone(false);
    try {
      const requestId=getOrCreateSessionAttempt(exportKey);setExportRetry(true);
      const result = await sendJson<{ answers: unknown[] }>(
        '/api/admin/privacy/' + encodeURIComponent(id), 'POST',
        { action: 'export_answers', requestId },
        'We could not prepare the file. Check the request and try again.',
      );
      const blob = new Blob([JSON.stringify({ formAnswers: result.answers }, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `form-answers-${id}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      clearSessionAttempt(exportKey);setExportRetry(false);
      setExportDone(true);
    } catch (cause) {
      setExportError(cause instanceof Error ? cause.message : 'We could not prepare the file. Check the request and try again.');
    } finally { setExportPending(false); }
  }
  async function eraseAnswers() {
    if(pending)return;
    setEraseDone(false);
    setPending(true);setError('');
    try{
      const requestId=getOrCreateSessionAttempt(eraseKey);setEraseRetry(true);
      await sendJson('/api/admin/privacy/'+encodeURIComponent(id),'POST',{action:'erase_answers',requestId},'We could not delete the profile answers. Check which records must be kept.');
      clearSessionAttempt(eraseKey);setEraseRetry(false);
      setEraseConfirm(false);
      setEraseDone(true);
      router.refresh();
    }catch(cause){setError(cause instanceof Error?cause.message:'We could not delete the profile answers. Check which records must be kept.');}
    finally{setPending(false);}
  }
  if (status === 'completed' || status === 'rejected')
    return (
      <div className="mt-4 text-sm text-muted-foreground">
        <p>This request is closed. Staff can still check the history.</p>
        <Link className="section-link underline" href={`/admin/staff-form-history?kind=privacy-action&id=${encodeURIComponent(id)}`}>View past decisions</Link>
      </div>
    );
  return (
    <div className="mt-5">
      <Link className="section-link underline" href={`/admin/staff-form-history?kind=privacy-action&id=${encodeURIComponent(id)}`}>View past decisions</Link>
      {status !== 'approved' && requestType === 'deletion' && !canDecide && (
        <p className="mt-2 text-sm">Ask a Super Admin to handle this request before saving. Only the assigned Super Admin can delete answers.</p>
      )}
      {status === 'approved' && !assignedToCurrentStaff && requestType === 'access' && (
        <p className="mt-2 text-sm">Only the staff member handling this request can download the answers.</p>
      )}
      {status === 'approved' && (!assignedToCurrentStaff || !canDecide) && requestType === 'deletion' && (
        <p className="mt-2 text-sm">Only the Super Admin assigned to this request can delete profile answers.</p>
      )}
      {status === 'approved' && assignedToCurrentStaff && requestType === 'access' ? (
        <div className="mb-5 rounded-xl border p-4">
          <p className="text-sm text-muted-foreground">Download a private file of the customer’s saved form answers. Check the file before sharing it. The request stays open.</p>
          <Button variant="workspace-primary" size="workspace" className="mt-3" type="button" disabled={exportPending} onClick={() => void exportAnswers()}>
            {exportPending ? 'Preparing…' : 'Download form answers'}
          </Button>
          {exportError ? <p role="alert" className="mt-2 text-sm text-destructive">{exportError}</p> : null}
          {exportDone ? <output aria-live="polite" className="mt-2 block text-sm">File prepared. Check your downloads. The request is still open.</output> : null}
          {exportRetry && !exportPending?<div className="mt-3 space-y-2 text-sm"><p>You may already have this file. Check your downloads before trying again.</p><Button size="workspace" type="button" variant="workspace-outline" disabled={exportPending} onClick={async ()=>{if(!(await askBeforeChange('You may already have this private file. Start a new download attempt?')))return;clearSessionAttempt(exportKey);setExportRetry(false);setExportError('');}}>Start a new download attempt</Button></div>:null}
        </div>
      ) : null}
      {status === 'approved' && assignedToCurrentStaff && requestType === 'deletion' && canDecide ? (
        <div className="mb-5 rounded-xl border p-4">
          <p className="text-sm text-muted-foreground">Check which records you must keep. You can only delete saved profile answers that are free of legal holds. Seller, delivery, order and case records stay in place.</p>
          <Button size="workspace" type="button" variant="workspace-destructive" disabled={pending} onClick={() => setEraseConfirm(true)}>Delete profile answers</Button>
          {eraseDone ? <output aria-live="polite" className="mt-2 block text-sm">The deletion step is done. Other records are unchanged. The request is still open.</output> : null}
          {eraseRetry && !pending?<div className="mt-3 space-y-2 text-sm"><p>The answers may already be gone. Check the history before trying again.</p><Button size="workspace" type="button" variant="workspace-outline" disabled={pending} onClick={async ()=>{if(!(await askBeforeChange('This may repeat a deletion. Have you checked the request history?')))return;clearSessionAttempt(eraseKey);setEraseRetry(false);setError('');}}>Start a new deletion attempt</Button></div>:null}
        </div>
      ) : null}
      <form
        ref={formRef}
        data-form-id="staff.privacy-action"
        onSubmit={(event) => {
          event.preventDefault();
          if (!catalog.config || !catalog.canSubmit || note.trim().length < 8) return;
          setFieldErrors({});
          setError('');
          try {
            const submission=readConfiguredSubmission(event.currentTarget,catalog.config,BASE_KEYS);
            decisionPayload.current=configuredJsonPayload(catalog.config,submission.answers,BASE_KEYS);
            setFieldError('');
          } catch(cause) {
            setFieldError(cause instanceof Error?cause.message:'Check your answers and try again.');
            return;
          }
          if (action === 'approve' || customerCanRead)
            setConfirm(true);
          else void save();
        }}
      >
        <FormGuide formId="staff.privacy-action" />

        <fieldset disabled={pending||!catalog.canSubmit} className="grid min-w-0 gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor={fieldId + '-action'}>Next action</Label>
            <select
              id={fieldId + '-action'}
              aria-describedby={fieldId + '-effect'}
              className="mt-2 min-h-11 w-full min-w-0 rounded-lg border bg-background px-3 py-2"
              value={action}
              onChange={(event) => setAction(event.target.value)}
            >
              <option value="assign">Mark as under review</option>
              <option value="request_information">
                Mark as needing more details
              </option>
              {canDecide ? (
                <>
                  <option value="approve">Approve request</option>
                  <option value="reject">Reject request</option>
                  <option value="complete">Mark complete</option>
                </>
              ) : null}
            </select>
            <p id={fieldId + '-effect'} className="mt-2 text-sm text-muted-foreground">
              {action === 'assign' && status === 'approved' ? 'This moves the approved request back to review. It will need approval again.'
                : action === 'assign' ? 'If no one is handling this request yet, it will go to you. Otherwise it stays with the same person.'
                : action === 'request_information' ? 'Contact the customer from the support inbox. Saving this step only updates the request.'
                : action === 'approve' ? 'Approval leaves the request open. Do the approved work separately.'
                : action === 'reject' ? 'This closes the request and shows your note to the customer.'
                : requestType === 'access' ? 'Download and check the requested information before closing this request.'
                : requestType === 'deletion' ? 'Complete the deletion step first. Records that must be kept can prevent closure.'
                : 'Finish the requested work before you close this request.'}
            </p>
          </div>
          <div>
            <Label htmlFor={fieldId + '-note'}>
              Note for this request
            </Label>
            <p id={fieldId + '-hint'} className={customerCanRead
              ? 'my-2 rounded-lg bg-amber-50 p-2 text-sm text-amber-950'
              : 'my-2 text-sm text-muted-foreground'}>
              {customerCanRead ? 'The customer will see this note. Explain your decision and leave out staff details.'
                : 'Staff only. Write what you checked and what happens next.'} Use 8 to 2,000 characters.
            </p>
            <Textarea
              id={fieldId + '-note'}
              aria-describedby={fieldId + '-hint'}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              required
              minLength={8}
              maxLength={2000}
            />
          </div>
          {catalog.config?<div className="sm:col-span-2"><ConfiguredFields errors={fieldErrors} config={catalog.config} baseKeys={BASE_KEYS}/></div>:null}
          {!catalog.canSubmit?<output aria-live="polite" className="sm:col-span-2 text-sm">{catalog.message||'Loading the form…'}</output>:null}
          <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
            <Button variant="workspace-primary" size="workspace" type="submit" disabled={pending || note.trim().length < 8}>
              {pending ? 'Saving…' : 'Save decision'}
            </Button>
            {!pending && catalog.canSubmit && note.trim().length < 8 && (
              <button type="button" className="min-h-11 text-sm font-semibold text-primary underline"
                onClick={() => document.getElementById(fieldId + '-note')?.focus()}>
                Write at least 8 characters in the note
              </button>
            )}
          </div>
        </fieldset>
      </form>
      {fieldError?<p role="alert" className="mt-3 text-sm text-destructive">{fieldError}</p>:null}
      {error && !confirm && !eraseConfirm ? (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {done ? (
        <output aria-live="polite" className="block mt-3 text-sm">Decision saved.</output>
      ) : null}
      {decisionRetry && !pending && !Object.keys(fieldErrors).length?<div className="mt-3 space-y-2 text-sm"><p>Your earlier decision may be saved. Check the history before trying again.</p><Button size="workspace" type="button" variant="workspace-outline" disabled={pending} onClick={async ()=>{if(!(await askBeforeChange('This may save your decision twice. Have you checked the request history?')))return;clearSessionAttempt(decisionKey);setDecisionRetry(false);setError('');if(catalog.status==='stale')catalog.refresh();}}>Start a new decision attempt</Button></div>:null}
      <ConfirmOperation workspace
        open={confirm}
        onOpenChange={setConfirm}
        title={decisionLabel + '?'}
        confirmLabel={decisionLabel}
        description={customerCanRead
          ? `This closes the request. The customer will see “${note.trim()}”`
          : 'Approval is saved in the request history. The request stays open. Staff still need to do the approved work.'}
        pending={pending}
        error={error}
        onConfirm={() => void save()}
      />
      <ConfirmOperation workspace
        open={eraseConfirm}
        onOpenChange={setEraseConfirm}
        title="Delete saved profile answers?"
        confirmLabel="Delete profile answers"
        description="This permanently deletes the profile answers the company can remove. The system checks for legal holds first. Other records stay in place and the request stays open."
        pending={pending}
        error={error}
        onConfirm={() => void eraseAnswers()}
      />
    </div>
  );
}
