import {verifyPassword} from '../auth/hosted-session';
import {staffMutationGuard} from '../db/repositories/staff-mutation-guard';
import {consumeAuthenticationRateLimit} from '../http/rate-limit';
import {commandReceipt} from '../workflows/contracts';

export class RoleChangeError extends Error {}
type Role = 'admin'|'super_admin';
type Proof = {hash:string;salt:string};

export async function confirmGrant(db:D1Database,request:Request,actorId:string,password:unknown):Promise<Proof>{
  if(typeof password!=='string'||!password||password.length>1024)throw new RoleChangeError('Enter your own password to give full access.');
  const tries=await consumeAuthenticationRateLimit(db,request,{scope:'staff-grant:'+actorId,limit:5,windowMs:600000});
  if(!tries.allowed)throw new RoleChangeError('Too many tries. Wait ten minutes before trying again.');
  const row=await db.prepare('SELECT password_hash AS hash,password_salt AS salt FROM user_credentials WHERE user_id=?').bind(actorId).first<Proof>();
  if(!row||!await verifyPassword(password,row.hash,row.salt))throw new RoleChangeError('Check your password and try again.');
  return row;
}

function requireAtCommit(db:D1Database,sql:string,values:unknown[]){
 const id=crypto.randomUUID();
 return [db.prepare('INSERT INTO staff_permission_guards(id,valid) SELECT ?, CASE WHEN '+sql+' THEN 1 ELSE 0 END').bind(id,...values),
   db.prepare('DELETE FROM staff_permission_guards WHERE id=?').bind(id)];
}

export function grantGuard(db:D1Database,actorId:string,proof?:Proof){
 if(!proof)throw new RoleChangeError('Confirm your password to give full access.');
 return requireAtCommit(db,'EXISTS (SELECT 1 FROM user_credentials WHERE user_id=? AND password_hash=? AND password_salt=?)',[actorId,proof.hash,proof.salt]);
}

export async function changeStaffRole(db:D1Database,ctx:{actorId:string;authSubject:string;now:number;requestId:string;proof?:Proof},
 input:{userId:string;from:Role;to:Role;version:number;reason:string}){
 const auth=await staffMutationGuard(db,ctx.actorId,'admin.permissions.manage',RoleChangeError,'super_admin');
 if(!['super_admin','admin'].includes(input.from)||!['super_admin','admin'].includes(input.to)||input.from===input.to||
    !Number.isSafeInteger(input.version)||input.version<0||!input.userId||input.userId.length>191||
    input.reason.trim().length<8||input.reason.length>500)throw new RoleChangeError('Choose a new role and explain why in at least eight characters.');
 if(input.userId===ctx.actorId)throw new RoleChangeError('You cannot change your own role or remove the last Super Admin.');
 const proof=input.to==='super_admin'?grantGuard(db,ctx.actorId,ctx.proof):[];
 const source={action:'staff.role.changed',subjectType:'user',subjectId:input.userId,auditReason:input.reason};
 const receipt=await commandReceipt(db,{actorId:ctx.actorId,now:ctx.now,requestId:ctx.requestId,expectedRevision:String(input.version)},source,input);
 if(receipt.replayed)return {duplicate:true};
 const validActor="EXISTS(SELECT 1 FROM users u JOIN user_roles r ON r.user_id=u.id WHERE HEX(u.id)=HEX(?) AND HEX(u.auth_subject)=HEX(?) AND u.status='active' AND r.role='super_admin' AND u.id<>?)";
 const eligible=`EXISTS(SELECT 1 FROM users u JOIN user_roles r ON r.user_id=u.id LEFT JOIN staff_permission_profiles p ON p.user_id=u.id
  WHERE HEX(u.id)=HEX(?) AND r.role=? AND u.status='active' AND COALESCE(p.version,0)=?)
  AND NOT EXISTS(SELECT 1 FROM user_roles WHERE user_id=? AND role=?)`;
 const values=[input.userId,input.from,input.version,input.userId,input.to];
 if(!await db.prepare('SELECT 1 WHERE '+eligible).bind(...values).first())throw new RoleChangeError('Their access changed. Refresh the staff list first.');
 const roleCheck=[ctx.actorId,ctx.authSubject,input.userId];
 const result={from:input.from,to:input.to,userId:input.userId,version:input.version+1};
 // A demoted Super Admin starts without jobs. No old money permissions return.
 await db.batch([
   ...auth.statements,...proof,...requireAtCommit(db,validActor,roleCheck),...requireAtCommit(db,eligible,values),
   db.prepare('UPDATE user_roles SET role=?,assigned_by=?,assigned_at=? WHERE user_id=? AND role=?').bind(input.to,ctx.actorId,ctx.now,input.userId,input.from),
   ...requireAtCommit(db,"EXISTS(SELECT 1 FROM user_roles WHERE user_id=? AND role=? AND assigned_by=? AND assigned_at=?)",[input.userId,input.to,ctx.actorId,ctx.now]),
   db.prepare("INSERT OR IGNORE INTO staff_permission_profiles(user_id,permissions_json,version,updated_by,updated_at) VALUES(?,'[]',0,?,?)").bind(input.userId,ctx.actorId,ctx.now),
   db.prepare("UPDATE staff_permission_profiles SET permissions_json='[]',version=version+1,last_request_id=NULL,updated_by=?,updated_at=? WHERE user_id=? AND version=?").bind(ctx.actorId,ctx.now,input.userId,input.version),
   ...requireAtCommit(db,"EXISTS(SELECT 1 FROM staff_permission_profiles WHERE user_id=? AND permissions_json='[]' AND version=?)",[input.userId,result.version]),
   db.prepare('UPDATE user_sessions SET expires_at=? WHERE user_id=? AND expires_at>?').bind(ctx.now,input.userId,ctx.now),
   ...(input.to==='admin'?[db.prepare('UPDATE review_tasks SET owner_id=NULL,revision=revision+1,updated_at=? WHERE owner_id=?').bind(ctx.now,input.userId)]:[]),
   ...requireAtCommit(db,validActor,roleCheck),receipt.insert(result)
 ]);
 return {duplicate:false};
}
