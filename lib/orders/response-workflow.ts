import {companyOwnedItemSql} from '../payments/company-owned';
import {checkoutCommitClock} from '../checkout/commit-policy-guards';
import {companyDetails} from '../content/company-details';
import {evaluateResponseClock,type PreparationHold} from './response-clock';

const companyMode=`CASE WHEN ${companyOwnedItemSql('i')} OR (m.id IS NOT NULL AND m.legal_seller_reference=? AND m.invoice_issuer_reference=?) THEN 'company' ELSE 'seller' END`;
const companyValues=[companyDetails.entityReference,companyDetails.entityReference];
const standardRelease="o.status IN('confirmed','packing','ready_for_pickup','dispatched') AND NOT EXISTS(SELECT 1 FROM first_cod_reviews c WHERE c.order_id=o.id AND c.status<>'confirmed') AND (o.payment_mode='cod' OR EXISTS(SELECT 1 FROM manual_payment_windows w WHERE w.order_id=o.id AND w.paid_at IS NOT NULL AND w.released_at IS NOT NULL AND w.closed_at IS NULL))";
/** Compose at the actual checkout/COD/payment release boundary; a later scan never invents a historical release. */
export function prepareOrderResponseRelease(db:D1Database,orderId:string,source?:'fonepay'){
 const released = source === 'fonepay' ? `o.status='confirmed' AND o.payment_mode='prepaid' AND o.payment_status='paid'
    AND EXISTS(SELECT 1 FROM fonepay_checkout_intents f JOIN payments pay ON pay.id=f.payment_id AND pay.order_id=f.order_id
      WHERE f.order_id=o.id AND f.captured_at IS NOT NULL AND f.trace_id IS NOT NULL AND pay.provider='fonepay' AND pay.status='captured')`
    : standardRelease;
 const clock=checkoutCommitClock(db),key=(db as D1Database&{dialect?:string}).dialect==='mariadb'?"CONCAT('response:',i.order_id,':',i.seller_id,':',mode.operator_mode)":"'response:'||i.order_id||':'||i.seller_id||':'||mode.operator_mode";
 const modes="(SELECT 'seller' AS operator_mode UNION ALL SELECT 'company') mode";
 return [db.prepare(`INSERT OR IGNORE INTO order_response_portions(id,order_id,seller_id,operator_mode,created_at) SELECT DISTINCT ${key},i.order_id,i.seller_id,mode.operator_mode,${clock} FROM order_items i JOIN orders o ON o.id=i.order_id LEFT JOIN managed_commercial_snapshots m ON m.order_item_id=i.id CROSS JOIN ${modes} WHERE o.id=? AND i.fulfillment_status='confirmed' AND mode.operator_mode=${companyMode} AND ${released}`).bind(orderId,...companyValues),
 db.prepare(`INSERT OR IGNORE INTO order_response_items(order_item_id,portion_id,released_at) SELECT i.id,p.id,${clock} FROM order_items i JOIN orders o ON o.id=i.order_id LEFT JOIN managed_commercial_snapshots m ON m.order_item_id=i.id JOIN order_response_portions p ON p.order_id=i.order_id AND p.seller_id=i.seller_id AND p.operator_mode=${companyMode} WHERE o.id=? AND i.fulfillment_status='confirmed' AND ${released} AND NOT EXISTS(SELECT 1 FROM order_fulfillment_holds h WHERE h.order_item_id=i.id AND h.ended_at IS NULL AND h.prevents_preparation=1) AND NOT EXISTS(SELECT 1 FROM seller_restrictions r WHERE r.seller_id=i.seller_id AND r.obligation_mode<>'allow_existing' AND (r.mode='disabled' OR r.mode='suspended' AND r.suspended_until>${clock}))`).bind(...companyValues,orderId)];
}
export async function readOrderResponsePortion(db:D1Database,portionId:string){
 const portion=await db.prepare('SELECT p.id,p.order_id AS orderId,p.seller_id AS sellerId,p.operator_mode AS operatorMode,o.order_number AS orderNumber,s.user_id AS sellerOwner FROM order_response_portions p JOIN orders o ON o.id=p.order_id JOIN seller_profiles s ON s.id=p.seller_id WHERE p.id=?').bind(portionId).first<{id:string;orderId:string;sellerId:string;operatorMode:'seller'|'company';orderNumber:string;sellerOwner:string}>();if(!portion)return null;
 const now=Number((await db.prepare(`SELECT ${checkoutCommitClock(db)} AS now`).first<{now:number}>())!.now),items=(await db.prepare("SELECT r.order_item_id AS id,r.revision,r.released_at AS releasedAt,r.progress_at AS progressAt,c.created_at AS exceptionAt,i.fulfillment_status AS status,i.product_name_snapshot AS name,i.quantity FROM order_response_items r JOIN order_items i ON i.id=r.order_item_id LEFT JOIN order_response_cases c ON c.id=r.exception_case_id WHERE r.portion_id=? ORDER BY r.order_item_id").bind(portionId).all<{id:string;revision:number;releasedAt:number;progressAt:number|null;exceptionAt:number|null;status:string;name:string;quantity:number}>()).results;
 const holds=(await db.prepare('SELECT h.order_item_id AS itemId,h.reason,h.started_at AS startedAt,h.ended_at AS endedAt,h.prevents_preparation AS preventsPreparation FROM order_fulfillment_holds h JOIN order_response_items r ON r.order_item_id=h.order_item_id WHERE r.portion_id=?').bind(portionId).all<PreparationHold&{itemId:string}>()).results;
 return {...portion,now,items:items.map(item=>({...item,clock:evaluateResponseClock({...item,now,progressAt:item.status==='confirmed'?item.progressAt:item.progressAt??now,holds:holds.filter(h=>h.itemId===item.id)})}))};
}
