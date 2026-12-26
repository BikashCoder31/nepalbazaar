import { withAdminReturnTo } from '@/lib/admin/return-context';
import { can } from '@/lib/marketplace/permissions';
import { readTransferJobs } from '@/lib/payments/bank-transfer-queue';
import type { AdminStaffAccess } from './admin-sections';
import type { TodayTask } from './overview-today-model';
import type { ReviewQueueTask } from '@/lib/admin/review-queue-view';

export async function addOperationsJobs(db:D1Database, actor:AdminStaffAccess & {id:string}, returnTo:string,
  rows:TodayTask[], open:ReviewQueueTask[], partial:string[]) {
  const idle = {ownerId:null, ownerName:null, assignment:null, state:'action' as const, dueAt:null};
  const href=(url:string)=>withAdminReturnTo(url,returnTo);
  const jobs = new Map(open.map(task=>[task.sourceType+':'+task.sourceId, task.id]));
  if(actor.role==='super_admin'){
    const offers=await db.prepare("SELECT id,name_en AS name,created_at AS started FROM promotions WHERE status='pending_approval'")
      .all<{id:string;name:string;started:number}>().catch(()=>null);
    if(!offers)partial.push('Offer checks unavailable');
    for(const offer of offers?.results??[])rows.push({...idle,id:'offer:'+offer.id,section:'Growth',type:'Offer',
      startedAt:offer.started,title:'Check '+offer.name,context:'This offer needs approval before it can run.',
      href:href('/admin/governance'),action:'Check offer'});
  }
  if(!can(actor,'payment.receipt.verify'))return undefined;
  const transfers=await readTransferJobs(db,actor.id).catch(()=>null);
  if(!transfers){partial.push('Bank transfers unavailable');return null;}
  for(const transfer of transfers){
    const {id,orderNumber,lane,exceptionId,claimId}=transfer;
    const existing=jobs.get('payment_exception:'+exceptionId)??jobs.get('payment_claim:'+claimId);
    const row=existing&&rows.find(job=>job.id===existing);
    const action=lane==='check'?'Check transfer':lane==='release'?'Release order':'Check payment';
    const target=href('/admin/payments?view=incoming&lane='+lane+(id?'&order='+encodeURIComponent(id):''));
    const title=orderNumber?action+' for '+orderNumber:'Match a bank payment to an order';
    if(row){Object.assign(row,{title,action,href:target});continue;}
    rows.push({...idle,id:'bank:'+(id??exceptionId),section:'Money',type:'Bank transfer',startedAt:transfer.startedAt,
      title,context:lane==='release'?'Payment checked. See if packing can start.':lane==='check'?'The buyer reported a bank payment.':'Check the bank record before taking the next step.',
      href:target,dueAt:transfer.deadlineAt,action});
  }
  return transfers.length;
}
