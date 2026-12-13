import { listActiveOccasions } from '../db/repositories/products';
import { removedTaxonomySql } from '../catalog/taxonomy';
import { digestFormRequest } from '../forms/submission';
import { commandReceipt, type CommandContext } from '../workflows/contracts';
import { CategoryContractError } from './category-contracts';
import { giftOccasionNameKey, type GiftOccasion } from './gift-occasion-policy';
import { offerGuard } from './offer-support';

const sellerProposalAction = 'seller.gift_occasion.added';
const ownsShop = `EXISTS(SELECT 1 FROM seller_profiles s JOIN users u ON u.id=s.user_id
 WHERE s.id=? AND u.id=? AND u.status='active'
 AND EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.role IN ('customer','seller')))`;

function ownedOccasion(occasionId: string) {
  return `EXISTS(SELECT 1 FROM audit_logs a WHERE a.subject_type='occasion' AND a.subject_id=${occasionId}
    AND a.action='${sellerProposalAction}' AND a.actor_id=?)`;
}

/** Pending choices use the existing occasion record and its seller-authored creation receipt. */
export function sellerOccasionAvailabilitySql(occasionId: string) {
  return `EXISTS(SELECT 1 FROM occasions o WHERE o.id=${occasionId}
    AND NOT ${removedTaxonomySql('occasion', 'o.id')} AND (o.is_active=1 OR ${ownedOccasion('o.id')}))`;
}

export async function listOwnerGiftOccasions(db: D1Database, actorId: string): Promise<GiftOccasion[]> {
  const { results } = await db.prepare(`SELECT o.id, o.name_en AS nameEn FROM occasions o
    WHERE o.is_active=0 AND NOT ${removedTaxonomySql('occasion', 'o.id')} AND ${ownedOccasion('o.id')}
    ORDER BY o.name_en,o.id`).bind(actorId).all<GiftOccasion>();
  return results.map(row => ({ ...row, pending: true }));
}

export async function unavailableSellerOccasion(db: D1Database, actorId: string, ids: readonly string[]) {
  if (!ids.length) return false;
  const slots = ids.map(() => '?').join(',');
  const count = await db.prepare(`SELECT COUNT(*) AS total FROM occasions o WHERE o.id IN (${slots})
    AND NOT ${removedTaxonomySql('occasion', 'o.id')} AND (o.is_active=1 OR ${ownedOccasion('o.id')})`).bind(...ids, actorId).first<{total:number}>();
  return Number(count?.total) !== ids.length;
}

export async function addSellerGiftOccasion(db: D1Database, ctx: CommandContext, sellerId: string, raw: unknown): Promise<GiftOccasion> {
  if (typeof raw !== 'string' || raw.length > 100) throw new CategoryContractError('Enter a short gift occasion name.', 400);
  const nameEn = raw.normalize('NFKC').trim().replace(/\s+/g, ' ');
  if (nameEn.length > 60 || !/^[\p{L}\p{N}][\p{L}\p{N}\p{M} ’'&-]+$/u.test(nameEn)) {
    throw new CategoryContractError('Enter an occasion name of 2–60 characters.', 400);
  }
  const checkOwner = async () => {
    if (!await db.prepare(`SELECT 1 WHERE ${ownsShop}`).bind(sellerId, ctx.actorId).first()) {
      throw new CategoryContractError('This gift occasion requires your current seller account.', 403);
    }
  };
  await checkOwner();
  const key = giftOccasionNameKey(nameEn);
  const existing = (await listActiveOccasions(db)).find(row => giftOccasionNameKey(row.nameEn) === key);
  if (existing) return existing;
  const removed = await db.prepare(`SELECT o.name_en AS nameEn FROM occasions o
    WHERE ${removedTaxonomySql('occasion', 'o.id')}`).all<{nameEn:string}>();
  if (key === 'other' || key === 'others' || removed.results.some(row => giftOccasionNameKey(row.nameEn) === key)) {
    throw new CategoryContractError('Choose a listed occasion or enter a different gift occasion.', 400);
  }

  const id = 'seller-occasion-' + (await digestFormRequest([sellerId, ctx.actorId, key])).slice(0, 48);
  const find = async () => {
    const row = await db.prepare(`SELECT o.id,o.name_en AS nameEn,o.is_active AS active FROM occasions o
      WHERE o.id=? AND NOT ${removedTaxonomySql('occasion', 'o.id')} AND ${ownedOccasion('o.id')}`).bind(id, ctx.actorId).first<{id:string;nameEn:string;active:number}>();
    return row ? { id: row.id, nameEn: row.nameEn, pending: !row.active } : null;
  };
  const prior = await find();
  if (prior) return prior;
  const identity = { action: sellerProposalAction, subjectType: 'occasion', subjectId: id };
  const receipt = await commandReceipt(db, ctx, identity, { nameEn });
  if (receipt.replayed) return receipt.result as GiftOccasion;
  const result = { id, nameEn, pending: true };
  try {
    await db.batch([
      ...offerGuard(db, ownsShop, [sellerId, ctx.actorId]),
      db.prepare('INSERT INTO occasions (id,slug,name_en,is_active,sort_order,created_at,updated_at) VALUES (?,?,?,0,1000,?,?)')
        .bind(id, id, nameEn, ctx.now, ctx.now),
      receipt.insert(result),
    ]);
  } catch (error) {
    await checkOwner();
    const retained = await find();
    if (retained) return retained;
    throw error;
  }
  return result;
}
