import { getEffectiveBusinessSetting } from '../db/repositories/business-settings';
import { listActiveCategories } from '../db/repositories/products';
import type { SellerCenterAccess } from '../db/repositories/seller-center-access';
import { CategoryContractError } from './category-contracts';
import { closedIntakeFields, intakeCommand, intakeId } from './intake-http';
import { listingAiConfig, privateListingText, suggestListing } from './listing-ai-provider';
import { reserveListingAi } from './listing-ai-usage';
import { offerGuard } from './offer-support';

export { listingAiConfig, type ListingAiSuggestions } from './listing-ai-provider';
export { listingAiUsage } from './listing-ai-usage';

type Owner = Pick<SellerCenterAccess, 'sellerId' | 'userId' | 'authSubject'>;
type Draft = { draftId: string; versionId: string; revision: string };
const unavailable = 'AI help is unavailable. You can keep writing by hand.';
const stale = 'The draft changed. Check your saved answers before asking again.';
const wrongOwner = 'Sign in as the owner of this shop to ask for listing help.';

// Managed makers and applicants use the customer role while preparing
// private drafts. A registered, approved shop must retain its seller role.
const ownerSql = `SELECT s.id AS shop,u.id AS actor,u.auth_subject AS subject
  FROM seller_profiles s JOIN users u ON u.id=s.user_id
  WHERE s.id=? AND u.id=? AND u.auth_subject=? AND u.status='active'
  AND s.status IN ('draft','submitted','under_review','needs_changes','approved')
  AND EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=u.id
    AND (r.role='seller' OR (r.role='customer' AND s.status<>'approved')))
  AND NOT EXISTS(SELECT 1 FROM seller_restrictions r WHERE r.seller_id=s.id
    AND (r.mode='disabled' OR (r.mode='suspended' AND r.suspended_until>?)))`;
const ownerValues = (owner: Owner, now: number) => [owner.sellerId, owner.userId, owner.authSubject, now];

async function ownerAllowed(db: D1Database, owner: Owner, now: number) {
  if (!owner.sellerId) return false;
  const row = await db.prepare(ownerSql).bind(...ownerValues(owner, now))
    .first<{ shop: string; actor: string; subject: string }>();
  return row?.shop === owner.sellerId && row.actor === owner.userId && row.subject === owner.authSubject;
}

async function switchVersion(db: D1Database, now: number) {
  const setting = await getEffectiveBusinessSetting(db, 'seller_listing_ai_enabled', now);
  return setting.value ? setting.versionId : null;
}

export async function listingAiAvailable(db: D1Database, owner: Owner) {
  const now = Date.now();
  return Boolean(listingAiConfig() && await switchVersion(db, now) && await ownerAllowed(db, owner, now));
}

const draftSql = `SELECT d.id,d.revision,d.category_id AS categoryId,v.id AS versionId
  FROM product_intake_drafts d
  LEFT JOIN product_intake_workspace_heads h ON h.draft_id=d.id
  LEFT JOIN product_intake_workspace_versions v ON v.id=h.version_id AND v.draft_id=d.id AND v.revision=d.revision
  WHERE d.id=? AND d.owner_id=? AND d.seller_id=?`;

async function currentDraft(db: D1Database, owner: Owner, draft: Draft, expectedSwitch?: string, categoryId?: string) {
  const now = Date.now();
  const [version, allowed, row, categories] = await Promise.all([
    switchVersion(db, now), ownerAllowed(db, owner, now),
    db.prepare(draftSql).bind(draft.draftId, owner.userId, owner.sellerId)
      .first<{ id: string; revision: number; versionId: string | null; categoryId: string | null }>(),
    listActiveCategories(db),
  ]);
  if (!allowed || row?.id !== draft.draftId) throw new CategoryContractError(wrongOwner, 403);
  if (!version || (expectedSwitch !== undefined && expectedSwitch !== version)) throw new CategoryContractError(unavailable);
  if (String(row.revision) !== draft.revision || row.versionId !== draft.versionId) throw new CategoryContractError(stale);
  if ([row.categoryId, categoryId].some(id => id != null && !categories.some(c => c.id === id))) {
    throw new CategoryContractError('This category is no longer available. Choose one from the current list.');
  }
  return { version, categories };
}

