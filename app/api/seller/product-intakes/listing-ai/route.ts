import { env } from 'cloudflare:workers';
import { requireSellerCenterApi, SellerCenterAuthorizationError } from '@/lib/auth/seller-center';
import { requireDatabase, requireMediaBucket, type HastaBazaarBindings } from '@/lib/db/d1';
import { BodyTooLargeError } from '@/lib/http/bounded-body';
import { readBoundedJsonObject } from '@/lib/http/form-json-body';
import { isTrustedMutationRequest } from '@/lib/http/request-security';
import { CategoryContractError } from '@/lib/products/category-contracts';
import { intakeActor, intakeQuery, intakeReply } from '@/lib/products/intake-http';
import { handleListingAi, listingAiAvailable } from '@/lib/products/listing-ai';

export const dynamic = 'force-dynamic';

function failure(error: unknown) {
  if (error instanceof SellerCenterAuthorizationError || error instanceof CategoryContractError)
    return intakeReply({ error: error.message }, error.status);
  if (error instanceof BodyTooLargeError) return intakeReply({ error: 'Keep your notes under 1,000 characters.' }, 413);
  if (error instanceof SyntaxError) return intakeReply({ error: 'Check your notes and try again.' }, 400);
  return intakeReply({ error: 'AI help is unavailable. You can keep writing by hand.' }, 503);
}

export async function GET(request: Request) {
  try {
    const owner = await requireSellerCenterApi();
    intakeActor(request, owner.userId);
    intakeQuery(request, []);
    const db = requireDatabase(env as unknown as HastaBazaarBindings);
    return intakeReply({ available: await listingAiAvailable(db, owner) });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request) {
  if (!isTrustedMutationRequest(request)) return intakeReply({ error: 'Open your draft in Seller Studio to ask for help.' }, 403);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    return intakeReply({ error: 'Send your product notes from Seller Studio.' }, 415);
  try {
    const owner = await requireSellerCenterApi();
    intakeQuery(request, []);
    const body = await readBoundedJsonObject(request);
    const bindings = env as unknown as HastaBazaarBindings;
    return intakeReply(await handleListingAi(requireDatabase(bindings), owner, request, body, () => requireMediaBucket(bindings)));
  } catch (error) {
    return failure(error);
  }
}
