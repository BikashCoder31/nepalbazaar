import { hashOpaqueToken } from '../cart/session';
import { staffMutationGuard } from '../db/repositories/staff-mutation-guard';
import { ncmWeightTariff } from '../delivery/ncm-weight-price';
import { isPackedWeightGrams, packedWeightMaxGrams, packedWeightMinGrams } from '../shipping/packed-weight';
import { packedWeightSchemaAvailable } from '../shipping/packed-weight-storage';
import { confirmProductRead, offerGuard, OfferError, productStaffPartyGuards } from './offer-support';
import { offerPackedWeightGrams, validOfferId, type OfferDraft, type OfferMatrix } from './offer-contracts';
import { choiceLabel } from './review-choices';

type Choice = { offerId: string; versionId: string; label: string; grams: number | null; usesShared: boolean };
export type PackedWeight = { grams: number | null; updatedAt: number; title: string; choices?: Choice[] };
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
  const row = await db.prepare(`SELECT p.id,shop.user_id AS ownerId,p.name_en AS title,p.packed_weight_grams AS grams,p.updated_at AS updatedAt,
      h.pending_version_id AS pendingVersionId,v.id AS versionId,v.matrix_json AS matrix
    FROM products p JOIN seller_profiles shop ON shop.id=p.seller_id LEFT JOIN product_publication_heads h ON h.product_id=p.id
    LEFT JOIN product_offer_heads offers ON offers.product_id=p.id
    LEFT JOIN product_offer_versions v ON v.product_id=p.id AND v.id=offers.current_version_id
    WHERE p.id=? AND p.status='published'`).bind(productId)
    .first<PackedWeight & {id: string; ownerId:string; pendingVersionId: string | null; versionId: string | null; matrix: string | null}>();
  if (!row || row.id !== productId) return null;
  const weight: PackedWeight = {grams: row.grams, updatedAt: row.updatedAt, title: row.title};
  if (!Number.isSafeInteger(weight.updatedAt) || (weight.grams !== null && !isPackedWeightGrams(weight.grams)))
    throw new OfferError('Ask the site team to check the saved product record before changing the weight.', 409);
  const sources = new Map<string,string>();
  if (row.versionId && row.matrix && !row.pendingVersionId) {
    const versionId = row.versionId;
    const { axes } = JSON.parse(row.matrix) as OfferMatrix;
    const live = await db.prepare(`SELECT offer_id AS id,offer_json AS offer FROM product_offer_current
      WHERE product_id=? AND version_id=? ORDER BY offer_id`).bind(productId,versionId).all<{id:string;offer:string}>();
    weight.choices = live.results.map(({id,offer}) => {
      const draft = JSON.parse(offer) as OfferDraft;
      if (!draft.included || draft.id !== id || (draft.packedWeightGrams != null && !isPackedWeightGrams(draft.packedWeightGrams)))
        throw new OfferError(stale,409);
      sources.set(id,offer);
      return {offerId:id,versionId,label:choiceLabel(draft,axes),grams:offerPackedWeightGrams(draft,row.grams),
        usesShared:draft.packedWeightGrams == null};
    });
  }
  return {weight,ownerId:row.ownerId, sources, pending: row.pendingVersionId !== null};
}

function sourceGuard(db: D1Database, productId: string, weight: PackedWeight,ownerId:string) {
  const version = weight.choices?.[0]?.versionId;
  return offerGuard(db, `EXISTS(SELECT 1 FROM products p JOIN seller_profiles shop ON shop.id=p.seller_id WHERE p.id=? AND HEX(shop.user_id)=HEX(?) AND p.status='published'
    AND p.updated_at=? AND COALESCE(p.packed_weight_grams,-1)=?
    ${version?'AND EXISTS(SELECT 1 FROM product_offer_heads o WHERE o.product_id=p.id AND o.current_version_id=?)':''}
    AND NOT EXISTS(SELECT 1 FROM product_publication_heads h WHERE h.product_id=p.id AND h.pending_version_id IS NOT NULL))`,
    [productId,ownerId, weight.updatedAt, weight.grams ?? -1, ...(version?[version]:[])]);
}

export async function readAdminPackedWeight(db: D1Database, actorId: string, productId: string): Promise<PackedWeight | null> {
  const guards = await authority(db,actorId,productId);
  const row = await current(db,productId);
  if (!row || row.pending) return null;
  await confirmProductRead(db, [...guards,...sourceGuard(db,productId,row.weight,row.ownerId)], async () => {
    await authority(db,actorId,productId);
  });
  return row.weight;
}

