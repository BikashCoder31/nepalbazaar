import type { SellerReadiness } from '@/lib/sellers/readiness';
import { ShopStatus } from './shop-status';
import {registrationEvidenceKinds} from '@/lib/sellers/document-policy';
import { ReviewWorkspace } from './review-workspace';
import { SellerDocumentReview, DocumentChangeReview } from './seller-document-review';
import type {SellerDocumentWorkspace} from '@/lib/sellers/document-workspace';
import {documentChangeState} from '@/lib/sellers/document-display-state';
import {StaffReviewAccessBoundary} from './staff-review-access-boundary';
import {sellerDocumentLabel} from './seller-document-label';
const date=(value:number)=>new Intl.DateTimeFormat('en-NP',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kathmandu'}).format(value);
export function DocumentReviewWorkspace({workspace,sellerId,documentId,requestId,viewerId,needsReplacement,returnTo,readiness}:{returnTo?:string;readiness?:SellerReadiness|null;workspace:SellerDocumentWorkspace;sellerId:string;documentId?:string;requestId?:string;viewerId:string;needsReplacement?:boolean}) {
  const request=workspace.requests.find(item=>item.id===requestId);
  const selected=workspace.documents.find(item=>item.id===(documentId??request?.replacementId??request?.documentId));
  const original=workspace.documents.find(item=>item.id===request?.documentId);
  const state=request?documentChangeState(request,workspace.documents):selected&&!selected.currentSubmission&&selected.status!=='verified'?'Earlier submission, retained':selected?.reviewAction==='seller.document.correction_requested'?'Changes requested':selected?.status??'Unavailable';
  const permissionAvailable=!!request&&(request.status==='submitted'||request.status==='approved'&&!request.replacementId&&!workspace.permissions.some(permission=>permission.requestId===request.id));
  const evidence=(item:typeof selected)=>item?<div className="min-w-0 space-y-2 rounded-lg border p-4"><p className="break-words">{item.originalName} · {item.status}</p><p className="break-words text-sm">Version {item.id} · Submitted {date(item.uploadedAt)}</p>
    <p className="text-sm">{item.currentSubmission?'Latest submission':'Earlier submission, retained'}{item.currentEvidence?' · Current verified evidence':''}</p>
    {item.reviewedAt?<p className="text-sm">Reviewed {date(item.reviewedAt)}{item.reviewer?` by ${item.reviewer}`:''}</p>:null}{item.reviewReason?<p>{item.reviewReason}</p>:null}
    <a className="section-link inline-flex min-h-11 items-center" href={`/api/admin/seller-documents/${encodeURIComponent(item.id)}`} target="_blank" rel="noreferrer">Open private file ↗</a></div>:<p>No documents yet.</p>;
  const sellerName = workspace.seller.tradingName;
  const title = selected ? sellerDocumentLabel(selected.kind) + ' · ' + sellerName : sellerName;
  return <StaffReviewAccessBoundary actorId={viewerId} sourceId={JSON.stringify([sellerId,documentId,requestId])}><ReviewWorkspace returnTo={returnTo} actorId={viewerId} record={{name:title,reference:workspace.seller.reference,type:request?'Protected document change':'Document verification',
    owner:request?.owner??null,version:selected?.id??requestId??'unavailable',status:state,backHref:`/admin/sellers/${encodeURIComponent(sellerId)}`}}
    shopStatus={readiness !== undefined && <ShopStatus readiness={readiness} href={'/admin/sellers/' + encodeURIComponent(sellerId) + '#seller-readiness'} />}
    summary={<div className="space-y-2"><p>{state}. {request?.status==='submitted'?'Check which document the seller wants to replace and why.':request?.status==='approved'?'The seller needs to upload the approved replacement.':selected?.currentSubmission&&selected.status==='pending'?'Open this file and check it against the seller’s registration.':'Check the decision history and any remaining holds.'}</p>
      {request?<><p>Request {request.id} · Submitted {date(request.requestedAt)}</p><p>{request.reason}</p><p>{request.dueAt?`First triage due ${date(request.dueAt)}. This is the original deadline for the first review. Corrections keep the same deadline.`:'No first review deadline was recorded.'}</p></>:null}</div>}
    current={<dl className="mt-3 space-y-2"><div><dt>Recorded legal name</dt><dd>{workspace.seller.legalName}</dd></div><div><dt>Representative</dt><dd>{workspace.seller.representativeName||'Not supplied'}</dd></div>
      <div><dt>PAN / tax number</dt><dd>{workspace.identity?.pan||workspace.seller.taxNumber||'Not supplied'}</dd></div><div><dt>Government ID</dt><dd>{workspace.identity?`${workspace.identity.type.replaceAll('_',' ')}: ${workspace.identity.number}`:'See the submitted registration'}</dd></div>{original?<div><dt>Original retained evidence</dt><dd>{evidence(original)}</dd></div>:null}</dl>}
    proposed={<div className="mt-3 space-y-3">{request && !request.replacementId ? <p>No replacement has been uploaded.</p> : evidence(selected)}
      <p className="text-sm">Approval covers only the requested document. A new identity, PAN or bank account needs a separate review.</p></div>}
    evidence={<div className="mt-3 grid grid-cols-1 gap-4 @min-[36rem]:grid-cols-2">{workspace.documents.filter(item=>item.kind===selected?.kind).map(item=><div key={item.id}>{evidence(item)}</div>)}</div>}
    dependencies={<p className="mt-3">Open the file. Check the holder, name, number and issuing authority. Bank details, shop activation, publishing and payments each need their own check. Review any holds separately.</p>}
    decision={<>
      {request?<DocumentChangeReview actorId={viewerId} requestId={request.id} expectedOperationId={request.operationId} canDecide={permissionAvailable}/>:null}
      {selected?<SellerDocumentReview actorId={viewerId} sellerId={sellerId} documentId={selected.id} expectedReviewId={selected.reviewId} needsReplacement={needsReplacement} canDecide={!permissionAvailable&&!!selected.currentSubmission&&selected.status==='pending'&&(registrationEvidenceKinds as readonly string[]).includes(selected.kind)}/>:<p>No document decision is currently available. The saved status is shown above.</p>}</>}
    history={!workspace.history.length?<p>No decisions recorded yet.</p>:<ol className="mt-4 space-y-3">{workspace.history.map(event=><li key={event.id}><p>{event.action.replace('seller.document.','').replaceAll('_',' ')} · {date(event.createdAt)}{event.actor?` · ${event.actor}`:''}</p><p>{event.reason}</p></li>)}</ol>}/></StaffReviewAccessBoundary>
}
