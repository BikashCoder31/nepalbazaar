import { MANUAL_BANK_TRANSFER_WINDOW_MS, manualPaymentReplacementStorageReady } from './manual-payment-deadline';
import {actualManualReceiptUseSql} from './receipt-use-accounting';
import {actualRecoveryAllocationSql} from './recovery-receipt-accounting';
import {prepareInitialResponseNotices} from '../orders/response-notifications';
import {responseScopeContains} from '../orders/response-sql';
import {preparePaymentException} from './payment-exceptions';
import {preparePaidManualRelease,expireManualPaymentOrder,guidedReleaseKey,prepareManualPaymentExpiry} from './manual-payment-lifecycle';
import {getCompanyPaymentInstruction} from './company-accounts';
import {staffMutationGuard} from '../db/repositories/staff-mutation-guard';
import {commandReceipt,type CommandContext} from '../workflows/contracts';
import {checkoutCommitClock} from '../checkout/commit-policy-guards';
import {operationalBusinessNotificationStatements} from '../operations/business-notifications';
import {claimReleaseAuthority,claimReleaseProofStatement,requireClaimReleaseProof,withClaimReleaseAuthority,type ClaimReleaseContext} from './claim-release-authority';
import {maximumDocumentBytes} from '../sellers/application';

export class ManualPaymentError extends Error{constructor(message:string,readonly status=409){super(message);}}
/** Explicit validation refusal before this operation dispatches any business write. */
export class ManualPaymentNotAppliedError extends ManualPaymentError{}
class PaymentAuthorityError extends ManualPaymentError{constructor(message:string){super(message,403);}}
const text=(value:unknown,min:number,max:number,label:string)=>{if(typeof value!=='string'||value.trim().length<min||value.length>max||/[\p{Cc}<>]/u.test(value))throw new ManualPaymentNotAppliedError(`Enter a valid ${label}.`,400);return value.trim();};
const money=(value:number)=>{if(!Number.isSafeInteger(value)||value<=0)throw new ManualPaymentNotAppliedError('Enter a positive exact amount in paisa.',400);return value;};
const id=(value:string)=>text(value,1,160,'record identity');
function guard(db:D1Database,predicate:string,values:unknown[]=[]){const key=crypto.randomUUID();return[db.prepare(`INSERT INTO operation_transaction_guards(id,valid) SELECT ?,CASE WHEN ${predicate} THEN 1 ELSE 0 END`).bind(key,...values),db.prepare('DELETE FROM operation_transaction_guards WHERE id=?').bind(key)];}
function changed(db:D1Database){return guard(db,'changes()=1');}
async function owner(db:D1Database,actorId:string,orderId:string){const predicate="EXISTS(SELECT 1 FROM orders o JOIN users u ON u.id=o.customer_id WHERE o.id=? AND u.id=? AND u.status='active')";if(!(await db.prepare('SELECT 1 WHERE '+predicate).bind(orderId,actorId).first()))throw new PaymentAuthorityError('Only the signed-in order owner can access this payment claim.');return guard(db,predicate,[orderId,actorId]);}
async function command(db:D1Database,context:ClaimReleaseContext,action:string,subjectId:string,payload:unknown,authority:D1PreparedStatement[],auditReason?:string){
 const source={action:'manual.payment.'+action,subjectType:'manual_payment',subjectId,auditReason},receipt=await commandReceipt(db,context,source,payload);
 const scoped=action==='claim.submitted'?'claim':action==='fulfillment.released'?'release':null;
 if(scoped){authority.push(...await claimReleaseAuthority(db,context,subjectId,scoped));if(receipt.replayed&&context.authSubject!==undefined)await requireClaimReleaseProof(db,context,subjectId,scoped);}
 return {receipt,async commit<T>(statements:D1PreparedStatement[],result:T):Promise<T>{if(receipt.replayed)return receipt.result as T;const proof=scoped?await claimReleaseProofStatement(db,context,subjectId,scoped):[];try{await db.batch([...authority,...statements,receipt.insert(result),...proof]);return result;}catch(error){const replay=await commandReceipt(db,context,source,payload);if(replay.replayed){if(scoped&&context.authSubject!==undefined)await requireClaimReleaseProof(db,context,subjectId,scoped);return replay.result as T;}if(/constraint|manual_.*(?:required|changed|closed|exceeded|immutable)|staff_permission_guards/i.test(String(error)))throw new ManualPaymentError('The current authority, receipt balance or order changed. Keep the original request and check its saved outcome.');throw error;}}};
}
type WindowRow={orderStatus:string;closureReason:string|null;orderId:string;customerId:string;orderNumber:string;revision:number;paidAt:number|null;closedAt:number|null;releasedAt:number|null;issuedAt:number;deadlineAt:number;cutoffAt:number;duePaisa:number;receivedPaisa:number;accountVersionId:string};
async function windowRow(db:D1Database,orderId:string){const row=await db.prepare(`SELECT w.order_id AS orderId,o.customer_id AS customerId,o.order_number AS orderNumber,o.status AS orderStatus,w.closure_reason AS closureReason,w.revision,w.paid_at AS paidAt,w.closed_at AS closedAt,w.released_at AS releasedAt,w.issued_at AS issuedAt,w.deadline_at AS deadlineAt,w.cutoff_at AS cutoffAt,b.payable_paisa AS duePaisa,b.received_paisa AS receivedPaisa,i.account_version_id AS accountVersionId FROM manual_payment_cutoffs w JOIN manual_payment_balances b ON b.order_id=w.order_id JOIN company_payment_instructions i ON i.order_id=w.order_id JOIN orders o ON o.id=w.order_id WHERE w.order_id=?`).bind(orderId).first<WindowRow>();if(!row)throw new ManualPaymentError('This order has no issued manual payment window.',404);return row;}
async function notice(db:D1Database,context:CommandContext,orderId:string,eventId:string,status:string){return operationalBusinessNotificationStatements(db,{kind:'payment.order',sourceId:orderId,eventId,actorId:context.actorId,now:context.now,status});}

