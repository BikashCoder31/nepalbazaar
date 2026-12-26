// Keep secrets, sign-in links, credentials and contact details out of history.
export function accountCreated(db:D1Database, userId:string, now:number){
  return db.prepare(`INSERT INTO audit_logs(id,actor_id,action,subject_type,subject_id,created_at)
    VALUES (?,?,'account.registered','user',?,?)`).bind(crypto.randomUUID(),userId,userId,now);
}
