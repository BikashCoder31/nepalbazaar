'use client';
import {StaffHelp} from './staff-help';
import { askBeforeChange } from '@/components/ui/ask-before-change';
import {ACTOR_INTENT_HEADER} from '@/lib/http/actor-intent';

import { FormGuide } from '@/components/forms/form-guide';
import {useOwnedFormScope} from '@/components/forms/use-owned-form-scope';
import { useRouter } from 'next/navigation';
import { cloneElement, useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, Check } from 'lucide-react';
import { ConfiguredFields, focusConfiguredField } from '@/components/forms/configured-fields';
import { usePublishedFormConfig } from '@/components/forms/form-config-client';
import { configuredJsonPayload, readConfiguredSubmission } from '@/lib/forms/client-submission';
import { clearSessionAttempt, getOrCreateSessionAttempt, sessionAttemptKey } from '@/lib/forms/client-attempt';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { formatPaisaExact } from '@/lib/marketplace/money-display';
import type { ReturnCaseDetail } from '@/lib/db/repositories/returns';

type Props = {
  actorId:string;
  id: string;
  status: string;
  outcome: string | null;
  refundStatus: string | null;
  role: 'admin' | 'super_admin';
  quantity: number;
  deliveryEntitlement?:{kind:string;amountPaisa:number|null};
  pricingEntitlement?: ReturnCaseDetail['pricingEntitlement'];
  canApproveStandard?: boolean;
  canApproveLarge?: boolean;
  ownCase?: boolean;
  companyOwned?: boolean;
  variationCheck?: { sellerResponded: boolean };
  handling?: { inspected: number; waived: number; restocked: number; deliveredReference?: string | null; delivered: boolean } | null;
  canManageParcels?: boolean;
  changeOfMind?: boolean;
  exchangeLabel?: string | null;
  exchangeNeedsResolution?: boolean;
};

const variationQuestions = [
  'Does the listing say it’s handmade?',
  'Is the colour within what the photos showed?',
  'Is it safe and does it work as intended?',
  'Is it still the same product as listed?',
] as const;
type DecisionShortcut = 'refund' | 'close' | 'exchange' | 'photo';

const builtIns = ['action', 'decision', 'outcome', 'responsibility', 'itemRefundPaisa',
  'deliveryRefundPaisa', 'reference', 'restockQuantity', 'note', 'publicMessageEn',
  'publicMessageNe', 'idempotencyKey', 'formVersion', 'decisionEvidenceReference', 'correctSellerFulfillment'];

const operationLabels: Record<string, string> = {
  resolve_replacement: 'Complete replacement',
  resolve_return_to_origin: 'Close the return to the sender',
  close_paid_refund: 'Close this paid return',
};

