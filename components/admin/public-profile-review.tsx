'use client';
import {useState} from 'react';
import {useRouter} from 'next/navigation';
import {PublicProfilePreview,profileDate,profileLabels,type PublicProfileWorkspace} from '@/components/seller/public-profile-fields';
import {usePublicProfileCommand,PublicProfileCommandFeedback} from '@/components/seller/public-profile-command';
function formText(data:FormData,name:string){const value=data.get(name);return typeof value==='string'?value:'';}

type Props={actorId:string;sellerId:string;workspace:PublicProfileWorkspace;canReview:boolean};
export function PublicProfileReview(props:Props){return <OwnedPublicProfileReview key={JSON.stringify([props.actorId,props.sellerId])} {...props}/>;}
function OwnedPublicProfileReview({actorId,sellerId,workspace,canReview}:Props){
 const router=useRouter(),candidate=workspace.candidate,[denied,setDenied]=useState(false),onDenied=()=>setDenied(true);
 if(denied)return <section id="public-profile" role="alert">Staff review access changed. Reopen the current Seller review before entering private notes.</section>;
 return <section id="public-profile" className="min-w-0 scroll-mt-32 space-y-5 rounded-2xl border bg-card p-5 [overflow-wrap:anywhere]"><h2 className="font-heading text-2xl">Public profile review</h2><p className="text-sm">Last regular update to the shop: {profileDate(workspace.state.lastNormalPublicationAt)}. {workspace.state.nextNormalSubmissionAt?`The seller can submit another regular update on ${profileDate(workspace.state.nextNormalSubmissionAt)} (Nepal time).`:'No waiting period is on file.'}</p>
  {workspace.state.provenance==='legacy_baseline'?<p className="text-sm">This is an older shop page. Check when it was last approved.</p>:null}{workspace.state.historyNeedsReview?<p role="alert">Check the original record before entering any approval or publication date.</p>:null}
  <div className="grid gap-4 lg:grid-cols-2"><div className="space-y-2"><h3 className="font-semibold">Current public version</h3><PublicProfilePreview value={workspace.state.current} media={workspace.media} staffSellerId={sellerId}/></div>{candidate?<div className="space-y-2"><h3 className="font-semibold">Submitted version · {candidate.status.replaceAll('_',' ')}</h3><p className="text-sm">First submitted {profileDate(candidate.firstSubmittedAt)}. A correction keeps the original submission time.</p><PublicProfilePreview value={candidate.values} media={workspace.media} staffSellerId={sellerId}/>{candidate.reviewReason?<p>{candidate.reviewReason}</p>:null}
   {canReview&&['submitted','approved'].includes(candidate.status)?<ReviewDecision actorId={actorId} onDenied={onDenied} key={candidate.id} sellerId={sellerId} id={candidate.id} version={candidate.version} approved={candidate.status==='approved'}/>:null}</div>:workspace.corrections.some(item=>['requested','authorized','clarification'].includes(item.status))?null:<p>No shop changes are waiting for review.</p>}</div>
  {!canReview?<p className="text-sm">Ask a Super Admin or someone with the Seller details job to review these changes.</p>:null}
  {workspace.corrections.map(item=><div key={item.id} id={'shop-correction-'+item.id} className="scroll-mt-32 space-y-3 border-t pt-4"><h3 className="font-semibold">Shop correction · {item.status.replaceAll('_',' ')}</h3><p>{item.reason}</p><p className="text-sm">Fields to check: {item.fields.map(field=>profileLabels[field]).join(', ')}. Requested {profileDate(item.requestedAt)}.{item.nextUpdateAt?` Next update ${profileDate(item.nextUpdateAt)}.`:''}</p>{item.desired?<ProfileComparison sellerId={sellerId} workspace={workspace} desired={item.desired}/>:<p>Waiting for the owner to send the correction.</p>}{item.reviewReason?<p>{item.reviewReason}</p>:null}
   {canReview&&['requested','authorized','clarification'].includes(item.status)?<ReviewDecision actorId={actorId} onDenied={onDenied} sellerId={sellerId} id={item.id} version={item.version} correction hasDesired={!!item.desired}/>:null}</div>)}
  {canReview?<StaffCorrectionRequest actorId={actorId} onDenied={onDenied} sellerId={sellerId} baseVersion={workspace.state.version}/>:null}
  {canReview&&workspace.state.historyNeedsReview?<LegacyHistoryReconciliation actorId={actorId} onDenied={onDenied} sellerId={sellerId} version={workspace.state.version}/>:null}
  <button type="button" className="underline max-md:min-h-11" onClick={()=>router.refresh()}>Refresh the profile and keep my notes</button>
  <details><summary className="cursor-pointer font-medium max-md:min-h-11 max-md:content-center">Decision history</summary><ol className="mt-3 space-y-2">{workspace.history.map(item=><li key={item.id}><strong>{item.action.replaceAll('_',' ')}</strong> · {profileDate(item.createdAt)}<p>{item.reason}</p></li>)}</ol></details>
 </section>;
}
function ProfileComparison({workspace, sellerId, desired}: Pick<Props, 'workspace' | 'sellerId'> & {
  desired: NonNullable<PublicProfileWorkspace['corrections'][number]['desired']>;
}) {
  return <div className="@container">
    <div className="grid min-w-0 gap-4 @min-[38rem]:grid-cols-2">
      <section className="min-w-0 space-y-2 rounded-xl border p-3">
        <h4 className="font-semibold">What shoppers see now</h4>
        <PublicProfilePreview value={workspace.state.current} media={workspace.media} staffSellerId={sellerId}/>
      </section>
      <section className="min-w-0 space-y-2 rounded-xl border p-3">
        <h4 className="font-semibold">With the requested changes</h4>
        <PublicProfilePreview value={{...workspace.state.current,...desired}} media={workspace.media} staffSellerId={sellerId}/>
      </section>
    </div>
  </div>;
}