function validated(input: Record<string, unknown>, runtime: unknown) {
  const {grams,expectedGrams,expectedUpdatedAt,reason,requestId,offerId,versionId} = input;
  if (Object.keys(input).some(key => !['grams','expectedGrams','expectedUpdatedAt','reason','requestId','offerId','versionId'].includes(key)) ||
      typeof requestId !== 'string' || !/^[A-Za-z0-9:_-]{1,150}$/.test(requestId) ||
      (expectedGrams !== null && !isPackedWeightGrams(expectedGrams)) ||
      typeof expectedUpdatedAt !== 'number' || !Number.isSafeInteger(expectedUpdatedAt) || expectedUpdatedAt < 0)
    throw new OfferError('Reload the product and check its saved weight before making a change.', 400);
  let target: {offerId:string;versionId:string} | undefined;
  if (offerId !== undefined || versionId !== undefined) {
    if (!validOfferId(offerId) || !validOfferId(versionId)) throw new OfferError('Choose a current option.',400);
    target = { offerId, versionId };
  }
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
  return {grams,expectedGrams,expectedUpdatedAt,reason:reason.trim(),requestId,target};
}

function selectedGrams(weight: PackedWeight, target?: {offerId:string;versionId:string}) {
  if (!target) return weight.grams;
  const choice = weight.choices?.find(row => row.offerId === target.offerId && row.versionId === target.versionId);
  if (!choice) throw new OfferError(stale,409);
  return choice.grams;
}

export async function correctAdminPackedWeight(
  db: D1Database, actorId: string, productId: string, input: Record<string,unknown>, runtime: unknown,
): Promise<PackedWeight> {
  const guards = await authority(db,actorId,productId);
  const {grams,expectedGrams,expectedUpdatedAt,reason,requestId,target} = validated(input,runtime);
  const row = await current(db,productId);
  if (!row) throw new OfferError('Open a published product with weight tracking enabled.',404);
  if (row.pending) throw new OfferError(pending,409);

  // Use the shared command key namespace. Insert the full before/after audit and
  // command receipt as a single row so a retry cannot overwrite later corrections.
  const key = await hashOpaqueToken(JSON.stringify([actorId,requestId]));
  const digest = await hashOpaqueToken(JSON.stringify([actorId,action,'product',productId,String(expectedUpdatedAt),
    [expectedGrams,grams,reason,...(target?[target.offerId,target.versionId]:[])]]));
  async function replay() {
    const receipt = await db.prepare(`SELECT command_digest AS digest, command_result_json AS result
      FROM audit_logs WHERE command_key=?`).bind(key).first<{digest:string;result:string}>();
    if (!receipt) return null;
    if (receipt.digest !== digest) throw new OfferError('This request was used for a different change. Reload the product.',409);
    const saved = JSON.parse(receipt.result) as PackedWeight;
    const live = await readAdminPackedWeight(db,actorId,productId);
    if (!live || live.updatedAt !== saved.updatedAt || live.grams !== saved.grams || live.title !== saved.title ||
        selectedGrams(live,target) !== grams)
      throw new OfferError(stale,409);
    return live;
  }
  const prior = await replay();
  if (prior) return prior;
  const before = row.weight;
  if (before.updatedAt !== expectedUpdatedAt || selectedGrams(before,target) !== expectedGrams) throw new OfferError(stale,409);
  const updatedAt = Math.max(Date.now(),before.updatedAt+1);
  if (!Number.isSafeInteger(updatedAt)) throw new OfferError(stale,409);
  const result: PackedWeight = {...before,grams:target?before.grams:grams,updatedAt};
  if (before.choices) result.choices = before.choices.map(choice => {
    if (target) return choice.offerId === target.offerId ? {...choice,grams,usesShared:false} : choice;
    return choice.usesShared ? {...choice,grams} : choice;
  });
  const audit = (value: PackedWeight) => JSON.stringify({packedWeightGrams:selectedGrams(value,target),
    updatedAt:value.updatedAt,...target});
  const changes: D1PreparedStatement[] = [];
  if (target) {
    const previous = row.sources.get(target.offerId)!;
    const next = JSON.stringify({...JSON.parse(previous),packedWeightGrams:grams});
    const match = 'product_id=? AND offer_id=? AND version_id=? AND offer_json=?';
    const ids = [productId,target.offerId,target.versionId];
    changes.push(...offerGuard(db,`EXISTS(SELECT 1 FROM product_offer_current WHERE ${match})`,[...ids,previous]),
      db.prepare(`UPDATE product_offer_current SET offer_json=? WHERE ${match}`).bind(next,...ids,previous),
      ...offerGuard(db,`EXISTS(SELECT 1 FROM product_offer_current WHERE ${match})`,[...ids,next]));
  }
  try {
    await db.batch([
      db.prepare('UPDATE products SET updated_at=updated_at WHERE id=?').bind(productId),
      ...guards,
      ...sourceGuard(db,productId,before,row.ownerId),
      ...changes,
      db.prepare('UPDATE products SET packed_weight_grams=?, updated_at=? WHERE id=?').bind(result.grams,updatedAt,productId),
      ...sourceGuard(db,productId,result,row.ownerId),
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
