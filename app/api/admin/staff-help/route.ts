import {env} from 'cloudflare:workers';
import {requireStaffApi,StaffAuthorizationError} from '@/lib/auth/staff';
import {requireDatabase} from '@/lib/db/d1';
import {isTrustedMutationRequest} from '@/lib/http/request-security';
import {readBoundedJsonObject} from '@/lib/http/form-json-body';
import {BodyTooLargeError} from '@/lib/http/bounded-body';
import {ACTOR_INTENT_HEADER} from '@/lib/http/actor-intent';
import {HelpConflict,staffHelp} from '@/lib/staff/help';

const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
export async function POST(request:Request){
  const intendedActorId=request.headers.get(ACTOR_INTENT_HEADER);
  if(!intendedActorId||!isTrustedMutationRequest(request))return reply({error:'Open this job again.'},403);
  try{
    const staff=await requireStaffApi('account.self.manage',{intendedActorId});
    const body=await readBoundedJsonObject(request);
    const job=typeof body.path==='string'?{path:body.path}:typeof body.finish==='string'?{finish:body.finish}:null;
    if(!job||Object.keys(body).length!==2||typeof body.requestId!=='string')return reply({error:'Choose one job.'},400);
    const db=requireDatabase(env as unknown as {DB?:D1Database});
    await staffHelp(db,staff.id,Date.now(),body.requestId,job);
    return reply({ok:true});
  }catch(error){
    if(error instanceof StaffAuthorizationError)return reply({error:'Sign in again to check your access.'},error.status);
    if(error instanceof HelpConflict)return reply({error:error.message},409);
    if(error instanceof BodyTooLargeError||error instanceof SyntaxError)return reply({error:'Open this job again.'},400);
    return reply({error:'We could not check this job. Please try again.'},503);
  }
}