export interface PaymentClaimInput{orderId:string;amountPaisa:number;paymentDate:string;bankReference:string|null;note:string;evidenceIds:string[];}
const reconciliationHold = "SELECT 1 FROM manual_payment_exceptions WHERE order_id=? AND kind IN('receipt_reversal','cancelled_money','expired_money') AND state<>'resolved'";

export function paymentClaimObjectKey(orderId: string, fileId: string) {
  return `private/payment-claims/${orderId}/${fileId}`;
}

// An expired order can still receive a late transfer report. It cannot be reopened by reporting it.
export async function paymentClaimWriteGuards(db: D1Database, orderId: string, actorId: string, window?: WindowRow) {
  const row = window ?? await windowRow(db, orderId);
  if (row.paidAt !== null)
    throw new ManualPaymentNotAppliedError('Payment is already recorded. Review the order instead of submitting another claim.');
  const editable = `EXISTS(SELECT 1 FROM manual_payment_windows WHERE order_id=? AND revision=? AND paid_at IS NULL)
    AND NOT EXISTS(${reconciliationHold})
    AND NOT EXISTS(SELECT 1 FROM manual_payment_claims WHERE order_id=? AND (current_state='matched' OR HEX(customer_id)<>HEX(?)))`;
  const values = [orderId, row.revision, orderId, orderId, actorId];
  if (!await db.prepare('SELECT 1 WHERE ' + editable).bind(...values).first())
    throw new ManualPaymentNotAppliedError('We need to check this payment. Refresh the order or contact support.');
  const statements = guard(db, editable, values);
  if (row.closedAt !== null && await manualPaymentReplacementStorageReady(db)) {
    const replaced = 'SELECT 1 FROM manual_payment_replacements WHERE original_order_id=?';
    if (await db.prepare(replaced).bind(orderId).first())
      throw new ManualPaymentNotAppliedError('This transfer already funded a replacement. Open the replacement order or contact support.');
    statements.push(...guard(db, `NOT EXISTS(${replaced})`, [orderId]));
  }
  return statements;
}

async function customerClaimFiles(db: D1Database, orderId: string, actorId: string, ids: string[]) {
  if (!ids.length) return [];
  const files = await db.prepare(`SELECT id, original_name AS name FROM manual_payment_claim_files
    WHERE id IN (${ids.map(() => '?').join(',')}) AND HEX(order_id)=HEX(?) AND HEX(uploaded_by)=HEX(?)`)
    .bind(...ids, orderId, actorId).all<{ id: string; name: string }>();
  const names = new Map(files.results.map(file => [file.id, file.name]));
  return ids.map((id, index) => ({ id, name: names.get(id) || 'Saved receipt ' + (index + 1) }));
}

