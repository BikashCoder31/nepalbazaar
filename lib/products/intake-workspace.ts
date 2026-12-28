import { restoreDraftMessage } from './draft-visibility';
import type {Correction} from './requested-corrections';
import { applyPackedWeightCorrections, showCurrentPackedWeights } from './packed-weight-corrections';
import { routeNewReviewTask } from '../workflows/review-tasks';
import {getLegacyProductObservation} from './legacy-observation';
import {prepareProductPublicationCandidate,prepareIncompleteProductCandidate} from './publication-candidates';
import {retainProductFormContext,type IntakeFormContext} from './intake-form-context';
import {commandReceipt,type CommandContext} from '../workflows/contracts';
import {calculateServiceDueAt,CONTINUOUS_CALENDAR_VERSION} from '../workflows/service-clock';
import {digestFormRequest} from '../forms/submission';
import {CategoryContractError,getProductIntakeDraft,prepareProductIntakeDraft,getCategoryDetailGroups,readCategoryReviewSubmission} from './category-contracts';
import {exchangeOfferIssues} from './product-promises';
import {evaluateCategoryReadiness,type ProductDetailAnswers} from './category-fields';
import {firstReviewStockStatements} from './offer-inventory';
import {initialStockPlan,offerPhotoIssues,offerPublicationIssues,retainOfferMatrix,validateOfferMatrix,physicalOfferIdentity,packedWeightIssue,type OfferMatrix} from './offer-contracts';
import {offerGuard} from './offer-support';
import type {ProductPublication} from './publication-contract';
import type {ProductPriceRevisionInput} from './price-revision';
import {isProductImageType,productMediaLimitIssue,type ProductMediaLimitIssue} from './intake-media-limits';
import {operationalBusinessNotificationStatements} from '../operations/business-notifications';
import { isPackedWeightGrams, packedWeightRange } from '../shipping/packed-weight';
import { packedWeightSchemaAvailable } from '../shipping/packed-weight-storage';
import { firstDraftStockIssue, isPendingCategoryPolicy, usesGuidedProductEditor } from './guided-product-steps';
import { productGiftOccasionIds } from './gift-occasion-policy';
import { unavailableSellerOccasion } from './seller-gift-occasions';

