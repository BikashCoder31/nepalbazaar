import {sendStaffAccessNotice,type AccountSecurityEmailBindings} from './account-security';
export async function notifyStaffAccess(db:D1Database,bindings:unknown,email:string,event:string,invitation=false) {
 try{
  const rows=await db.prepare("SELECT u.email FROM users u JOIN user_roles r ON r.user_id=u.id WHERE u.status='active' AND r.role='super_admin'").all<{email:string}>();
  const recipients=new Set(rows.results.map(row=>row.email.toLowerCase()));
  if(!invitation)recipients.add(email.toLowerCase());
  const results=await Promise.allSettled([...recipients].map(to=>sendStaffAccessNotice(bindings as AccountSecurityEmailBindings,to,email+' was '+event+'.')));
  return results.every(result=>result.status==='fulfilled');
 }catch{return false;}
}
