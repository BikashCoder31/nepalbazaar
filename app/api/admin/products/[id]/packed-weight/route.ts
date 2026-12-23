import { env } from 'cloudflare:workers';
import { requireStaffApi, StaffAuthorizationError } from '@/lib/auth/staff';
import { requireDatabase } from '@/lib/db/d1';
import { ACTOR_INTENT_HEADER } from '@/lib/http/actor-intent';
import { BodyTooLargeError } from '@/lib/http/bounded-body';
import { readBoundedJsonObject } from '@/lib/http/form-json-body';
import { isTrustedMutationRequest } from '@/lib/http/request-security';
import { correctAdminPackedWeight } from '@/lib/products/admin-packed-weight';
import { OfferError } from '@/lib/products/offer-support';

export const dynamic = 'force-dynamic';
const reply = (body: unknown, status = 200) =>
  Response.json(body,{status,headers:{'Cache-Control':'no-store'}});

export async function PUT(request: Request, {params}: {params: Promise<{id:string}>}) {
  if (!request.headers.get('origin') || !isTrustedMutationRequest(request))
    return reply({error:'Open the product in Super Admin and try again.'},403);
  const intendedActorId = request.headers.get(ACTOR_INTENT_HEADER);
  if (!intendedActorId) return reply({error:'Sign in as a Super Admin and reload the product.'},403);
  try {
    const staff = await requireStaffApi('product.review',{intendedActorId});
    if (staff.role !== 'super_admin' || staff.id !== intendedActorId)
      return reply({error:'Ask a Super Admin to change the weight.'},403);
    const {id} = await params;
    const input = await readBoundedJsonObject(request);
    const db = requireDatabase(env as unknown as {DB?:D1Database});
    return reply(await correctAdminPackedWeight(db,staff.id,id,input,env));
  } catch (error) {
    if (error instanceof StaffAuthorizationError || error instanceof OfferError)
      return reply({error:error.message},error.status);
    if (error instanceof BodyTooLargeError) return reply({error:'Use a reason with 10 to 500 characters.'},413);
    if (error instanceof SyntaxError) return reply({error:'Check the weight and reason, then try again.'},400);
    return reply({error:'Reload the product to check the saved weight. Ask the site team for help if this continues.'},503);
  }
}
