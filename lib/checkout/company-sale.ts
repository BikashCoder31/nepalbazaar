import { companyDetails } from '../content/company-details';
import { getManagedTermsOffers } from '../managed-commerce/accepted-terms';
import { liveDigest, managedLiveAuthority } from '../managed-commerce/live-activation-support';
import { readManagedLiveFinancialReadiness, type ManagedLiveIssuer } from '../managed-commerce/live-billing';
import { COMPANY_SALE_PRICE } from '../payments/company-owned';
import { offerGuard } from '../products/offer-support';
import { offerMoney } from '../products/offer-contracts';
import { priceApprovedVariant, readPricingPolicy } from '../products/variant-pricing';
import { verifiedIdentityAtCommitSql } from '../sellers/protected-change-policy';
import { commandReceipt, type CommandContext } from '../workflows/contracts';
import { checkoutCommitClock } from './commit-policy-guards';
import { companySaleSourceSql, companySaleTarget, currentCompanySaleSql } from './company-sale-sql';
import type { NcmDeliveryQuote } from './reviewed-quote';

interface Selection {
  sellerId: string; productId: string; buyerId: string;
  offerId: string; offerVersionId: string; publicVersionId: string;
}
interface OwnershipReview extends Selection {
  financialScopeId: string;
  evidenceReference: string;
  evidenceDigest: string;
  companyOwnsStock: boolean;
  noMakerShare: boolean;
}
type ReviewContext = Omit<CommandContext, 'expectedRevision'>;
const day = 24 * 60 * 60 * 1000;
const checkedId = (id: unknown) => typeof id === 'string' && /^[a-zA-Z0-9:_./-]{1,191}$/.test(id);
const invalid = () => new Error('Review who owns the item, who can buy it and the approved company invoice.');

async function invoiceSource(db: D1Database, sellerId: string, financialScopeId: string, now: number) {
  const { current } = await getManagedTermsOffers(db, sellerId, now);
  const entityReference = current.snapshot.companyAccount.entityReference;
  const companyScopeDigest = await liveDigest({company: current.snapshot.company, entityReference});
  const { scope, guards } = await readManagedLiveFinancialReadiness(db, {
    sellerId, financialScopeId, companyEntityReference: entityReference, companyScopeDigest,
  }, now);
  if (!scope || scope.seriesPrefix !== 'HB' || scope.seriesVersion !== 'HB-V1' ||
      scope.openingNumber !== 1 || entityReference !== companyDetails.entityReference) throw invalid();
  const issuer = JSON.parse(scope.issuerSnapshotJson) as ManagedLiveIssuer;
  if (issuer.taxMode !== 'PAN' || issuer.taxRegistrationNumber !== companyDetails.pan ||
      issuer.address !== companyDetails.registeredOffice || issuer.legalName !== companyDetails.legalName ||
      issuer.phone !== current.snapshot.companyAccount.contactPhone) throw invalid();
  const clock = checkoutCommitClock(db);
  guards.push(...offerGuard(db, `COALESCE((SELECT id FROM business_setting_versions
    WHERE setting_key='managed_maker_company_account' AND status='published'
      AND effective_from<=${clock} AND (effective_until IS NULL OR effective_until>${clock})
    ORDER BY effective_from DESC,version DESC LIMIT 1),'')=?`, [current.settingVersionIds.account ?? '']));
  return { guards, entityReference };
}

