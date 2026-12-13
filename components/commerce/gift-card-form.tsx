'use client';
import Link from 'next/link';
import {useState} from 'react';
import {useRouter} from 'next/navigation';
import {FormGuide} from '@/components/forms/form-guide';
import {ConfiguredFields} from '@/components/forms/configured-fields';
import {usePublishedFormConfig} from '@/components/forms/form-config-client';
import {configuredJsonPayload,readConfiguredSubmission} from '@/lib/forms/client-submission';
import {useGiftCardCommand} from './use-gift-card-command';
import { parseGiftAmount } from '@/lib/gift-cards/amount';
import { formatPaisaExact } from '@/lib/marketplace/money-display';

function GiftValue({ value }: { value: string }) {
  if (!value.trim()) return null;
  let amount: number;
  try {
    amount = parseGiftAmount(value);
  } catch {
    return <output className="block text-sm text-destructive">Enter a positive amount with up to two decimal places, within the supported range.</output>;
  }
  return <output aria-live="polite" className="block rounded-xl bg-[#e3f2e9] p-4 text-sm leading-6 text-[#176046]">
    <strong>{formatPaisaExact(amount)} in shopping credit.</strong> The first signed-in customer to use the code receives the full amount.
    The code works once and has no expiry date. Share it privately.
  </output>;
}

export function GiftCardForm(props:{actorId:string;issue?:boolean}){return <ScopedGiftCardForm key={JSON.stringify([props.actorId,!!props.issue])} {...props}/>;}
function ScopedGiftCardForm({actorId,issue=false}:{actorId:string;issue?:boolean}){
 const router=useRouter(),formId=issue?'commerce.gift-card-issue':'commerce.gift-card-redeem',published=usePublishedFormConfig(formId);
 const[value,setValue]=useState(''),[error,setError]=useState(''),[result,setResult]=useState<{id:string;amountPaisa:number;code:string|null}|null>(null);
 const command=useGiftCardCommand({actorId,mode:issue?'issue':'redeem',onRecorded(record){setResult(record);setValue('');setError('');router.refresh();},onDenied(){setValue('');setResult(null);setError('');router.refresh();}});
 async function submit(event:React.SyntheticEvent<HTMLFormElement>){event.preventDefault();if(command.blocked)return;setError('');try{if(!published.canSubmit||!published.config)throw Error(published.message||'Form configuration is unavailable.');const configured=readConfiguredSubmission(event.currentTarget,published.config,['amount','code']),reply=await command.run({...(issue?{amount:value}:{code:value}),...configuredJsonPayload(published.config,configured.answers,['amount','code'])});if(!command.current()||!reply)return;if(!reply.ok&&reply.status===409&&reply.data&&typeof reply.data==='object'&&'code'in reply.data&&reply.data.code==='stale_version')published.handleSubmissionResponse(reply,'stale_version');}catch(cause){if(command.current())setError(cause instanceof Error?cause.message:'The gift request could not be prepared.');}}
 if(command.denied)return <section className="rounded-3xl border bg-card p-6"><h2 className="font-heading text-2xl">Gift card access changed</h2><p className="mt-3">Reopen Gift cards in the intended signed-in account before continuing. Private inputs and gift codes are hidden.</p><button type="button" className="mt-3 underline" onClick={()=>window.location.reload()}>Refresh current account</button></section>;
 return <section id="gift-cards" className="scroll-mt-28 rounded-3xl border bg-card p-6"><h2 className="font-heading text-2xl">{issue?'Issue a gift card':'Redeem a gift card'}</h2><p className="mt-2 text-sm text-muted-foreground">{issue?'Choose the shopping-credit value. Anyone with the code can redeem it once while signed in. There is no expiry.':'Add shopping-only credit to your wallet. Gift cards can be redeemed once and do not expire. Credit cannot be deposited or withdrawn.'}</p><Link href="/gift-card-terms" className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-primary underline underline-offset-4">Gift card terms</Link>
  {result?<output className="mt-4 block space-y-3"><p>{issue?'Gift card issuance is recorded.':'Gift card redemption is recorded. Open the current wallet for the available shopping-credit balance.'}</p>{issue&&result.code?<><p className="font-semibold">Copy this code now. It will not be shown again after you leave this page.</p><code className="block break-all rounded border p-3 select-all">{result.code}</code><button type="button" className="min-h-11 underline" onClick={()=>navigator.clipboard.writeText(result.code!)}>Copy code</button></>:issue?<p>The issuance already completed. The secret code cannot be recovered. Review the safe issuance record.</p>:null}<p className="break-all text-sm">Reference: {result.id}</p><Link className="block min-h-11 underline" href={(issue?'/admin/gift-cards':'/account/wallet')+'?giftId='+encodeURIComponent(result.id)+'#gift-record-'+encodeURIComponent(result.id)}>Open original gift record</Link><button type="button" className="min-h-11 rounded border px-4 py-2" onClick={()=>setResult(null)}>{issue?'Issue another gift card':'Redeem another code'}</button></output>:<form data-form-id={formId} className="mt-4 space-y-3" onSubmit={submit}><FormGuide formId={formId}/><fieldset disabled={command.blocked} className="space-y-3"><label className="block text-sm font-medium">{issue?'Amount in NPR':'Gift card code'}<span aria-hidden="true"> *</span><input required maxLength={issue?17:60} inputMode={issue?'decimal':'text'} autoComplete="off" spellCheck={false} type={issue?'text':'password'} value={value} onChange={event=>setValue(event.target.value)} className="mt-2 block w-full rounded-lg border bg-background p-3"/></label>{issue ? <GiftValue value={value} /> : null}{published.config?<ConfiguredFields config={published.config} baseKeys={['amount','code']}/>:null}{!published.canSubmit?<output className="text-sm">{published.message||'Loading form…'}</output>:null}<button disabled={command.blocked||!published.canSubmit} className="min-h-11 rounded-lg bg-primary px-5 py-3 text-primary-foreground disabled:opacity-50">{command.busy?'Saving…':issue?'Issue gift card':'Redeem into wallet'}</button></fieldset></form>}
  {command.message?<p role="alert" className="mt-3 text-sm">{command.message}</p>:null}{error?<p role="alert" className="mt-3 text-sm text-destructive">{error}</p>:null}
  {command.pending?<div className="mt-3 space-y-2 text-sm"><p className="break-all">Original request: {command.requestId}</p><button type="button" disabled={command.busy} className="mr-4 min-h-11 underline" onClick={()=>void command.checkOutcome()}>Check saved result</button>{command.canRetry?<button type="button" disabled={command.busy} className="min-h-11 underline" onClick={()=>void command.retry()}>Retry original request</button>:<p>Reload recovery checks the original native record only. Private input is not restored or resubmitted.</p>}<Link className="block min-h-11 underline" href="/help">Help & support</Link></div>:command.invalid?<Link className="mt-3 inline-flex min-h-11 items-center underline" href="/help">Help & support</Link>:null}
 </section>;
}
