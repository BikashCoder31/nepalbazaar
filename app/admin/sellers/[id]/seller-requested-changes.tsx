'use client';

import { useEffect, useRef, useState, useTransition, type SubmitEvent } from 'react';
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
const effects:Record<Field,string> = {
  publicName:'Customers see the new shop name after review. The legal name stays the same.',
  publicCity:'Customers see the new town after review. The registered address stays the same.',
  description:'Customers see the new description after review in Shop profile.',
  phone:'Customers see the new shop number when you save.',
  email:'Customers see the new shop email when you save. We notify the seller at the old and new addresses. Sign-in stays the same.',
  pickupAddress:'For future pickups only. This address stays private. The old map pin is cleared. Check the courier branch before taking orders.',
  returnAddress:'For future returns only. This address stays private. The old map pin is cleared.',
};

function ProtectedDetails({sellerId}:{sellerId:string}) {
  const path='/admin/sellers/'+encodeURIComponent(sellerId);
  return <nav aria-label="Separate seller checks" className="min-w-0 rounded-xl bg-[#f8f5ed] px-3 py-2 text-sm">
    <p>Use the separate checks below for these details. A Super Admin handles sign-in help.</p>
    <div className="flex flex-wrap gap-x-4">
      {([['seller-bank','Bank details'],['seller-evidence','ID and papers'],['seller-registration','Legal details'],
        ['seller-account','Sign-in and account history']] as const).map(([id,label])=>
        <a key={id} href={path+'#'+id} className="section-link inline-flex min-h-11 items-center font-semibold underline">{label}</a>)}
    </div>
  </nav>;
}

