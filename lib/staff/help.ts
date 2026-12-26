import {staffMutationGuard} from '../db/repositories/staff-mutation-guard';
import {commandReceipt} from '../workflows/contracts';

export class HelpConflict extends Error {}

// Do not store the query string, customer details or a link to an outside site.
const destinations: Record<string,string> = {
  orders:'order', 'cases/returns':'return', 'cases/complaints':'complaint', cases:'case',
  products:'product', sellers:'shop', 'seller-documents':'seller document',
  'seller-protected-changes':'seller change', 'payments/orders':'order payment',
  payments:'payment', 'payments/refunds':'refund', 'payments/payouts':'seller transfer',
  payouts:'seller payment', catalog:'category', homepage:'homepage', offers:'offer',
  'gift-cards':'gift card', 'promo-codes':'promo code', customers:'customer',
  activity:'history', reviews:'review', feedback:'feedback', team:'staff access',
};
export function helpDestination(path:string){
  if(path.length>191 || !/^\/admin\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+){0,2}$/.test(path)) return null;
  const name=path.slice(7);
  const base=Object.hasOwn(destinations,name)?name:name.slice(0,name.lastIndexOf('/'));
  if(!name.includes('/') && name!==base || !Object.hasOwn(destinations,base))return null;
  return {href:path,label:destinations[base]};
}

const pending = `h.subject_type='staff_help' AND h.action='staff.help.requested'
  AND NOT EXISTS (SELECT 1 FROM audit_logs done WHERE done.subject_type='staff_help'
    AND done.action='staff.help.finished' AND done.subject_id=h.id)`;

export async function listStaffHelp(db:D1Database,actorId:string){
  const reader=await staffMutationGuard(db,actorId,'account.self.manage',HelpConflict,'super_admin');
  const {results}=await db.prepare(`SELECT h.id,h.subject_id AS path,h.created_at AS startedAt,u.display_name AS name
    FROM audit_logs h LEFT JOIN users u ON u.id=h.actor_id WHERE ${pending} ORDER BY h.created_at,h.id LIMIT 101`)
    .all<{id:string;path:string;startedAt:number;name:string|null}>();
  await db.batch(reader.statements);
  return results.flatMap(row=>{
    const job=helpDestination(row.path);
    return job?[{...row,...job}]:[];
  });
}

export async function staffHelp(db:D1Database,actorId:string,now:number,requestId:string,input:{path:string}|{finish:string}){
  if(!/^[a-zA-Z0-9-]{8,100}$/.test(requestId))throw new HelpConflict('Open the job again.');
  const ask='path' in input;
  const auth=await staffMutationGuard(db,actorId,'account.self.manage',HelpConflict,ask?'admin':'super_admin');
  const subjectId=ask?input.path:input.finish;
  if(ask?!helpDestination(subjectId):!/^[a-f0-9-]{36}$/.test(subjectId))throw new HelpConflict('Open the job again.');
  const action=ask?'staff.help.requested':'staff.help.finished';
  const command=await commandReceipt(db,{actorId,now,requestId,expectedRevision:null},
    {action,subjectType:'staff_help',subjectId},input);
  if(command.replayed)return;
  if(ask){
    const duplicate=await db.prepare(`SELECT 1 FROM audit_logs h WHERE ${pending} AND h.subject_id=?`).bind(subjectId).first();
    if(duplicate)return;
    const recent=await db.prepare(`SELECT COUNT(*) AS total FROM audit_logs
      WHERE actor_id=? AND action='staff.help.requested' AND created_at>=?`).bind(actorId,now-60000).first<{total:number}>();
    if(Number(recent?.total)>=10)throw new HelpConflict('Please wait one minute before asking again.');
  }else{
    const open=await db.prepare(`SELECT 1 FROM audit_logs h WHERE h.id=? AND ${pending}`).bind(subjectId).first();
    if(!open)throw new HelpConflict('This request has already closed. Refresh Today.');
  }
  const guard=crypto.randomUUID();
  const predicate=ask?'NOT EXISTS (SELECT 1 FROM audit_logs h WHERE h.subject_id=? AND '+pending+')'
    :'EXISTS (SELECT 1 FROM audit_logs h WHERE h.id=? AND '+pending+')';
  await db.batch([...auth.statements,
    db.prepare('INSERT INTO staff_permission_guards(id,valid) SELECT ?, CASE WHEN '+predicate+' THEN 1 ELSE 0 END').bind(guard,subjectId),
    db.prepare('DELETE FROM staff_permission_guards WHERE id=?').bind(guard),
    command.insert({subjectId}),
  ]);
}
