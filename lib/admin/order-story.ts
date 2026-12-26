import type { OrderTimelineEvent } from '../db/repositories/fulfillment';
import { formAnswerSourceSql } from '../forms/answer-proof';
import { STAFF_HISTORY_KINDS, type StaffHistoryKind } from '../forms/staff-history';
import { describeAction } from './action-words';

type StoryRow={id:string;kind:string;action:string;actorName:string|null;actorId:string|null;createdAt:number;note:string|null};
export type OrderStoryEvent = OrderTimelineEvent & {label?:string;by?:string};
const messageState:Record<string,string>={sent:'Email sent',failed:'Email failed',queued:'Email queued',cancelled:'Email cancelled',captured:'Test email captured'};
const human=(s:string)=>s.replaceAll('_',' ').replaceAll('.',' ');

function label(row:StoryRow) {
  switch(row.kind){
    case 'parcel':return describeAction('parcel.'+row.action);
    case 'payment':return 'Payment · '+human(row.action);
    case 'refund':return 'Refund · '+human(row.action);
    case 'return':return 'Return · '+human(row.action);
    case 'email':return (messageState[row.action]??'Email · '+human(row.action))+' · '+human(row.note??'');
    case 'message':return 'Customer message · '+human(row.action);
    default:return describeAction(row.action);
  }
}

// Read original event dates and actors. Never infer a missing actor from today's assignment.
export async function orderStory(db:D1Database,id:string,history:readonly OrderTimelineEvent[],superAdmin:boolean) {
  const parcelVisibility = superAdmin ? '' : "AND (p.method IS NULL OR p.method<>'own_rider') AND p.rider_user_id IS NULL";
  const sources=[
    `SELECT e.id,'parcel' AS kind,e.action,e.actor_id AS actorId,e.created_at AS createdAt,NULL AS note
      FROM parcel_operation_events e JOIN shipping_parcels p ON p.shipping_job_id=e.shipping_job_id
      WHERE e.order_id=? ${parcelVisibility}`,
    `SELECT a.id,'audit',a.action,a.actor_id,a.created_at,NULL FROM audit_logs a
      WHERE a.subject_type='order' AND a.subject_id=? AND a.action NOT LIKE 'parcel.%'
      AND a.action NOT IN ('form.core_answers','order.preparation.command','order.native-action')
      ${superAdmin?'':"AND a.action IN ('order.first_cod_confirmed','order.cod_no_answer','order.cancelled','order.parcel_cancelled','cancellation.review_requested','cancellation.review_rejected')"}`,
    `SELECT p.id,'payment',p.status,NULL,p.updated_at,NULL FROM payments p WHERE p.order_id=?`,
    `SELECT e.id,'return',e.action,e.actor_id,e.created_at,NULL FROM return_request_events e
      JOIN return_requests r ON r.id=e.return_request_id JOIN order_items i ON i.id=r.order_item_id WHERE i.order_id=?`,
    `SELECT r.id,'refund','requested',r.requested_by,r.requested_at,NULL FROM refunds r WHERE r.order_id=?`,
    `SELECT r.id,'refund','approved',r.approved_by,r.approved_at,NULL FROM refunds r WHERE r.order_id=? AND r.approved_at IS NOT NULL`,
    `SELECT r.id,'refund',r.status,r.processed_by,r.processed_at,NULL FROM refunds r WHERE r.order_id=? AND r.processed_at IS NOT NULL`,
    `SELECT e.id,'refund',e.action,e.actor_id,e.created_at,NULL FROM refund_obligation_events e
      JOIN refund_obligations r ON r.id=e.obligation_id WHERE r.order_id=?`,
    `SELECT e.id,'email',e.status,NULL,COALESCE(e.sent_at,e.created_at),e.order_status FROM order_email_jobs e WHERE e.order_id=?`,
    `SELECT m.id,'message',m.status,NULL,COALESCE(m.sent_at,m.created_at),NULL FROM notification_messages m
      WHERE m.related_type='order' AND m.related_id=? AND m.audience_role='customer' AND m.channel='in_app'`,
    // A bank match is saved against the shipping job, separately from the courier's report.
    // Read only the event, staff member and time. The bank evidence stays in Payments.
    `SELECT a.id,'audit',a.action,a.actor_id,a.created_at,NULL FROM shipping_jobs j
      JOIN shipping_parcels p ON p.shipping_job_id=j.id
      JOIN audit_logs a ON a.subject_type='shipping_job' AND a.subject_id=j.id
      WHERE j.order_id=? AND a.action='cod.company_receipt.reconciled' ${parcelVisibility}`,
  ];
  // Local D1 accepts at most five terms per compound SELECT. Keep both reads bounded.
  const reads:D1PreparedStatement[]=[];
  for(let index=0;index<sources.length;index+=5) {
    const chunk=sources.slice(index,index+5);
    reads.push(db.prepare(`WITH story_rows(id,kind,action,actorId,createdAt,note) AS (${chunk.join(' UNION ALL ')})
      SELECT events.*,u.display_name AS actorName FROM story_rows events
      LEFT JOIN users u ON u.id=events.actorId ORDER BY events.createdAt DESC,events.id`).bind(...chunk.map(()=>id)));
  }
  const data=await Promise.all(reads.map(read=>read.all<StoryRow>()));
  const story:OrderStoryEvent[]=[...history];
  for(const row of data.flatMap(result=>result.results)){
    if(row.kind==='audit' && history.some(e=>e.createdAt===row.createdAt &&
       (row.action==='order.placed'||row.action==='order.seller.'+e.toStatus||row.action==='order.company.'+e.toStatus||
        (e.toStatus==='packing'&&row.action.endsWith('.start_packing')))))continue;
    story.push({id:[row.kind,row.id,row.action,row.createdAt].join(':'),toStatus:row.action,fromStatus:null,note:'',
      createdAt:row.createdAt,actorName:row.actorName,label:label(row),
      by:row.actorName || (!row.actorId && ['email','message'].includes(row.kind)?'Done automatically':'Not recorded')});
  }
  return story.sort((a,b)=>b.createdAt-a.createdAt);
}

export async function orderAnswerLinks(db:D1Database,id:string) {
  const sources=await db.prepare(`SELECT DISTINCT a.form_id AS formId,a.subject_type AS subjectType,a.subject_id AS subjectId
    FROM ${formAnswerSourceSql(db)} a
    WHERE a.form_id IN ('staff.order-fulfillment','staff.cancellation-review') AND (
      (a.subject_type='order' AND a.subject_id=?) OR
      (a.subject_type='order_cancellation_event' AND a.subject_id IN (SELECT id FROM order_cancellation_events WHERE order_id=?)) OR
      (a.subject_type='order_cancellation_review' AND a.subject_id IN (SELECT id FROM order_cancellation_reviews WHERE order_id=?)))`)
    .bind(id,id,id).all<{formId:string;subjectType:string;subjectId:string}>();
  const entries:{kind:StaffHistoryKind['kind'];subjectId:string;label:string}[]=[];
  for(const item of sources.results){
    const rule=STAFF_HISTORY_KINDS.find(rule=>rule.formId===item.formId&&rule.subjectType===item.subjectType);
    if(rule) entries.push({kind:rule.kind,subjectId:item.subjectId,label:rule.label+' answers'});
  }
  return entries;
}