export async function getCustomerManualPayment(db:D1Database,actorId:string,orderId:string){
 await owner(db,actorId,id(orderId));const exists=await db.prepare('SELECT 1 FROM manual_payment_windows WHERE order_id=?').bind(orderId).first();if(!exists)return null;
 await expireManualPaymentOrder(db,orderId);
 const row=await windowRow(db,orderId),instruction=await getCompanyPaymentInstruction(db,orderId,actorId),claim=await db.prepare('SELECT id,claimed_amount_paisa AS amountPaisa,payment_date AS paymentDate,bank_reference AS bankReference,note,evidence_ids_json AS evidenceIdsJson,current_state AS state,revision,first_submitted_at AS firstSubmittedAt,(SELECT snapshot_json FROM manual_payment_claim_events e WHERE e.claim_id=c.id AND e.revision=c.revision) AS reviewSnapshotJson,(SELECT occurred_at FROM manual_payment_claim_events e WHERE e.claim_id=c.id AND e.revision=c.revision) AS reviewedAt FROM manual_payment_claims c WHERE order_id=? AND customer_id=?').bind(orderId,actorId).first<{id:string;amountPaisa:number;paymentDate:string;bankReference:string|null;note:string;evidenceIdsJson:string;state:string;revision:number;firstSubmittedAt:number;reviewSnapshotJson:string|null;reviewedAt:number|null}>();
 const now=Number((await db.prepare(`SELECT ${checkoutCommitClock(db)} AS now`).first<{now:number}>())!.now),underReview=Boolean(claim&&['submitted','clarified','needs_information'].includes(claim.state));
 const reversal=await db.prepare(reconciliationHold).bind(orderId).first();
 const state=reversal?'reconciliation_required':row.closureReason==='order_cancelled'?'cancelled':row.paidAt!==null?row.receivedPaisa<row.duePaisa?'reconciliation_required':row.releasedAt!==null?'paid':'paid_pending_release':row.closedAt!==null||now>=row.cutoffAt?'expired':underReview?'under_review':row.receivedPaisa>0?'partially_paid':'awaiting_payment';
 const replacement = row.closedAt !== null && await manualPaymentReplacementStorageReady(db)
  ? await db.prepare(`SELECT o.order_number AS orderNumber
     FROM manual_payment_replacements link JOIN orders o ON o.id=link.replacement_order_id
     WHERE link.original_order_id=? AND o.customer_id=?`).bind(orderId,actorId).first<{orderNumber:string}>()
  : null;
 const evidenceIds = claim ? JSON.parse(claim.evidenceIdsJson) as string[] : [];
 const evidenceFiles = await customerClaimFiles(db, row.orderId, actorId, evidenceIds);
 await owner(db,actorId,orderId);
 return {...row,now,state,instruction,replacement,remainingPaisa:Math.max(0,row.duePaisa-row.receivedPaisa),claim:claim?{id:claim.id,amountPaisa:claim.amountPaisa,paymentDate:claim.paymentDate,bankReference:claim.bankReference,note:claim.note,evidenceIds,evidenceFiles,state:claim.state,revision:claim.revision,firstSubmittedAt:claim.firstSubmittedAt,reviewReason:['needs_information','rejected'].includes(claim.state)?(JSON.parse(claim.reviewSnapshotJson??'{}') as {reason?:string}).reason??null:null,nextUpdateAt:claim.state==='needs_information'&&claim.reviewedAt!==null?claim.reviewedAt+86400000:null}:null};
}
export async function reviewPaymentClaim(db:D1Database,context:CommandContext,input:{orderId:string;action:'needs_information'|'rejected'|'withdrawn';reason:string;expectedWindowRevision:number}){
 id(input.orderId);text(input.reason,10,1000,'review reason');if(!['needs_information','rejected','withdrawn'].includes(input.action))throw new ManualPaymentError('Choose a supported claim review action.',400);
 const authority=input.action==='withdrawn'?await owner(db,context.actorId,input.orderId):(await staffMutationGuard(db,context.actorId,'payment.receipt.verify',PaymentAuthorityError)).statements,cmd=await command(db,context,'claim.reviewed',input.orderId,input,authority);if(cmd.receipt.replayed)return cmd.receipt.result as {id:string;revision:number};
 const row=await windowRow(db,input.orderId),claim=await db.prepare('SELECT id,revision FROM manual_payment_claims WHERE order_id=?').bind(input.orderId).first<{id:string;revision:number}>();
 if(!claim||context.expectedRevision!==String(claim.revision)||input.expectedWindowRevision!==row.revision||row.paidAt!==null)throw new ManualPaymentError('The claim or payment outcome changed. Refresh before reviewing.');
 const independentPredicate='NOT EXISTS(SELECT 1 FROM orders WHERE id=? AND customer_id=?) AND NOT EXISTS(SELECT 1 FROM order_items i JOIN seller_profiles s ON s.id=i.seller_id WHERE i.order_id=? AND s.user_id=?)',independentValues=[row.orderId,context.actorId,row.orderId,context.actorId];if(input.action!=='withdrawn'){if(!await db.prepare('SELECT 1 WHERE '+independentPredicate).bind(...independentValues).first())throw new PaymentAuthorityError('An independent eligible verifier without a personal order interest must review this claim.');authority.push(...guard(db,independentPredicate,independentValues));}
 const clock=checkoutCommitClock(db),eventId=crypto.randomUUID(),revision=claim.revision+1;
 const statements=[db.prepare('UPDATE orders SET updated_at=updated_at WHERE id=?').bind(row.orderId),...changed(db),...guard(db,'EXISTS(SELECT 1 FROM manual_payment_windows WHERE order_id=? AND revision=? AND paid_at IS NULL)',[row.orderId,row.revision]),db.prepare(`UPDATE manual_payment_claims SET current_state=?,revision=revision+1,updated_at=${clock} WHERE id=? AND revision=?`).bind(input.action,claim.id,claim.revision),...changed(db),db.prepare(`INSERT INTO manual_payment_claim_events(id,claim_id,order_id,revision,state,snapshot_json,actor_id,occurred_at,request_id) VALUES(?,?,?,?,?,?,?,${clock},?)`).bind(eventId,claim.id,row.orderId,revision,input.action,JSON.stringify({reason:input.reason}),context.actorId,context.requestId),db.prepare('UPDATE manual_payment_windows SET revision=revision+1,last_event_id=? WHERE order_id=? AND revision=?').bind(eventId,row.orderId,row.revision),...changed(db),...guard(db,`${clock}<? OR NOT EXISTS(SELECT 1 FROM manual_payment_claim_events WHERE id=? AND occurred_at<?)`,[row.deadlineAt,eventId,row.deadlineAt]),...await notice(db,context,row.orderId,eventId,input.action)];
 return cmd.commit(statements,{id:claim.id,revision});
}
export async function releasePaidManualOrder(db:D1Database,context:ClaimReleaseContext,input:{orderId:string;reason:string}){return withClaimReleaseAuthority(db,context,input.orderId,'release',()=>releasePaidManualOrderNative(db,context,input));}
async function releasePaidManualOrderNative(db:D1Database,context:ClaimReleaseContext,input:{orderId:string;reason:string}){
 const authority=await staffMutationGuard(db,context.actorId,'order.manage',PaymentAuthorityError),reason=text(input.reason,10,1000,'release reason'),cmd=await command(db,context,'fulfillment.released',id(input.orderId),input,authority.statements,reason);if(cmd.receipt.replayed)return cmd.receipt.result as {orderId:string};
 const row=await windowRow(db,input.orderId);if(context.expectedRevision!==String(row.revision)||row.paidAt===null||row.releasedAt!==null||row.closedAt!==null)throw new ManualPaymentNotAppliedError('Refresh the current paid-order release state.');
 if(context.actorId===row.customerId)throw new PaymentAuthorityError('An independent eligible operator must release your order.');
 const [release,...followup]=preparePaidManualRelease(db,row.orderId,true),eventId=crypto.randomUUID(),clock=checkoutCommitClock(db);
 return cmd.commit([db.prepare('UPDATE orders SET updated_at=updated_at WHERE id=?').bind(row.orderId),...changed(db),...guard(db,'EXISTS(SELECT 1 FROM manual_payment_windows WHERE order_id=? AND revision=?)',[row.orderId,row.revision]),release,...changed(db),...followup,...await prepareInitialResponseNotices(db,row.orderId),db.prepare('UPDATE manual_payment_windows SET revision=revision+1,last_event_id=? WHERE order_id=?').bind(eventId,row.orderId),db.prepare(`UPDATE manual_payment_exceptions SET state='resolved',revision=revision+1,last_event_id=?,updated_at=${clock} WHERE source_key IN (?,?) AND state<>'resolved'`).bind(eventId,'release:'+row.orderId,guidedReleaseKey(row.orderId)),...await notice(db,context,row.orderId,eventId,'released')],{orderId:row.orderId});
}

