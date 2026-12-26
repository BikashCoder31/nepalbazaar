'use client';

import { useRef, useState, useTransition, type SubmitEvent } from 'react';
import { useRouter } from 'next/navigation';
import { useDenyStaffReview } from '@/components/admin/staff-review-access-boundary';
import { taskTime } from '@/lib/admin/task-time';
import type { readSellerRequestedChanges } from '@/lib/admin/seller-requested-changes';

type Details = Awaited<ReturnType<typeof readSellerRequestedChanges>>;
type Field = keyof Details['values'];
const labels = {email:'Shop email',phone:'Shop phone',pickupAddress:'Pickup address',returnAddress:'Return address',description:'Shop description',publicName:'Shop name',publicCity:'Town'};
const fields = Object.keys(labels) as Field[];
const input = 'block mt-1 w-full min-w-0 rounded-lg border border-[#c7b9a6] bg-white px-3 py-2.5 font-normal text-base';
const hint = 'text-sm text-[#465575]';

export function SellerRequestedChanges({actorId,sellerId,details,field}:{actorId:string;sellerId:string;details:Details;field?:Field}) {
  const [message,setMessage]=useState('');
  return <>
    {message && <output className="block rounded-xl bg-green-50 px-4 py-3 text-sm font-semibold text-green-900">{message} {message.includes('Shop profile')&&<a className="inline-flex min-h-11 items-center underline" href={'/admin/sellers/'+encodeURIComponent(sellerId)+'#public-profile'}>Review changes</a>}</output>}
    <ChangeForm key={details.revision} actorId={actorId} sellerId={sellerId} details={details} field={field} notify={setMessage}/>
  </>;
}