export interface IntakeSnapshot{priceRequest?:{requestId:string;expectedRevision:string|null;input:ProductPriceRevisionInput};formContext?:IntakeFormContext|null;categoryId:string|null;answers:ProductDetailAnswers;offers:OfferMatrix;mediaIds:string[];removedMediaIds?:string[];privateReview:Partial<Record<'originEvidenceReference'|'licenceReference'|'note',string>>;packedWeightGrams?:number|null}
export interface WorkspaceInput extends Omit<IntakeSnapshot,'answers'|'offers'|'privateReview'|'formContext'|'priceRequest'|'packedWeightGrams'|'removedMediaIds'>{draftId:string|null;sellerId:string;answers:unknown;offers:unknown;privateReview:unknown;formContext?:unknown;packedWeightGrams?:unknown;removedMediaIds?:unknown}
type WorkspaceResult={id:string;revision:number;versionId:string};
function privateReview(raw:unknown):IntakeSnapshot['privateReview']{
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.entries(raw).some(([key,value])=>!['originEvidenceReference','licenceReference','note'].includes(key)||typeof value!=='string'||value.length>4000))throw new CategoryContractError('Keep only supported product-review notes here. Private pricing uses its separate owner controls.',400);return structuredClone(raw) as IntakeSnapshot['privateReview'];
}
function retainedMediaIds(raw:unknown){if(!Array.isArray(raw)||raw.length>500||new Set(raw).size!==raw.length||raw.some(id=>typeof id!=='string'||!/^[A-Za-z0-9_-]{1,160}$/.test(id)))throw new CategoryContractError('Choose the completed uploads for this private draft.',400);return [...raw] as string[];}
export class ProductMediaLimitError extends CategoryContractError {
 constructor(readonly issue:ProductMediaLimitIssue){super(issue.message,413);}
}
export async function mediaGuard(db:D1Database,draftId:string,ownerId:string,ids:readonly string[]){
 const statements:D1PreparedStatement[]=[];
 const files:{sizeBytes:number;mimeType:string}[]=[];
 const predicate="EXISTS(SELECT 1 FROM product_intake_media WHERE id=? AND draft_id=? AND owner_id=? AND state='ready')";
 for(const id of ids){
  const values=[id,draftId,ownerId];
  const media=await db.prepare("SELECT size_bytes AS size,mime_type AS mime FROM product_intake_media WHERE id=? AND draft_id=? AND owner_id=? AND state='ready'")
   .bind(...values).first<{size:number;mime:string}>();
  const sizeBytes=Number(media?.size);
  if(!media||!Number.isSafeInteger(sizeBytes)||sizeBytes<=0||!(isProductImageType(media.mime)||media.mime==='video/mp4'))
   throw new CategoryContractError('This file is not a supported completed upload belonging to the same private draft.',403);
  files.push({sizeBytes,mimeType:media.mime});
  statements.push(...offerGuard(db,predicate,values));
 }
 const issue=productMediaLimitIssue(files);
 if(issue)throw new ProductMediaLimitError(issue);
 return statements;
}
export {getProductIntakeReview,proposeProductIntakeChanges,confirmProductIntakeProposal,triageProductIntake} from './intake-assistance';
async function readiness(db:D1Database,snapshot:IntakeSnapshot,draftId:string,ownerId:string){
 const category=await getCategoryDetailGroups(db,snapshot.categoryId),first=snapshot.offers.offers.find(row=>row.included),photos:{id:string}[]=[];
 for(let start=0;start<snapshot.mediaIds.length;start+=90){const ids=snapshot.mediaIds.slice(start,start+90);photos.push(...(await db.prepare(`SELECT id FROM product_intake_media WHERE id IN (${ids.map(()=>'?').join(',')}) AND state='ready' AND mime_type IN ('image/jpeg','image/png','image/webp')`).bind(...ids).all<{id:string}>()).results);}
 const result=evaluateCategoryReadiness(category,{...snapshot.answers,...(first?{price:first.price}:{}),coverImage:photos[0]?.id??''}),matrix=validateOfferMatrix(snapshot.offers);
 const offerIssues=[...offerPublicationIssues(matrix),...exchangeOfferIssues(snapshot.answers,matrix.matrix)];
 offerIssues.push(...offerPhotoIssues(matrix.matrix,new Set(photos.map(photo=>photo.id))));
 const identities=(await db.prepare('SELECT i.id,i.physical_json AS physical FROM product_publication_links l JOIN product_offer_identities i ON i.product_id=l.product_id WHERE l.draft_id=?').bind(draftId).all<{id:string;physical:string}>()).results;
 for(const row of matrix.matrix.offers.filter(row=>row.included)){const retained=identities.find(identity=>identity.id===row.id);if(retained&&retained.physical!==physicalOfferIdentity(row))offerIssues.push({field:'offers',offerId:row.id,reason:'A different physical unit or pack needs a new offer identity; retained stock and order history cannot be rewritten.',code:'invalid'});}
 const publication=[...result.publication,...offerIssues];
 if(!publication.some(issue=>issue.field==='occasionIds')&&await unavailableSellerOccasion(db,ownerId,productGiftOccasionIds(snapshot.answers.occasionIds))){
  publication.push({field:'occasionIds',reason:'Remove any gift occasions that are unavailable to this shop.',code:'invalid'});
 }
 return {...result,categoryVersionId:category.versionId,publication,publicationReady:publication.length===0,reviewReady:publication.every(issue=>issue.code==='eligibility'),orderingFactsReady:publication.length===0&&result.ordering.length===0};
}
export async function prepareProductWorkspace(db:D1Database,ctx:CommandContext,input:WorkspaceInput){
 if(!input||Object.keys(input).some(key=>!['draftId','sellerId','categoryId','answers','offers','mediaIds','privateReview','formContext','packedWeightGrams','removedMediaIds'].includes(key)))throw new CategoryContractError('Use supported product workspace fields only.',400);
 const offers=retainOfferMatrix(input.offers),mediaIds=retainedMediaIds(input.mediaIds),review=privateReview(input.privateReview),details=await prepareProductIntakeDraft(db,{...ctx,requestId:await digestFormRequest(['workspace-details',ctx.requestId])},{draftId:input.draftId,sellerId:input.sellerId,categoryId:input.categoryId,answers:input.answers});
 const requestedRemovals=input.removedMediaIds===undefined?undefined:retainedMediaIds(input.removedMediaIds);
 const form=await retainProductFormContext(db,input.formContext);
 const payload={...input,offers,mediaIds,privateReview:review},source={action:'product.workspace.saved',subjectType:'product_intake',subjectId:input.draftId??'new'},receipt=await commandReceipt(db,ctx,source,payload);
 if(receipt.replayed)return {result:receipt.result as WorkspaceResult,statements:[] as D1PreparedStatement[],replayed:true,source,payload};
 if(details.replayed)throw new CategoryContractError('The paired workspace outcome needs reconciliation; keep and retry the original request.',503);
 const versionId=crypto.randomUUID(),result={...details.result,versionId};
 const existing=await db.prepare('SELECT v.created_at AS savedAt,v.snapshot_json AS snapshot FROM product_intake_workspace_heads h JOIN product_intake_workspace_versions v ON v.id=h.version_id WHERE h.draft_id=?').bind(result.id).first<{savedAt:number;snapshot:string}>();
 const earlier=existing?JSON.parse(existing.snapshot) as IntakeSnapshot:null;
 const previousRemovals=new Set(earlier?.removedMediaIds);
 const attached=new Set(mediaIds);
 const removedMediaIds=(requestedRemovals??Array.from(previousRemovals)).filter(id=>!attached.has(id));
 const removedGuards:D1PreparedStatement[]=[];
 for(const id of removedMediaIds){
  if(previousRemovals.has(id))continue;
  const values=[id,result.id,ctx.actorId];
  const ownership='EXISTS(SELECT 1 FROM product_intake_media WHERE id=? AND draft_id=? AND owner_id=?)';
  if(!await db.prepare('SELECT 1 WHERE '+ownership).bind(...values).first()){
   throw new CategoryContractError('Only uploads belonging to this private draft can be removed.',403);
  }
  removedGuards.push(...offerGuard(db,ownership,values));
 }
 let packedWeightGrams=earlier?.packedWeightGrams;
 if(input.packedWeightGrams!==undefined && await packedWeightSchemaAvailable(db)){
  if(input.packedWeightGrams!==null&&!isPackedWeightGrams(input.packedWeightGrams))throw new CategoryContractError(packedWeightRange,400);
  packedWeightGrams=input.packedWeightGrams;
 }
 const snapshot:IntakeSnapshot={formContext:form.context,categoryId:input.categoryId,answers:details.payload.answers,offers:structuredClone(offers),mediaIds,privateReview:review,
  ...(removedMediaIds.length?{removedMediaIds}:{}),...(packedWeightGrams===undefined?{}:{packedWeightGrams})};
 if(existing && earlier){
  // An old editor can omit the new field. Explicit null switches a row back to the shared weight.
  const prior = new Map(earlier.offers.offers.map(row=>[row.id,row.packedWeightGrams]));
  for(const row of snapshot.offers.offers){
   const saved = prior.get(row.id);
   if(row.packedWeightGrams===undefined && saved!=null)row.packedWeightGrams=saved;
  }
  await applyPackedWeightCorrections(db,result.id,existing.savedAt,snapshot,earlier);
 }
 const statements=[...details.statements,...form.statements,...removedGuards,...await mediaGuard(db,result.id,ctx.actorId,mediaIds),db.prepare('INSERT INTO product_intake_workspace_versions(id,draft_id,revision,snapshot_json,created_by,created_at) VALUES(?,?,?,?,?,?)').bind(versionId,result.id,result.revision,JSON.stringify(snapshot),ctx.actorId,ctx.now),existing?db.prepare('UPDATE product_intake_workspace_heads SET version_id=? WHERE draft_id=?').bind(versionId,result.id):db.prepare('INSERT INTO product_intake_workspace_heads(draft_id,version_id) VALUES(?,?)').bind(result.id,versionId),receipt.insert(result)];
 return {result,statements,replayed:false,source,payload};
}
export async function saveProductWorkspace(db:D1Database,ctx:CommandContext,input:WorkspaceInput,additionalStatements?:(result:WorkspaceResult)=>D1PreparedStatement[]){
 const prepared=await prepareProductWorkspace(db,ctx,input);if(prepared.replayed)return prepared.result;
 try{await db.batch([...(additionalStatements?.(prepared.result)??[]),...prepared.statements]);}catch(error){const retry=await commandReceipt(db,ctx,prepared.source,prepared.payload);if(retry.replayed)return retry.result as WorkspaceResult;throw new CategoryContractError(/constraint|conflict|guard/i.test(String(error))?'The draft or current authority changed. Keep your entries and compare the saved version.':'The workspace save is not confirmed. Retry the same request.',/constraint|conflict|guard/i.test(String(error))?409:503);}return prepared.result;
}
const caseColumns='id AS caseId,cycle_number AS cycleNumber,version_id AS versionId,revision,state,first_requested_at AS firstRequestedAt,triage_due_at AS triageDueAt,triaged_at AS triagedAt,first_complete_at AS firstCompleteAt,review_due_at AS reviewDueAt,first_reviewed_at AS firstReviewedAt,last_event_id AS lastEventId,active_proposal_id AS activeProposalId';
type IntakeCase={caseId:string;cycleNumber:number;versionId:string;revision:number;state:string;firstRequestedAt:number;triageDueAt:number;triagedAt:number|null;firstCompleteAt:number|null;reviewDueAt:number|null;firstReviewedAt:number|null;lastEventId:string;activeProposalId:string|null};
export async function getProductWorkspace(db:D1Database,actorId:string,id:string){
 const draft=await getProductIntakeDraft(db,actorId,id),head=await db.prepare('SELECT v.id,v.revision,v.created_at AS savedAt,v.snapshot_json AS snapshot FROM product_intake_workspace_heads h JOIN product_intake_workspace_versions v ON v.id=h.version_id WHERE h.draft_id=?').bind(id).first<{id:string;revision:number;savedAt:number;snapshot:string}>(),saved=head?JSON.parse(head.snapshot) as IntakeSnapshot & { draftShelf?:string }:null,snapshot:IntakeSnapshot={formContext:saved?.formContext??null,categoryId:draft.categoryId,answers:draft.answers,offers:saved?.offers??{axes:[],offers:[]},mediaIds:saved?.mediaIds??[],privateReview:saved?.privateReview??{},...(saved?.removedMediaIds?.length?{removedMediaIds:saved.removedMediaIds}:{}),...(saved?.packedWeightGrams===undefined?{}:{packedWeightGrams:saved.packedWeightGrams})};
 const work=await db.prepare(`SELECT ${caseColumns} FROM product_intake_cases WHERE draft_id=? ORDER BY cycle_number DESC LIMIT 1`).bind(id).first<IntakeCase>(),frozen=work?await db.prepare('SELECT snapshot_json AS snapshot,kind FROM product_intake_workspace_versions WHERE id=? AND draft_id=?').bind(work.versionId,id).first<{snapshot:string;kind:'private'|'review_only'}>():null;
 const uploads=(await db.prepare('SELECT id,mime_type AS mimeType,size_bytes AS sizeBytes,original_name AS originalName,request_id AS requestId,state,completed_at AS completedAt FROM product_intake_media WHERE draft_id=? AND owner_id=? ORDER BY created_at,id').bind(id,actorId).all<{id:string;mimeType:string;sizeBytes:number;originalName:string;requestId:string;state:'uploading'|'ready';completedAt:number|null}>()).results;
 const proposal=work?.activeProposalId?await db.prepare("SELECT id,base_version_id AS baseVersionId,patch_json AS patch,source_note AS sourceNote,created_at AS createdAt FROM product_intake_proposals WHERE id=? AND case_id=? AND state='pending'").bind(work.activeProposalId,work.caseId).first<{id:string;baseVersionId:string;patch:string;sourceNote:string;createdAt:number}>():null;
 const activity=work?(await db.prepare('SELECT id,kind,version_id AS versionId,detail_json AS detail,created_at AS createdAt FROM product_intake_events WHERE case_id=? ORDER BY created_at DESC,id DESC LIMIT 100').bind(work.caseId).all<{id:string;kind:string;versionId:string;detail:string;createdAt:number}>()).results.map(event=>{const detail=JSON.parse(event.detail) as Record<string,unknown>;return {id:event.id,kind:event.kind,...(event.kind==='received'&&event.versionId===work.versionId&&detail.confirmedInitialStock===true?{confirmedInitialStock:true}:{}),createdAt:event.createdAt,note:typeof detail.sellerMessage==='string'?detail.sellerMessage:typeof detail.note==='string'?detail.note:typeof detail.nextAction==='string'?detail.nextAction:''};}):[];
 const publicSource=await db.prepare('SELECT l.product_id AS productId,l.base_version_id AS baseVersionId,h.current_version_id AS currentVersionId,h.revision,h.pending_version_id AS pendingVersionId,p.slug,p.status,d.public_json AS publicJson FROM product_publication_links l JOIN product_publication_heads h ON h.product_id=l.product_id JOIN products p ON p.id=l.product_id LEFT JOIN product_publication_decisions d ON d.id=h.current_publication_id WHERE l.draft_id=?').bind(id).first<{productId:string;baseVersionId:string|null;currentVersionId:string|null;revision:number;pendingVersionId:string|null;slug:string;status:string;publicJson:string|null}>();
 if(publicSource && head)await applyPackedWeightCorrections(db,id,head.savedAt,snapshot);
 const publication=publicSource?{productId:publicSource.productId,baseVersionId:publicSource.baseVersionId,currentVersionId:publicSource.currentVersionId,revision:publicSource.revision,pendingVersionId:publicSource.pendingVersionId,slug:publicSource.slug,status:publicSource.status,current:publicSource.publicJson?JSON.parse(publicSource.publicJson) as ProductPublication:null,needsRebase:publicSource.baseVersionId!==publicSource.currentVersionId}:null,guidance=await readiness(db,snapshot,id,actorId);
 if(publication?.needsRebase){guidance.publication.push({field:'publicBase',reason:'The shop page changed after you saved this draft. Compare both versions and confirm the changes before sending it again.',code:'policy'});guidance.reviewReady=false;guidance.publicationReady=false;}
 if(publication?.current&&publication.currentVersionId)
  await showCurrentPackedWeights(db,publication.productId,publication.currentVersionId,publication.current);
 const legacy=await getLegacyProductObservation(db,id);
 // Older intake callers leave draft stock unset and confirm it through the separate inventory workflow.
 const stockIssue=usesGuidedProductEditor({legacy,publication})?firstDraftStockIssue(snapshot.offers,{allowMissing:true}):undefined;
 if(stockIssue){guidance.publication.push(stockIssue);guidance.reviewReady=false;guidance.publicationReady=false;guidance.orderingFactsReady=false;}
 const categoryReviewPending=Boolean(work&&work.firstCompleteAt===null&&work.state!=='resolved'&&await readCategoryReviewSubmission(db,work.caseId,work.versionId,actorId));
 return {...(saved?.draftShelf==='older'?{putAside:true}:{}),legacy,actorId,...draft,...snapshot,publication,categoryReviewPending,savedAt:head?.revision===draft.revision?head.savedAt:null,versionId:head?.revision===draft.revision?head.id:null,guidance,uploads,proposal:proposal?{...proposal,patch:JSON.parse(proposal.patch) as Correction & {offers?:OfferMatrix;mediaIds?:string[]}}:null,activity,case:work,submitted:work&&frozen?{versionId:work.versionId,kind:frozen.kind,snapshot:JSON.parse(frozen.snapshot) as IntakeSnapshot}:null};
}
export interface ProductIntakeSubmission {confirmInitialStock?:true;draftId:string;versionId:string;intent:'review'|'help';note:string;replaceVersionId?:string|null;expectedCaseRevision?:string|null;expectedCaseId?:string|null}
export async function submitProductIntake(db:D1Database,ctx:CommandContext,input:ProductIntakeSubmission,parcelLimit?:()=>number|undefined){return submitIntakeVersion(db,ctx,input,false,parcelLimit);}
/** Only a server-retained price snapshot may take this path; it never becomes the private editing head. */
export async function submitRetainedPriceIntake(db:D1Database,ctx:CommandContext,input:ProductIntakeSubmission){return submitIntakeVersion(db,ctx,input,true);}
async function submitIntakeVersion(db:D1Database,ctx:CommandContext,input:ProductIntakeSubmission,reviewOnly:boolean,parcelLimit?:()=>number|undefined){
 let workspace=await getProductWorkspace(db,ctx.actorId,input.draftId);if(!['review','help'].includes(input.intent)||typeof input.note!=='string'||input.note.length>4000)throw new CategoryContractError('Use the existing draft and a bounded ordinary product note.',400);
 const source={action:'product.intake.received',subjectType:'product_intake',subjectId:input.draftId},receipt=await commandReceipt(db,ctx,source,input);if(receipt.replayed)return receipt.result as {caseId:string;versionId:string;state:string;revision:number};
 if(workspace.putAside)throw new CategoryContractError(restoreDraftMessage);
 if(reviewOnly){
  const retained=await db.prepare("SELECT snapshot_json AS snapshot,base_public_version_id AS baseVersionId FROM product_intake_workspace_versions WHERE id=? AND draft_id=? AND created_by=? AND kind='review_only'").bind(input.versionId,input.draftId,ctx.actorId).first<{snapshot:string;baseVersionId:string}>();
  if(!retained||!workspace.publication||retained.baseVersionId!==workspace.publication.currentVersionId)throw new CategoryContractError('The accepted public base changed. Retain the price request and compare the current public version.');
  const snapshot=JSON.parse(retained.snapshot) as IntakeSnapshot;workspace={...workspace,...snapshot,formContext:snapshot.formContext??null,category:await getCategoryDetailGroups(db,snapshot.categoryId),versionId:input.versionId,guidance:await readiness(db,snapshot,input.draftId,ctx.actorId),publication:{...workspace.publication,needsRebase:false}};
 }
 // A retained price request has its own immutable facts; a later private edit does not replace them.
 if(!workspace.versionId||!reviewOnly&&ctx.expectedRevision!==String(workspace.revision)||workspace.versionId!==input.versionId)throw new CategoryContractError('The saved draft changed. Compare and explicitly send the current version.');
 // Use the saved version, after replay. Unfinished drafts and requests for help stay available.
 if(input.intent==='review' && parcelLimit){
  const maxGrams=parcelLimit();
  const weightIssue=maxGrams===undefined?null:packedWeightIssue(workspace.offers,workspace.packedWeightGrams,maxGrams);
  if(weightIssue)throw new CategoryContractError(weightIssue,400);
 }
 if(workspace.publication?.needsRebase&&input.intent==='review')throw new CategoryContractError('The shop page changed. Compare it with your draft and confirm the new version before you send it again. You can still ask for help.');
 if(input.confirmInitialStock!==undefined&&(input.confirmInitialStock!==true||input.intent!=='review'||reviewOnly))
  throw new CategoryContractError('Only the seller can confirm stock when sending a new product for review.',400);
 const categoryReviewPending=!reviewOnly&&input.intent==='review'&&!workspace.legacy&&!workspace.publication?.currentVersionId
  &&!workspace.guidance.reviewReady&&workspace.category.status==='unmapped'
  &&workspace.guidance.publication.every(issue=>issue.code==='eligibility'||isPendingCategoryPolicy(issue,workspace.category.status));
 if(input.confirmInitialStock&&(workspace.legacy||workspace.publication||(!workspace.guidance.reviewReady&&!categoryReviewPending)))
  throw new CategoryContractError('Use Manage stock for existing products. For a new product, check that the category and details are ready for review.');
 const firstCounts=input.confirmInitialStock?initialStockPlan(workspace.offers):null;
 if(input.confirmInitialStock&&!firstCounts)throw new CategoryContractError('Check the stock for each option you want to sell before confirming.',400);
 const stockIssue=workspace.guidance.publication.find(issue=>issue.field==='inventoryQuantity'&&issue.offerId);
 if(input.intent==='review'&&stockIssue)throw new CategoryContractError(stockIssue.reason,400);
 // Asking for help never grants approval rights over a complete private draft.
 // Dedupe incomplete submissions as before, but a category-only review carries
 // the owner's permission to resume review after the rules are published.
 const submitForReview=input.intent==='review'&&workspace.guidance.reviewReady;
 const route=submitForReview?'complete':categoryReviewPending?'category-review':'assistance';
 const previous=workspace.case,old=previous?.state==='resolved'?null:previous,cycleNumber=old?.cycleNumber??(previous?.cycleNumber??-1)+1,caseId=old?.caseId??crypto.randomUUID(),eventKey=await digestFormRequest(['intake-received',input.draftId,cycleNumber,input.versionId,input.note.trim(),workspace.guidance.categoryVersionId,route]),prior=await db.prepare('SELECT case_id FROM product_intake_events WHERE event_key=?').bind(eventKey).first();
 if(previous&&(input.expectedCaseId!==undefined?input.expectedCaseId!==previous.caseId:previous.cycleNumber>0))throw new CategoryContractError('The review cycle changed. Compare the exact current case before sending.');
 const ownerGuard=()=>offerGuard(db,"EXISTS(SELECT 1 FROM product_intake_drafts d JOIN users u ON u.id=d.owner_id JOIN seller_profiles s ON s.id=d.seller_id WHERE d.id=? AND d.owner_id=? AND s.user_id=u.id AND u.status='active' AND d.revision=? AND EXISTS(SELECT 1 FROM user_roles WHERE user_id=u.id AND role IN ('customer','seller')))",[input.draftId,ctx.actorId,workspace.revision]);
 if(prior&&old&&firstCounts)throw new CategoryContractError('This product was already sent. Check the latest stock before confirming.');
 if(prior&&old){const result={caseId:old.caseId,versionId:old.versionId,state:old.state,revision:old.revision};await db.batch([...ownerGuard(),...offerGuard(db,'EXISTS(SELECT 1 FROM product_intake_cases WHERE id=? AND revision=?)',[old.caseId,old.revision]),receipt.insert(result)]);return result;}
 if(old&&(input.expectedCaseRevision!==String(old.revision)||old.versionId!==input.versionId&&input.replaceVersionId!==old.versionId))throw new CategoryContractError('Compare the submitted version and explicitly replace it before sending a changed candidate.');
 if(previous?.state==='resolved'&&(input.expectedCaseRevision!==String(previous.revision)||input.replaceVersionId!==previous.versionId))throw new CategoryContractError('Compare the closed case and current public version before starting a new review.');
 const state=submitForReview?'submitted':'details_needed',revision=old?old.revision+1:0,eventId=crypto.randomUUID(),firstComplete=old?.firstCompleteAt??(submitForReview?ctx.now:null),triageDue=old?.triageDueAt??calculateServiceDueAt({startedAt:ctx.now,amount:1,unit:'service_day',calendarVersion:CONTINUOUS_CALENDAR_VERSION}),reviewDue=old?.reviewDueAt??(firstComplete===null?null:calculateServiceDueAt({startedAt:firstComplete,amount:1,unit:'service_day',calendarVersion:CONTINUOUS_CALENDAR_VERSION})),result={caseId,versionId:input.versionId,state,revision};
 const statements=[...ownerGuard(),...(previous&&!old?offerGuard(db,"EXISTS(SELECT 1 FROM product_intake_cases WHERE id=? AND revision=? AND state='resolved')",[previous.caseId,previous.revision]):[]),...(old?offerGuard(db,'EXISTS(SELECT 1 FROM product_intake_cases WHERE id=? AND revision=?)',[caseId,old.revision]):[]),old?db.prepare('UPDATE product_intake_cases SET version_id=?,revision=?,state=?,first_complete_at=?,review_due_at=?,last_event_id=?,active_proposal_id=NULL WHERE id=?').bind(input.versionId,revision,state,firstComplete,reviewDue,eventId,caseId):db.prepare('INSERT INTO product_intake_cases(id,draft_id,cycle_number,version_id,revision,state,first_requested_at,triage_due_at,first_complete_at,review_due_at,last_event_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)').bind(caseId,input.draftId,cycleNumber,input.versionId,revision,state,ctx.now,triageDue,firstComplete,reviewDue,eventId),db.prepare("UPDATE product_intake_proposals SET state='superseded' WHERE case_id=? AND state='pending'").bind(caseId),db.prepare('INSERT INTO product_intake_events(id,case_id,version_id,event_key,kind,actor_id,detail_json,created_at) VALUES(?,?,?,?,?,?,?,?)').bind(eventId,caseId,input.versionId,eventKey,'received',ctx.actorId,JSON.stringify({note:input.note.trim(),intent:input.intent,...(firstCounts?{confirmedInitialStock:true}:{}),issues:workspace.guidance.publication,...(categoryReviewPending?{categoryReviewPending:true}:{})}),ctx.now),receipt.insert(result)];
 if(submitForReview){
  const candidate=await prepareProductPublicationCandidate(db,ctx,{draftId:input.draftId,caseId,workspaceVersionId:input.versionId});
  statements.push(...candidate.statements);
  if(firstCounts){
   if(!candidate.newProduct)throw new CategoryContractError('This product already has a stock record. Check Manage stock before making changes.');
   statements.push(...firstReviewStockStatements(db,ctx,candidate.result.productId,firstCounts));
  }
 }
 else statements.push(...await prepareIncompleteProductCandidate(db,{draftId:input.draftId,caseId,workspaceVersionId:input.versionId,eventId,now:ctx.now}));
 const taskId=crypto.randomUUID();
 const taskType=firstComplete===null?'product_intake_help':'product_intake_review',startedAt=firstComplete??old?.firstRequestedAt??ctx.now;
 statements.push(db.prepare('INSERT OR IGNORE INTO review_tasks(id,source_type,source_id,source_revision,started_at,due_at,calendar_version,has_deadline,updated_at) VALUES(?,?,?,?,?,?,?,1,?)').bind(taskId,taskType,caseId,caseId,startedAt,firstComplete===null?triageDue:reviewDue,CONTINUOUS_CALENDAR_VERSION,ctx.now),...await operationalBusinessNotificationStatements(db,{kind:'product.intake',sourceId:caseId,eventId,status:state,actorId:ctx.actorId,now:ctx.now,detail:categoryReviewPending?'Your full product was received. Hastabazaar will review the category and submitted details before publication.':input.intent==='help'?'We received your question. Check the reply in this draft before you send it for review.':state==='details_needed'?'We need more details before review. Check the missing details in this draft.':'The exact product candidate was received for review. Your next private edits will not change the submitted version.'}));
 try{await db.batch(statements);}catch(error){const retry=await commandReceipt(db,ctx,source,input);if(retry.replayed)return retry.result as typeof result;throw new CategoryContractError(/constraint|conflict|guard/i.test(String(error))?'The draft or assistance case changed. Compare the recorded result before sending again.':'Sending was not confirmed. Keep and retry this exact request.',/constraint|conflict|guard/i.test(String(error))?409:503);}
 await routeNewReviewTask(db,{taskId},ctx.now);
 return result;
}