export function SellerRequestedChanges({actorId,sellerId,details,field}:{actorId:string;sellerId:string;details:Details;field?:Field}) {
  const [message,setMessage]=useState('');
  useEffect(()=>{
    if(field) return;
    // Links from Seller details sometimes point inside closed sections of the seller record.
    function openSection() {
      const id=window.location.hash.slice(1);
      if(!['seller-corrections','seller-account','seller-bank','seller-evidence','seller-registration','public-profile'].includes(id)) return;
      const target=document.getElementById(id);
      if(!target) return;
      const panel=id==='seller-corrections'?target.querySelector('details'):target;
      for(let el:HTMLElement|null=panel;el;el=el.parentElement) if(el instanceof HTMLDetailsElement) el.open=true;
      if(panel instanceof HTMLDetailsElement) panel.querySelector('summary')?.focus({preventScroll:true});
      target.scrollIntoView({block:'start'});
    }
    openSection();
    window.addEventListener('hashchange',openSection);
    return ()=>window.removeEventListener('hashchange',openSection);
  },[sellerId,field]);
  return <>
    {message && <output className="block rounded-xl bg-green-50 px-4 py-3 text-sm font-semibold text-green-900">{message} {message.includes('Open Shop profile')&&<a className="inline-flex min-h-11 items-center underline" href={'/admin/sellers/'+encodeURIComponent(sellerId)+'#public-profile'}>Review changes</a>}</output>}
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
  const [picked,setPicked]=useState<Field[]>(field?[field]:[]);
  const [reason,setReason]=useState('');
  const [confirmed,setConfirmed]=useState(false);
  const [saving,setSaving]=useState(false);
  const [refreshing,refresh]=useTransition();
  const [error,setError]=useState('');
  const [saved,setSaved]=useState(false);
  const retry=useRef<{payload:string;id:string}|null>(null);
  const missing=fields.filter(key=>!details.values[key].trim());
  const changed=picked.filter(key=>values[key].trim()!==details.values[key].trim());
  const busy=saving||refreshing;
  function edit() { notify(''); setError(''); setConfirmed(false); }
  function undo(key:Field) {
    edit();
    setValues({...values,[key]:details.values[key]});
    if(!field) setPicked(picked.filter(item=>item!==key));
    document.getElementById((field?'edit-value-':'select-edit-')+key)?.focus();
  }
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
      const savedMessage=result.result?.descriptionReview?'Saved. Open Shop profile to review the public changes.':'Saved. The seller can see the updates in Shop profile.';
      notify(savedMessage+(result.result?.noticeFailed?' Some email notices could not be sent. Tell the seller about the change.':''));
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
      </summary> : <summary className="min-h-12 cursor-pointer py-3.5 text-base font-semibold">
        Edit details for the seller
        <span className={hint+' mt-1 block font-normal'}>Add or correct several details in one go.</span>
        {missing.length>0 && <span className="mt-1 block text-sm text-[#81500e]">Missing · {missing.map(key=>labels[key]).join(', ')}</span>}
      </summary>}
      {!details.active?<output className="block pb-4">This account is inactive. Check the seller’s account first.</output>:saved?
        <button className="min-h-11 underline" onClick={()=>window.location.reload()}>See saved details</button>:
        <form data-form-id="staff.public-profile-correction-request" className="space-y-4 pb-4" onSubmit={submit}>
          <p className={hint}>Only change what the seller asked for. Signing in, bank details and approval stay the same.</p>
          {!field && <fieldset disabled={busy} className="min-w-0">
            <legend className="pb-2 font-semibold">Which details did the seller ask you to change?</legend>
            <div className="grid min-w-0 gap-2 sm:grid-cols-2">
              {fields.map(key=><label key={key} className={'flex min-h-12 min-w-0 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 '+
                (picked.includes(key)?'border-[#14213D] bg-[#edf2fa]':'border-[#dbcdbb]')}>
                <input id={'select-edit-'+key} type="checkbox" className="size-5 shrink-0 accent-[#14213d]"
                  checked={picked.includes(key)} aria-label={'Edit '+labels[key]} onChange={event=>{
                    edit();
                    if(!event.target.checked)setValues({...values,[key]:details.values[key]});
                    setPicked(event.target.checked?[...picked,key]:picked.filter(item=>item!==key));
                  }}/>
                <span className="min-w-0 font-semibold">{labels[key]}</span>
                {missing.includes(key)&&<span className="ml-auto text-[#81500e]">Missing</span>}
              </label>)}
            </div>
          </fieldset>}
          {picked.length>0&&<fieldset disabled={busy} className={field?'grid min-w-0 gap-4':'grid min-w-0 gap-4 md:grid-cols-2'}>
            {picked.map(key=>{
              const id=(field?'edit-value-':'edit-all-')+key;
              const note=key==='phone'?'Use the country code, such as +977.':key==='pickupAddress'||key==='returnAddress'
                ?'Give the full address with a street or nearby landmark.':key==='email'?'Use the email customers can contact.':'';
              const props={className:input,value:values[key],required:changed.includes(key),
                id,'aria-describedby':note?id+'-hint':undefined,
                onChange:(event:{target:{value:string}})=>{edit();setValues({...values,[key]:event.target.value});}};
              return <div key={key} className={'min-w-0 '+(!field&&key==='description'?'md:col-span-2':'')}>
                <label className="font-semibold" htmlFor={id}>{labels[key]}</label>
                {key==='description'?<textarea {...props} rows={3} maxLength={2000}/>:
                  <input {...props} type={key==='email'?'email':key==='phone'?'tel':'text'} autoComplete="off"
                    maxLength={key==='email'?254:key==='phone'?16:key==='publicName'?160:key==='publicCity'?120:500}/>}
                {note&&<p id={id+'-hint'} className={hint+' mt-1'}>{note}</p>}
              </div>;
            })}
          </fieldset>}
          {!!changed.length&&<section className="space-y-2 rounded-xl bg-[#f8f5ed] p-4" aria-label="Check before saving">
            <h3 className="font-semibold">Check before saving</h3>
            {changed.map(k=><div key={k} className="space-y-1 border-t">
              <div className="flex flex-wrap items-center justify-between gap-x-3"><strong>{labels[k]}</strong>
                <button type="button" className="min-h-11 font-semibold underline" disabled={busy}
                  aria-label={'Undo '+labels[k]} onClick={()=>undo(k)}>Undo</button>
              </div>
              <p className="whitespace-pre-line"><span className="sr-only">Before </span>{details.values[k]||'Not added yet'}
                <span aria-hidden="true"> → </span><span className="sr-only">New value </span><strong>{values[k].trim()||'Enter the new detail'}</strong></p>
              <p className={hint}>{effects[k]}</p>
            </div>)}
          </section>}
          {picked.length>0&&<>
          <label className="block font-semibold">Why did the seller ask for this change?
            <textarea rows={2} className={input} aria-describedby={'reason-'+(field??'all')} required minLength={10} maxLength={1000} value={reason} disabled={busy}
              onChange={event=>{edit();setReason(event.target.value);}}/>
          </label>
          <p id={'reason-'+(field??'all')} className={hint}>The seller may see this reason. Write at least 10 characters. Leave out passwords, ID numbers and bank details.</p>
          <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="size-5 shrink-0" checked={confirmed}
            required disabled={busy||!changed.length} onChange={event=>setConfirmed(event.target.checked)}/>The seller asked for these changes and I checked them.</label>
          {error&&<p role="alert" className="font-semibold text-destructive">{error} <button type="button" className="min-h-11 underline" onClick={()=>window.location.reload()}>Reload saved details</button></p>}
          <div className="flex flex-wrap items-center gap-3">
            <button disabled={busy||!changed.length} className="min-h-12 rounded-xl bg-[#14213D] px-4 font-semibold text-white disabled:opacity-60">{busy?'Saving…':'Save seller changes'}</button>
            <button type="button" disabled={busy} className="min-h-11 px-3 font-semibold underline" onClick={()=>{edit();setValues(details.values);setReason('');if(!field)setPicked([]);}}>Undo my edits</button>
          </div>
          {!changed.length&&<p className={hint}>Enter a new detail to save a change.</p>}
          </>}
        </form>}
      {!field&&<div className="pb-3"><ProtectedDetails sellerId={sellerId}/></div>}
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
