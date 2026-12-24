import {staffReadGuard} from '../db/repositories/staff-mutation-guard';

type ShopJob='job.shops'|'job.seller_details';
type Source='shop'|'document'|'change'|'profile'|'correction';

/** The caller chooses the source. Admins cannot see or decide a private record for their own shop. */
export async function sellerJobGuard(db:D1Database,actorId:string,sourceId:string,jobs:readonly ShopJob[],
 ErrorType:new (message:string)=>Error,source:Source='shop'){
 const authority=await staffReadGuard(db,actorId,jobs,ErrorType);
 if(authority.role==='super_admin')return authority;
 const condition=source==='shop'?'HEX(s.id)=HEX(?)':source==='document'?
  's.id=(SELECT seller_id FROM seller_documents WHERE HEX(id)=HEX(?))':
  source==='change'?'s.id=(SELECT seller_id FROM seller_document_change_requests WHERE HEX(id)=HEX(?))':
  `EXISTS(SELECT 1 FROM ${source==='profile'?'seller_public_profile_revisions':'seller_public_profile_corrections'} entry
     WHERE HEX(entry.id)=HEX(?) AND entry.seller_id=s.id AND entry.owner_id=s.user_id)`;
 const scope=`EXISTS(SELECT 1 FROM seller_profiles s WHERE ${condition} AND s.user_id<>?)`;
 if(!await db.prepare('SELECT 1 WHERE '+scope).bind(sourceId,actorId).first())throw new ErrorType('Ask a Super Admin to check your own shop.');
 const id=crypto.randomUUID();
 authority.statements.push(db.prepare('INSERT INTO staff_permission_guards(id,valid) SELECT ?,CASE WHEN '+scope+' THEN 1 ELSE 0 END').bind(id,sourceId,actorId),
   db.prepare('DELETE FROM staff_permission_guards WHERE id=?').bind(id));
 return authority;
}
