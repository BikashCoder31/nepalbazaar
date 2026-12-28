import {usesLocalInvoiceNumbers} from '../staging/local-invoice-database';
import {financialNoticeStatements} from '../operations/financial-notices';
import {financialNoticeIdentity} from '../operations/financial-notice-sources';
import {getEffectiveBusinessSetting} from '../db/repositories/business-settings';
import {getAcceptedManagedTerms,getManagedTermsOffers,acceptedManagedTermsGuards} from './accepted-terms';
import {currentProtectedIdentity} from '../sellers/protected-identity-change';
import {currentBankReadiness} from '../sellers/bank-readiness';
import {readMakerNumberEvidence} from '../sellers/managed-id-review';
import {verifiedIdentitySql,verifiedIdentityAtCommitSql,noProtectedHoldSql} from '../sellers/protected-change-policy';
import {paymentGuard} from '../payments/manual-receipts';
import {checkoutCommitClock} from '../checkout/commit-policy-guards';
import type {CommandContext} from '../workflows/contracts';
import { ManagedLiveError, MANAGED_LIVE_MODEL, liveDigest, liveText, managedLiveCommand } from './live-activation-support';
import {companyConfirmationPrefix,companyCopyPrefix,currentApproval,linkedApprovalSql,programmeDigest,programmeGuard,programmeIssue,programmeLock,type Approval} from './live-company-policy';
import {managedClearanceEvidenceGuards} from './live-clearance-evidence';

// An existing database may still have the original bank-dependent triggers.
// Report an incomplete upgrade to staff before they try to save a decision.
async function supportsDeferredBank(db:D1Database) {
 const maria=(db as D1Database & {dialect?:string}).dialect==='mariadb';
 const catalog=maria
  ? "SELECT TRIGGER_NAME AS name,ACTION_STATEMENT AS definition FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE()"
  : "SELECT name,sql AS definition FROM sqlite_master WHERE type='trigger'";
 const inventory=maria?'order_items_require_available_inventory':'order_items_require_eligible_seller';
 const row=await db.prepare(`SELECT COUNT(*) AS supported FROM (${catalog}) guards WHERE
  (guards.name IN ('managed_live_clearance_original','managed_live_activation_participation') AND instr(guards.definition,'seller_identity')>0)
  OR (guards.name=? AND instr(guards.definition,'managed_live_activation_decisions')>0)`).bind(inventory).first<{supported:number}>();
 return Number(row?.supported)===3;
}

