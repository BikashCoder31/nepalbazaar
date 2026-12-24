'use client';
import { askBeforeChange } from '@/components/ui/ask-before-change';
import { FormGuide } from '@/components/forms/form-guide';
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ConfiguredFields, focusConfiguredField } from '@/components/forms/configured-fields';
import { usePublishedFormConfig } from '@/components/forms/form-config-client';
import { configuredJsonPayload, readConfiguredSubmission } from '@/lib/forms/client-submission';
import { clearSessionAttempt, getOrCreateSessionAttempt, hasSessionAttempt, sessionAttemptKey } from '@/lib/forms/client-attempt';
const subscribeToAttempts = () => () => undefined;
export function ReviewModerationActions({
  id,
  status,
  replyVersion,
}: {
  id: string;
  status: string;
  replyVersion?: number;
}) {
  const router = useRouter();
  const catalog = usePublishedFormConfig('staff.review-moderation');
  const formRef = useRef<HTMLFormElement>(null);
  const keyFor = (action: string) => sessionAttemptKey('staff.review-moderation', `${id}:${replyVersion ?? 'review'}:${action}`);
  const [, updateAttemptNotice] = useState(0);
  const attemptSnapshot = useSyncExternalStore(subscribeToAttempts,
    () => JSON.stringify(Object.fromEntries(['publish', 'reject', 'hide'].map((action) => [action, hasSessionAttempt(keyFor(action))]))),
    () => '{}');
  const attempts = JSON.parse(attemptSnapshot) as Record<string, boolean>;
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const fieldId = useId();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const item = replyVersion ? 'reply' : 'review';
  useEffect(() => {
    const invalid = Object.keys(fieldErrors)[0];
    if (invalid && !pending && formRef.current) focusConfiguredField(formRef.current, invalid);
  }, [fieldErrors, pending]);
  async function act(action: 'publish' | 'reject' | 'hide') {
    if (!catalog.canSubmit || !catalog.config || !formRef.current) { setError(catalog.message || 'This form could not load. Refresh the page and try again.'); return; }
    if (!formRef.current.reportValidity()) return;
    if (note.trim().length < 8 || note.trim().length > 1000) { setError('Write your reason in 8 to 1,000 characters.'); return; }
    setFieldErrors({});
    setPending(true);
    setError('');
    try {
      const configured = readConfiguredSubmission(formRef.current, catalog.config, ['action', 'note', 'version', 'idempotencyKey', 'formVersion']);
      const payload = { action, note, ...(replyVersion ? { version: replyVersion } : {}),
        ...configuredJsonPayload(catalog.config, configured.answers, ['action', 'note', 'version', 'idempotencyKey', 'formVersion']) };
      const url = '/api/admin/reviews/' + encodeURIComponent(id) + (replyVersion ? '/reply' : '');
      const attemptKey = keyFor(action);
      const requestId = getOrCreateSessionAttempt(attemptKey);
      updateAttemptNotice((current) => current + 1);
      const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...payload, idempotencyKey: requestId }) });
      const result = (await response.json().catch(() => null)) as { ok?: boolean; error?: string; code?: string; fieldId?: string } | null;
      if (result?.code === 'stale_version') catalog.handleSubmissionResponse(response, result.code);
      if (!response.ok) {
        if (typeof result?.fieldId === 'string' && catalog.config.fields.some(field => field.id === result.fieldId && field.status === 'active')) {
          setFieldErrors({ [result.fieldId]: result.error || 'Check this answer and try again.' });
          return;
        }
        throw new Error(result?.error || 'We could not save your decision. Check the review and try again.');
      }
      if (result?.ok !== true) throw new Error('We could not confirm the change. Check the review before trying again.');
      clearSessionAttempt(attemptKey);
      updateAttemptNotice((current) => current + 1);
      setNote('');
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'We could not save your decision. Check the review and try again.');
    } finally {
      setPending(false);
    }
  }
  if (status !== 'pending' && status !== 'published')
    return (
      <p className="mt-4 text-sm text-muted-foreground">
        This {item} is {status === 'hidden' ? 'hidden' : status === 'rejected' ? 'rejected' : 'closed'}. No further action is needed.
      </p>
    );
  return (
    <form ref={formRef} data-form-id="staff.review-moderation" className="mt-4" onSubmit={(event) => event.preventDefault()}>
      <FormGuide formId="staff.review-moderation" />
      <fieldset disabled={pending || !catalog.canSubmit} className="min-w-0">
      <Label htmlFor={fieldId}>Reason for your decision</Label>
      <p id={fieldId + '-hint'} className="mt-1 text-sm text-muted-foreground">
        Write 8 to 1,000 characters. Keep private details out of your note.
      </p>
      <Input
        id={fieldId}
        aria-describedby={fieldId + '-hint'}
        required
        className="mt-2"
        value={note}
        onChange={(event) => setNote(event.target.value)}
        minLength={8}
        maxLength={1000}
      />
      {catalog.config ? <ConfiguredFields errors={fieldErrors} config={catalog.config} baseKeys={['action', 'note', 'version', 'idempotencyKey', 'formVersion']} /> : null}
      {catalog.message ? <p role="alert" className="mt-2 text-sm text-destructive">{catalog.message}</p> : null}
      {error ? (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <p className="mt-3 text-sm text-muted-foreground">
        {status === 'pending'
          ? `Publish shows this ${item}${replyVersion ? '' : ' and its photos'} in the shop. Reject keeps it private.`
          : `Hide removes this ${item} from the shop and keeps the record for staff.`}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        {status === 'pending' ? (
          <>
            <Button
              type="button"
              size="workspace"
              disabled={pending || note.trim().length < 8}
              onClick={() => void act('publish')}
            >
              Publish {replyVersion ? 'reply' : 'review'}
            </Button>
            <Button
              type="button"
              size="workspace"
              variant="outline"
              disabled={pending || note.trim().length < 8}
              onClick={() => void act('reject')}
            >
              Reject {replyVersion ? 'reply' : 'review'}
            </Button>
          </>
        ) : (
          <Button
            type="button"
            size="workspace"
            variant="outline"
            disabled={pending || note.trim().length < 8}
            onClick={() => void act('hide')}
          >
            Hide {replyVersion ? 'reply' : 'review'}
          </Button>
        )}
      </div>
      {!pending && catalog.canSubmit && note.trim().length < 8 && (
        <button type="button" className="min-h-11 text-sm font-semibold text-primary underline"
          onClick={() => document.getElementById(fieldId)?.focus()}>
          Write at least 8 characters for your reason
        </button>
      )}
    </fieldset>
    {!pending && !Object.keys(fieldErrors).length && Object.entries(attempts).filter(([, present]) => present).map(([action]) => <div key={action} className="mt-3 space-y-2 text-sm">
      <p>Your earlier choice to {action} this {item} may have gone through. Check the record before trying again.</p>
      <Button type="button" size="workspace" variant="outline" disabled={pending} onClick={async () => {
        if (!(await askBeforeChange('Your earlier decision may be saved. Have you checked the record and ruled out a duplicate?'))) return;
        clearSessionAttempt(keyFor(action));
        updateAttemptNotice((current) => current + 1);
        setError('');
        if (catalog.status === 'stale') catalog.refresh();
      }}>Start a new attempt to {action}</Button>
    </div>)}
    </form>
  );
}
