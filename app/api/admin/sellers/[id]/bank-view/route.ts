import {env} from 'cloudflare:workers';
import {requireStaffApi,StaffAuthorizationError} from '@/lib/auth/staff';
import {requireDatabase} from '@/lib/db/d1';
import {ACTOR_INTENT_HEADER} from '@/lib/http/actor-intent';
import {isTrustedMutationRequest} from '@/lib/http/request-security';
import {privateBankWorkspace,SellerBankError} from '@/lib/sellers/bank-details';

const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
export async function POST(request:Request,context:{params:Promise<{id:string}>}) {
  if(!isTrustedMutationRequest(request))return reply({error:'Reopen the shop and try again.'},403);
  try {
    const staff=await requireStaffApi('seller.application.review');
    if(request.headers.get(ACTOR_INTENT_HEADER)!==staff.id)return reply({error:'Your account changed. Reopen the shop.'},403);
    const db=requireDatabase(env as unknown as {DB?:D1Database});
    const {current,proposed,identityRevision,revision}=await privateBankWorkspace(db,(await context.params).id,staff.id,'staff',Date.now());
    return reply({revision,view:{identityRevision,proposed,current:current && {
      id:current.id,documentId:current.documentId,details:current.details,identityRevision:current.identityRevision,
    }}});
  } catch(error) {
    if(error instanceof StaffAuthorizationError||error instanceof SellerBankError) {
      return reply({error:'You need permission to see this account.'},error.status);
    }
    return reply({error:'Could not open the account. Try again.'},503);
  }
}