export async function getManagedClearanceScope(db:D1Database,sellerId:string,now:number){
 if(!sellerId||!Number.isSafeInteger(now)||now<=0)throw new ManagedLiveError('Use an existing seller and authoritative observation time.',400);
 const seller=await db.prepare(`SELECT s.id,s.user_id ownerId,u.status accountStatus,s.status,s.legal_name legalName,s.applicant_type applicantType,s.tax_mode taxMode,s.tax_registration_number taxRegistrationNumber,s.registration_authority registrationAuthority,s.registration_number registrationNumber,s.representative_name representativeName,s.payout_account_reference bankReference,p.participation_route route,p.application_stage stage,p.version participationVersion,p.commercial_model storedModel,p.legal_seller_reference legalReference,p.invoice_issuer_reference invoiceReference,p.payout_beneficiary_reference storedBeneficiary,v.identity_revision identityRevision,v.bank_revision bankRevision FROM seller_profiles s JOIN users u ON u.id=s.user_id JOIN seller_participation_profiles p ON p.seller_id=s.id JOIN seller_protected_revisions v ON v.seller_id=s.id WHERE s.id=?`).bind(sellerId).first<{id:string;ownerId:string;accountStatus:string;status:string;legalName:string;applicantType:string;taxMode:string;taxRegistrationNumber:string;registrationAuthority:string;registrationNumber:string;representativeName:string;bankReference:string|null;route:string;stage:string;participationVersion:number;storedModel:string|null;legalReference:string|null;invoiceReference:string|null;storedBeneficiary:string|null;identityRevision:number;bankRevision:number}>();
 if(!seller||seller.route!=='managed_maker')throw new ManagedLiveError('Open an actual managed-maker application.',404);
 const [numberEvidence,offers,acceptedTerms,identityFacts,bank,program,model,company]=await Promise.all([readMakerNumberEvidence(db,sellerId,now),getManagedTermsOffers(db,sellerId,now),getAcceptedManagedTerms(db,sellerId,now),currentProtectedIdentity(db,sellerId),currentBankReadiness(db,sellerId,seller.bankReference,seller.identityRevision,seller.ownerId,now,{requireIndependentReviewer:true}),getEffectiveBusinessSetting(db,'managed_maker_program_mode',now),getEffectiveBusinessSetting(db,'managed_maker_active_model',now),getEffectiveBusinessSetting(db,'managed_maker_company_account',now)]);
 const documents=(await db.prepare(`SELECT d.id,d.kind,d.reviewed_by reviewedBy,d.reviewed_at reviewedAt,d.valid_until validUntil,d.review_request_id reviewId FROM seller_documents d WHERE d.seller_id=? AND d.kind<>'bank_verification' AND d.status='verified' AND NOT EXISTS(SELECT 1 FROM seller_documents newer WHERE newer.seller_id=d.seller_id AND newer.kind=d.kind AND newer.status='verified' AND (newer.uploaded_at>d.uploaded_at OR newer.uploaded_at=d.uploaded_at AND newer.id>d.id)) ORDER BY d.kind`).bind(sellerId).all<{id:string;kind:string;reviewedBy:string|null;reviewedAt:number|null;validUntil:number|null;reviewId:string|null}>()).results
  // Expired optional evidence stays in history, never in a new activation or order proof.
  .filter(d=>(d.kind!=='pan_certificate' && !(numberEvidence?.reviewed && d.kind==='representative_identity'))||d.validUntil===null||d.validUntil>now);
 const beneficiary=bank.status==='verified'&&bank.bank?await db.prepare(`SELECT id,details_json details,ownership_basis ownershipBasis,verification_reference verificationReference,verified_by reviewedBy,verified_at reviewedAt FROM seller_beneficiary_versions WHERE id=? AND seller_id=?
  AND NOT EXISTS(SELECT 1 FROM seller_protected_change_cases c WHERE c.seller_id=? AND c.kind='bank' AND c.invalid_current=1 AND c.original_bank_reference=?)`).bind(bank.bank.id,sellerId,sellerId,seller.bankReference).first<{id:string;details:string;ownershipBasis:string;verificationReference:string;reviewedBy:string;reviewedAt:number}>():null;
 // The legal payee is part of the cleared commercial terms. A bank instruction is a separate payout source.
 const beneficiaryIdentity=beneficiary?{holder:(JSON.parse(beneficiary.details) as {payoutBeneficiary:string}).payoutBeneficiary,ownershipBasis:beneficiary.ownershipBasis}:
  {holder:seller.legalName,ownershipBasis:seller.applicantType==='company'?'same_legal_entity':'same_person'};
 const companyIdentity={company:offers.current.snapshot.company,entityReference:offers.current.snapshot.companyAccount.entityReference};
 const companyScopeDigest=await liveDigest(companyIdentity);
 const material={sellerId,ownerId:seller.ownerId,route:'managed_maker',model:MANAGED_LIVE_MODEL,identityFacts,beneficiaryIdentity,companyIdentity,agreementVersion:offers.current.agreementVersion};
 const materialScopeDigest=await liveDigest(material);
 const sources={sellerId,ownerId:seller.ownerId,identityRevision:seller.identityRevision,bankRevision:seller.bankRevision,payeeSource:beneficiary?'verified_bank':'seller_identity',bankReference:beneficiary?seller.bankReference:null,beneficiaryVersionId:beneficiary?.id??null,documents,participationVersion:seller.participationVersion,acceptedManagedDetailId:acceptedTerms?.detailId??null,settingVersions:{program:program.versionId,model:model.versionId,company:company.versionId,retention:offers.current.settingVersionIds.retention}};
 // Role is a current permission, never part of a retained identity or agreement digest.
 const ownerReviewAllowed=documents.some(d=>d.reviewedBy===seller.ownerId) && Boolean(await db.prepare(
   "SELECT 1 FROM users u JOIN user_roles r ON r.user_id=u.id WHERE u.id=? AND u.status='active' AND r.role='super_admin'"
 ).bind(seller.ownerId).first());
 const orderStorageReady=Boolean(beneficiary)||await supportsDeferredBank(db);
 return {orderStorageReady,numberReviewed:Boolean(numberEvidence?.reviewed),ownerReviewAllowed,sellerId,ownerId:seller.ownerId,model:MANAGED_LIVE_MODEL,companyEntityReference:companyIdentity.entityReference,companyScopeDigest,materialScopeDigest,material,sources,seller,bank,beneficiary,acceptedTerms,currentOffer:offers.current,settings:{program,model,company},observedAt:now};
}
export type ManagedClearanceScope=Awaited<ReturnType<typeof getManagedClearanceScope>>;
export function managedLiveScopeGuards(db:D1Database,scope:ManagedClearanceScope,now:number,{terms=true,orders=true}:{terms?:boolean;orders?:boolean}={}){
 const {seller}=scope,statements:D1PreparedStatement[]=[],clock=checkoutCommitClock(db);
 statements.push(...paymentGuard(db,`EXISTS(SELECT 1 FROM seller_profiles s JOIN users u ON u.id=s.user_id JOIN seller_protected_revisions v ON v.seller_id=s.id WHERE s.id=? AND s.user_id=? AND u.status='active' AND s.status NOT IN('rejected','suspended') AND v.identity_revision=? AND v.bank_revision=? AND COALESCE(s.payout_account_reference,'')=? AND s.legal_name=? AND s.applicant_type=? AND s.tax_mode=? AND COALESCE(s.tax_registration_number,'')=? AND COALESCE(s.registration_authority,'')=? AND COALESCE(s.registration_number,'')=? AND COALESCE(s.representative_name,'')=? AND EXISTS(SELECT 1 FROM user_roles WHERE user_id=u.id AND role='customer'))`,[scope.sellerId,scope.ownerId,seller.identityRevision,seller.bankRevision,seller.bankReference??'',seller.legalName,seller.applicantType,seller.taxMode,seller.taxRegistrationNumber??'',seller.registrationAuthority??'',seller.registrationNumber??'',seller.representativeName??'']));
 if(orders)statements.push(...paymentGuard(db,`${verifiedIdentitySql('?',now)} AND ${noProtectedHoldSql('?','new_orders')} AND NOT EXISTS(SELECT 1 FROM seller_restrictions WHERE seller_id=? AND (mode='disabled' OR mode='suspended' AND suspended_until>?))`,[scope.sellerId,scope.sellerId,scope.sellerId,now]));
 for(const document of scope.sources.documents)statements.push(...paymentGuard(db,`EXISTS(SELECT 1 FROM seller_documents d WHERE d.id=? AND d.seller_id=? AND d.kind=? AND d.status='verified' AND d.reviewed_by=? AND d.reviewed_at=? AND (d.valid_until IS NULL OR d.valid_until>${clock}) AND NOT EXISTS(SELECT 1 FROM seller_documents newer WHERE newer.seller_id=d.seller_id AND newer.kind=d.kind AND newer.status='verified' AND (newer.uploaded_at>d.uploaded_at OR newer.uploaded_at=d.uploaded_at AND newer.id>d.id)))`,[document.id,scope.sellerId,document.kind,document.reviewedBy,document.reviewedAt]));
 if(scope.beneficiary){
  statements.push(...paymentGuard(db,`EXISTS(SELECT 1 FROM seller_beneficiary_versions b JOIN seller_documents d ON d.id=b.document_id AND d.seller_id=b.seller_id WHERE b.id=? AND b.seller_id=? AND b.identity_revision=? AND b.details_json=? AND b.ownership_basis=? AND b.verified_by<>? AND b.verified_at<=${clock} AND d.status='verified' AND (d.valid_until IS NULL OR d.valid_until>${clock}))`,[scope.beneficiary.id,scope.sellerId,seller.identityRevision,scope.beneficiary.details,scope.beneficiary.ownershipBasis,scope.ownerId]));
  statements.push(...paymentGuard(db,`NOT EXISTS(SELECT 1 FROM seller_protected_change_cases c JOIN seller_profiles s ON s.id=c.seller_id WHERE c.seller_id=? AND c.kind='bank' AND c.invalid_current=1 AND c.original_bank_reference=s.payout_account_reference)`,[scope.sellerId]));
 }else{
  statements.push(...paymentGuard(db,verifiedIdentityAtCommitSql(db,'?'),[scope.sellerId]));
 }
 for(const setting of Object.values(scope.settings))statements.push(...paymentGuard(db,`COALESCE((SELECT id FROM business_setting_versions WHERE setting_key=? AND status='published' AND effective_from<=${clock} AND (effective_until IS NULL OR effective_until>${clock}) ORDER BY effective_from DESC,version DESC LIMIT 1),'')=?`,[setting.key,setting.versionId??'']));
 if(terms){if(!scope.acceptedTerms)throw new ManagedLiveError('The owner must accept the current effective terms.');statements.push(...acceptedManagedTermsGuards(db,scope.acceptedTerms,now),...paymentGuard(db,`COALESCE((SELECT id FROM business_setting_versions WHERE setting_key='managed_sale_linked_platform_retention_bps' AND status='published' AND effective_from<=${clock} AND (effective_until IS NULL OR effective_until>${clock}) ORDER BY effective_from DESC,version DESC LIMIT 1),'')=?`,[scope.acceptedTerms.settingVersionIds.retention??'']));}
 return statements;
}
export async function readCurrentManagedClearance(db:D1Database,scope:ManagedClearanceScope,now:number){
 const row=await db.prepare(`SELECT id,seller_id sellerId,owner_id ownerId,model,material_scope_digest materialScopeDigest,
   company_scope_digest companyScopeDigest,financial_scope_id financialScopeId,issuer_model issuerModel,issuer_scope_digest issuerScopeDigest,
   revision,valid_until validUntil,reviewed_at reviewedAt,reviewed_by reviewedBy,${linkedApprovalSql(db)} companyApprovalId
   FROM managed_live_clearances WHERE seller_id=? AND owner_id=? AND material_scope_digest=? AND company_scope_digest=?
   AND state='active' AND effective_from<=? AND (valid_until IS NULL OR valid_until>?) ORDER BY reviewed_at DESC,id DESC LIMIT 1`)
  .bind(scope.sellerId,scope.ownerId,scope.materialScopeDigest,scope.companyScopeDigest,now,now)
  .first<{id:string;sellerId:string;ownerId:string;model:string;materialScopeDigest:string;companyScopeDigest:string;financialScopeId:string;issuerModel:string;issuerScopeDigest:string;revision:number;validUntil:number|null;reviewedAt:number;reviewedBy:string;companyApprovalId:string|null}>();
 if(!row)return null;
 if(row.companyApprovalId===null)return {...row,programmeScope:null};
 if(programmeIssue(scope))return null;
 const programmeScope=await programmeDigest(scope,{id:row.financialScopeId,issuerScopeDigest:row.issuerScopeDigest});
 const approval=await currentApproval(db,programmeScope,now);
 if(!approval||approval.id!==row.companyApprovalId||approval.validUntil!==row.validUntil)return null;
 return {...row,programmeScope};
}
export function managedClearanceGuards(db:D1Database,clearance:NonNullable<Awaited<ReturnType<typeof readCurrentManagedClearance>>>,_now:number){
 const clock=checkoutCommitClock(db);
 const checks=paymentGuard(db,`EXISTS(SELECT 1 FROM managed_live_clearances WHERE id=? AND seller_id=? AND owner_id=?
   AND material_scope_digest=? AND company_scope_digest=? AND financial_scope_id=? AND issuer_model=? AND issuer_scope_digest=?
   AND revision=? AND state='active' AND effective_from<=${clock} AND (valid_until IS NULL OR valid_until>${clock}))`,
  [clearance.id,clearance.sellerId,clearance.ownerId,clearance.materialScopeDigest,clearance.companyScopeDigest,clearance.financialScopeId,clearance.issuerModel,clearance.issuerScopeDigest,clearance.revision]);
 return clearance.programmeScope && clearance.companyApprovalId
  ? [...programmeLock(db,clearance.financialScopeId),...programmeGuard(db,clearance.programmeScope,clearance.companyApprovalId),...checks]
  : checks;
}
export interface ManagedClearanceReviewInput{sellerId:string;scopeDigest:string;evidenceIds:string[];financialScopeId:string;issuerModel:'company_commercial_invoice_v1';issuerScopeDigest:string;issuer:string;externalReference:string;issuedAt:number;effectiveFrom:number;validUntil:number|null;externalAuthenticityConfirmed:boolean;supplierRegistrationTaxAssessmentConfirmed:boolean;invoiceIssuerConfirmed:boolean;payoutBeneficiaryConfirmed:boolean;reason:string;}
export function verifyClearanceDates(input:Pick<ManagedClearanceReviewInput,'issuedAt'|'effectiveFrom'|'validUntil'>,now:number){
 for(const value of [input.issuedAt,input.effectiveFrom])if(!Number.isSafeInteger(value)||value<=0||value>now)throw new ManagedLiveError('Use the actual issued and effective dates, without a future clearance.',400);
 if(input.effectiveFrom<input.issuedAt||input.validUntil!==null&&(!Number.isSafeInteger(input.validUntil)||!Number.isFinite(new Date(input.validUntil).getTime())||input.validUntil<=now||input.validUntil<=input.effectiveFrom))throw new ManagedLiveError('Use the actual current clearance validity; do not invent an extension.',400);
}
export async function reviewManagedClearance(db:D1Database,ctx:CommandContext,input:ManagedClearanceReviewInput){
 const command=await managedLiveCommand(db,ctx,'clearance_reviewed',input.sellerId,input);if(command.receipt.replayed)return command.receipt.result as {id:string;revision:number};
 return saveReviewedClearance(db,ctx,input,command);
}
export async function saveReviewedClearance(db:D1Database,ctx:CommandContext,input:ManagedClearanceReviewInput,
 command:Awaited<ReturnType<typeof managedLiveCommand>>,company?:{approval:Approval;guards:D1PreparedStatement[]}){
 const scope=await getManagedClearanceScope(db,input.sellerId,ctx.now);
 if(ctx.expectedRevision!==null||scope.materialScopeDigest!==input.scopeDigest||!Array.isArray(input.evidenceIds)||!input.evidenceIds.length||input.evidenceIds.length>10||new Set(input.evidenceIds).size!==input.evidenceIds.length||[input.externalAuthenticityConfirmed,input.supplierRegistrationTaxAssessmentConfirmed,input.invoiceIssuerConfirmed,input.payoutBeneficiaryConfirmed].some(value=>value!==true)||input.issuerModel!=='company_commercial_invoice_v1')throw new ManagedLiveError('Review the exact external clearance, supplier registration/tax assessment, invoice issuer and the legal identity of the person or business earning from these orders.',400);
 verifyClearanceDates(input,ctx.now);
 const companyPrefix=company?.approval.reviewSource==='super_admin_confirmation'?companyConfirmationPrefix:companyCopyPrefix;
 if(input.evidenceIds.some(id=>company?!id.startsWith(companyPrefix):!/^clearance-file-[a-f0-9]{64}$/.test(id)))
  throw new ManagedLiveError('Use company documents only through the company review.',400);
 const issuer=liveText(input.issuer,'external issuing authority or professional',4,191),reference=liveText(input.externalReference,'externally issued clearance reference',4,191),reason=liveText(input.reason,'independent evidence-based review reason');
 if(!scope.orderStorageReady)throw new ManagedLiveError('The site owner needs to apply database update 0177 before this review can be saved.');
 if(!scope.beneficiary && (!scope.seller.legalName.trim() || !scope.numberReviewed && !scope.sources.documents.some(document =>
  document.kind==='representative_identity' && document.reviewedBy && (document.reviewedBy!==scope.ownerId||scope.ownerReviewAllowed) &&
  document.reviewedAt!==null && (document.validUntil===null || document.validUntil>ctx.now)
 )))throw new ManagedLiveError('Check the maker’s ID before recording clearance.');
 const financial=await import('./live-billing');
 const readiness=await financial.readManagedLiveFinancialReadiness(db,{sellerId:scope.sellerId,companyEntityReference:scope.companyEntityReference,companyScopeDigest:scope.companyScopeDigest,financialScopeId:input.financialScopeId},ctx.now);
 let invoiceChecks=readiness.guards;
 if(!readiness.ready&&usesLocalInvoiceNumbers(db)){
  // Open the local-only series in the same transaction as genuine staff review.
  // A failed document check or interrupted save must leave no series behind.
  invoiceChecks=await financial.prepareLocalInvoiceSeries(db,ctx,scope,input);
 }else{
  if(!readiness.ready||readiness.issuerModel!==input.issuerModel||readiness.issuerScopeDigest!==input.issuerScopeDigest)throw new ManagedLiveError('Use the exact reviewed implemented issuer and financial scope for this external clearance.');
  const issuerFacts=readiness.scope?JSON.parse(readiness.scope.issuerSnapshotJson) as {legalName:string;taxMode:string;taxRegistrationNumber:string}:null;
  if(!issuerFacts||issuerFacts.legalName!==scope.currentOffer.snapshot.company.legalName||issuerFacts.taxMode!=='PAN'||issuerFacts.taxRegistrationNumber!==scope.currentOffer.snapshot.company.pan)throw new ManagedLiveError('The actual declared issuer must match the cleared company legal identity and registration facts.');
 }
 const evidence:D1PreparedStatement[]=[];for(const id of input.evidenceIds)evidence.push(...await managedClearanceEvidenceGuards(db,id,{sellerId:scope.sellerId,materialScopeDigest:scope.materialScopeDigest}));
 const id=crypto.randomUUID(),result={id,revision:0},clock=checkoutCommitClock(db);
 const additional:D1PreparedStatement[]=[];
 if(company){
  const {approval}=company;
  if(programmeIssue(scope)||!scope.acceptedTerms||!readiness.scope||approval.scopeDigest!==await programmeDigest(scope,readiness.scope))
   throw new ManagedLiveError('The company terms or seller eligibility changed. Refresh this review.');
  additional.push(...programmeLock(db,approval.financialScopeId),...programmeGuard(db,approval.scopeDigest,approval.id),...company.guards,
   ...paymentGuard(db,`NOT EXISTS(SELECT 1 FROM managed_live_clearances WHERE seller_id=? AND material_scope_digest=? AND state='active' AND (valid_until IS NULL OR valid_until>${clock}))`,[scope.sellerId,scope.materialScopeDigest]));
 }
 const link=company?{
  companyApprovalId:company.approval.id,ownershipConfirmed:true,terms:company.approval.terms,
  reviewSource:company.approval.reviewSource??'uploaded_review',
  ...(company.approval.reviewSource==='super_admin_confirmation'?{
   originalOnFileConfirmed:true,confirmedBy:company.approval.confirmedBy,confirmedAt:company.approval.confirmedAt,
  }:{}),
 }:{};
 return command.commit([...additional,...managedLiveScopeGuards(db,scope,ctx.now,{terms:Boolean(company),orders:Boolean(company)}),...invoiceChecks,...evidence,db.prepare(`INSERT INTO managed_live_clearances(id,seller_id,owner_id,model,material_scope_digest,company_scope_digest,financial_scope_id,issuer_model,issuer_scope_digest,scope_json,evidence_ids_json,issuer,external_reference,issued_at,effective_from,valid_until,reviewed_by,reviewed_at,request_id,reason) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,${clock},?,?)`).bind(id,scope.sellerId,scope.ownerId,MANAGED_LIVE_MODEL,scope.materialScopeDigest,scope.companyScopeDigest,input.financialScopeId,input.issuerModel,input.issuerScopeDigest,JSON.stringify({...link,material:scope.material,sources:scope.sources,attestations:{externalAuthenticityConfirmed:true,supplierRegistrationTaxAssessmentConfirmed:true,invoiceIssuerConfirmed:true,payoutBeneficiaryConfirmed:true}}),JSON.stringify(input.evidenceIds),issuer,reference,input.issuedAt,input.effectiveFrom,input.validUntil,ctx.actorId,ctx.requestId,reason),db.prepare(`INSERT INTO audit_logs(id,actor_id,action,subject_type,subject_id,reason,next_json,request_id,created_at) VALUES(?,?,'managed_maker.live.clearance_reviewed','seller',?,?,?,?,${clock})`).bind(await financialNoticeIdentity(ctx.actorId,ctx.requestId,'recorded','seller.live_clearance',id),ctx.actorId,scope.sellerId,reason,JSON.stringify({clearanceId:id,materialScopeDigest:scope.materialScopeDigest,evidenceIds:input.evidenceIds}),ctx.requestId+':clearance'),...await financialNoticeStatements(db,ctx,{kind:'seller.live_clearance',sourceId:id,status:'recorded'})],result);
}
export async function revokeManagedClearance(db:D1Database,ctx:CommandContext,input:{clearanceId:string;reason:string}){
 const row=await db.prepare('SELECT seller_id sellerId,revision FROM managed_live_clearances WHERE id=?').bind(input.clearanceId).first<{sellerId:string;revision:number}>();if(!row)throw new ManagedLiveError('Open the original reviewed clearance.',404);
 const command=await managedLiveCommand(db,ctx,'clearance_revoked',row.sellerId,input);if(command.receipt.replayed)return command.receipt.result;
 const reason=liveText(input.reason,'clearance revocation and next action');if(ctx.expectedRevision!==String(row.revision))throw new ManagedLiveError('Refresh the current clearance before revoking its use.');
 return command.commit([db.prepare(`UPDATE managed_live_clearances SET state='revoked',revision=revision+1,revoked_by=?,revoked_at=${checkoutCommitClock(db)},revocation_reason=? WHERE id=? AND revision=? AND state='active'`).bind(ctx.actorId,reason,input.clearanceId,row.revision),...paymentGuard(db,'changes()=1'),db.prepare(`INSERT INTO audit_logs(id,actor_id,action,subject_type,subject_id,reason,next_json,request_id,created_at) VALUES(?,?,'managed_maker.live.clearance_revoked','seller',?,?,?,?,${checkoutCommitClock(db)})`).bind(await financialNoticeIdentity(ctx.actorId,ctx.requestId,'revoked','seller.live_clearance',input.clearanceId),ctx.actorId,row.sellerId,reason,JSON.stringify({clearanceId:input.clearanceId}),ctx.requestId+':revocation'),...await financialNoticeStatements(db,ctx,{kind:'seller.live_clearance',sourceId:input.clearanceId,status:'revoked'})],{id:input.clearanceId,revision:row.revision+1});
}

