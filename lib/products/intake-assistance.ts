import { routeNewReviewTask } from '../workflows/review-tasks';
import {intakeFormContextInput} from './intake-form-context';
import {staffMutationGuard} from '../db/repositories/staff-mutation-guard';
import {digestFormRequest} from '../forms/submission';
import {operationalBusinessNotificationStatements} from '../operations/business-notifications';
import {commandReceipt,type CommandContext} from '../workflows/contracts';
import {CategoryContractError,retainProductDetailAnswers,getCategoryDetailGroups,readCategoryReviewSubmission} from './category-contracts';
import {getProductWorkspace,prepareProductWorkspace,mediaGuard,type IntakeSnapshot} from './intake-workspace';
import {listActiveOccasions} from '../db/repositories/products';
import {productGiftOccasionIds} from './gift-occasion-policy';
import {unavailableSellerOccasion} from './seller-gift-occasions';
import {correctedOffers,correctionIssue,includesUnchangedDetails,withCover,type Correction} from './requested-corrections';
import {initialStockPlan,retainOfferMatrix,isOfferLabel,validOfferId,type OfferMatrix} from './offer-contracts';
import {firstReviewStockStatements} from './offer-inventory';
import {offerGuard,productReadGuardConflict} from './offer-support';
import {pricingSubjectAuthority} from './private-price-inputs';
import {prepareProductPublicationCandidate} from './publication-candidates';
import {calculateServiceDueAt,CONTINUOUS_CALENDAR_VERSION} from '../workflows/service-clock';