// Private staff command only. The approval must refer to the reviewed ownership
// record for this exact item. No activation or independent maker clearance is written.
export async function approveCompanySale(db: D1Database, ctx: ReviewContext, input: OwnershipReview): Promise<string> {
  if (![ctx.actorId,ctx.requestId,input.sellerId,input.productId,input.offerId,input.offerVersionId,
      input.publicVersionId,input.buyerId,input.financialScopeId].every(checkedId) ||
      !Number.isSafeInteger(ctx.now) || ctx.now <= 0 || input.companyOwnsStock !== true || input.noMakerShare !== true ||
      typeof input.evidenceReference !== 'string' || input.evidenceReference.trim().length < 10 ||
      input.evidenceReference.length > 191 || /[\p{Cc}<>]/u.test(input.evidenceReference) ||
      !/^[a-f0-9]{64}$/.test(input.evidenceDigest) || input.buyerId === ctx.actorId) throw invalid();
  const authority = await managedLiveAuthority(db, ctx.actorId, input.sellerId);
  const receipt = await commandReceipt(db, {...ctx, expectedRevision:null}, {
    action:'company_sale.approve', subjectType:'product', subjectId:input.productId,
    auditReason:'One company-owned item. The company keeps the product proceeds. No maker share.',
  }, input);
  if (receipt.replayed) return String(receipt.result);
  const { guards } = await invoiceSource(db, input.sellerId, input.financialScopeId, ctx.now);
  const source = await db.prepare(`SELECT s.user_id AS ownerId, oc.offer_json AS offerJson
    FROM products p JOIN seller_profiles s ON s.id=p.seller_id
    JOIN product_offer_current oc ON oc.product_id=p.id
    JOIN offer_stock stock ON stock.offer_id=oc.offer_id
    WHERE p.id=? AND p.seller_id=? AND oc.offer_id=? AND oc.version_id=?
      AND stock.available=1 AND stock.paused=0 AND stock.needs_reconfirmation=0`)
    .bind(input.productId,input.sellerId,input.offerId,input.offerVersionId)
    .first<{ownerId:string;offerJson:string}>();
  if (!source || source.ownerId === input.buyerId ||
      offerMoney(JSON.parse(source.offerJson).price) !== COMPANY_SALE_PRICE.sellerBasePaisa) throw invalid();
  const pricing = await readPricingPolicy(db);
  if (priceApprovedVariant(COMPANY_SALE_PRICE.sellerBasePaisa, true, pricing.mode).customerUnitPaisa !==
      COMPANY_SALE_PRICE.customerUnitPaisa) throw invalid();
  const id = crypto.randomUUID();
  await db.batch([...authority, ...guards, db.prepare(`INSERT INTO company_sale_permits
      (id,seller_id,owner_id,product_id,offer_id,offer_version_id,public_version_id,buyer_id,
       financial_scope_id,approved_by,approved_at,expires_at,evidence_reference,evidence_digest,request_id)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(id,input.sellerId,source.ownerId,input.productId,
      input.offerId,input.offerVersionId,input.publicVersionId,input.buyerId,input.financialScopeId,
      ctx.actorId,ctx.now,ctx.now+day,input.evidenceReference,input.evidenceDigest,ctx.requestId),
    ...offerGuard(db,`EXISTS(SELECT 1 FROM products p WHERE p.id=? AND ${companySaleSourceSql('p',ctx.now)})`,
      [input.productId]), receipt.insert(id)]);
  return id;
}

export async function revokeCompanySale(db: D1Database, ctx: ReviewContext,
  input: {sellerId:string; permitId:string; reason:string}) {
  if (!checkedId(input.permitId) || typeof input.reason !== 'string' || input.reason.trim().length < 10 ||
      input.reason.length > 191 || /[\p{Cc}<>]/u.test(input.reason)) throw invalid();
  const authority = await managedLiveAuthority(db,ctx.actorId,input.sellerId);
  const receipt = await commandReceipt(db,{...ctx,expectedRevision:null},{
    action:'company_sale.revoke', subjectType:'company_sale_permit', subjectId:input.permitId, auditReason:input.reason,
  },input);
  if (receipt.replayed) return;
  await db.batch([...authority,
    ...offerGuard(db,`EXISTS(SELECT 1 FROM company_sale_permits p WHERE p.id=? AND p.seller_id=?
      AND NOT EXISTS(SELECT 1 FROM company_sale_lines l WHERE l.permit_id=p.id))`,[input.permitId,input.sellerId]),
    db.prepare('INSERT INTO company_sale_revocations(permit_id,revoked_by,revoked_at,reason) VALUES(?,?,?,?)')
      .bind(input.permitId,ctx.actorId,ctx.now,input.reason), receipt.insert({revoked:true})]);
}

export async function readCompanySale(db:D1Database, line:Selection, now:number) {
  const target = companySaleTarget();
  if (!target || target.productId !== line.productId || target.sellerId !== line.sellerId ||
      target.buyerId !== line.buyerId) return null;
  const sql = `SELECT permit.id,permit.financial_scope_id AS financialScopeId,
      approved.original_order_id AS originalOrderId
    FROM company_sale_permits permit JOIN products p ON p.id=permit.product_id
    LEFT JOIN company_sale_replacements approved ON approved.permit_id=permit.id
    WHERE permit.seller_id=? AND permit.product_id=? AND permit.buyer_id=?
    AND permit.offer_id=? AND permit.offer_version_id=? AND permit.public_version_id=?
    AND ${currentCompanySaleSql('p',now)}`;
  const values = [line.sellerId,line.productId,line.buyerId,line.offerId,line.offerVersionId,line.publicVersionId];
  const permit = await db.prepare(sql).bind(...values).first<{id:string;financialScopeId:string;originalOrderId:string|null}>();
  if (!permit) return null;
  const {guards,entityReference} = await invoiceSource(db,line.sellerId,permit.financialScopeId,now);
  const clock = checkoutCommitClock(db);
  guards.push(...offerGuard(db,`EXISTS(${sql} AND permit.id=? AND permit.approved_at<=${clock}
    AND permit.expires_at>${clock} AND COALESCE(approved.original_order_id,'')=?
    AND ${verifiedIdentityAtCommitSql(db,'permit.seller_id')})`,[...values,permit.id,permit.originalOrderId ?? '']));
  return { ...permit, guards, entityReference };
}

export function matchesCompanyDelivery(quote:NcmDeliveryQuote | undefined, sellerId:string,
  address:{district:string;municipality:string}, total:number) {
  return quote?.originBranch === 'BIRGUNJ' && quote.destinationBranch === 'BIRGUNJ' &&
    quote.sellerId === sellerId && quote.amountPaisa === COMPANY_SALE_PRICE.deliveryPaisa &&
    total === COMPANY_SALE_PRICE.maximumPaisa && /^parsa$/i.test(address.district.trim()) &&
    /^birg(?:unj|anj)(?: metropolitan(?: city)?| municipality)?$/i.test(address.municipality.trim());
}
