import { readBoundedJsonObject } from '@/lib/http/form-json-body';
import { BodyTooLargeError } from '@/lib/http/bounded-body';
import { env } from 'cloudflare:workers';

import { requireStaffApi, StaffAuthorizationError } from '@/lib/auth/staff';
import { requireDatabase } from '@/lib/db/d1';
import {
  CatalogManagementConflictError,
  removeTaxonomy,
  saveTaxonomy,
} from '@/lib/db/repositories/catalog-admin';
import { isTrustedMutationRequest } from '@/lib/http/request-security';
import { isValidatedFormVersionStale, validateSellerFormSubmission } from '@/lib/forms/submission';
import { FormRuntimeError } from '@/lib/forms/runtime';
import { FormValidationError } from '@/lib/forms/validation';

export const dynamic = 'force-dynamic';

async function manageCatalogue(request: Request, remove: boolean): Promise<Response> {
  let validatedVersionId: string | undefined;
  if (!isTrustedMutationRequest(request))
    return Response.json(
      { error: 'Cross-site requests are not allowed.' },
      { status: 403 },
    );
  try {
    const staff = await requireStaffApi('catalog.manage');
    if (remove && staff.role !== 'super_admin')
      return Response.json({ error: 'Only Super Admin can remove a catalogue entry.' }, { status: 403 });
    const body = (await readBoundedJsonObject(request)) as Record<
      string,
      unknown
    > | null;
    if (
      !body ||
      (body.kind !== 'category' && body.kind !== 'occasion') ||
      typeof body.idempotencyKey !== 'string'
    )
      return Response.json(
        { error: 'Valid taxonomy and idempotency key are required.' },
        { status: 400 },
      );
    const database = requireDatabase(env as unknown as { DB?: D1Database });
    const expectedUpdatedAt = body.expectedUpdatedAt;
    if (expectedUpdatedAt !== undefined && (typeof expectedUpdatedAt !== 'number' || !Number.isSafeInteger(expectedUpdatedAt) || expectedUpdatedAt < 0)) {
      return Response.json({ error: 'Refresh the entry before saving.' }, { status: 400 });
    }
    const hasImage = Object.prototype.hasOwnProperty.call(body, 'imageId');
    const hasParent=Object.hasOwn(body,'parentId');
    if(hasParent&&(body.kind!=='category'||!(body.parentId===null||typeof body.parentId==='string')||!(body.expectedParentId===null||typeof body.expectedParentId==='string')))return Response.json({error:'Select a category parent and its exact previous parent.'},{status:400});
    if (hasImage && (!(body.imageId === null || typeof body.imageId === 'string') ||
      !(body.expectedImageId === null || typeof body.expectedImageId === 'string')))
      return Response.json({ error: 'Image and current image baseline must be valid references or null.' }, { status: 400 });
    const form = await validateSellerFormSubmission(database, 'staff.catalog',
      body.formVersion, body.customAnswers, body.idempotencyKey);
    validatedVersionId = form.versionId;
    const formAnswer = { requestId: body.idempotencyKey, versionId: form.versionId, answers: form.answers };
    if (remove) {
      if (typeof body.id !== 'string' || !body.id) {
        return Response.json({ error: 'Choose the catalogue entry to remove.' }, { status: 400 });
      }
      const id = await removeTaxonomy(database, {
        kind: body.kind, id: body.id, expectedUpdatedAt, actorId: staff.id, requestId: body.idempotencyKey, now: Date.now(), form: formAnswer,
      });
      return Response.json({ id });
    }
    const id = await saveTaxonomy(
      database,
      {
        kind: body.kind,
        ...(expectedUpdatedAt === undefined ? {} : { expectedUpdatedAt }),
        id: typeof body.id === 'string' && body.id ? body.id : undefined,
        actorId: staff.id,
        input: {
          slug: typeof body.slug === 'string' ? body.slug : '',
          nameEn: typeof body.nameEn === 'string' ? body.nameEn : '',
          ...(Object.hasOwn(body, 'nameNe') ? { nameNe: typeof body.nameNe === 'string' ? body.nameNe : '' } : {}),
          isActive: Boolean(body.isActive),
          sortOrder: Number(body.sortOrder),
          ...(hasParent?{parentId:body.parentId as string|null,expectedParentId:body.expectedParentId as string|null}:{}),
          ...(hasImage ? { imageId: body.imageId as string | null, expectedImageId: body.expectedImageId as string | null } : {}),
        },
        requestId: body.idempotencyKey,
        now: Date.now(),
        form: formAnswer,
      },
    );
    return Response.json({ id }, { status: 201 });
  } catch (error) {
    if (error instanceof BodyTooLargeError) return Response.json({ error: error.message }, { status: 413, headers: { 'Cache-Control': 'no-store' } });
    if (error instanceof SyntaxError) return Response.json({ error: 'Invalid JSON request.' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
    if (error instanceof StaffAuthorizationError)
      return Response.json({ error: error.message }, { status: error.status });
    if (error instanceof CatalogManagementConflictError)
      return Response.json({ error: error.message }, { status: 409 });
    if (error instanceof FormRuntimeError)
      return Response.json({ error: error.message, code: error.code }, { status: error.code === 'stale_version' ? 409 : 503 });
    if (error instanceof FormValidationError)
      return Response.json({ error: error.message, fieldId: error.fieldId }, { status: 400 });
    if (validatedVersionId && await isValidatedFormVersionStale(requireDatabase(env as unknown as { DB?: D1Database }),
      'staff.catalog', validatedVersionId))
      return Response.json({ error: 'This form changed. Refresh it and review your answers.', code: 'stale_version' }, { status: 409 });
    return Response.json(
      { error: 'Catalogue taxonomy could not be saved.' },
      { status: 500 },
    );
  }
}

export function POST(request: Request): Promise<Response> {
  return manageCatalogue(request, false);
}

export function DELETE(request: Request): Promise<Response> {
  return manageCatalogue(request, true);
}