class AssistanceAuthorityError extends CategoryContractError {
 constructor(message:string){super(message,403);}
}
interface CaseSource {
 id:string;draftId:string;ownerId:string;sellerId:string;versionId:string;revision:number;
 state:string;firstRequestedAt:number;triageDueAt:number;triagedAt:number|null;
 firstCompleteAt:number|null;reviewDueAt:number|null;firstReviewedAt:number|null;
 activeProposalId:string|null;snapshot:string;
}
interface ProposalPatch extends Correction {offers?:OfferMatrix;mediaIds?:string[]}
interface ProposalRow {
 id:string;caseId:string;baseVersionId:string;patch:string;sourceNote:string;state:string;
 actorId:string;createdAt:number;decidedAt:number|null;acceptedVersionId:string|null;
}
const proposalColumns='id,case_id AS caseId,base_version_id AS baseVersionId,patch_json AS patch,source_note AS sourceNote,state,actor_id AS actorId,created_at AS createdAt,decided_at AS decidedAt,accepted_version_id AS acceptedVersionId';
async function source(db:D1Database,id:string):Promise<CaseSource>{
 const row=await db.prepare(`SELECT c.id,c.draft_id AS draftId,d.owner_id AS ownerId,d.seller_id AS sellerId,
 c.version_id AS versionId,c.revision,c.state,c.first_requested_at AS firstRequestedAt,
 c.triage_due_at AS triageDueAt,c.triaged_at AS triagedAt,c.first_complete_at AS firstCompleteAt,
 c.review_due_at AS reviewDueAt,c.first_reviewed_at AS firstReviewedAt,c.active_proposal_id AS activeProposalId,v.snapshot_json AS snapshot
 FROM product_intake_cases c JOIN product_intake_drafts d ON d.id=c.draft_id
 JOIN seller_profiles s ON s.id=d.seller_id AND s.user_id=d.owner_id
 JOIN product_intake_workspace_versions v ON v.id=c.version_id AND v.draft_id=d.id WHERE c.id=?`).bind(id).first<CaseSource>();
 if(!row)throw new CategoryContractError('The exact product assistance case is unavailable.',404);return row;
}
async function staffAuthority(db:D1Database,actorId:string,row:CaseSource){
 let productReview=true,authority;
 try{authority=await staffMutationGuard(db,actorId,'product.review',AssistanceAuthorityError);}
 catch(error){if(!(error instanceof AssistanceAuthorityError))throw error;productReview=false;authority=await staffMutationGuard(db,actorId,'support.manage',AssistanceAuthorityError);}
 if(row.ownerId===actorId&&authority.role!=='super_admin')throw new AssistanceAuthorityError('Ask a Super Admin to review a product from your own shop.');
 return {productReview,superAdmin:authority.role==='super_admin'&&actorId!==row.ownerId,statements:[...authority.statements,...offerGuard(db,
 'EXISTS(SELECT 1 FROM product_intake_drafts d JOIN seller_profiles s ON s.id=d.seller_id WHERE d.id=? AND d.owner_id=? AND s.user_id=d.owner_id AND (?=1 OR d.owner_id<>?))',[row.draftId,row.ownerId,Number(authority.role==='super_admin'),actorId])]};
}
function currentCase(db:D1Database,row:CaseSource,ctx:CommandContext,versionId:string){
 if(ctx.expectedRevision!==String(row.revision)||row.versionId!==versionId||row.state==='resolved')throw new CategoryContractError('Compare the current case and exact submitted version before acting.');
 return offerGuard(db,'EXISTS(SELECT 1 FROM product_intake_cases WHERE id=? AND revision=? AND version_id=? AND state=?)',[row.id,row.revision,row.versionId,row.state]);
}
function boundedNote(value:unknown,label:string){
 if(typeof value!=='string'||value.trim().length<4||value.length>4000)throw new CategoryContractError(`Provide the actual ${label} in a bounded note.`,400);return value.trim();
}
function patchInput(raw:unknown,correction=false):ProposalPatch{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new CategoryContractError('Choose the actual product fields to propose.',400);
 const patch=raw as Record<string,unknown>;
 if(!Object.keys(patch).length||Object.keys(patch).some(key=>!(correction?['answers','categoryId','offerEdits','coverId']:['answers','categoryId','offers','mediaIds']).includes(key)))throw new CategoryContractError('Propose ordinary supported product facts; private pricing and evidence are separate.',400);
 const result:ProposalPatch={};
 if('coverId' in patch){
  if(typeof patch.coverId!=='string'||!validOfferId(patch.coverId))throw new CategoryContractError('Choose a shared photo.',400);
  result.coverId=patch.coverId;
 }
 if('offerEdits' in patch){
  const edits=patch.offerEdits;
  if(!Array.isArray(edits)||!edits.length||edits.length>500||edits.some(edit=>!edit||!validOfferId(edit.id)
   ||Object.keys(edit).some(key=>!['id','price','sku'].includes(key))||Object.keys(edit).length<2
   ||('price' in edit&&(typeof edit.price!=='string'||edit.price.length>16))
   ||('sku' in edit&&(!isOfferLabel(edit.sku)||edit.sku.length>80)))||new Set(edits.map(edit=>edit.id)).size!==edits.length)
    throw new CategoryContractError('Check each selling price and stock code with the seller.',400);
  result.offerEdits=edits;
 }
 if('answers' in patch)result.answers=retainProductDetailAnswers(patch.answers);
 if('categoryId' in patch){if(patch.categoryId!==null&&(typeof patch.categoryId!=='string'||patch.categoryId.length>160))throw new CategoryContractError('Use a bounded category reference.',400);result.categoryId=patch.categoryId as string|null;}
 if('offers' in patch)result.offers=retainOfferMatrix(patch.offers);
 if('mediaIds' in patch){const ids=patch.mediaIds;if(!Array.isArray(ids)||ids.length>500||new Set(ids).size!==ids.length||ids.some(id=>typeof id!=='string'||!/^[A-Za-z0-9_-]{1,160}$/.test(id)))throw new CategoryContractError('Choose completed uploads from this draft.',400);result.mediaIds=[...ids] as string[];}
 return result;
}
async function commit<T>(db:D1Database,ctx:CommandContext,action:string,id:string,payload:unknown,statements:D1PreparedStatement[],result:T){
 try{await db.batch(statements);}catch(error){
  const retry=await commandReceipt(db,ctx,{action,subjectType:'product_intake',subjectId:id},payload);if(retry.replayed)return retry.result as T;
  const conflict=/constraint|conflict|guard|product_intake_/i.test(String(error)),failure=new CategoryContractError(conflict?'The case, saved draft or current authority changed. Keep your entries and compare the current record.':'The outcome is not confirmed. Retain and retry this exact request.',conflict?409:503);failure.cause=error;throw failure;
 }return result;
}
async function eventStatements(db:D1Database,ctx:CommandContext,row:CaseSource,eventId:string,kind:string,detail:unknown){
 return [db.prepare('INSERT INTO product_intake_events(id,case_id,version_id,event_key,kind,actor_id,detail_json,created_at) VALUES(?,?,?,?,?,?,?,?)')
  .bind(eventId,row.id,row.versionId,await digestFormRequest([kind,ctx.actorId,ctx.requestId]),kind,ctx.actorId,JSON.stringify(detail),ctx.now),
  ...await operationalBusinessNotificationStatements(db,{kind:'product.intake',eventId,sourceId:row.id,actorId:ctx.actorId,now:ctx.now,status:kind})];
}
// A closed review is immutable. Start a new help cycle only from the exact version
// still on sale, with no newer seller submission or competing help request.
const currentListing=`SELECT 1 FROM product_publication_candidates pc
 JOIN product_publication_heads h ON h.product_id=pc.product_id AND h.current_version_id=pc.id
 JOIN product_publication_links l ON l.product_id=pc.product_id
 JOIN products p ON p.id=pc.product_id
 WHERE pc.case_id=? AND pc.workspace_version_id=? AND l.draft_id=? AND p.seller_id=?
 AND p.status='published' AND h.pending_version_id IS NULL`;
