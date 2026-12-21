import { hashOpaqueToken } from '../cart/session';
import { staffMutationGuard } from '../db/repositories/staff-mutation-guard';
import { ncmWeightTariff } from '../delivery/ncm-weight-price';
import { isPackedWeightGrams, packedWeightMaxGrams, packedWeightMinGrams } from '../shipping/packed-weight';
import { packedWeightSchemaAvailable } from '../shipping/packed-weight-storage';
import { confirmProductRead, offerGuard, OfferError, productStaffPartyGuards } from './offer-support';

type PackedWeight = { grams: number | null; updatedAt: number; title: string };
const action = 'product.packed_weight.corrected';
const stale = 'The product changed. Reload it and check the saved weight before you try again.';
const pending = 'A new version is waiting for review. Ask the product reviewer to finish it, then reload this page.';
const loadFailed = 'The weight could not be saved. Reload the product and check the weight before you try again.';

class PermissionError extends OfferError {
  constructor() { super('Ask a Super Admin who does not own this product to check its weight.', 403); }
}

async function authority(db: D1Database, actorId: string, productId: string) {
  const staff = await staffMutationGuard(db, actorId, 'product.review', PermissionError, 'super_admin');
  try {
    return [...staff.statements, ...await productStaffPartyGuards(db, actorId, productId)];
  } catch (error) {
    if (error instanceof OfferError && error.status === 403) throw new PermissionError();
    throw error;
  }
}

async function current(db: D1Database, productId: string) {
  if (!productId || productId.length > 191 || !await packedWeightSchemaAvailable(db)) return null;
  const row = await db.prepare(`SELECT p.id,p.name_en AS title,p.packed_weight_grams AS grams,p.updated_at AS updatedAt,
      h.pending_version_id AS pendingVersionId
    FROM products p LEFT JOIN product_publication_heads h ON h.product_id=p.id
    WHERE p.id=? AND p.status='published'`).bind(productId)
    .first<PackedWeight & {id: string; pendingVersionId: string | null}>();
  if (!row || row.id !== productId) return null;
  const weight = {grams: row.grams, updatedAt: row.updatedAt, title: row.title};
  if (!Number.isSafeInteger(weight.updatedAt) || (weight.grams !== null && !isPackedWeightGrams(weight.grams)))
    throw new OfferError('Ask the site team to check the saved product record before changing the weight.', 409);
  return {weight, pending: row.pendingVersionId !== null};
}

function sourceGuard(db: D1Database, productId: string, weight: PackedWeight) {
  return offerGuard(db, `EXISTS(SELECT 1 FROM products p WHERE p.id=? AND p.status='published'
    AND p.updated_at=? AND COALESCE(p.packed_weight_grams,-1)=?
    AND NOT EXISTS(SELECT 1 FROM product_publication_heads h WHERE h.product_id=p.id AND h.pending_version_id IS NOT NULL))`,
    [productId, weight.updatedAt, weight.grams ?? -1]);
}

export async function readAdminPackedWeight(db: D1Database, actorId: string, productId: string): Promise<PackedWeight | null> {
  const guards = await authority(db,actorId,productId);
  const row = await current(db,productId);
  if (!row || row.pending) return null;
  await confirmProductRead(db, [...guards,...sourceGuard(db,productId,row.weight)], async () => {
    await authority(db,actorId,productId);
  });
  return row.weight;
}