export async function closeExpiredBankOrder(db:D1Database,context:CommandContext,input:{orderId:string;reason:string}){
 const authority=await staffMutationGuard(db,context.actorId,'payment.receipt.verify',PaymentAuthorityError,'super_admin');
 const orderId=id(input.orderId),reason=text(input.reason,10,1000,'closure reason');
 const cmd=await command(db,context,'window.closed',orderId,input,authority.statements,reason);
 if(cmd.receipt.replayed)return cmd.receipt.result as {orderId:string};
 const row=await windowRow(db,orderId),clock=checkoutCommitClock(db);
 if(context.expectedRevision!==String(row.revision)||row.closedAt!==null||row.paidAt!==null||row.receivedPaisa!==0)
  throw new ManualPaymentNotAppliedError('Refresh the original order and verified money before closing it.');
 const expiry=await prepareManualPaymentExpiry(db,orderId,{actorId:context.actorId,reason});
 if(expiry.state!=='ready')throw new ManualPaymentNotAppliedError('The original payment window has not expired or its state changed.');
 return cmd.commit([
  ...guard(db,`EXISTS(SELECT 1 FROM manual_payment_cutoffs w JOIN manual_payment_balances b ON b.order_id=w.order_id WHERE w.order_id=? AND w.revision=? AND w.cutoff_at<=${clock} AND w.paid_at IS NULL AND w.closed_at IS NULL AND b.received_paisa=0)`,[orderId,row.revision]),
  ...expiry.statements,
 ],{orderId});
}
export async function submitPaymentClaim(db:D1Database,context:ClaimReleaseContext,input:PaymentClaimInput){return withClaimReleaseAuthority(db,context,input.orderId,'claim',()=>submitPaymentClaimNative(db,context,input));}
async function submitPaymentClaimNative(db:D1Database,context:ClaimReleaseContext,input:PaymentClaimInput){
 id(input.orderId);money(input.amountPaisa);const authority=await owner(db,context.actorId,input.orderId),cmd=await command(db,context,'claim.submitted',input.orderId,input,authority);if(cmd.receipt.replayed)return cmd.receipt.result as {id:string;revision:number};
 const date=text(input.paymentDate,10,10,'payment date'),parsedDate=new Date(date+'T00:00:00Z');if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(parsedDate.getTime())||parsedDate.toISOString().slice(0,10)!==date||date>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kathmandu'}).format(new Date(context.now)))throw new ManualPaymentNotAppliedError('Enter the actual payment date.',400);
 // A saved command above still replays under its original rules, including older reports without a receipt.
 const bankReference = text(input.bankReference, 1, 160, 'bank reference');
 if (!/[^\s\p{Cf}]/u.test(bankReference)) throw new ManualPaymentNotAppliedError('Enter the bank reference from your receipt.', 400);
 const noteText = text(input.note, 0, 2000, 'payment note');
 if (!Array.isArray(input.evidenceIds) || !input.evidenceIds.length)
   throw new ManualPaymentNotAppliedError('Upload a receipt for this payment.', 400);
 if (input.evidenceIds.length > 5 || new Set(input.evidenceIds).size !== input.evidenceIds.length)
   throw new ManualPaymentNotAppliedError('Choose up to five different receipts.', 400);
 const row = await windowRow(db, input.orderId);
 const statements = await paymentClaimWriteGuards(db, row.orderId, context.actorId, row);
 const previous=await db.prepare('SELECT id,revision FROM manual_payment_claims WHERE order_id=?').bind(row.orderId).first<{id:string;revision:number}>();if(context.expectedRevision!==(previous?String(previous.revision):null))throw new ManualPaymentNotAppliedError('The claim changed. Keep your entries and refresh its current version.');
 const claimId=previous?.id??crypto.randomUUID(),revision=previous?previous.revision+1:0,eventId=crypto.randomUUID(),clock=checkoutCommitClock(db),snapshot={...input,bankReference,note:noteText};
 // Only completed, content-checked uploads have an immutable file row. Check the exact binding again at commit.
 const savedReceipt = `EXISTS(SELECT 1 FROM manual_payment_claim_files
   WHERE id=? AND HEX(id)=HEX(?) AND HEX(order_id)=HEX(?) AND HEX(uploaded_by)=HEX(?)
     AND HEX(object_key)=HEX(?) AND mime_type IN ('application/pdf','image/jpeg','image/png')
     AND size_bytes BETWEEN 1 AND ?)`;
 for (const fileId of input.evidenceIds) {
   if (text(fileId, 1, 160, 'receipt') !== fileId)
     throw new ManualPaymentNotAppliedError('Choose a saved receipt for this order.', 400);
   const values = [fileId, fileId, row.orderId, context.actorId, paymentClaimObjectKey(row.orderId, fileId), maximumDocumentBytes];
   if (!await db.prepare('SELECT 1 WHERE ' + savedReceipt).bind(...values).first())
     throw new ManualPaymentNotAppliedError('Choose a receipt you uploaded for this order.', 400);
   statements.push(...guard(db, savedReceipt, values));
 }
 if(previous)statements.push(db.prepare(`UPDATE manual_payment_claims SET claimed_amount_paisa=?,payment_date=?,bank_reference=?,note=?,evidence_ids_json=?,current_state='clarified',revision=revision+1,updated_at=${clock} WHERE id=? AND revision=?`).bind(input.amountPaisa,date,bankReference,noteText,JSON.stringify(input.evidenceIds),claimId,previous.revision),...changed(db));
 else statements.push(db.prepare(`INSERT INTO manual_payment_claims(id,order_id,customer_id,claimed_amount_paisa,payment_date,bank_reference,note,evidence_ids_json,first_submitted_at,current_state,revision,updated_at) VALUES(?,?,?,?,?,?,?,?,${clock},'submitted',0,${clock})`).bind(claimId,row.orderId,context.actorId,input.amountPaisa,date,bankReference,noteText,JSON.stringify(input.evidenceIds)));
 statements.push(db.prepare(`INSERT INTO manual_payment_claim_events(id,claim_id,order_id,revision,state,snapshot_json,actor_id,occurred_at,request_id) VALUES(?,?,?,?,?,?,?,${clock},?)`).bind(eventId,claimId,row.orderId,revision,previous?'clarified':'submitted',JSON.stringify(snapshot),context.actorId,context.requestId),db.prepare('UPDATE manual_payment_windows SET revision=revision+1,last_event_id=? WHERE order_id=? AND revision=?').bind(eventId,row.orderId,row.revision),...changed(db),...await notice(db,context,row.orderId,eventId,row.closedAt===null?'claim_received':'late_claim_received'));
 statements.push(...guard(db,`${clock}<? OR NOT EXISTS(SELECT 1 FROM manual_payment_claim_events WHERE id=? AND occurred_at<?)`,[row.deadlineAt,eventId,row.deadlineAt]),...await preparePaymentException(db,{sourceKey:'late-claim:'+row.orderId,orderId:row.orderId,receiptId:null,kind:'late_claim',reason:'Review a late claim independently; the original order cannot be reopened.',ownerId:null,now:context.now,predicate:`EXISTS(SELECT 1 FROM manual_payment_cutoffs WHERE order_id=? AND (closed_at IS NOT NULL OR cutoff_at<=${clock}))`,values:[row.orderId]}));
 return cmd.commit(statements,{id:claimId,revision});
}

