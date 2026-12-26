'use client';

import { askBeforeChange } from '@/components/ui/ask-before-change';
import { FormGuide } from '@/components/forms/form-guide';
import { useRef, useState, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircle2, FilePenLine, Globe2, SearchCheck, XCircle } from 'lucide-react';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import type { ProductReviewAction } from '@/lib/db/repositories/products';
import { ConfiguredFields } from '@/components/forms/configured-fields';
import { usePublishedFormConfig } from '@/components/forms/form-config-client';
import { configuredJsonPayload, readConfiguredSubmission } from '@/lib/forms/client-submission';
import { clearSessionAttempt, getOrCreateSessionAttempt, hasSessionAttempt, sessionAttemptKey } from '@/lib/forms/client-attempt';
import { ProductReviewConfirmation } from './product-review-confirmation';
import { UnverifiedDiscountNotice } from './discount-omission-option';

const FORM_ID = 'staff.product-review';
const BASE_KEYS = ['action', 'reason', 'requestId', 'formVersion'];
// Hydrate the absent server snapshot; own attempt mutations rerender the client.
const subscribeToAttempt = () => () => undefined;

const definitions = {
  start_review: { label: 'Start review', title: 'Start reviewing this product?', description: 'The listing will move into active review.', variant: 'default', icon: SearchCheck },
  request_changes: { label: 'Ask for changes', title: 'Ask the seller to make changes?', description: 'The seller will receive your note and can resubmit the listing.', variant: 'outline', icon: FilePenLine },
  publish: { label: 'Publish product', title: 'Publish this product?', description: 'The product will be visible when its seller meets the listing requirements. Ordering remains unavailable until commercial checks are complete.', variant: 'default', icon: Globe2 },
  unpublish: { label: 'Unpublish product', title: 'Unpublish this product?', description: 'The product will leave the storefront and return to review. Existing orders remain unchanged.', variant: 'destructive', icon: XCircle },
  reject: { label: 'Reject…', title: 'Reject this product?', description: 'This closes the listing review and saves your reason.', variant: 'destructive', icon: XCircle },
} as const;

type DialogAction = keyof typeof definitions;
type Definition = (typeof definitions)[DialogAction] & { action: DialogAction };

