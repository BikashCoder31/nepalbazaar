export type CareView='open'|'waiting'|'closed'|'overdue'|'staff'|'returns'|'complaints';
export interface CareRow {
  id:string; family:'complaint'|'return_request'; reference:string; title:string;
  reply:number;subject:string; seller:string; status:string; startedAt:number; updatedAt:number; waiting:number; late:number;
  party: string | null; dueAt: number | null; finished: number;
}
const cases=`WITH cases AS (
 SELECT r.id,'return_request' AS family,r.reference_number AS reference,r.reason AS title,
   i.product_name_snapshot AS subject,i.seller_name_snapshot AS seller,r.status,r.requested_at AS startedAt,r.updated_at AS updatedAt,
   h.waiting_for AS party,CASE WHEN h.first_action_at IS NULL THEN h.first_due_at ELSE h.next_update_at END AS dueAt
 FROM return_requests r JOIN order_items i ON i.id=r.order_item_id LEFT JOIN return_handling h ON h.case_id=r.id
 UNION ALL
 SELECT c.id,'complaint',c.reference_number,c.subject,o.order_number,'Complaint',c.status,c.created_at,c.updated_at,
   c.waiting_for,CASE WHEN c.first_action_at IS NULL THEN c.first_due_at ELSE c.next_update_at END
 FROM complaints c JOIN orders o ON o.id=c.order_id
), states AS (
 SELECT cases.*, CASE WHEN status IN ('resolved','closed','rejected') THEN 1 ELSE 0 END AS finished,
 CASE WHEN party='customer' OR status IN ('waiting_customer','needs_customer_changes') THEN 1 ELSE 0 END AS waiting
 FROM cases
), queue AS (
 SELECT states.*,CASE WHEN finished=0 AND waiting=0 AND party IN ('none','platform') AND dueAt<=? THEN 1 ELSE 0 END AS late
 FROM states
)`;
const where = {
  open: 'finished=0',
  closed: 'finished=1',
  waiting: 'finished=0 AND waiting=1',
  overdue: 'late=1',
  staff: "finished=0 AND waiting=0 AND COALESCE(party, 'none') IN ('none','platform')",
  returns: "finished=0 AND family='return_request'",
  complaints: "finished=0 AND family='complaint'",
} satisfies Record<CareView, string>;
export async function readCareQueue(db:D1Database,view:CareView,oldest=false,requested=1,now=Date.now()){
  const counts=await db.prepare(cases+'SELECT '+Object.entries(where).map(([key,condition])=>
    'COUNT(CASE WHEN '+condition+' THEN 1 END) AS '+key+'Count').join(',')+' FROM queue')
    .bind(now).first<Record<string,number>>();
  if(!counts)throw new Error('Care counts unavailable');
  const pages=Math.max(1,Math.ceil(counts[view+'Count']/20));
  const page=Number.isSafeInteger(requested)?Math.min(pages,Math.max(1,requested)):1;
  const rows=await db.prepare(cases+`SELECT queue.*,EXISTS(SELECT 1 FROM audit_logs a
    WHERE a.subject_type=queue.family AND a.subject_id=queue.id AND a.created_at=queue.updatedAt
    AND a.action IN ('complaint.customer.replied','return.customer.clarified')) AS reply FROM queue WHERE `+where[view]+
    ' ORDER BY '+(oldest?'startedAt ASC':'updatedAt DESC')+',family,id LIMIT 20 OFFSET ?')
    .bind(now,(page-1)*20).all<CareRow>();
  return {rows:rows.results,counts,page,pages,oldest,observedAt:now};
}