function ChangeForm({actorId,sellerId,details,notify,field}:{
  field?:Field;
  actorId:string;sellerId:string;details:Details;notify:(message:string)=>void;
}) {
  const router=useRouter();
  const deny=useDenyStaffReview();
  const [values,setValues]=useState(details.values);
  const [reason,setReason]=useState('');
  const [confirmed,setConfirmed]=useState(false);
  const [saving,setSaving]=useState(false);
  const [refreshing,refresh]=useTransition();
  const [error,setError]=useState('');
  const [saved,setSaved]=useState(false);
  const retry=useRef<{payload:string;id:string}|null>(null);
  const changed=fields.filter(key=>values[key].trim()!==details.values[key].trim());
  const busy=saving||refreshing;
  function edit() { notify(''); setError(''); setConfirmed(false); }
  async function submit(event:SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if(busy||saved||!details.active) return;
    if(!changed.length) return setError('Change a detail first.');
    if(!confirmed||reason.trim().length<10) return setError('Give the reason and confirm the request.');
    const changes=Object.fromEntries(changed.map(k=>[k,values[k].trim()]));
    const payload=JSON.stringify({action:'seller_requested_changes',expectedRevision:details.revision,changes,reason:reason.trim(),confirmed});
    if(retry.current?.payload!==payload) retry.current={payload,id:crypto.randomUUID()};
    setSaving(true); setError('');
    try {
      const response=await fetch('/api/admin/sellers/'+encodeURIComponent(sellerId)+'/public-profile',{
        method:'POST',headers:{'Content-Type':'application/json','X-Hastabazaar-Actor':actorId},
        body:JSON.stringify({...JSON.parse(payload),requestId:retry.current.id}),
      });
      if([401,403].includes(response.status)) { deny?.();return; }
      const result=await response.json() as {ok?:boolean;error?:string;result?:{descriptionReview?:boolean;noticeFailed?:boolean}};
      if(!response.ok||!result.ok) { setError(result.error || 'Check the details and try again.');return; }
      setSaved(true);
      notify(result.result?.noticeFailed?'Saved. Some email notices could not be sent. Tell the seller about the change.':result.result?.descriptionReview?'Saved. Open Shop profile to review the public changes.':'Saved. The seller can see the updates in Shop profile.');
      refresh(()=>router.refresh());
    } catch { setError('We could not check whether this saved. Try the same change again.'); }
    finally { setSaving(false); }
  }
  return <section id={field ? 'edit-'+field : 'seller-corrections'} aria-label={field?labels[field]:'Help with seller details'} className={field?'min-w-0 px-4 text-base [overflow-wrap:anywhere]':'min-w-0 scroll-mt-28 rounded-2xl border bg-card px-4 py-1 text-sm [overflow-wrap:anywhere]'}>
    <details>
      {field ? <summary className="seller-detail-line cursor-pointer">
        <span>{labels[field]}</span><strong>{details.values[field] || 'Not added yet'}</strong>
        <span className="flex flex-wrap items-center justify-end gap-x-3">
          <span className="section-link inline-flex min-h-11 items-center font-semibold underline">{details.values[field] ? 'Change' : 'Add'}</span>
          {(field==='publicName'||field==='publicCity')&&<a className="section-link inline-flex min-h-11 items-center underline" href={'/admin/sellers/'+encodeURIComponent(sellerId)+'#seller-registration'}>Review</a>}
        </span>
      </summary> : <summary className="min-h-12 cursor-pointer py-3.5 text-base font-semibold">Edit details for the seller</summary>}
      {!details.active?<output className="block pb-4">This account is inactive. Check the seller’s account first.</output>:saved?
        <button className="min-h-11 underline" onClick={()=>window.location.reload()}>See saved details</button>:
        <form data-form-id="staff.public-profile-correction-request" className="space-y-4 pb-4" onSubmit={submit}>
          <p className={hint}>Only change what the seller asked for. Signing in, bank details and approval stay the same.</p>
          <fieldset disabled={busy} className={field?'grid min-w-0 gap-4':'grid min-w-0 gap-4 md:grid-cols-2'}>
            {(field ? [field] : fields).map(key=>{
              const props={className:input,value:values[key],required:changed.includes(key),
                onChange:(event:{target:{value:string}})=>{edit();setValues({...values,[key]:event.target.value});}};
              return <label key={key} className={'min-w-0 font-semibold '+(key==='description'?'md:col-span-2':'')}>
                {labels[key]}
                {key==='description'?<textarea {...props} rows={3} maxLength={2000}/>:
                  <input {...props} type={key==='email'?'email':key==='phone'?'tel':'text'} autoComplete="off"
                    maxLength={key==='email'?254:key==='phone'?16:key==='publicName'?160:key==='publicCity'?120:500}/>}
              </label>;
            })}
          </fieldset>
          {(!field||field==='email')&&<p className={hint}>Customers can see the shop email. We’ll tell the seller at both email addresses. This won’t change how they sign in.</p>}
          {(!field||field==='phone')&&<p className={hint}>Customers can see this number. Start with the country code, such as +977.</p>}
          {(!field||field==='pickupAddress'||field==='returnAddress')&&<p className={hint}>This address stays private. Include the street or a nearby landmark.</p>}
          {!!changed.length&&<div className="space-y-2 rounded-xl bg-[#f8f5ed] p-4">
            <h3 className="font-semibold">Check before saving</h3>
            {changed.map(k=><p key={k}><strong>{labels[k]}</strong> · {details.values[k]||'Empty'} → {values[k]||'Empty'}</p>)}
            {(changed.includes('pickupAddress')||changed.includes('returnAddress'))&&<p>Use the full address for future orders. The old map pin will be cleared.</p>}
            {changed.includes('pickupAddress')&&<p>Check the courier branch for the new pickup address before taking orders.</p>}
            {changed.some(key=>['description','publicName','publicCity'].includes(key))&&<p>Customers see these changes after approval in Shop profile. The legal name and registered address stay the same.</p>}
          </div>}
          <label className="block font-semibold">Why did the seller ask for this change?
            <textarea rows={2} className={input} aria-describedby={'reason-'+(field??'all')} required minLength={10} maxLength={1000} value={reason} disabled={busy}
              onChange={event=>{edit();setReason(event.target.value);}}/>
          </label>
          <p id={'reason-'+(field??'all')} className={hint}>The seller may see this reason. Write at least 10 characters. Leave out passwords, ID numbers and bank details.</p>
          <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="size-5 shrink-0" checked={confirmed}
            required disabled={busy} onChange={event=>setConfirmed(event.target.checked)}/>The seller asked for these changes and I checked them.</label>
          {error&&<p role="alert" className="font-semibold text-destructive">{error} <button type="button" className="min-h-11 underline" onClick={()=>window.location.reload()}>Reload saved details</button></p>}
          <div className="flex flex-wrap items-center gap-3">
            <button disabled={busy} className="min-h-11 rounded-xl bg-[#14213D] px-4 font-semibold text-white disabled:opacity-60">{busy?'Saving…':'Save seller changes'}</button>
            <button type="button" disabled={busy} className="min-h-11 px-3 font-semibold underline" onClick={()=>{edit();setValues(details.values);setReason('');}}>Undo my edits</button>
          </div>
        </form>}
    </details>
    {!field && details.history.length>0&&<details className="border-t">
      <summary className="min-h-11 cursor-pointer py-3 font-semibold">Changes made for this seller · {details.history.length}</summary>
      <ol className="divide-y">{details.history.map(entry=><li key={entry.id} className="space-y-1 py-3">
        <strong>{entry.actor}</strong> · {taskTime(entry.at)} · Nepal time
        <p>{entry.reason}</p>
        {entry.changes.map(c=><p key={c.field}><strong>{labels[c.field]}</strong> · {c.before||'Empty'} → {c.after}</p>)}
      </li>)}</ol>
    </details>}
  </section>;
}