export function ProductReviewActions({ productId, status, desk, canUnpublish = false, canPublish = false, originalPricePaisa }: { desk?: boolean; productId: string; status: string; canUnpublish?: boolean; canPublish?: boolean; originalPricePaisa?: number | null }) {
  const router = useRouter();
  const catalog = usePublishedFormConfig(FORM_ID);
  const formRef = useRef<HTMLFormElement>(null);
  const fingerprint = useRef<string | null>(null);
  const attemptKey = sessionAttemptKey(FORM_ID, productId);
  const [, setAttemptRevision] = useState(0);
  const attemptPresent = useSyncExternalStore(subscribeToAttempt,
    () => hasSessionAttempt(attemptKey), () => false);
  const [reason, setReason] = useState('');
  const [selected, setSelected] = useState<Definition | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [reviewedAll, setReviewedAll] = useState(false);
  const canOmitDiscount = status === 'under_review' && typeof originalPricePaisa === 'number' && originalPricePaisa > 0;
  const actions: DialogAction[] =
    status === 'submitted'
      ? ['start_review']
      : status === 'under_review'
        ? ['request_changes', 'reject']
        : status === 'approved'
          ? (canPublish ? ['publish'] : [])
          : status === 'published' && canUnpublish ? ['unpublish'] : [];

  if (actions.length === 0) return <p className="text-sm leading-6 text-muted-foreground">No review action is available for this product status.</p>;

  function prepare(action: DialogAction) {
    setError('');
    if (action !== 'start_review' && reason.trim().length < 8) {
      setError('Add a clear review note of at least 8 characters first.');
      return;
    }
    setSelected({ action, ...definitions[action] });
  }

  async function submit(action: ProductReviewAction) {
    if (action === 'approve' && !reviewedAll) return;
    if (!catalog.canSubmit || !catalog.config || !formRef.current) {
      setError(catalog.message || 'Form configuration is unavailable.'); return;
    }
    setPending(true);
    setError('');
    try {
      const configured = readConfiguredSubmission(formRef.current, catalog.config, BASE_KEYS);
      const approvalReason = action === 'approve' && reason.trim().length < 8
        ? ['Reviewed all product details.', reason.trim()].filter(Boolean).join(' ')
        : reason;
      const payload = { action, reason: approvalReason,
        ...(action === 'approve' && canOmitDiscount ? { omitOriginalPricePaisa: originalPricePaisa } : {}),
        ...configuredJsonPayload(catalog.config, configured.answers, BASE_KEYS) };
      const currentFingerprint = JSON.stringify(payload);
      if (fingerprint.current && fingerprint.current !== currentFingerprint)
        throw new Error('This differs from the prior attempt. Check its outcome, then explicitly start a new attempt.');
      const requestId = getOrCreateSessionAttempt(attemptKey);
      setAttemptRevision((revision) => revision + 1); fingerprint.current = currentFingerprint;
      const response = await fetch(`/api/admin/products/${encodeURIComponent(productId)}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, requestId }),
      });
      const result = (await response.json().catch(() => null)) as { status?: unknown; error?: string; code?: string } | null;
      if (result?.code === 'stale_version') catalog.handleSubmissionResponse(response, result.code);
      if (!response.ok) throw new Error(result?.error || 'Product review failed.');
      const expectedStatus = { start_review: 'under_review', request_changes: 'needs_changes',
        approve: 'approved', publish: 'published', unpublish: 'under_review', reject: 'rejected' }[action];
      if (result?.status !== expectedStatus)
        throw new Error('The response could not confirm this product action. Retry the same attempt.');
      clearSessionAttempt(attemptKey); setAttemptRevision((revision) => revision + 1); fingerprint.current = null;
      setSelected(null);
      setReason('');
      setReviewedAll(false);
      if(desk && action !== 'start_review') window.dispatchEvent(new Event('seller-desk-decided'));
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Product review failed.');
    } finally {
      setPending(false);
    }
  }

  return (
    <form ref={formRef} data-form-id={FORM_ID} className="space-y-4" onSubmit={(event) => event.preventDefault()}>
      <FormGuide formId={FORM_ID} />

      {status === 'under_review' && <fieldset disabled={pending} className="min-w-0 space-y-3">
        <ProductReviewConfirmation checked={reviewedAll} onChange={setReviewedAll} />
        <UnverifiedDiscountNotice count={canOmitDiscount ? 1 : 0} canOmit />
        <Button type="button" data-desk-action={desk ? 'approve' : undefined} className="min-h-11" disabled={!reviewedAll || !catalog.canSubmit} onClick={() => void submit('approve')}>
          <CheckCircle2 />{pending ? 'Saving…' : 'Approve product'}
        </Button>
      </fieldset>}

      {status !== 'submitted' ? (
        <div className="space-y-2"><label htmlFor="product-review-note" className="text-sm font-semibold">Review note</label><Textarea id="product-review-note" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={1000} rows={5} placeholder={status === 'approved' ? 'Record why this approved product is ready for publication.' : 'Optional for approval. Add a note to ask for changes.'} /><p className="text-xs text-muted-foreground">This note becomes part of the permanent audit history.</p></div>
      ) : null}
      {catalog.config ? <ConfiguredFields config={catalog.config} baseKeys={BASE_KEYS} /> : null}
      {catalog.message ? <p role="alert" className="text-sm text-destructive">{catalog.message}</p> : null}
      {attemptPresent ? <p className="text-xs text-muted-foreground">A prior product decision may have succeeded. Retry only identical details, or check its status before starting a new attempt.</p> : null}
      {attemptPresent ? <Button type="button" variant="outline" disabled={pending}
        onClick={async () => { if ((await askBeforeChange('A product decision may already have succeeded. Check its status first. Start a new request reference?'))) {
          clearSessionAttempt(attemptKey); setAttemptRevision((revision) => revision + 1); fingerprint.current = null; setError('');
          if (catalog.status === 'stale') catalog.refresh();
        } }}>Start a new attempt</Button> : null}
      {error ? <p role="alert" className="text-sm font-medium text-destructive">{error}</p> : null}
      <div className="flex flex-wrap gap-2">
        {actions.map((action) => { const definition = definitions[action]; const Icon = definition.icon; return <Button key={action} type="button" data-desk-action={desk?(action==='publish'?'approve':action==='request_changes'?'change':undefined):undefined} variant={definition.variant} className="h-auto min-h-11 max-w-full whitespace-normal" disabled={pending || !catalog.canSubmit} onClick={() => prepare(action)}><Icon />{definition.label}</Button>; })}
      </div>
      <AlertDialog open={Boolean(selected)} onOpenChange={(open) => !open && setSelected(null)}>
        <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>{selected?.title}</AlertDialogTitle><AlertDialogDescription>{selected?.description}</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel><AlertDialogAction variant={selected?.variant === 'destructive' ? 'destructive' : 'default'} disabled={pending || !catalog.canSubmit} onClick={() => { if (selected) void submit(selected.action); }}>{pending ? 'Saving…' : selected?.label}</AlertDialogAction></AlertDialogFooter></AlertDialogContent>
      </AlertDialog>
    </form>
  );
}
