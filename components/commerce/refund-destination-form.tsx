'use client';

import Link from 'next/link';
import { LockKeyhole } from 'lucide-react';
import { useRef, useState, type SyntheticEvent } from 'react';
import { useCaseCommand } from '@/components/admin/use-case-command';
import type { getCustomerRefundWorkspace } from '@/lib/payments/refund-workspace';
import { FinanceEvidenceUpload } from './finance-evidence-upload';
import { aftercareLink, aftercarePrimary, aftercareSecondary } from './customer-request-presentation';

type Row = Awaited<ReturnType<typeof getCustomerRefundWorkspace>>[number];
const field = 'mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-[#CFBB9E] bg-white px-3 py-2 font-normal text-[#14213D] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#14213D]';

export function RefundDestinationForm({ row, actorId }: { row: Row; actorId: string }) {
  const ref = useRef<HTMLFormElement>(null);
  const [owner,setOwner]=useState(true);
  const [proof,setProof]=useState('');
  const command = useCaseCommand('system.refund-destination', actorId, 'destination', row.id,
    '/api/account/refunds?obligation=' + encodeURIComponent(row.id), { created: true });
  async function submit(event: SyntheticEvent) {
    event.preventDefault();
    if (!ref.current) return;
    const data = new FormData(ref.current);
    const own=owner && data.get('own')==='yes';
    if((owner&&!own)||!proof.trim())return;
    await command.submit({
      sourceFormId: 'system.refund-destination', expectedRevision: row.destination ? String(row.destination.revision) : null,
      obligationId: row.id, details: { holder: data.get('holder'), bank: data.get('bank'), branch: data.get('branch'),
        accountNumber: data.get('accountNumber'), currency: 'NPR' }, relationship: own?'own_account':data.get('relationship'),
      authorization: own?'I confirm this is my own account and ask Hastabazaar to send this refund to the account I entered.':data.get('authorization'),
      evidenceReference: proof.trim(), reason: own?'Send my refund to my own bank account.':data.get('reason'),
    });
  }

  return <section className="min-w-0 space-y-4 rounded-xl border border-[#E7DCCB] bg-white p-4 text-sm text-[#46536F] sm:p-5" aria-label="Private refund bank details">
    <h4 className="flex items-center gap-2 text-base font-semibold text-[#14213D]">
      <LockKeyhole className="size-4 shrink-0" aria-hidden="true"/> Where should the refund go?
    </h4>
    <p className="break-words">{row.destination ? `Current instructions: ${row.destination.label} · ${row.destination.status.replaceAll('_', ' ')}`
      : 'Provide the bank account to receive this approved cash refund. We’ll verify it before sending any money.'}</p>
    <p>We check who owns the account. Never share a password, PIN or one-time code.</p>
    <Link className={aftercareLink} href="/login?reauth=1&return_to=%2Faccount%2Frefunds">Sign in again if requested</Link>
    {command.saved ? <div className="flex flex-wrap gap-2">
      <button type="button" className={aftercareSecondary} disabled={command.busy} onClick={() => void command.recover()}>Check saved instructions</button>
      {command.canRetry ? <button type="button" className={aftercareSecondary} disabled={command.busy} onClick={() => void command.retry()}>Retry unchanged instructions</button> : null}
      {command.unrecorded ? <button type="button" className={aftercareSecondary} disabled={command.busy} onClick={command.restart}>Review and start a new attempt</button> : null}
    </div> : null}
    <form ref={ref} data-form-id="system.refund-destination" aria-label="Private refund destination" onSubmit={submit}>
      <fieldset disabled={command.busy || command.saved} className="grid min-w-0 gap-3 sm:grid-cols-2">
        {[['holder','Name on the account'],['bank','Bank'],['accountNumber','Account number']].map(([name,label])=>
          <label key={name} className="min-w-0 font-medium text-[#14213D]">{label}
            <input className={field} required autoComplete="off" name={name} maxLength={name==='accountNumber'?40:160}/>
          </label>)}
        <label className="flex min-h-12 items-center gap-2 font-medium text-[#14213D] sm:col-span-2">
          <input type="checkbox" required={owner} disabled={!owner} hidden={!owner} name="own" value="yes" className="size-5"/>
          {owner?'This is my own account. Send my refund here.':'We’ll check the other account before paying.'}
        </label>
        <button type="button" className="min-h-12 text-left underline sm:col-span-2" aria-expanded={!owner}
          onClick={()=>setOwner(value=>!value)}>{owner?'Use another person’s account':'Use my own account'}</button>
        <div className="space-y-3 sm:col-span-2" hidden={owner}>
          <label className="block">Who owns this account?
            <select name="relationship" className={field} disabled={owner}>
              <option value="original_payer">The person who paid</option>
              <option value="authorized_nominee">Someone I choose</option>
            </select>
          </label>
          <label className="block">Give your permission. Include the person’s name and account.
            <textarea name="authorization" disabled={owner} required={!owner} minLength={20} maxLength={2000} className={field}/>
          </label>
          <label className="block">Why should we pay them, and how do you know them?
            <textarea name="reason" disabled={owner} required={!owner} minLength={10} maxLength={1500} className={field}/>
          </label>
        </div>
        <p className="sm:col-span-2">We need the branch and proof of ownership to check this bank transfer.</p>
        <label>Branch<input name="branch" className={field} required minLength={2} maxLength={160} autoComplete="off"/></label>
        <div className="sm:col-span-2">
          {proof && <p role="status">Proof selected</p>}
          <details><summary className="min-h-12 cursor-pointer py-3 underline">Already have a code for your proof?</summary>
            <label>File code<input className={field} autoComplete="off" value={proof} onChange={e=>setProof(e.target.value)}/></label>
          </details>
        </div>
        <button disabled={!proof.trim()} className={aftercarePrimary+' min-h-12 justify-self-start sm:col-span-2'} type="submit">
          {command.busy?'Saving…':'Save bank details'}
        </button>
        {!proof.trim() && <p className="sm:col-span-2">Upload proof below or choose a saved file first.</p>}
      </fieldset>
    </form>
    {!command.saved && <div className="[&_button]:min-h-12 [&_input]:min-h-12 [&_input]:max-w-full">
      <FinanceEvidenceUpload actorId={actorId} mode="customer" scope={{kind:'obligation',id:row.id}}
        files={row.evidenceFiles} onSaved={setProof}/>
    </div>}
    {command.message ? <output className="block break-words" aria-live="polite">{command.message}</output> : null}
  </section>;
}
