import {managedMakerModelIsLiveSelectable} from '../configuration/capabilities';
import { acceptedRegistrationTerms, showRegistrationConsent } from '../sellers/registration-consent';
import {verifiedIdentitySql,protectedCapabilityState} from '../sellers/protected-change-policy';
import {MANAGED_SUPPLIER_AGREEMENT_VERSION,managedSellingTermsHref} from '../sellers/managed-identity';
import {makerOwnerPredicate} from './maker-authority';
import {paymentGuard} from '../payments/manual-receipts';
import {getManagedClearanceScope,readCurrentManagedClearance,managedClearanceGuards,managedLiveScopeGuards} from './live-clearance';
import {planLocalInvoiceSeries,readManagedLiveFinancialReadiness} from './live-billing';
import {MANAGED_LIVE_MODEL,ManagedLiveError,liveDigest} from './live-activation-support';
export interface ManagedLiveBlocker{id:string;detail:string;nextActor:string;href:string;}
export interface ManagedLiveOrderProof{sellerId:string;activationDecisionId:string;clearanceId:string;financialScopeId:string;issuerModel:'company_commercial_invoice_v1';issuerScopeDigest:string;companyScopeDigest:string;acceptedManagedDetailId:string;sourceDigest:string;beneficiaryReference:string|null;beneficiaryVersionId:string|null;}
export async function evaluateManagedLiveEligibility(db:D1Database,sellerId:string,now:number){
 const scope=await getManagedClearanceScope(db,sellerId,now),clearance=await readCurrentManagedClearance(db,scope,now);
 const [holds,identity,restriction,ownerRole,products,decision,financial]=await Promise.all([
  protectedCapabilityState(db,sellerId),db.prepare(`SELECT ${verifiedIdentitySql('s.id',now)} ready FROM seller_profiles s WHERE s.id=?`).bind(sellerId).first<{ready:number}>(),
  db.prepare("SELECT 1 FROM seller_restrictions WHERE seller_id=? AND (mode='disabled' OR mode='suspended' AND suspended_until>?)").bind(sellerId,now).first(),
  db.prepare(`SELECT 1 WHERE ${makerOwnerPredicate}`).bind(sellerId,scope.ownerId,now).first(),
  db.prepare("SELECT p.id,p.status FROM products p WHERE p.seller_id=? AND p.status IN('approved','published') AND NOT EXISTS(SELECT 1 FROM product_deletions d WHERE d.product_id=p.id) ORDER BY p.id LIMIT 1").bind(sellerId).first<{id:string;status:string}>(),
  db.prepare('SELECT id,owner_id ownerId,model,clearance_id clearanceId,material_scope_digest materialScopeDigest,company_scope_digest companyScopeDigest,financial_scope_id financialScopeId,issuer_model issuerModel,issuer_scope_digest issuerScopeDigest,revision,created_at createdAt FROM managed_live_activation_decisions WHERE seller_id=? ORDER BY revision DESC LIMIT 1').bind(sellerId).first<{id:string;ownerId:string;model:string;clearanceId:string;materialScopeDigest:string;companyScopeDigest:string;financialScopeId:string;issuerModel:string;issuerScopeDigest:string;revision:number;createdAt:number}>(),
  readManagedLiveFinancialReadiness(db,{sellerId,companyEntityReference:scope.companyEntityReference,companyScopeDigest:scope.companyScopeDigest,...clearance?{financialScopeId:clearance.financialScopeId}:{}},now),
 ]);
 const blockers:ManagedLiveBlocker[]=[],staff='/admin/sellers/'+encodeURIComponent(sellerId)+'#seller-readiness';
 const need=(ready:boolean,id:string,detail:string,nextActor='Eligible Super Admin / Hastabazaar operations',href=staff)=>{if(!ready)blockers.push({id,detail,nextActor,href});};
 need(scope.seller.accountStatus==='active'&&Boolean(ownerRole),'owner','Restore the authoritative owning account and its permitted maker access.');
 need(['approved_for_activation','active'].includes(scope.seller.stage)&&!['rejected','suspended'].includes(scope.seller.status),'application','Complete the actual application review; approval remains separate from commercial activation.');
 need(!restriction,'restriction','Resolve the specific active commercial restriction; existing obligations remain separate.');
 need(Boolean(identity?.ready),'identity','Check the maker’s current ID.');
 need(scope.orderStorageReady,'order_storage','The site owner needs to apply database update 0177 to enable orders before bank setup. No action is needed from the maker.','Site owner',staff);
 const required:string[]=scope.numberReviewed?[]:['representative_identity'];
 if(scope.currentOffer.agreementVersion===MANAGED_SUPPLIER_AGREEMENT_VERSION&&scope.sources.documents.some(d=>d.kind==='pan_certificate'))required.push('pan_certificate');
 for(const kind of required)need(scope.sources.documents.some(document=>document.kind===kind&&document.reviewedBy!==null&&(document.reviewedBy!==scope.ownerId||scope.ownerReviewAllowed)&&document.reviewedAt!==null&&(document.validUntil===null||document.validUntil>now)),'document:'+kind,kind==='representative_identity'?'Review the maker’s government ID number or submitted ID file.':'Check the submitted PAN certificate.','Super Admin','/admin/sellers/'+encodeURIComponent(sellerId)+(kind==='representative_identity'?'#seller-decision':'#seller-evidence'));
 need(!holds.newOrdersHeld,'new_order_hold','Complete explicit disposition of every applicable new-order hold; verifying a document alone does not restore material-identity order acceptance.');
 const programSteps=[
  [Boolean(scope.settings.company.versionId),'managed_maker_company_account','Publish the company selling account.'],
  [scope.settings.model.value===MANAGED_LIVE_MODEL,'managed_maker_active_model','Choose the sale-linked percentage model.'],
  [scope.settings.program.value==='activation_enabled','managed_maker_program_mode','Enable activation in the maker programme settings.'],
 ] as const;
 const nextStep=programSteps.find(([ready])=>!ready);
 if(nextStep)need(false,'program',nextStep[2],'Super Admin','/admin/programs?setting='+nextStep[1]+'#program-settings');
 need(scope.seller.storedModel===null||scope.seller.storedModel===MANAGED_LIVE_MODEL,'existing_model','Do not silently change an existing commercial model; fixed supplier live ordering remains unavailable.');
 need(managedMakerModelIsLiveSelectable(MANAGED_LIVE_MODEL),'live_implementation','The real sale-linked invoice, order, refund and settlement implementation must be verified before live activation.');
 // A saved checkbox is enough to avoid asking twice, never enough to authorise orders.
 if (!scope.acceptedTerms) {
  const receipt = scope.seller.stage === 'approved_for_activation' ? await db.prepare(`SELECT r.answers_json AS answers, r.review_ready AS ready,
    EXISTS(SELECT 1 FROM managed_maker_application_details d WHERE d.seller_id=r.seller_id) AS hasDetails
    FROM seller_registration_intakes r WHERE r.seller_id=? AND r.user_id=?`)
    .bind(sellerId,scope.ownerId).first<{answers:string;ready:number;hasDetails:number}>() : null;
  const saved = receipt && showRegistrationConsent(scope.seller.stage,Boolean(receipt.ready),Boolean(receipt.hasDetails)) &&
    acceptedRegistrationTerms(JSON.parse(receipt.answers), { version: scope.currentOffer.agreementVersion, context: scope.currentOffer.context });
  if (saved) need(false,'registration_details','The agreement is saved. Finish the registration details and send them for review.','Seller','/seller/registration#seller-registration-details');
  else need(false,'current_terms','The shop owner needs to sign in to Seller Studio, open Documents & agreement and accept the current company and fee terms.','Seller',managedSellingTermsHref);
 }
 need(Boolean(products),'reviewed_product','Review at least one product. Activation does not publish drafts or create stock.','Seller / product reviewer','/seller/products');
 need(Boolean(clearance),'external_clearance','A Super Admin needs to check that the professional review covers this maker, the registration and tax rules, and the company issuing invoices.','Eligible Super Admin / Hastabazaar operations','/admin/sellers/'+encodeURIComponent(sellerId)+'#seller-live-trading');
 // No setup form is needed locally. Only a saved series can enable orders.
 const localInvoicePlan=!clearance&&!financial.ready?await planLocalInvoiceSeries(db,scope):null;
 if(!localInvoicePlan)blockers.push(...financial.blockers);
 const readyForActivation=financial.ready&&blockers.length===0;
 const matching=Boolean(decision&&clearance&&decision.ownerId===scope.ownerId&&decision.model===MANAGED_LIVE_MODEL&&decision.clearanceId===clearance.id&&decision.materialScopeDigest===scope.materialScopeDigest&&decision.companyScopeDigest===scope.companyScopeDigest&&decision.financialScopeId===clearance.financialScopeId&&decision.issuerScopeDigest===clearance.issuerScopeDigest);
 const enabled=readyForActivation&&matching&&scope.seller.stage==='active'&&scope.seller.storedModel===MANAGED_LIVE_MODEL&&scope.seller.legalReference===scope.companyEntityReference&&scope.seller.invoiceReference===scope.companyEntityReference;
 const sourceDigest=await liveDigest({materialScopeDigest:scope.materialScopeDigest,sources:scope.sources,clearance:clearance?{id:clearance.id,revision:clearance.revision}:null,decision:decision?.id??null,products,blockers});
 const proof:ManagedLiveOrderProof|null=enabled&&decision&&clearance&&scope.acceptedTerms?{sellerId,activationDecisionId:decision.id,clearanceId:clearance.id,financialScopeId:clearance.financialScopeId,issuerModel:'company_commercial_invoice_v1',issuerScopeDigest:clearance.issuerScopeDigest,companyScopeDigest:scope.companyScopeDigest,acceptedManagedDetailId:scope.acceptedTerms.detailId,sourceDigest,beneficiaryReference:scope.sources.bankReference,beneficiaryVersionId:scope.sources.beneficiaryVersionId}:null;
 return {scope,clearance,decision,financial,localInvoicePlan,products,blockers,enabled,readyForActivation,proof,sourceDigest};
}
export async function readManagedLiveEligibility(db:D1Database,sellerId:string,now:number){try{const current=await evaluateManagedLiveEligibility(db,sellerId,now);return {sellerId,model:MANAGED_LIVE_MODEL,enabled:current.enabled,readyForActivation:current.readyForActivation,participationVersion:current.scope.seller.participationVersion,blockers:current.blockers,decision:current.decision?{id:current.decision.id,revision:current.decision.revision,createdAt:current.decision.createdAt}:null,clearance:current.clearance?{id:current.clearance.id,reviewedAt:current.clearance.reviewedAt,validUntil:current.clearance.validUntil}:null,proof:current.proof};}catch(error){if(!(error instanceof ManagedLiveError)||![404,409].includes(error.status))throw error;return {sellerId,model:MANAGED_LIVE_MODEL,enabled:false,readyForActivation:false,participationVersion:null,blockers:[{id:'application',detail:'Complete the managed-maker application and its current company scope before reviewing live activation.',nextActor:'Seller / eligible Super Admin',href:'/seller/registration'}],decision:null,clearance:null,proof:null};}}
export type ManagedLiveEligibility=Awaited<ReturnType<typeof readManagedLiveEligibility>>;
export async function managedLiveEligibilityGuards(db:D1Database,proof:ManagedLiveOrderProof,now:number){
 const current=await evaluateManagedLiveEligibility(db,proof.sellerId,now);if(!current.enabled||!current.proof||current.sourceDigest!==proof.sourceDigest||current.proof.activationDecisionId!==proof.activationDecisionId||current.proof.acceptedManagedDetailId!==proof.acceptedManagedDetailId)throw new ManagedLiveError('Current live eligibility changed; preserve the cart and review the exact affected offer.');
 return [...managedLiveScopeGuards(db,current.scope,now),...managedClearanceGuards(db,current.clearance!,now),...current.financial.guards,...paymentGuard(db,`EXISTS(SELECT 1 FROM managed_live_activation_decisions d JOIN seller_participation_profiles p ON p.seller_id=d.seller_id JOIN seller_profiles s ON s.id=p.seller_id WHERE d.id=? AND d.seller_id=? AND d.clearance_id=? AND p.application_stage='active' AND p.commercial_model=? AND p.legal_seller_reference=? AND p.invoice_issuer_reference=? AND NOT EXISTS(SELECT 1 FROM managed_live_activation_decisions newer WHERE newer.seller_id=d.seller_id AND newer.revision>d.revision))`,[proof.activationDecisionId,proof.sellerId,proof.clearanceId,MANAGED_LIVE_MODEL,current.scope.companyEntityReference,current.scope.companyEntityReference])];
}