export interface BankReceiptInput{accountVersionId:string;transactionIdentity:string;bankAt:number;amountMinor:number;currency:string;payerReference:string;payerUserId:string|null;evidenceReference:string;completedCreditConfirmed:boolean;conflictUserIds:string[];reason:string;}
export async function recordBankReceipt(db:D1Database,context:CommandContext,input:BankReceiptInput){
 const authority=await staffMutationGuard(db,context.actorId,'payment.receipt.verify',PaymentAuthorityError),cmd=await command(db,context,'receipt.recorded',id(input.accountVersionId),input,authority.statements);if(cmd.receipt.replayed)return cmd.receipt.result as {id:string;revision:number};
 const amount=money(input.amountMinor),transaction=text(input.transactionIdentity,3,200,'independent bank transaction identity'),evidence=text(input.evidenceReference,8,500,'independent completed-credit evidence'),payer=text(input.payerReference,1,500,'payer reference');text(input.reason,10,1000,'verification reason');
 if(input.completedCreditConfirmed!==true||!Number.isSafeInteger(input.bankAt)||input.bankAt<0||input.bankAt>context.now)throw new ManualPaymentError('Independently verify an actual completed credit and its bank timestamp.',400);
 if(!/^[A-Z]{3}$/.test(input.currency)||!Array.isArray(input.conflictUserIds)||input.conflictUserIds.length>30)throw new ManualPaymentError('Review the actual currency and recorded interests.',400);
 const account=await db.prepare('SELECT identity_hash AS identityHash,details_json AS detailsJson,conflicts_json AS conflictsJson FROM company_payment_account_versions WHERE id=? AND verified_at IS NOT NULL').bind(input.accountVersionId).first<{identityHash:string;detailsJson:string;conflictsJson:string}>();if(!account)throw new ManualPaymentError('Use an independently verified company account; an unverified replacement is not a receiving account.');
 const receiptConflicts = input.conflictUserIds.map(id);
 const accountConflicts = (JSON.parse(account.conflictsJson) as string[]).map(id);
 const payerId = input.payerUserId ? id(input.payerUserId) : null;
 if (payerId === context.actorId || receiptConflicts.includes(context.actorId)
   || authority.role !== 'super_admin' && accountConflicts.includes(context.actorId))
  throw new PaymentAuthorityError('An eligible verifier without a recorded personal interest must record this credit.');
 const conflicts = [...new Set([...receiptConflicts, ...accountConflicts, ...(payerId ? [payerId] : [])])];
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(['bank_credit',account.identityHash,transaction,new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kathmandu'}).format(new Date(input.bankAt))]))),hash=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
 const previous=await db.prepare('SELECT r.id,r.amount_minor AS amount,r.currency,c.revision FROM company_money_receipts r JOIN company_receipt_controls c ON c.receipt_id=r.id WHERE r.source_identity_hash=?').bind(hash).first<{id:string;amount:number;currency:string;revision:number}>();if(previous){if(previous.amount!==amount||previous.currency!==input.currency)throw new ManualPaymentError('This bank entry is already retained with different facts. Review the original receipt.');return cmd.commit([],{id:previous.id,revision:previous.revision});}
 const receiptId=crypto.randomUUID(),clock=checkoutCommitClock(db),status=input.currency===JSON.parse(account.detailsJson).currency?'verified':'unmatched';
 const statements=[...guard(db,'EXISTS(SELECT 1 FROM company_payment_account_versions WHERE id=? AND verified_at IS NOT NULL AND identity_hash=? AND conflicts_json=?)',[input.accountVersionId,account.identityHash,account.conflictsJson]),db.prepare(`INSERT INTO company_money_receipts(id,kind,account_version_id,source_identity_hash,transaction_identity,bank_at,confirmed_at,amount_minor,currency,payer_reference,payer_user_id,collector_user_id,evidence_reference,verification_reason,status,created_by) VALUES(?,'bank_credit',?,?,?,?,${clock},?,?,?,?,NULL,?,?,?,?)`).bind(receiptId,input.accountVersionId,hash,transaction,input.bankAt,amount,input.currency,payer,input.payerUserId,evidence,input.reason,status,context.actorId),db.prepare('INSERT INTO company_receipt_controls(receipt_id,revision) VALUES(?,0)').bind(receiptId)];
 for(const conflict of conflicts)statements.push(db.prepare(`INSERT INTO company_receipt_conflicts(receipt_id,user_id,recorded_by,recorded_at) VALUES(?,?,?,${clock})`).bind(receiptId,conflict,context.actorId));
 statements.push(...await preparePaymentException(db,{sourceKey:'receipt:'+receiptId,orderId:null,receiptId,kind:status==='verified'?'unallocated_credit':'currency_mismatch',reason:'Review the actual company receipt and explicitly allocate it or arrange its independently verified return.',ownerId:context.actorId,now:context.now}));
 return cmd.commit(statements,{id:receiptId,revision:0});
}

export interface AllocateReceiptInput{receiptId:string;orderId:string;amountPaisa:number;expectedWindowRevision:number;matchingBasis:string;exceptionApproval:null|{reason:string;evidenceReference:string;customerAuthorityConfirmed?:boolean};deferRelease?:true;}
/** A self-recorded receipt copies only the company disclosure for this actor. The recorder separately rejects a payer or explicit receipt interest. */
export function bankReceiptMayAllocateSql(db:D1Database){
 return `r.kind='bank_credit' AND (r.payer_user_id IS NULL OR HEX(r.payer_user_id)<>HEX(finance_staff.id))
   AND NOT EXISTS(SELECT 1 FROM company_receipt_conflicts conflict WHERE conflict.receipt_id=r.id AND conflict.user_id=finance_staff.id
     AND NOT (finance_staff.is_super_admin=1 AND HEX(r.created_by)=HEX(finance_staff.id)
       AND HEX(conflict.recorded_by)=HEX(finance_staff.id) AND EXISTS(
         SELECT 1 FROM company_payment_account_versions account WHERE account.id=r.account_version_id
           AND ${responseScopeContains(db,'account.conflicts_json','finance_staff.id')})))`;
}
export async function allocateBankReceipt(db:D1Database,context:CommandContext,input:AllocateReceiptInput){
 if(input.deferRelease!==undefined&&input.deferRelease!==true)throw new ManualPaymentNotAppliedError('Choose a supported release option.',400);
 const authority=await staffMutationGuard(db,context.actorId,'payment.receipt.verify',PaymentAuthorityError,input.exceptionApproval||input.deferRelease?'super_admin':undefined),cmd=await command(db,context,'receipt.allocated',id(input.receiptId),input,authority.statements);if(cmd.receipt.replayed)return cmd.receipt.result as {id:string;orderId:string;receiptId:string};
 const amount=money(input.amountPaisa),basis=text(input.matchingBasis,10,1000,'independent matching rationale');if(!/[A-Za-z\p{L}]/u.test(basis))throw new ManualPaymentError('Matching requires independent context, not the amount alone.',400);
 const row=await windowRow(db,id(input.orderId)),clock=checkoutCommitClock(db);if(row.revision!==input.expectedWindowRevision||row.paidAt!==null||row.closedAt!==null||context.now>=row.cutoffAt)throw new ManualPaymentError('The payment window changed or closed. Retain the actual receipt for exception review; do not reopen this order.');
 if(amount>row.duePaisa-row.receivedPaisa)throw new ManualPaymentError('Allocate only the remaining order balance; retain any excess as unallocated company money.');
 const receipt=await db.prepare("SELECT r.account_version_id AS accountVersionId,r.payer_user_id AS payerId,r.bank_at AS bankAt,c.revision FROM company_money_receipts r JOIN company_receipt_controls c ON c.receipt_id=r.id WHERE r.id=? AND r.kind='bank_credit' AND r.status='verified' AND r.currency='NPR'").bind(input.receiptId).first<{accountVersionId:string;payerId:string|null;bankAt:number;revision:number}>();if(!receipt||context.expectedRevision!==String(receipt.revision))throw new ManualPaymentError('Refresh the verified receipt and its remaining balance.');
 if(row.deadlineAt-row.issuedAt===MANUAL_BANK_TRANSFER_WINDOW_MS && receipt.bankAt>=row.deadlineAt)
  throw new ManualPaymentNotAppliedError('The bank records this transfer after the payment deadline. Review it with support before using the receipt.');
 const originalCurrent=await db.prepare("SELECT 1 FROM company_payment_account_current c JOIN company_payment_account_versions v ON v.id=c.version_id WHERE c.version_id=? AND v.status='verified'").bind(row.accountVersionId).first();
 if((!originalCurrent||receipt.accountVersionId!==row.accountVersionId)&&!input.exceptionApproval)throw new PaymentAuthorityError('An eligible Super Admin must decide this retired or different company-account exception.');
 const split=await db.prepare('SELECT 1 FROM manual_payment_allocations WHERE receipt_id=? AND order_id<>?').bind(input.receiptId,row.orderId).first();
 if((split||receipt.payerId!==null&&receipt.payerId!==row.customerId)&&input.exceptionApproval?.customerAuthorityConfirmed!==true)throw new PaymentAuthorityError('A split or third-party allocation requires an eligible Super Admin decision and independently verified customer/payer authority.');
 if(input.exceptionApproval){text(input.exceptionApproval.reason,10,1000,'exception decision');text(input.exceptionApproval.evidenceReference,8,500,'exception evidence');}
 const conflictPredicate=`EXISTS(SELECT 1 FROM company_money_receipts r CROSS JOIN (SELECT ? AS id, ? AS is_super_admin) finance_staff
   WHERE r.id=? AND ${bankReceiptMayAllocateSql(db)})
   AND NOT EXISTS(SELECT 1 FROM orders WHERE id=? AND customer_id=?)
   AND NOT EXISTS(SELECT 1 FROM order_items i JOIN seller_profiles s ON s.id=i.seller_id WHERE i.order_id=? AND s.user_id=?)`;
 const conflictValues=[context.actorId,Number(authority.role==='super_admin'),input.receiptId,row.orderId,context.actorId,row.orderId,context.actorId];
 if(!(await db.prepare('SELECT 1 WHERE '+conflictPredicate).bind(...conflictValues).first()))throw new PaymentAuthorityError('An eligible verifier without this order or receipt interest must allocate the money.');
 const allocationId=crypto.randomUUID(),useId=crypto.randomUUID(),eventId=crypto.randomUUID(),fullyPaid=amount===row.duePaisa-row.receivedPaisa;
 const statements=[db.prepare('UPDATE orders SET updated_at=updated_at WHERE id=?').bind(row.orderId),...changed(db),...guard(db,conflictPredicate,conflictValues),db.prepare('UPDATE company_receipt_controls SET revision=revision+1 WHERE receipt_id=? AND revision=?').bind(input.receiptId,receipt.revision),...changed(db),...guard(db,'EXISTS(SELECT 1 FROM manual_payment_windows WHERE order_id=? AND revision=? AND paid_at IS NULL AND closed_at IS NULL)',[row.orderId,row.revision])];
 if(!input.exceptionApproval)statements.push(...guard(db,'NOT EXISTS(SELECT 1 FROM manual_payment_allocations WHERE receipt_id=? AND order_id<>?)',[input.receiptId,row.orderId]));
 if(!input.exceptionApproval)statements.push(...guard(db,"EXISTS(SELECT 1 FROM company_payment_account_current c JOIN company_payment_account_versions v ON v.id=c.version_id WHERE c.version_id=? AND v.status='verified')",[row.accountVersionId]));
 statements.push(db.prepare(`INSERT INTO manual_receipt_uses(id,receipt_id,kind,target_id,amount_minor,state,created_by,created_at) VALUES(?,?,'order',?,?,'allocated',?,${clock})`).bind(useId,input.receiptId,row.orderId,amount,context.actorId),db.prepare(`INSERT INTO manual_payment_allocations(id,receipt_use_id,receipt_id,order_id,amount_paisa,allocated_at,actor_id,matching_basis,exception_json) VALUES(?,?,?,?,?,${clock},?,?,?)`).bind(allocationId,useId,input.receiptId,row.orderId,amount,context.actorId,basis,input.exceptionApproval?JSON.stringify(input.exceptionApproval):null),db.prepare(`UPDATE manual_payment_windows SET revision=revision+1,last_event_id=?${fullyPaid?`,paid_at=${clock}`:''} WHERE order_id=? AND revision=?`).bind(eventId,row.orderId,row.revision),...changed(db));
 if(fullyPaid)statements.push(db.prepare(`UPDATE orders SET payment_status='paid',updated_at=${clock} WHERE id=? AND payment_status='unpaid'`).bind(row.orderId),...changed(db),db.prepare(`UPDATE payments SET status='captured',updated_at=${clock} WHERE order_id=? AND provider='manual_bank' AND status='pending'`).bind(row.orderId),...changed(db));
 if(fullyPaid&&!input.deferRelease)statements.push(...preparePaidManualRelease(db,row.orderId),...await prepareInitialResponseNotices(db,row.orderId));
 if(fullyPaid)statements.push(...await preparePaymentException(db,{sourceKey:input.deferRelease?guidedReleaseKey(row.orderId):'release:'+row.orderId,orderId:row.orderId,receiptId:input.receiptId,kind:'fulfillment_release',reason:'Funds are verified. Review existing-order readiness without asking the customer to pay again.',ownerId:context.actorId,now:context.now,predicate:'EXISTS(SELECT 1 FROM manual_payment_windows WHERE order_id=? AND paid_at IS NOT NULL AND released_at IS NULL)',values:[row.orderId]}));
 statements.push(db.prepare(`UPDATE manual_payment_exceptions SET state='resolved',revision=revision+1,last_event_id=?,updated_at=${clock} WHERE source_key=? AND state<>'resolved' AND EXISTS(SELECT 1 FROM company_money_receipts r WHERE r.id=? AND r.amount_minor-COALESCE((SELECT SUM(reversed.amount_minor) FROM company_receipt_reversals reversed WHERE reversed.receipt_id=r.id),0)=(COALESCE((SELECT SUM(${actualManualReceiptUseSql('u')}) FROM manual_receipt_uses u WHERE u.receipt_id=r.id AND u.state IN('allocated','returned')),0)+COALESCE((SELECT SUM(${actualRecoveryAllocationSql('recovery_use')}) FROM seller_recovery_allocations recovery_use WHERE recovery_use.receipt_id=r.id),0)))`).bind(eventId,'receipt:'+input.receiptId,input.receiptId));
 // The previously committed cutoff is authoritative. This allocation cannot create its own buffer if the batch crosses that cutoff.
 statements.push(...guard(db,`${clock}<?`,[row.cutoffAt]),...await notice(db,context,row.orderId,eventId,fullyPaid?'paid_review_release':'partial_payment_received'));
 return cmd.commit(statements,{id:allocationId,orderId:row.orderId,receiptId:input.receiptId});
}

export {command as paymentCommand,guard as paymentGuard};

export async function getPaidManualReleaseReview(db:D1Database,actorId:string,orderId:string){
 await staffMutationGuard(db,actorId,'order.manage',PaymentAuthorityError);const row=await windowRow(db,id(orderId));const holds=(await db.prepare("SELECT DISTINCT kind FROM manual_payment_exceptions WHERE order_id=? AND state<>'resolved' AND kind IN('receipt_reversal','fulfillment_hold','cancelled_money')").bind(orderId).all<{kind:string}>()).results.map(r=>r.kind);await staffMutationGuard(db,actorId,'order.manage',PaymentAuthorityError);
 return {orderId:row.orderId,orderNumber:row.orderNumber,revision:row.revision,paid:row.paidAt!==null,released:row.releasedAt!==null,closed:row.closedAt!==null||row.orderStatus==='cancelled',holds};
}