const listingValues=(row:CaseSource)=>[row.id,row.versionId,row.draftId,row.sellerId];
async function correctionSource(db:D1Database,row:CaseSource){
 const latest=await db.prepare(`SELECT c.id,
   COALESCE(NULLIF(p.display_name,''),NULLIF(s.trading_name,''),s.legal_name) AS shop
   FROM product_intake_cases c JOIN product_intake_drafts d ON d.id=c.draft_id
   JOIN seller_profiles s ON s.id=d.seller_id JOIN users u ON s.user_id=u.id AND u.status='active'
   LEFT JOIN seller_public_profile_states p ON p.seller_id=s.id
   WHERE c.draft_id=? AND s.user_id=? ORDER BY c.cycle_number DESC LIMIT 1`)
   .bind(row.draftId,row.ownerId).first<{id:string;shop:string}>();
 const allowed=latest?.id===row.id&&!row.activeProposalId&&(row.state!=='resolved'||
   !!await db.prepare(currentListing).bind(...listingValues(row)).first());
 return {latest,allowed};
}
export async function getProductIntakeReview(db:D1Database,actorId:string,caseId:string){
 const row=await source(db,caseId),authority=await staffAuthority(db,actorId,row),snapshot=JSON.parse(row.snapshot) as IntakeSnapshot;
 const proposals=(await db.prepare(`SELECT ${proposalColumns} FROM product_intake_proposals WHERE case_id=? ORDER BY created_at DESC,id DESC LIMIT 100`).bind(caseId).all<ProposalRow>()).results;
 const events=(await db.prepare('SELECT id,kind,detail_json AS detail,created_at AS createdAt FROM product_intake_events WHERE case_id=? ORDER BY created_at DESC,id DESC LIMIT 100').bind(caseId).all<{id:string;kind:string;detail:string;createdAt:number}>()).results;
 const uploads:{id:string;mimeType:string;originalName:string}[]=[];
 for(let start=0;start<snapshot.mediaIds.length;start+=90){const ids=snapshot.mediaIds.slice(start,start+90);uploads.push(...(await db.prepare(`SELECT id,mime_type AS mimeType,original_name AS originalName FROM product_intake_media WHERE draft_id=? AND state='ready' AND id IN (${ids.map(()=>'?').join(',')})`).bind(row.draftId,...ids).all<{id:string;mimeType:string;originalName:string}>()).results);}
 const categoryModel=await getCategoryDetailGroups(db,snapshot.categoryId);
 const categoryReviewPending=Boolean(row.firstCompleteAt===null&&row.state!=='resolved'&&await readCategoryReviewSubmission(db,row.id,row.versionId,row.ownerId));
 const {snapshot:unused,...facts}=row;void unused;
 const {removedMediaIds:privateRemovedUploads,...submittedSnapshot}=snapshot;void privateRemovedUploads;
 const target=authority.superAdmin?await correctionSource(db,row):null;
 const occasions=target?.allowed?(await listActiveOccasions(db)).map(({id,nameEn})=>({id,nameEn})):[];
 const result={...facts,canCorrectForSeller:!!target?.allowed,correctionShop:target?.latest?.shop,
  followUpCaseId:target?.latest&&target.latest.id!==row.id?target.latest.id:null,occasions,actorId,categoryModel,categoryReviewPending,snapshot:{...submittedSnapshot,privateReview:authority.productReview?snapshot.privateReview:{}},uploads,canReviewProducts:authority.productReview,
  proposals:proposals.map(proposal=>({...proposal,patch:JSON.parse(proposal.patch) as ProposalPatch})),events:events.map(event=>({...event,detail:JSON.parse(event.detail) as Record<string,unknown>}))};
 try{await db.batch([...authority.statements,...offerGuard(db,'EXISTS(SELECT 1 FROM product_intake_cases WHERE id=? AND draft_id=? AND version_id=? AND revision=?)',[row.id,row.draftId,row.versionId,row.revision])]);}
 catch(error){
  if(!productReadGuardConflict(error))throw new CategoryContractError('Current Product assistance could not be confirmed. Keep your entries and retry.',503);
  let current:CaseSource;try{current=await source(db,caseId);}catch{throw new AssistanceAuthorityError('The original Product source or current access changed.');}
  const currentAuthority=await staffAuthority(db,actorId,current);if(authority.productReview&&!currentAuthority.productReview)throw new AssistanceAuthorityError('Private Product review access changed. Open the currently permitted assistance view.');
  throw new CategoryContractError('The Product assistance case changed. Keep your entries and compare the current source.',409);
 }
 return result;
}
export async function triageProductIntake(db:D1Database,ctx:CommandContext,input:{caseId:string;versionId:string;outcome:'needs_information'|'reviewing';sellerMessage:string}){
 const row=await source(db,input.caseId),authority=await staffAuthority(db,ctx.actorId,row),sellerMessage=boundedNote(input.sellerMessage,'seller-facing triage explanation');
 if(!['needs_information','reviewing'].includes(input.outcome))throw new CategoryContractError('Choose an actual first response or information request.',400);
 if(input.outcome==='reviewing'&&row.firstCompleteAt!==null&&!authority.productReview)throw new AssistanceAuthorityError('Product review permission is required to start the complete candidate review.');
 const action='product.intake.triaged',receipt=await commandReceipt(db,ctx,{action,subjectType:'product_intake',subjectId:row.id},input);
 if(receipt.replayed)return receipt.result as {caseId:string;revision:number};
 const guards=currentCase(db,row,ctx,input.versionId),eventId=crypto.randomUUID(),result={caseId:row.id,revision:row.revision+1};
 const submission=input.outcome==='reviewing'&&row.firstCompleteAt===null?await readCategoryReviewSubmission(db,row.id,row.versionId,row.ownerId):null;
 if(submission&&!authority.productReview)throw new AssistanceAuthorityError('Product review permission is required to continue this submitted product.');
 if(submission&&(row.activeProposalId||row.state==='waiting_seller'))throw new CategoryContractError('Wait for the seller’s response before continuing this review.');
 const candidate=submission?await prepareProductPublicationCandidate(db,ctx,{draftId:row.draftId,caseId:row.id,workspaceVersionId:row.versionId,
  categoryReviewSubmission:{ownerId:row.ownerId,eventId:submission.id}}):null;
 // A pending category has no offer identities yet. Apply only the owner's recorded
 // confirmation for this exact version, in the batch that creates those identities.
 if(submission&&candidate&&JSON.parse(submission.detail).confirmedInitialStock===true){
  const counts=initialStockPlan((JSON.parse(row.snapshot) as IntakeSnapshot).offers);
  if(!candidate.newProduct||!counts)throw new CategoryContractError('The starting stock changed. Check the latest product before continuing.');
  candidate.statements.push(
   ...offerGuard(db,'EXISTS(SELECT 1 FROM product_intake_events WHERE id=? AND detail_json=?)',[submission.id,submission.detail]),
   ...firstReviewStockStatements(db,{actorId:row.ownerId,requestId:submission.id,expectedRevision:null,now:ctx.now},candidate.result.productId,counts),
  );
 }
 const taskId=crypto.randomUUID();
 const reviewDueAt=candidate?calculateServiceDueAt({startedAt:ctx.now,amount:1,unit:'service_day',calendarVersion:CONTINUOUS_CALENDAR_VERSION}):null;
 const statements=[...authority.statements,...guards,db.prepare(`UPDATE product_intake_cases SET revision=?,state=?,triaged_at=COALESCE(triaged_at,?),first_reviewed_at=COALESCE(first_reviewed_at,?),first_complete_at=COALESCE(first_complete_at,?),review_due_at=COALESCE(review_due_at,?),last_event_id=? WHERE id=?`)
  .bind(result.revision,input.outcome==='needs_information'?'waiting_seller':'in_review',ctx.now,authority.productReview&&(row.firstCompleteAt!==null||candidate)?ctx.now:null,candidate?ctx.now:null,reviewDueAt,eventId,row.id),
  ...(candidate?[...candidate.statements,db.prepare("INSERT OR IGNORE INTO review_tasks(id,source_type,source_id,source_revision,started_at,due_at,calendar_version,has_deadline,updated_at) VALUES(?,'product_intake_review',?,?,?,?,?,1,?)")
   .bind(taskId,row.id,row.id,ctx.now,reviewDueAt,CONTINUOUS_CALENDAR_VERSION,ctx.now)]:[]),
  ...await eventStatements(db,ctx,row,eventId,'triaged',{sellerMessage,outcome:input.outcome}),receipt.insert(result)];
 const saved=await commit(db,ctx,action,row.id,input,statements,result);
 if(candidate) await routeNewReviewTask(db,{taskId},ctx.now);
 return saved;
}
export async function proposeProductIntakeChanges(db:D1Database,ctx:CommandContext,input:{caseId:string;versionId:string;patch:unknown;sourceNote:string;sellerRequested?:true;replaceProposalId?:string|null}){
 const row=await source(db,input.caseId),authority=await staffAuthority(db,ctx.actorId,row),patch=patchInput(input.patch,input.sellerRequested===true),sourceNote=boundedNote(input.sourceNote,'source of these proposed facts');
 const correction=input.sellerRequested===true;
 if(correction&&!authority.superAdmin)throw new AssistanceAuthorityError('A Super Admin outside this shop must confirm the seller’s request.');
 const action='product.intake.changes_proposed',receipt=await commandReceipt(db,ctx,{action,subjectType:'product_intake',subjectId:row.id},input);
 type Result={caseId:string;correctionCaseId?:string;proposalId:string;revision:number};
 if(receipt.replayed)return receipt.result as Result;
 const closed=row.state==='resolved';
 const frozen=JSON.parse(row.snapshot) as IntakeSnapshot;
 const guards:D1PreparedStatement[]=[];
 if(correction){
  const {allowed,latest}=await correctionSource(db,row);
  if(!allowed||!latest||input.versionId!==row.versionId||ctx.expectedRevision!==String(row.revision)||input.replaceProposalId)
   throw new CategoryContractError('Open the latest product. Check for a newer request or a reply from the seller.');
  if(sourceNote.length<10||sourceNote.length>1000)throw new CategoryContractError('Describe the seller’s request in 10 to 1,000 characters.',400);
  if(includesUnchangedDetails(frozen,patch))
   throw new CategoryContractError('Only include the details that need to change.',400);
  const reason=correctionIssue(frozen,patch);
  if(reason)throw new CategoryContractError(reason,400);
  if(patch.categoryId&&(await getCategoryDetailGroups(db,patch.categoryId)).status!=='available')
   throw new CategoryContractError('Choose an active category with selling rules.',400);
  if(patch.answers?.occasionIds&&await unavailableSellerOccasion(db,row.ownerId,productGiftOccasionIds(patch.answers.occasionIds)))
   throw new CategoryContractError('Choose gift occasions available to this shop.',400);
  if(patch.coverId&&!await db.prepare("SELECT 1 FROM product_intake_media WHERE id=? AND draft_id=? AND owner_id=? AND state='ready' AND mime_type LIKE 'image/%'")
   .bind(patch.coverId,row.draftId,row.ownerId).first())throw new CategoryContractError('Choose a photo from this product.',400);
  guards.push(...offerGuard(db,"EXISTS(SELECT 1 FROM users u JOIN seller_profiles s ON s.user_id=u.id WHERE u.id=? AND s.id=? AND u.status='active')",[row.ownerId,row.sellerId]));
 }
 if(!closed||!correction)guards.push(...currentCase(db,row,ctx,input.versionId));
 const changed=Object.entries(patch.answers??{}).some(([key,value])=>JSON.stringify(value)!==JSON.stringify(frozen.answers[key as keyof typeof frozen.answers]))||('categoryId' in patch&&patch.categoryId!==frozen.categoryId)||patch.offers!==undefined&&JSON.stringify(patch.offers)!==JSON.stringify(frozen.offers)||patch.mediaIds!==undefined&&JSON.stringify(patch.mediaIds)!==JSON.stringify(frozen.mediaIds)
  ||patch.offerEdits?.some(edit=>{const old=frozen.offers.offers.find(row=>row.id===edit.id);return edit.price!==undefined&&old?.price!==edit.price||edit.sku!==undefined&&old?.sku!==edit.sku;})
  ||patch.coverId&&patch.coverId!==frozen.mediaIds[0];
 if(!changed)throw new CategoryContractError('Change a detail first or ask the seller a question.',400);
 if(patch.mediaIds?.some(id=>!frozen.mediaIds.includes(id))||patch.offers?.offers.some(offer=>offer.mediaId&&offer.mediaId!==frozen.offers.offers.find(old=>old.id===offer.id)?.mediaId&&!frozen.mediaIds.includes(offer.mediaId)))throw new CategoryContractError('Choose only product photos actually shared with this submitted candidate. Ask the owner to attach any other file.',403);
 if(row.activeProposalId&&input.replaceProposalId!==row.activeProposalId)throw new CategoryContractError('Compare and explicitly supersede the current proposal before proposing a replacement.');
 const proposalId=crypto.randomUUID(),eventId=crypto.randomUUID(),caseId=closed?crypto.randomUUID():row.id;
 const result:Result={caseId:row.id,...(closed?{correctionCaseId:caseId}:{}),proposalId,revision:closed?1:row.revision+1};
 const statements=[...authority.statements,...guards,...(patch.mediaIds?await mediaGuard(db,row.draftId,row.ownerId,patch.mediaIds):[])];
 const taskId=closed?crypto.randomUUID():null;
 if(taskId){
  const due=calculateServiceDueAt({startedAt:ctx.now,amount:1,unit:'service_day',calendarVersion:CONTINUOUS_CALENDAR_VERSION});
  statements.push(...offerGuard(db,'EXISTS('+currentListing+')',listingValues(row)),
   db.prepare(`INSERT INTO product_intake_cases(id,draft_id,cycle_number,version_id,revision,state,first_requested_at,triage_due_at,last_event_id)
    SELECT ?,draft_id,cycle_number+1,version_id,0,'details_needed',?,?,? FROM product_intake_cases WHERE id=? AND revision=? AND state='resolved'`)
    .bind(caseId,ctx.now,due,eventId,row.id,row.revision),
   db.prepare("INSERT INTO review_tasks(id,source_type,source_id,source_revision,started_at,due_at,calendar_version,has_deadline,updated_at) VALUES(?,'product_intake_help',?,?,?,?,?,1,?)")
    .bind(taskId,caseId,caseId,ctx.now,due,CONTINUOUS_CALENDAR_VERSION,ctx.now));
 }
 statements.push(
  db.prepare("UPDATE product_intake_proposals SET state='superseded' WHERE case_id=? AND state='pending'").bind(caseId),
  db.prepare("INSERT INTO product_intake_proposals(id,case_id,base_version_id,patch_json,source_note,actor_id,created_at,state) VALUES(?,?,?,?,?,?,?,'pending')").bind(proposalId,caseId,row.versionId,JSON.stringify(patch),sourceNote,ctx.actorId,ctx.now),
  db.prepare("UPDATE product_intake_cases SET revision=?,state='waiting_seller',active_proposal_id=?,triaged_at=COALESCE(triaged_at,?),first_reviewed_at=COALESCE(first_reviewed_at,?),last_event_id=? WHERE id=?")
   .bind(result.revision,proposalId,ctx.now,!closed&&authority.productReview&&row.firstCompleteAt!==null?ctx.now:null,eventId,caseId),
  ...await eventStatements(db,ctx,{...row,id:caseId},eventId,'changes_proposed',{proposalId,sourceNote,...(correction?{sellerRequested:true,sourceCaseId:row.id}:{})}),receipt.insert(result));
 const saved=await commit(db,ctx,action,row.id,input,statements,result);
 if(taskId)await routeNewReviewTask(db,{taskId},ctx.now);
 return saved;
}
export async function confirmProductIntakeProposal(db:D1Database,ctx:CommandContext,input:{caseId:string;proposalId:string;expectedDraftRevision:string;decision:'accept'|'decline'}){
 const row=await source(db,input.caseId),workspace=await getProductWorkspace(db,ctx.actorId,row.draftId),authority=await pricingSubjectAuthority(db,ctx.actorId,{kind:'intake',id:row.draftId,offerId:'base'});
 if(!['accept','decline'].includes(input.decision))throw new CategoryContractError('Choose whether to use these proposed changes.',400);
 const action='product.intake.proposal_decided',receipt=await commandReceipt(db,ctx,{action,subjectType:'product_intake',subjectId:row.id},input);
 type Result={caseId:string;revision:number;workspace:{id:string;revision:number;versionId:string}|null};
 if(receipt.replayed)return receipt.result as Result;
 const guards=currentCase(db,row,ctx,row.versionId),proposal=await db.prepare(`SELECT ${proposalColumns} FROM product_intake_proposals WHERE id=? AND case_id=?`).bind(input.proposalId,row.id).first<ProposalRow>();
 if(!proposal||proposal.state!=='pending'||proposal.baseVersionId!==row.versionId||row.activeProposalId!==proposal.id||input.expectedDraftRevision!==String(workspace.revision))throw new CategoryContractError('Compare this proposal with the current draft and submitted candidate before choosing.');
 const raw=JSON.parse(proposal.patch);
 const patch=patchInput(raw,'offerEdits' in raw||'coverId' in raw);
 if(input.decision==='accept'&&(patch.coverId||patch.offerEdits)){
  const issue=correctionIssue(workspace,patch);
  if(issue)throw new CategoryContractError(issue,409);
 }
 const prepared=input.decision==='accept'?await prepareProductWorkspace(db,{...ctx,requestId:await digestFormRequest(['intake-proposal-accept',ctx.requestId]),expectedRevision:input.expectedDraftRevision},{draftId:row.draftId,sellerId:row.sellerId,
  categoryId:'categoryId' in patch?patch.categoryId!:workspace.categoryId,answers:{...workspace.answers,...patch.answers},offers:patch.offers??correctedOffers(workspace.offers,patch.offerEdits),mediaIds:patch.mediaIds??withCover(workspace.mediaIds,patch.coverId),privateReview:workspace.privateReview,formContext:intakeFormContextInput(workspace.formContext)}):null;
 if(prepared?.replayed)throw new CategoryContractError('The paired confirmation needs reconciliation. Retain and retry the original request.',503);
 const eventId=crypto.randomUUID(),result:Result={caseId:row.id,revision:row.revision+1,workspace:prepared?.result??null};
 const statements=[...authority.statements,...guards,...offerGuard(db,"EXISTS(SELECT 1 FROM product_intake_proposals WHERE id=? AND state='pending' AND base_version_id=?)",[proposal.id,row.versionId]),
  ...offerGuard(db,'EXISTS(SELECT 1 FROM product_intake_drafts WHERE id=? AND revision=?)',[row.draftId,workspace.revision]),...prepared?.statements??[],
  db.prepare('UPDATE product_intake_proposals SET state=?,decided_by=?,decided_at=?,accepted_version_id=? WHERE id=?').bind(input.decision==='accept'?'accepted':'declined',ctx.actorId,ctx.now,prepared?.result.versionId??null,proposal.id),
  db.prepare('UPDATE product_intake_cases SET revision=?,state=?,active_proposal_id=NULL,last_event_id=? WHERE id=?').bind(result.revision,input.decision==='accept'?'waiting_seller':'details_needed',eventId,row.id),
  ...await eventStatements(db,ctx,row,eventId,input.decision==='accept'?'proposal_accepted':'proposal_declined',{proposalId:proposal.id,nextAction:input.decision==='accept'?'Review and explicitly send the saved draft.':'Hastabazaar will review your response.'}),receipt.insert(result)];
 return commit(db,ctx,action,row.id,input,statements,result);
}