const common = ['action', 'requestId', 'expectedRevision', 'draftId', 'versionId'];

export async function handleListingAi(db: D1Database, owner: Owner, request: Request,
  body: Record<string, unknown>, media: () => R2Bucket) {
  const ctx = intakeCommand(body, owner.userId, request);
  if (!owner.sellerId) throw new CategoryContractError(wrongOwner, 403);
  if (!intakeId(body.draftId) || !intakeId(body.versionId) || ctx.expectedRevision === null) {
    throw new CategoryContractError('Save this draft before asking for suggestions.', 400);
  }
  const draft = { draftId: body.draftId, versionId: body.versionId, revision: ctx.expectedRevision };
  const config = listingAiConfig();
  if (!config) throw new CategoryContractError(unavailable, 503);
  if (body.action === 'check') {
    closedIntakeFields(body, [...common, 'settingVersion', 'categoryId']);
    if (!intakeId(body.settingVersion) || (body.categoryId !== undefined && !intakeId(body.categoryId))) {
      throw new CategoryContractError('Ask again before choosing suggestions.', 400);
    }
    await currentDraft(db, owner, draft, body.settingVersion, body.categoryId);
    return { ok: true };
  }
  closedIntakeFields(body, [...common, 'notes', 'includeCover', 'coverId']);
  if (body.action !== 'suggest' || typeof body.notes !== 'string' || !body.notes.trim() || body.notes.length > 1000) {
    throw new CategoryContractError('Write a few product facts in 1 to 1,000 characters.', 400);
  }
  const notes = body.notes.trim();
  if (privateListingText(notes)) {
    throw new CategoryContractError('Remove contact details, links and private information. Only include product facts.', 400);
  }
  const share = body.includeCover === true && intakeId(body.coverId);
  if (!share && (body.coverId !== undefined || body.includeCover !== undefined)) {
    throw new CategoryContractError('Tick the photo box to include just the saved cover, or send your notes alone.', 400);
  }
  const { version, categories } = await currentDraft(db, owner, draft);
  let cover: string | undefined;
  if (share && intakeId(body.coverId)) {
    const { listingAiCover } = await import('./listing-ai-cover');
    cover = await listingAiCover(db, media(), { ...draft, ownerId: owner.userId, coverId: body.coverId });
  }
  if (request.signal.aborted) throw new CategoryContractError(unavailable);
  // Check again in the same batch as the quota reservation. Reading and
  // stripping a large photo may take long enough for the draft or switch to change.
  const now = Date.now();
  const guards = offerGuard(db, `EXISTS(${ownerSql})
    AND EXISTS(${draftSql} AND d.revision=? AND v.id=?
      AND (d.category_id IS NULL OR EXISTS(SELECT 1 FROM categories c WHERE c.id=d.category_id AND c.is_active=1)))
    AND (SELECT id FROM business_setting_versions WHERE setting_key='seller_listing_ai_enabled'
      AND status='published' AND effective_from<=? AND (effective_until IS NULL OR effective_until>?)
      ORDER BY effective_from DESC,version DESC LIMIT 1)=?`,
  [...ownerValues(owner, now), draft.draftId, owner.userId, owner.sellerId, draft.revision, draft.versionId, now, now, version]);
  const usage = await reserveListingAi(db, owner.sellerId, ctx.requestId, now, guards);
  const suggestions = await suggestListing({ config, notes, cover, categories, signal: request.signal }).catch(() => null);
  if (!suggestions) {
    await usage.recordError();
    throw new CategoryContractError(unavailable, 503);
  }
  const current = await currentDraft(db, owner, draft, version, suggestions.categoryId);
  if (request.signal.aborted || (suggestions.categoryId &&
    categories.find(c => c.id === suggestions.categoryId)?.nameEn !== current.categories.find(c => c.id === suggestions.categoryId)?.nameEn)) {
    throw new CategoryContractError(stale);
  }
  return { suggestions, settingVersion: version };
}
