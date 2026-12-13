import { ManagedMakerAuthorityError } from '@/lib/db/repositories/managed-maker-details';
import { env } from 'cloudflare:workers';
import { requireStaffIntentApi } from '@/lib/auth/staff-intent';

import {
  requireStaffApi,
  StaffAuthorizationError,
} from '@/lib/auth/staff';
import { requireDatabase, requireMediaBucket } from '@/lib/db/d1';
import { getSellerDocumentForStaff } from '@/lib/db/repositories/seller-applications';
import { PENDING_PAYOUT_PREFIX } from '@/lib/sellers/onboarding';
import { evidenceFileDisposition } from '@/lib/http/content-disposition';
import {observedFileBucket} from '@/lib/operations/file-access-health';

export const dynamic = 'force-dynamic';

function json(body: unknown, status: number): Response {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const staff = await requireStaffIntentApi(_request, 'seller.application.review');
    const { id } = await context.params;
    const bindings = env as unknown as {
      DB?: D1Database;
      MEDIA?: R2Bucket;
    };
    const database=requireDatabase(bindings);
    const document = await getSellerDocumentForStaff(
      database,
      id,
      staff.id,
    );
    if (!document) return json({ error: 'Document not found.' }, 404);

    const object = await observedFileBucket(database,requireMediaBucket(bindings),'private').get(document.objectKey);
    if (!object) return json({ error: 'Document file not found.' }, 404);
    // The session, document or right to view private evidence may change during storage I/O.
    const current = await requireStaffApi('seller.application.review', { intendedActorId: staff.id });
    if (current.authSubject !== staff.authSubject)
      return json({ error: 'Reopen this document from your current account.' }, 403);
    const latest = await getSellerDocumentForStaff(database, id, current.id);
    if (!latest || latest.objectKey !== document.objectKey ||
        latest.originalName !== document.originalName || latest.mimeType !== document.mimeType)
      return json({ error: 'The document changed. Reopen the latest version.' }, 409);
    if (new URL(_request.url).searchParams.get('details')==='payout') {
      const retained=object.customMetadata?.submittedPayout;
      if (!retained?.startsWith(PENDING_PAYOUT_PREFIX)) return json({error:'No retained submitted payout details for this historical file.'},404);
      const details=JSON.parse(retained.slice(PENDING_PAYOUT_PREFIX.length)) as Record<string,unknown>;
      return Response.json({status:'Pending independent verification at submission',
        ...Object.fromEntries(['version','payoutBeneficiary','bankName','bankBranch','bankAccountNumber'].map(key=>[key,details[key]]))},
        {headers:{'Cache-Control':'private, no-store, max-age=0',Vary:'Cookie','X-Content-Type-Options':'nosniff'}});
    }

    const safeMimeType = new Set([
      'application/pdf',
      'image/jpeg',
      'image/png',
    ]).has(document.mimeType)
      ? document.mimeType
      : 'application/octet-stream';
    return new Response(object.body, {
      headers: {
        'Cache-Control': 'private, no-store, max-age=0',
        Vary: 'Cookie',
        'Content-Type': safeMimeType,
        'Content-Disposition': evidenceFileDisposition(document.originalName, safeMimeType),
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "sandbox; default-src 'none'; frame-ancestors 'none'",
        ETag: object.httpEtag,
      },
    });
  } catch (error) {
    if (error instanceof ManagedMakerAuthorityError) return json({ error: error.message }, 403);
    if (error instanceof StaffAuthorizationError) {
      return json({ error: error.message }, error.status);
    }
    return json({ error: 'The document could not be opened.' }, 500);
  }
}