function ReviewDecision({desk=false,actorId,onDenied,sellerId,id,version,approved=false,correction=false,hasDesired=true}:{desk?:boolean;actorId:string;onDenied:()=>void;sellerId:string;id:string;version:number;approved?:boolean;correction?:boolean;hasDesired?:boolean}){
 const command=usePublicProfileCommand(`/api/admin/sellers/${encodeURIComponent(sellerId)}/public-profile`,desk?()=>window.dispatchEvent(new Event('seller-desk-decided')):undefined,undefined,{actorId,onAccessDenied:onDenied}),confirmationKey=`${id}:${version}`,[confirmedVersion,setConfirmedVersion]=useState<string|null>(null);
 const options=correction?[...(hasDesired?[['apply','Approve and show the change'],['hide','Hide only the unsafe material']]:[]),['clarify','Ask the seller a question'],['decline','Decline the change']]:approved?[['publish','Publish this approved version']]:[['approve_only','Approve only — keep private'],['approve_publish','Approve and publish'],['request_changes','Request changes'],['reject','Reject proposal']];
 const [selectedAction,setAction]=useState(options[0][0]),action=options.some(([value])=>value===selectedAction)?selectedAction:options[0][0];
 return <form data-form-id="staff.public-profile-review" className="space-y-3" onSubmit={event=>{event.preventDefault();const data=new FormData(event.currentTarget);void command.run({action,[correction?'correctionId':'candidateId']:id,expectedVersion:version,reason:data.get('reason'),...(correction?{scopeConfirmed:confirmedVersion===confirmationKey,...(action==='clarify'?{nextUpdateAt:Date.parse(formText(data,'nextUpdate')+'+05:45')}: {})}:{})});}}>
  <fieldset disabled={command.locked} className="space-y-3"><label className="block text-sm">Profile decision<select className="block w-full rounded-lg border p-3" value={action} onChange={event=>setAction(event.target.value)}>{options.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
   <label className="block text-sm">Reason shown to the seller<textarea name="reason" required minLength={10} maxLength={1000} rows={3} className="block w-full rounded-lg border p-3"/></label>
   {correction&&action==='clarify'?<label className="block text-sm">Your next update time (Nepal time)<input type="datetime-local" name="nextUpdate" required className="block w-full rounded-lg border p-3"/></label>:null}
   <label className="flex min-h-11 items-start gap-3"><input className="mt-1 size-5 shrink-0" type="checkbox" checked={confirmedVersion===confirmationKey} onChange={event=>setConfirmedVersion(event.target.checked?confirmationKey:null)}/>I checked the current shop page, the changes and any photos.</label>
   {action==='apply'&&<p className="text-sm">Customers will see the new details as soon as you save.</p>}
   <button data-desk-action={desk?(action==='apply'?'approve':action==='clarify'?'change':undefined):undefined} className="rounded-lg bg-primary px-4 py-3 text-primary-foreground" disabled={confirmedVersion!==confirmationKey}>Record profile decision</button>
  </fieldset><PublicProfileCommandFeedback command={command}/></form>;
}
function StaffCorrectionRequest({actorId,onDenied,sellerId,baseVersion}:{actorId:string;onDenied:()=>void;sellerId:string;baseVersion:number}){
 const command=usePublicProfileCommand(`/api/admin/sellers/${encodeURIComponent(sellerId)}/public-profile`,undefined,undefined,{actorId,onAccessDenied:onDenied});
 return <details className="border-t pt-4"><summary className="cursor-pointer font-medium max-md:min-h-11 max-md:content-center">Request a specific factual correction</summary><form data-form-id="staff.public-profile-correction-request" className="mt-3 space-y-3" onSubmit={event=>{event.preventDefault();const data=new FormData(event.currentTarget);void command.run({action:'request_correction',baseVersion,fields:data.getAll('fields'),reason:data.get('reason'),nextUpdateAt:Date.parse(formText(data,'nextUpdate')+'+05:45')});}}>
  <fieldset disabled={command.locked} className="space-y-3"><fieldset><legend>Exact correction scope</legend>{Object.entries(profileLabels).map(([field,label])=><label className="block text-sm" key={field}><input type="checkbox" name="fields" value={field}/> {label}</label>)}</fieldset><label className="block text-sm">Correction requested<textarea name="reason" required minLength={10} maxLength={1000} rows={3} className="block w-full rounded-lg border p-3"/></label><label className="block text-sm">Your next update time (Nepal time)<input type="datetime-local" name="nextUpdate" required className="block w-full rounded-lg border p-3"/></label><button className="rounded-lg border px-4 py-3">Request scoped correction</button></fieldset><PublicProfileCommandFeedback command={command}/>
 </form></details>;
}
function LegacyHistoryReconciliation({actorId,onDenied,sellerId,version}:{actorId:string;onDenied:()=>void;sellerId:string;version:number}){
 const command=usePublicProfileCommand(`/api/admin/sellers/${encodeURIComponent(sellerId)}/public-profile`,undefined,undefined,{actorId,onAccessDenied:onDenied}),[hasReliableTime,setHasReliableTime]=useState(false),[confirmedVersion,setConfirmedVersion]=useState<number|null>(null);
 return <form data-form-id="staff.public-profile-history-reconciliation" className="space-y-3 border-t pt-4" onSubmit={event=>{event.preventDefault();const data=new FormData(event.currentTarget);void command.run({action:'reconcile_legacy',expectedVersion:version,reliableSavedAt:hasReliableTime?Date.parse(formText(data,'savedAt')+'+05:45'):null,evidenceReference:data.get('evidence'),reason:data.get('reason')});}}><h3 className="font-semibold">Reconcile the legacy history</h3><p className="text-sm">Retain the original source. Record a proven historical save time, or explicitly record that no reliable time exists. This action does not publish or start a new cooldown; any draft needs comparison with this reconciled version.</p><fieldset disabled={command.locked} className="space-y-3"><label className="block text-sm"><input type="checkbox" checked={hasReliableTime} onChange={event=>setHasReliableTime(event.target.checked)}/>The inspected source establishes a reliable historical save time</label>{hasReliableTime?<label className="block text-sm">Proven historical save (Nepal time)<input className="block w-full rounded-lg border p-3" type="datetime-local" name="savedAt" required/></label>:<p className="text-sm">Selected outcome: no reliable historical timestamp.</p>}<label className="block text-sm">Inspected source reference<input className="block w-full rounded-lg border p-3" name="evidence" required minLength={5} maxLength={500}/></label><label className="block text-sm">Reconciliation reason<textarea className="block w-full rounded-lg border p-3" name="reason" required minLength={10} maxLength={1000}/></label><label className="block text-sm"><input type="checkbox" checked={confirmedVersion===version} onChange={event=>setConfirmedVersion(event.target.checked?version:null)}/>I inspected the actual retained source for this version</label><button className="rounded-lg border px-4 py-3" disabled={confirmedVersion!==version}>Record historical reconciliation</button></fieldset><PublicProfileCommandFeedback command={command}/></form>;
}

export function DeskProfileCorrection({actorId,sellerId,workspace,correctionId,canReview}: Props & {correctionId:string}) {
 const [denied,setDenied]=useState(false);
 const item=workspace.corrections.find(row=>row.id===correctionId);
 if(denied||!item)return <p>This correction is no longer available for review.</p>;
 return <section className="min-w-0 space-y-3 rounded-xl border bg-white p-4">
  <h2 className="font-heading text-2xl">Shop profile correction</h2><p>{item.reason}</p>
  <p>Scope · {item.fields.map(field=>profileLabels[field]).join(', ')}</p>
  <p className="text-sm text-muted-foreground">Requested {profileDate(item.requestedAt)}{item.nextUpdateAt ? ' · Next update ' + profileDate(item.nextUpdateAt) : ''}</p>
  {item.desired ? <ProfileComparison sellerId={sellerId} workspace={workspace} desired={item.desired}/> : <p>Waiting for the seller’s changes.</p>}
  {canReview&&['requested','authorized','clarification'].includes(item.status)?<ReviewDecision desk actorId={actorId} onDenied={()=>setDenied(true)} sellerId={sellerId} id={item.id} version={item.version} correction hasDesired={!!item.desired}/>:<p>See the recorded status above.</p>}
 </section>;
}