export function ReturnCaseActions(props: Props) {
  const scope=useOwnedFormScope(JSON.stringify([props.actorId,props.id]));
  return <ScopedReturnCaseActions key={scope.key} {...props} isCurrent={scope.isCurrent}/>;
}
function ScopedReturnCaseActions(props:Props&{isCurrent:()=>boolean}){
  const router = useRouter();
  const catalog = usePublishedFormConfig('staff.return-case-action');
  const formRef = useRef<HTMLFormElement>(null);
  const messageRef = useRef<HTMLTextAreaElement>(null);
  const decisionFormId = useId();
  const focusDecision = useRef(false);
  const [variation, setVariation] = useState<Record<number, 'yes' | 'no'>>({});
  const [shortcut, setShortcut] = useState<DecisionShortcut | null>(null);
  const [action, setAction] = useState('request_changes');
  const [outcome, setOutcome] = useState('');
  const [responsibility, setResponsibility] = useState('');
  const [decisionEvidenceReference, setDecisionEvidenceReference] = useState('');
  const [correctSellerFulfillment, setCorrectSellerFulfillment] = useState(false);
  const [itemRefund, setItemRefund] = useState('');
  const deliveryRefund = props.deliveryEntitlement?.amountPaisa===null?'':((props.deliveryEntitlement?.amountPaisa??0)/100).toFixed(2);
  const [reference, setReference] = useState('');
  const [saved, setSaved] = useState(false);
  const [note, setNote] = useState('');
  const [messageEn, setMessageEn] = useState('');
  const [failedAttemptKey, setFailedAttemptKey] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [accessDenied,setAccessDenied]=useState(false);
  useEffect(() => {
    if (!shortcut || !focusDecision.current) return;
    focusDecision.current = false;
    if (shortcut==='refund') formRef.current?.querySelector<HTMLElement>('[name=responsibility]')?.focus();
    else messageRef.current?.focus();
  }, [shortcut]);
  const reviewable = props.canApproveStandard && [
    'requested',
    'under_investigation',
    'needs_customer_changes',
  ].includes(props.status);
  const highValue =
    props.status === 'pending_high_value_approval' &&
    !props.ownCase && (props.role === 'super_admin' || props.canApproveLarge);
  const operations = props.canApproveStandard ? availableOperations(
    props.status,
    props.outcome,
    props.refundStatus,
  ) : [];
  const originalRefund = action === 'approve' && outcome === 'refund' ? props.pricingEntitlement : null;
  const retainVoluntaryDelivery = originalRefund?.kind === 'ready' &&
    originalRefund.canRetainVoluntaryDelivery === true && responsibility === 'buyer';
  const pricedRefund = retainVoluntaryDelivery ? {
    ...originalRefund,
    deliveryPaisa: 0,
    cashPaisa: originalRefund.cashPaisa - originalRefund.deliveryPaisa,
  } : originalRefund;
  const requiresDecisionEvidence = pricedRefund?.kind === 'ready' && pricedRefund.usesVariantPricing !== false;
  const requiresSellerConfirmation = requiresDecisionEvidence && (responsibility === 'carrier' || responsibility === 'platform');
  const operation = operations[0];
  const needsReference = operation==='resolve_replacement'||operation==='resolve_return_to_origin';
  const recorded = props.handling;
  const savedReference = operation==='resolve_replacement' ? recorded?.deliveredReference : null;
  const finalReference = savedReference || reference;
  const needsInspection = recorded !== undefined && (!recorded ||
    recorded.inspected + (operation==='resolve_return_to_origin'?0:recorded.waived) < props.quantity);
  const missingHistory = operations.length>0 && (needsInspection || (operation==='resolve_replacement' && recorded && !recorded.delivered));
  const priceProblem = reviewable && action==='approve' && outcome==='refund' && (
    pricedRefund?.kind==='needs_reconciliation'||props.deliveryEntitlement?.kind==='needs_reconciliation'
  );
  const missing = () => {
    if (reviewable && action==='approve') {
      if(!outcome) return ['outcome', 'Choose what the customer will receive.'];
      if(!responsibility) return ['responsibility', 'Choose who is responsible after you check the proof.'];
      if(requiresDecisionEvidence && decisionEvidenceReference.trim().length<8)
        return ['decisionEvidenceReference','Enter at least 8 characters for the proof reference.'];
      if(requiresSellerConfirmation && !correctSellerFulfillment)
        return ['correctSellerFulfillment', 'Check the order before you tick the confirmation box.'];
      if(outcome==='refund' && !pricedRefund && (!itemRefund.trim() || !/^\d+(?:\.\d{1,2})?$/.test(itemRefund) || Number(itemRefund)+Number(deliveryRefund)<=0))
        return ['itemRefund', 'Enter the item amount in NPR with up to two decimal places. The total refund must be more than zero.'];
    }
    if(needsReference && (finalReference.trim().length<4||finalReference.trim().length>100))
      return ['reference',savedReference?'Ask a Super Admin to check the saved tracking number. It must be 4 to 100 characters long.':'Check the tracking number. It must be 4 to 100 characters long.'];
    if(note.trim().length<8) return ['note','Add a private note of at least 8 characters for staff.'];
    if(messageEn.trim().length<8) return ['publicMessageEn','Write at least 8 characters for the customer.'];
    return null;
  };
  const nextField = missing();
  const disabled = pending || !catalog.canSubmit || !!nextField || !!priceProblem || !!missingHistory;
  const decisionEffect = action==='request_changes' ? 'The customer will see your question. The return stays open.'
    : action==='reject' ? 'The customer will see your reason. This closes the request without a refund.'
    : outcome==='refund'? 'Saving records your refund decision. A Super Admin may need to approve it. No money is sent here.'
    : outcome==='replacement' && props.exchangeLabel ? 'Approval sets aside ' + props.quantity + ' × ' + props.exchangeLabel + '. Staff then confirm the delivery date and send the exchange.'
    : outcome==='replacement'? 'The customer will see the decision. Staff still need to reserve and send the replacement.'
    : outcome==='return_to_origin'? 'Staff must record the return and check the item before closing this case.'
    : 'Choose an outcome and check who is responsible.';
  function focusField(name:string) {
    formRef.current?.querySelector<HTMLElement>('[name="'+name+'"]')?.focus();
  }
  const useVariation = reviewable && props.variationCheck !== undefined;
  const differentFromListing = variationQuestions.some((_, index) => variation[index] === 'no');
  const normalVariation = variationQuestions.every((_, index) => variation[index] === 'yes');
  const cashQuote = props.pricingEntitlement?.kind === 'ready' ? formatPaisaExact(props.pricingEntitlement.cashPaisa) : null;

  function openDecision(next: DecisionShortcut) {
    if (pending || failedAttemptKey) return;
    setError('');
    setSaved(false);
    if (next === 'refund') {
      setAction('approve');
      setOutcome('refund');
      if (next !== shortcut) setResponsibility('');
    } else {
      setAction(next === 'close' ? 'reject' : 'request_changes');
      setOutcome('');
    }
    setCorrectSellerFulfillment(false);
    if (next === shortcut) {
      if(next==='refund') focusField('responsibility');
      else messageRef.current?.focus();
    } else {
      focusDecision.current = true;
      setShortcut(next);
    }
  }

  async function send(endpoint: string, body: Record<string, unknown>) {
    if(!props.isCurrent() || disabled)return;
    if (!catalog.canSubmit || !catalog.config || !formRef.current) {
      setError(catalog.message || 'The return form did not load. Reload the case and try again.');
      return;
    }
    if (!formRef.current.reportValidity()) return;
    setSaved(false);
    setPending(true);
    setError('');
    setFailedAttemptKey(null);
    let attemptKey: string | null = null;
    try {
      const configured = readConfiguredSubmission(formRef.current, catalog.config, builtIns);
      const actionName = String(body.action ?? body.decision);
      attemptKey = sessionAttemptKey('staff.return-case-action',
        JSON.stringify([props.actorId,props.id,endpoint.split('/').at(-1),actionName]));
      const requestId = getOrCreateSessionAttempt(attemptKey);
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json', [ACTOR_INTENT_HEADER]: props.actorId },
        body: JSON.stringify({
          ...body,
          note,
          publicMessageEn: messageEn,
          publicMessageNe: messageEn,
          sourceFormId: 'staff.return-case-action',
          ...configuredJsonPayload(catalog.config, configured.answers, builtIns),
          idempotencyKey: requestId,
        }),
      });
      const result = (await response.json().catch(() => null)) as { ok?: boolean; error?: string; code?: string; fieldId?: string } | null;
      if(!props.isCurrent())return;
      if(response.status===401||response.status===403){setNote('');setMessageEn('');setDecisionEvidenceReference('');setCorrectSellerFulfillment(false);formRef.current?.reset();setAccessDenied(true);router.refresh();throw new Error('The current account or case access changed. Reopen this original record.');}
      if (result?.code === 'stale_version') catalog.handleSubmissionResponse(response, result.code);
      if (!response.ok && result?.fieldId && formRef.current) focusConfiguredField(formRef.current,result.fieldId);
      if (!response.ok)
        throw new Error(result?.error || 'The case could not be updated.');
      if (result?.ok !== true) throw new Error('We could not confirm the change. Check the case history before you try again.');
      clearSessionAttempt(attemptKey);
      setSaved(true);
      setItemRefund('');
      setNote('');
      setMessageEn('');
      setReference('');
      setOutcome('');
      setResponsibility('');
      setDecisionEvidenceReference('');
      setCorrectSellerFulfillment(false);
      router.refresh();
    } catch (cause) {
      if(!props.isCurrent())return;
      setFailedAttemptKey(attemptKey);
      setError(
        cause instanceof Error
          ? cause.message
          : 'The case could not be updated.',
      );
    } finally {
      if(props.isCurrent())setPending(false);
    }
  }

  if(accessDenied)return <section role="alert" className="space-y-3 rounded border p-4"><p>Your access changed. We hid the private details. Sign in with the account that reviewed this return.</p><Button type="button" onClick={()=>window.location.reload()}>Reload this return</Button></section>;
  if (!reviewable && !highValue && operations.length === 0) {
    const closed = ['resolved','rejected'].includes(props.status);
    return <div className="space-y-2 text-sm leading-6">
      <h2 className="text-lg font-bold">{closed?'Return closed':'Next step'}</h2>
      <p>{closed ? 'You can still check the messages and saved answers.'
        : props.ownCase ? 'Ask a Super Admin to check your own shop, order or return.'
        : props.status==='pending_high_value_approval' ? 'A Super Admin or a staff member with the Refunds job can check this amount.'
        : !props.canApproveStandard ? 'Ask a staff member with refund approval access to review the request.'
        : props.outcome==='refund' ? 'Check the refund record before making any payment. Staff must also record what happened to each item.'
        : 'Staff who manage orders need to record the next return step.'}</p>
      {!closed && props.role==='admin' && (props.ownCase||!props.canApproveStandard||props.status==='pending_high_value_approval') ?
        <StaffHelp key={props.id} actorId={props.actorId} job={{path:'/admin/cases/returns/'+props.id}} />:null}
      {!closed && props.canManageParcels ? <a href="#return-handling" className="inline-flex min-h-11 items-center font-semibold underline">Go to the return steps</a>:null}
    </div>;
  }
  return (
    <>
      <h2 className="text-lg font-bold">{reviewable?'Decide what to do':highValue?'Review the refund':'Finish this return'}</h2>
      {useVariation ? <details className="my-3 space-y-3">
        <summary className="min-h-11 cursor-pointer content-center text-sm font-semibold underline">Does the handmade item match the listing?</summary>
        <p className="text-sm text-muted-foreground">Use these checks if the item looks different. They do not decide the case.</p>
        <div className="divide-y border-t">
          {variationQuestions.map((question, index) => (
            <div key={question} className="flex items-center justify-between gap-3 py-3">
              <span aria-hidden="true" className="text-sm leading-5">{question}</span>
              <fieldset className="flex shrink-0 divide-x rounded-lg border">
                <legend className="sr-only">{question}</legend>
                {(['yes', 'no'] as const).map(answer => (
                  <button key={answer} type="button" aria-pressed={variation[index] === answer}
                    className={'min-h-11 min-w-11 rounded-sm px-2 text-sm font-semibold capitalize hover:bg-muted ' +
                      (variation[index] === answer ? answer === 'yes' ? 'bg-[#E1EEE5] text-[#1F4D35]' : 'bg-[#F8E1DE] text-[#6E1219]' : '')}
                    onClick={() => setVariation(previous => ({ ...previous, [index]: answer }))}
                  >{answer}</button>
                ))}
              </fieldset>
            </div>
          ))}
        </div>
        <div aria-live="polite" className={'flex gap-2 rounded-xl p-3 text-sm ' +
          (differentFromListing ? 'bg-[#F8E1DE] text-[#6E1219]' : normalVariation ? 'bg-[#E1EEE5] text-[#1F4D35]' : 'bg-muted text-muted-foreground')}>
          {differentFromListing ? <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0" /> : normalVariation ? <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0" /> : null}
          <div>
            <p className="font-semibold">{differentFromListing ? 'Different from the listing' : normalVariation ? 'Normal handmade variation' : 'Answer all four'}</p>
            <p className="mt-1">{differentFromListing ? 'Check the refund amount and who is responsible.' : normalVariation ? 'Explain why the difference is normal and record the decision.' : 'Compare the photos with what the customer and seller said.'}</p>
          </div>
        </div>
        <div className="grid gap-2">
          {differentFromListing || (normalVariation && !props.exchangeNeedsResolution) ? (
            <Button type="button" className="min-h-11 whitespace-normal bg-[#A8232E] text-center text-white hover:bg-[#8e1d28]"
              aria-controls={decisionFormId} disabled={pending || Boolean(failedAttemptKey)}
              onClick={() => openDecision(differentFromListing ? 'refund' : 'close')}>
              {differentFromListing ? 'Review refund' + (cashQuote ? ' · ' + cashQuote : '') : 'Explain and close'}
            </Button>
          ) : null}
          {props.variationCheck?.sellerResponded ? <Button type="button" variant="outline" className="min-h-11 whitespace-normal"
            aria-controls={decisionFormId} disabled={pending || Boolean(failedAttemptKey)}
            onClick={() => openDecision('exchange')}>Ask about a replacement</Button> : null}
          <Button type="button" variant="outline" className="min-h-11 whitespace-normal"
            aria-controls={decisionFormId} disabled={pending || Boolean(failedAttemptKey)}
            onClick={() => openDecision('photo')}>Ask for a photo in daylight</Button>
        </div>
      </details> : null}
    <form ref={formRef} id={decisionFormId} data-form-id="staff.return-case-action" className="mt-3 min-w-0 space-y-4"
      onSubmit={(event) => event.preventDefault()} onChange={()=>setSaved(false)}>
      {shortcut === 'exchange' ? <p className="text-sm text-muted-foreground">Check the seller’s message for an exchange offer. Describe the offer and ask the customer if they want it.</p> : null}
      <details className="text-sm">
        <summary className="cursor-pointer font-medium underline">Help with this form</summary>
        <FormGuide formId="staff.return-case-action" />
      </details>

      {reviewable ? (
        <>
          <Field label="Decision">
            <select
              name="action" value={action}
              onChange={(event) => {
                setAction(event.target.value);
                setShortcut(null);
                setCorrectSellerFulfillment(false);
              }}
              className="min-h-11 min-w-0 w-full rounded-lg border bg-background px-3 text-sm"
            >
              <option value="request_changes">Ask the customer a question</option>
              {!props.exchangeNeedsResolution && <option value="reject">Decline the request</option>}
              <option value="approve">Approve the return</option>
            </select>
          </Field>
          {props.exchangeNeedsResolution && <p className="text-sm text-muted-foreground">
            The customer handed over the original or the replacement was lost. Review the exchange or a refund with the customer.
          </p>}
          {action === 'approve' ? (
            <>
              <Field label="Outcome">
                <select
                  name="outcome" required value={outcome}
                  onChange={(event) => {
                    setOutcome(event.target.value);
                    setResponsibility('');
                    setCorrectSellerFulfillment(false);
                  }}
                  className="min-h-11 min-w-0 w-full rounded-lg border bg-background px-3 text-sm"
                >
                  <option value="" disabled>Choose an outcome</option>
                  <option value="refund">Refund</option>
                  <option value="replacement">Replacement</option>
                  <option value="return_to_origin">Send back to the sender</option>
                </select>
              </Field>
              <Field label="Who is responsible?">
                <select
                  name="responsibility" required value={responsibility}
                  onChange={(event) => {
                    setResponsibility(event.target.value);
                    setCorrectSellerFulfillment(false);
                  }}
                  className="min-h-11 min-w-0 w-full rounded-lg border bg-background px-3 text-sm"
                >
                  <option value="" disabled>Choose after checking</option>
                  {!props.companyOwned && !(props.changeOfMind && requiresDecisionEvidence) && <option value="seller">Seller</option>}
                  <option value="carrier">Courier</option>
                  <option value="platform">Hastabazaar</option>
                  <option value="buyer">Customer</option>
                </select>
              </Field>
              {props.companyOwned && <p className="text-sm text-muted-foreground">Hastabazaar owns this item. No seller will be charged.</p>}
              {priceProblem ? (
                <p role="alert" className="rounded-lg bg-muted p-3 text-sm">The saved amounts do not match. Ask a Super Admin to check the item price and delivery fee on the original order before approving a refund.</p>
              ) : pricedRefund?.kind === 'ready' ? (
                <>
                  <dl aria-label="Saved refund amounts" className="space-y-2 rounded-lg border p-3 text-sm">
                    <div className="flex flex-wrap justify-between gap-x-2"><dt>Item refund</dt><dd>{formatPaisaExact(pricedRefund.itemPaisa)}</dd></div>
                    <div className="flex flex-wrap justify-between gap-x-2"><dt>Delivery refund</dt><dd>{formatPaisaExact(pricedRefund.deliveryPaisa)}</dd></div>
                    <div className="flex flex-wrap justify-between gap-x-2 font-semibold"><dt>Cash refund</dt><dd>{formatPaisaExact(pricedRefund.cashPaisa)}</dd></div>
                  </dl>
                  {retainVoluntaryDelivery ? <p className="text-sm text-muted-foreground">The customer chose to return this item. Their order terms leave out the original delivery fee.</p> : null}
                  {requiresDecisionEvidence ? (
                    <Field label="Proof reference">
                      <Input name="decisionEvidenceReference" placeholder="Receipt number or file reference" value={decisionEvidenceReference} minLength={8} maxLength={191} required
                        onChange={(event) => setDecisionEvidenceReference(event.target.value)} />
                    </Field>
                  ) : null}
                  {requiresSellerConfirmation ? (
                    <label className="flex items-start gap-2 text-sm">
                      <input name="correctSellerFulfillment" type="checkbox" className="mt-0.5 size-4" checked={correctSellerFulfillment} required
                        onChange={(event) => setCorrectSellerFulfillment(event.target.checked)} />
                      {props.companyOwned
                        ? 'I checked the order and confirmed that no outside seller owes money for this return.'
                        : 'I checked that the seller sent the right item as agreed.'}
                    </label>
                  ) : null}
                </>

              ) : outcome === 'refund' ? (
                <div className="grid gap-3">
                  <Field label="Item refund (NPR)">
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      name="itemRefund" required value={itemRefund}
                      onChange={(event) => setItemRefund(event.target.value)}
                    />
                  </Field>
                  <p id="original-delivery-allocation" className="text-xs text-muted-foreground">This is the delivery amount saved for the returned items.</p><Field label="Delivery refund (NPR)">
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      value={deliveryRefund}
                      readOnly
                      aria-describedby="original-delivery-allocation"
                    />
                  </Field>
                </div>
              ) : null}
            </>
          ) : null}
        </>
      ) : null}
      {highValue ? (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          Check the amount and proof. Approval lets staff prepare the refund. No money is sent here.
        </div>
      ) : null}
      {missingHistory ? <div className="space-y-2 rounded-lg bg-muted p-3 text-sm">
        <p>{!recorded?'Ask a Super Admin to check the missing return record.'
          : needsInspection ? 'Staff who manage orders must record what happened to each returned item before you can close this case.'
          : 'Staff who manage orders must confirm the replacement was delivered and save the tracking number.'}</p>
        {props.canManageParcels?<a href="#return-handling" className="inline-flex min-h-11 items-center font-semibold underline">Go to the return steps</a>:null}
      </div> : null}
      {needsReference ? (
        <Field label="Courier tracking number">
          <Input name="reference" value={finalReference} required minLength={4} maxLength={100}
            readOnly={Boolean(savedReference)} onChange={(event) => setReference(event.target.value)} />
        </Field>
      ) : null}
      {operations.length>0 && <p className="text-sm text-muted-foreground">Saving closes this case. Stock changes are saved when staff check the items.</p>}
      <p className="text-sm text-muted-foreground">Only staff can see the private note. The customer will see your message. Write at least 8 characters in each.</p>
      <Field label="Private note" tone="private">
        <Textarea
          name="note" required value={note}
          onChange={(event) => setNote(event.target.value)}
          minLength={8}
          maxLength={2000}
        />
      </Field>
      <Field label="Customer message" tone="customer">
        <Textarea
          name="publicMessageEn" required ref={messageRef}
          value={messageEn}
          placeholder={shortcut === 'photo' ? 'Please send a daylight photo that shows the item clearly.' : undefined}
          onChange={(event) => setMessageEn(event.target.value)}
          minLength={8}
          maxLength={1000}
        />
      </Field>
      {catalog.config ? <ConfiguredFields config={catalog.config} baseKeys={builtIns} /> : null}
      {catalog.message ? <p role="alert" className="text-sm text-destructive">{catalog.message}</p> : null}
      {!catalog.canSubmit&&!catalog.message ? <output className="block text-sm">Loading the decision form…</output>:null}
      {saved ? <output className="block text-sm font-semibold text-emerald-800">Decision saved. Check the case history for the update.</output>:null}
      {error ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      ) : null}
      {failedAttemptKey ? <Button type="button" variant="outline" disabled={pending}
        onClick={async () => {
          if (!(await askBeforeChange('The change may already be saved. Check the case history to avoid saving it twice. Start again?'))) return;
          clearSessionAttempt(failedAttemptKey);
          if (catalog.status === 'stale') catalog.refresh();
          setFailedAttemptKey(null);
          setError('Check the case history before you save again.');
        }}>Start a new attempt</Button> : null}
      {reviewable ? <p className="text-sm leading-6">{decisionEffect}</p>:null}
      {nextField && !missingHistory && !priceProblem && !saved ? <output className="block text-sm leading-6">
        <button type="button" onClick={()=>focusField(nextField[0])} className="min-h-11 text-left font-semibold text-primary underline underline-offset-4">{nextField[1]}</button>
      </output>:null}
      {reviewable ? (
        <Button size="workspace" variant="workspace-primary"
          disabled={disabled}
          onClick={() =>
            void send(
              `/api/admin/returns/${encodeURIComponent(props.id)}/review`,
              {
                action,
                outcome: action === 'approve' ? outcome : undefined,
                responsibility:
                  action === 'approve' ? responsibility : undefined,
                ...(pricedRefund?.kind === 'ready' ? {
                  itemRefundPaisa: pricedRefund.itemPaisa,
                  deliveryRefundPaisa: pricedRefund.deliveryPaisa,
                  ...(requiresDecisionEvidence ? { decisionEvidenceReference: decisionEvidenceReference.trim() } : {}),
                  ...(requiresSellerConfirmation ? { correctSellerFulfillment } : {}),
                } : {
                  itemRefundPaisa: Math.round(Number(itemRefund || 0) * 100),
                  deliveryRefundPaisa: Math.round(Number(deliveryRefund || 0) * 100),
                }),
              },
            )
          }
        >
          {pending ? 'Saving…' : 'Save decision'}
        </Button>
      ) : highValue ? (
        <div className="flex flex-wrap gap-2">
          <Button size="workspace"
            disabled={disabled}
            onClick={() =>
              void send(
                `/api/admin/returns/${encodeURIComponent(props.id)}/high-value`,
                { decision: 'approve' },
              )
            }
          >
            Approve high-value refund
          </Button>
          <Button size="workspace"
            variant="destructive"
            disabled={disabled}
            onClick={() =>
              void send(
                `/api/admin/returns/${encodeURIComponent(props.id)}/high-value`,
                { decision: 'reject' },
              )
            }
          >
            Reject
          </Button>
        </div>
      ) : operations.length ? (
        <Button size="workspace" variant="workspace-primary"
          disabled={disabled}
          onClick={() =>
            void send(
              `/api/admin/returns/${encodeURIComponent(props.id)}/operations`,
              {
                action: operation,
                reference: finalReference,
                restockQuantity: recorded?.restocked ?? 0,
              },
            )
          }
        >
          {pending
            ? 'Saving…'
            : operationLabels[operation]}
        </Button>
      ) : null}
    </form>
    </>
  );
}

function availableOperations(
  status: string,
  outcome: string | null,
  refundStatus: string | null,
): string[] {
  if(refundStatus==='paid'&&outcome==='refund'&&['approved','in_transit','received'].includes(status))return ['close_paid_refund'];
  if (status === 'approved' || status === 'received') {
    if (outcome === 'replacement') return ['resolve_replacement'];
    if (outcome === 'return_to_origin') return ['resolve_return_to_origin'];
  }
  return [];
}
function Field({
  label,
  tone,
  children,
}: {
  label: string;
  tone?: 'private' | 'customer';
  children: React.ReactElement<{ id?: string }>;
}) {
  const generatedId = useId();
  const controlId = children.props.id ?? generatedId;
  return (
    <div className={'space-y-2 ' + (tone === 'private' ? 'rounded-xl bg-amber-50 p-3' :
      tone === 'customer' ? 'rounded-xl bg-emerald-50 p-3' : '')}>
      <Label htmlFor={controlId}>{label}</Label>
      {cloneElement(children, { id: controlId })}
    </div>
  );
}
