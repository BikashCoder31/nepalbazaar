import {actualManualReceiptUseSql} from './receipt-use-accounting';
import {actualRecoveryAllocationSql} from './recovery-receipt-accounting';
import {buildEarningsAccrualStatements} from '../db/repositories/payouts';
import {staffMutationGuard} from '../db/repositories/staff-mutation-guard';
import {ManualPaymentError,paymentCommand,paymentGuard} from './manual-receipts';
import {checkoutCommitClock} from '../checkout/commit-policy-guards';
import {remittanceAllocationStatements} from '../operations/parcels';
import {preparePaymentException} from './payment-exceptions';
import type {CommandContext} from '../workflows/contracts';
class CodAuthorityError extends ManualPaymentError{constructor(message:string){super(message,403);}}
export interface CodReconciliationInput{jobId:string;receiptId:string|null;expectedReceiptRevision:number|null;amountPaisa:number;cashRecordId:string|null;deductions:Array<{courierCostId:string;amountPaisa:number;termsEvidence:string}>;evidenceReference:string;reason:string;}
function text(value:unknown,min:number,max:number){if(typeof value!=='string'||value.trim().length<min||value.length>max||/[\p{Cc}<>]/u.test(value))throw new ManualPaymentError('Record exact parcel, receipt, evidence and original cost terms.',400);return value.trim();}
/** Links real company money to collection. Approved company carrier costs never become bank cash or a new seller fee. */
export async function reconcileCodReceipt(db:D1Database,context:CommandContext,input:CodReconciliationInput){
 const authority=await staffMutationGuard(db,context.actorId,'job.cash',CodAuthorityError),cmd=await paymentCommand(db,context,'cod.reconciled',text(input.jobId,1,160),input,authority.statements);if(cmd.receipt.replayed)return cmd.receipt.result as {id:string;jobId:string};
 const evidence=text(input.evidenceReference,8,120),reason=text(input.reason,10,1000);if(!Number.isSafeInteger(input.amountPaisa)||input.amountPaisa<0||!Array.isArray(input.deductions)||input.deductions.length>20||new Set(input.deductions.map(d=>d.courierCostId)).size!==input.deductions.length)throw new ManualPaymentError('Use exact cash and distinct evidenced cost allocations.',400);
 let deductions=0;for(const d of input.deductions){text(d.courierCostId,1,160);text(d.termsEvidence,8,500);if(!Number.isSafeInteger(d.amountPaisa)||d.amountPaisa<=0)throw new ManualPaymentError('Each deduction must be a positive exact amount.',400);deductions+=d.amountPaisa;}if(!Number.isSafeInteger(deductions+input.amountPaisa)||deductions+input.amountPaisa<=0)throw new ManualPaymentError('Record actual cash or an independently authorized documented deduction.',400);
 const parcel=await db.prepare("SELECT j.order_id AS orderId,j.seller_id AS sellerId,p.version,p.method,p.rider_user_id AS riderId,o.customer_id AS customerId,s.user_id AS sellerOwner,o.payment_mode AS paymentMode,p.collected_paisa AS collected,p.remitted_paisa AS reported FROM shipping_parcels p JOIN shipping_jobs j ON j.id=p.shipping_job_id JOIN orders o ON o.id=j.order_id JOIN seller_profiles s ON s.id=j.seller_id WHERE p.shipping_job_id=?").bind(input.jobId).first<{orderId:string;sellerId:string;version:number;method:string|null;riderId:string|null;customerId:string|null;sellerOwner:string;paymentMode:string;collected:number;reported:number}>();
 if (!parcel || parcel.paymentMode !== 'cod' || context.expectedRevision !== String(parcel.version))
  throw new ManualPaymentError('Refresh the original COD parcel and its collection history.');
 if (authority.role!=='super_admin' && (parcel.customerId === context.actorId || parcel.sellerOwner === context.actorId))
  throw new CodAuthorityError('Ask a Super Admin to check cash for your own order or shop.');
 if (deductions && parcel.method !== 'courier')
  throw new ManualPaymentError('These deductions require an actual carrier cost and its authorized company allocation.');
 const record=input.cashRecordId?await db.prepare("SELECT id,status,amount_paisa AS amount,rider_user_id AS riderId FROM parcel_cash_records WHERE id=? AND shipping_job_id=? AND kind='remittance' AND status IN('pending','posted')").bind(input.cashRecordId,input.jobId).first<{id:string;status:string;amount:number;riderId:string|null}>():null;
 if (input.cashRecordId && (!record || record.status === 'pending' && record.amount !== input.amountPaisa))
  throw new ManualPaymentError('Match the exact pending claim, or retain the discrepancy for review.');
 if (input.amountPaisa === 0 && (input.receiptId !== null || input.cashRecordId !== null))
  throw new ManualPaymentError('A deduction-only disposition must not create a zero-value cash receipt.', 400);
 const riderId = record ? record.riderId : parcel.riderId;
 const actorIsRider = riderId === context.actorId;
 if(actorIsRider&&authority.role!=='super_admin')throw new CodAuthorityError('Ask a Super Admin to check your own cash.');
 const clock = checkoutCommitClock(db);
 const id = crypto.randomUUID();
 const statements = [
  db.prepare('UPDATE orders SET updated_at=updated_at WHERE id=?').bind(parcel.orderId),
  ...paymentGuard(db, `EXISTS(SELECT 1 FROM shipping_parcels p JOIN shipping_jobs j ON j.id=p.shipping_job_id
    JOIN orders o ON o.id=j.order_id JOIN seller_profiles s ON s.id=j.seller_id
    WHERE p.shipping_job_id=? AND p.version=? AND COALESCE(HEX(p.rider_user_id),'')=COALESCE(HEX(?),'')
      AND j.order_id=? AND j.seller_id=? AND HEX(s.user_id)=HEX(?)
      AND COALESCE(HEX(o.customer_id),'')=COALESCE(HEX(?),'')
      AND (?=1 OR ((o.customer_id IS NULL OR o.customer_id<>?) AND s.user_id<>?)) AND o.payment_mode='cod')`,
   [input.jobId, parcel.version, parcel.riderId, parcel.orderId, parcel.sellerId, parcel.sellerOwner, parcel.customerId, Number(authority.role==='super_admin'), context.actorId, context.actorId]),
  db.prepare('UPDATE shipping_parcels SET version=version+1,operation_request_id=? WHERE shipping_job_id=? AND version=?')
   .bind(context.requestId, input.jobId, parcel.version),
  ...paymentGuard(db, 'changes()=1'),
 ];
 if (record) statements.push(...paymentGuard(db, `EXISTS(SELECT 1 FROM parcel_cash_records c
   WHERE c.id=? AND c.shipping_job_id=? AND c.kind='remittance' AND c.status=? AND c.amount_paisa=?
     AND COALESCE(HEX(c.rider_user_id),'')=COALESCE(HEX(?),''))`,
  [record.id, input.jobId, record.status, record.amount, record.riderId]));
 let cashId:string|null=null;
 if(input.amountPaisa>0){
  if(!input.receiptId||!Number.isSafeInteger(input.expectedReceiptRevision))throw new ManualPaymentError('Choose the actual company receipt and its current balance.',400);
  // Keep the collector's recorded interest and match it to the original rider's cash handover.
  const receiptSql = `SELECT r.id FROM company_money_receipts r JOIN company_receipt_controls c ON c.receipt_id=r.id
    WHERE r.id=? AND r.status='verified' AND r.currency='NPR' AND c.revision=?
    AND ((?=1 AND r.kind='cash_handover' AND HEX(r.collector_user_id)=HEX(?))
      OR NOT EXISTS(SELECT 1 FROM company_receipt_conflicts x WHERE x.receipt_id=r.id AND x.user_id=?))`;
  const receiptValues = [input.receiptId, input.expectedReceiptRevision, Number(actorIsRider), context.actorId, context.actorId];
  if (!await db.prepare(receiptSql).bind(...receiptValues).first())
   throw new CodAuthorityError('Select a current verified NPR receipt eligible for this parcel.');
  const useId = crypto.randomUUID();
  cashId = record?.id ?? crypto.randomUUID();
  statements.push(
   ...paymentGuard(db, `EXISTS(${receiptSql})`, receiptValues),
   db.prepare('UPDATE company_receipt_controls SET revision=revision+1 WHERE receipt_id=? AND revision=?')
    .bind(input.receiptId, input.expectedReceiptRevision),
   ...paymentGuard(db, 'changes()=1'),
   db.prepare(`INSERT INTO manual_receipt_uses(id,receipt_id,kind,target_id,amount_minor,state,created_by,created_at)
     VALUES(?,?,'cod',?,?,'allocated',?,${clock})`).bind(useId, input.receiptId, input.jobId, input.amountPaisa, context.actorId),
   db.prepare(`INSERT INTO cod_company_receipt_allocations(id,receipt_use_id,receipt_id,shipping_job_id,cash_record_id,amount_paisa,approved_by,evidence_reference,created_at)
     VALUES(?,?,?,?,?,?,?,?,${clock})`).bind(id, useId, input.receiptId, input.jobId, cashId, input.amountPaisa, context.actorId, evidence),
  );
  if(record?.status==='pending')statements.push(db.prepare(`UPDATE parcel_cash_records SET status='posted',approved_by=?,approved_at=${clock} WHERE id=? AND status='pending'`).bind(context.actorId,cashId),...paymentGuard(db,'changes()=1'));
  else if(!record)statements.push(db.prepare(`INSERT INTO parcel_cash_records(id,shipping_job_id,kind,amount_paisa,evidence_reference,status,created_by,created_at,rider_user_id,approved_by,approved_at) VALUES(?,?,'remittance',?,?,'posted',?,${clock},?,?,${clock})`).bind(cashId,input.jobId,input.amountPaisa,'company-receipt-allocation:'+id,context.actorId,parcel.riderId,context.actorId));
  if(record?.status!=='posted')statements.push(db.prepare('UPDATE shipping_parcels SET remitted_paisa=remitted_paisa+? WHERE shipping_job_id=?').bind(input.amountPaisa,input.jobId));
  const obligationRiderId = riderId ?? parcel.riderId;
  if (obligationRiderId && record?.status !== 'posted') statements.push(...await remittanceAllocationStatements(db, {
   recordId: cashId, jobId: input.jobId, riderId: obligationRiderId, amount: input.amountPaisa, actorId: context.actorId, now: context.now,
  }));
 }
 for(const d of input.deductions)statements.push(db.prepare(`INSERT INTO cod_approved_deductions(id,shipping_job_id,courier_cost_id,amount_paisa,approved_by,terms_evidence,party_allocation_json,created_at) VALUES(?,?,?,?,?,?,?,${clock})`).bind(crypto.randomUUID(),input.jobId,d.courierCostId,d.amountPaisa,context.actorId,d.termsEvidence,JSON.stringify({party:'company',courierCostId:d.courierCostId,termsEvidence:d.termsEvidence})));
 statements.push(...await preparePaymentException(db,{sourceKey:'cod:'+input.jobId,orderId:parcel.orderId,receiptId:input.receiptId,kind:'cod_remittance',reason:'Actual company cash and approved costs are recorded; the remaining collected amount still needs reconciliation.',ownerId:context.actorId,now:context.now,predicate:'EXISTS(SELECT 1 FROM cod_reconciliation_balances WHERE shipping_job_id=? AND remaining_paisa>0)',values:[input.jobId]}),db.prepare(`UPDATE manual_payment_exceptions SET state='resolved',revision=revision+1,last_event_id=?,updated_at=${clock} WHERE source_key=? AND state<>'resolved' AND EXISTS(SELECT 1 FROM cod_reconciliation_balances WHERE shipping_job_id=? AND remaining_paisa=0 AND correction_held=0)`).bind(id,'cod:'+input.jobId,input.jobId));
 if(input.receiptId)statements.push(db.prepare(`UPDATE manual_payment_exceptions SET state='resolved',revision=revision+1,last_event_id=?,updated_at=${clock} WHERE source_key=? AND state<>'resolved' AND EXISTS(SELECT 1 FROM company_money_receipts r WHERE r.id=? AND r.amount_minor-COALESCE((SELECT SUM(reversed.amount_minor) FROM company_receipt_reversals reversed WHERE reversed.receipt_id=r.id),0)=(COALESCE((SELECT SUM(${actualManualReceiptUseSql('u')}) FROM manual_receipt_uses u WHERE u.receipt_id=r.id AND u.state IN('allocated','returned')),0)+COALESCE((SELECT SUM(${actualRecoveryAllocationSql('recovery_use')}) FROM seller_recovery_allocations recovery_use WHERE recovery_use.receipt_id=r.id),0)))`).bind(id,'receipt:'+input.receiptId,input.receiptId));
 statements.push(db.prepare(`INSERT INTO audit_logs(id,actor_id,action,subject_type,subject_id,reason,next_json,created_at) VALUES(?,?,'cod.company_receipt.reconciled','shipping_job',?,?,?,${clock})`).bind(crypto.randomUUID(),context.actorId,input.jobId,reason,JSON.stringify({ownOrder:parcel.customerId===context.actorId,ownShop:parcel.sellerOwner===context.actorId,receiptId:input.receiptId,cashRecordId:cashId,cashPaisa:input.amountPaisa,approvedCompanyCostsPaisa:deductions,riderUserId:riderId,actorIsRider})));
 statements.push(...buildEarningsAccrualStatements(db,{orderId:parcel.orderId,now:context.now}));
 return cmd.commit(statements,{id,jobId:input.jobId});
}