function validated(input: Record<string, unknown>, runtime: unknown) {
  const {grams,expectedGrams,expectedUpdatedAt,reason,requestId} = input;
  if (Object.keys(input).some(key => !['grams','expectedGrams','expectedUpdatedAt','reason','requestId'].includes(key)) ||
      typeof requestId !== 'string' || !/^[A-Za-z0-9:_-]{1,150}$/.test(requestId) ||
      (expectedGrams !== null && !isPackedWeightGrams(expectedGrams)) ||
      typeof expectedUpdatedAt !== 'number' || !Number.isSafeInteger(expectedUpdatedAt) || expectedUpdatedAt < 0)
    throw new OfferError('Reload the product and check its saved weight before making a change.', 400);
  let max: number;
  try {
    max = Math.min(ncmWeightTariff(runtime)?.maxGrams ?? packedWeightMaxGrams, packedWeightMaxGrams);
  } catch {
    throw new OfferError('Ask the site team to check the delivery weight limit, then reload this page.', 503);
  }
  if (!isPackedWeightGrams(grams) || grams > max)
    throw new OfferError(`Enter the packed weight from ${packedWeightMinGrams} to ${max} grams.`, 400);
  if (typeof reason !== 'string' || reason.trim().length < 10 || reason.length > 500)
    throw new OfferError('Explain why the weight changed. Use 10 to 500 characters.', 400);
  if (grams === expectedGrams)
    throw new OfferError('This weight is already saved. Enter a different weight to change it.', 400);
  return {grams,expectedGrams,expectedUpdatedAt,reason:reason.trim(),requestId};
}

export async function correctAdminPackedWeight(
  db: D1Database, actorId: string, productId: string, input: Record<string,unknown>, runtime: unknown,
): Promise<PackedWeight> {
  const guards = await authority(db,actorId,productId);
  const {grams,expectedGrams,expectedUpdatedAt,reason,requestId} = validated(input,runtime);
  const row = await current(db,productId);
  if (!row) throw new OfferError('Open a published product with weight tracking enabled.',404);
  if (row.pending) throw new OfferError(pending,409);

  // Use the shared command key namespace. Insert the full before/after audit and
  // command receipt as a single row so a retry cannot overwrite later corrections.
  const key = await hashOpaqueToken(JSON.stringify([actorId,requestId]));
  const digest = await hashOpaqueToken(JSON.stringify([actorId,action,'product',productId,String(expectedUpdatedAt),
    [expectedGrams,grams,reason]]));
  async function replay() {
    const receipt = await db.prepare(`SELECT command_digest AS digest, command_result_json AS result
      FROM audit_logs WHERE command_key=?`).bind(key).first<{digest:string;result:string}>();
    if (!receipt) return null;
    if (receipt.digest !== digest) throw new OfferError('This request was used for a different change. Reload the product.',409);
    const saved = JSON.parse(receipt.result) as PackedWeight;
    const live = await readAdminPackedWeight(db,actorId,productId);
    if (!live || live.updatedAt !== saved.updatedAt || live.grams !== saved.grams || live.title !== saved.title)
      throw new OfferError(stale,409);
    return live;
  }
  const prior = await replay();
  if (prior) return prior;
  const before = row.weight;
  if (before.updatedAt !== expectedUpdatedAt || before.grams !== expectedGrams) throw new OfferError(stale,409);
  const updatedAt = Math.max(Date.now(),before.updatedAt+1);
  if (!Number.isSafeInteger(updatedAt)) throw new OfferError(stale,409);
  const result = {grams,updatedAt,title:before.title};
  const audit = (value: PackedWeight) => JSON.stringify({packedWeightGrams:value.grams,updatedAt:value.updatedAt});
  try {
    await db.batch([
      db.prepare('UPDATE products SET updated_at=updated_at WHERE id=?').bind(productId),
      ...guards,
      ...sourceGuard(db,productId,before),
      db.prepare('UPDATE products SET packed_weight_grams=?, updated_at=? WHERE id=?').bind(grams,updatedAt,productId),
      ...sourceGuard(db,productId,result),
      db.prepare(`INSERT INTO audit_logs(id,actor_id,action,subject_type,subject_id,reason,previous_json,next_json,
        request_id,created_at,command_key,command_digest,command_result_json)
        VALUES(?,?,?,'product',?,?,?,?,?,?,?,?,?)`).bind(crypto.randomUUID(),actorId,action,productId,reason,
        audit(before),audit(result),requestId,updatedAt,key,digest,JSON.stringify(result)),
    ]);
  } catch (error) {
    await authority(db,actorId,productId);
    const existing = await replay();
    if (existing) return existing;
    if (/constraint|guard|conflict/i.test(String(error))) throw new OfferError(stale,409);
    throw new OfferError(loadFailed,503);
  }
  return result;
}
