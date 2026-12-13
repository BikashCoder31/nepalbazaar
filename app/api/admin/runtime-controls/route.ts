import { env } from 'cloudflare:workers';
import { requireStaffApi, StaffAuthorizationError } from '@/lib/auth/staff';
import { requireDatabase } from '@/lib/db/d1';
import { BodyTooLargeError } from '@/lib/http/bounded-body';
import { readBoundedJsonObject } from '@/lib/http/form-json-body';
import { isTrustedMutationRequest } from '@/lib/http/request-security';
import { parseRuntimeControlAction, RuntimeControlConflict, saveRuntimeControl } from '@/lib/operations/runtime-controls';

export const dynamic = 'force-dynamic';
function json(value: unknown, status = 200) {
  return Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  if (!isTrustedMutationRequest(request)) return json({ error: 'Cross-site requests are not allowed.' }, 403);
  const intendedActorId = request.headers.get('x-hastabazaar-actor') ?? '';
  if (!intendedActorId) return json({ error: 'Reopen the settings and try again.' }, 400);
  try {
    const staff = await requireStaffApi('account.self.manage', { intendedActorId });
    if (staff.role !== 'super_admin') return json({ error: 'Super Admin access is required.' }, 403);
    const body = await readBoundedJsonObject(request);
    const now = Date.now();
    const command = parseRuntimeControlAction(body, now);
    const result = await saveRuntimeControl(requireDatabase(env as { DB?: D1Database }), staff.id, command, now);
    return json(result);
  } catch (error) {
    if (error instanceof StaffAuthorizationError) return json({ error: error.message }, error.status);
    if (error instanceof BodyTooLargeError) return json({ error: error.message }, 413);
    if (error instanceof RangeError || error instanceof SyntaxError) return json({ error: error.message }, 400);
    if (error instanceof RuntimeControlConflict) return json({ error: error.message }, 409);
    return json({ error: 'The setting could not be saved. Refresh to check its current value.' }, 503);
  }
}
