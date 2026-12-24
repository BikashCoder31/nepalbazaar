import {env} from 'cloudflare:workers';
import {StaffAuthorizationError} from '@/lib/auth/staff';
import {requireStaffIntentApi} from '@/lib/auth/staff-intent';
import {requireDatabase} from '@/lib/db/d1';
import {notifyStaffAccess} from '@/lib/email/staff-access';
import {isTrustedMutationRequest} from '@/lib/http/request-security';
import {readBoundedBody,BodyTooLargeError} from '@/lib/http/bounded-body';
import {changeStaffRole,confirmGrant,RoleChangeError} from '@/lib/staff/role-change';

export const dynamic='force-dynamic';
const json=(message:string,status:number)=>Response.json({message},{status,headers:{'cache-control':'no-store'}});

export async function POST(request:Request){
 if(!isTrustedMutationRequest(request))return json('Reopen the staff page and try again.',403);
 try{
  const actor=await requireStaffIntentApi(request,'admin.permissions.manage');
  if(actor.role!=='super_admin')return json('Only a Super Admin can change roles.',403);
  const db=requireDatabase(env as unknown as {DB?:D1Database});
  const body:unknown=JSON.parse(new TextDecoder().decode(await readBoundedBody(request,8192)));
  if(!body||typeof body!=='object'||Array.isArray(body))return json('Check the role and person.',400);
  const {userId,from,to,reason,requestId,version,password}=body as Record<string,unknown>;
  if(typeof userId!=='string'||typeof reason!=='string'||typeof requestId!=='string'||!/^[a-zA-Z0-9_-]{1,100}$/.test(requestId)||
   typeof version!=='number'||(from!=='admin'&&from!=='super_admin')||(to!=='admin'&&to!=='super_admin'))return json('Check the role and person.',400);
  const proof=to==='super_admin'?await confirmGrant(db,request,actor.id,password):undefined;
  const result=await changeStaffRole(db,{actorId:actor.id,authSubject:actor.authSubject,now:Date.now(),requestId,proof},{userId,from,to,reason,version});
  if(!result.duplicate){
   const person=await db.prepare('SELECT email FROM users WHERE id=?').bind(userId).first<{email:string}>();
   if(!person||!await notifyStaffAccess(db,env,person.email,to==='admin'?'made an Admin':'made a Super Admin'))return json('Role saved. We could not confirm all emails.',200);
  }
  return json('Role saved. They need to sign in again.',200);
 }catch(error){
  if(error instanceof StaffAuthorizationError)return json('Reopen the staff page using your Super Admin account.',error.status);
  if(error instanceof RoleChangeError)return json(error.message,409);
  if(error instanceof SyntaxError||error instanceof BodyTooLargeError)return json('Check the staff form and try again.',400);
  return json('Check the current role before trying again. We could not confirm the change.',503);
 }
}
