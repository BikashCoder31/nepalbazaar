import { captureOrderOfferSnapshot, type OrderOfferSnapshot } from '../products/offer-order-contract';
import { readOriginalBuyerLinePricing } from '../db/repositories/order-item-pricing-snapshots';
import type { PublicOfferSet } from '../products/public-offers';
import { matchingExchange } from '../products/product-promises';
import { offerGuard } from '../products/offer-support';
import { publicProductEligibility } from '../products/eligibility';
import { originalVoluntaryDeliveryTerms } from './priced-return-policy';
import { parseReturnPolicySnapshot } from './validation';

export type ExchangeChoice = { id: string; label: string; available: number; version: string; otherProduct?: boolean };
export type ExchangePreview = { choices: ExchangeChoice[]; deadline: number; deliveryPaisa: number;
  shopProduct?: boolean; variants?: boolean; unitPricePaisa?: number; expired?: boolean };
export type ExchangeSelection = Pick<ExchangeChoice,'id'|'version'>;
export type ExchangeReceipt = ExchangeSelection & {label:string; deadline:number; deliveryPaisa:number; sku:string;
  productId?:string; unitPricePaisa?:number};
type ExchangeTarget = ExchangeChoice & {sku:string; productId:string; publication?:{
  version:string; name:string; returnEligible:number; priceVersion:number|null;
}};

const day = 86_400_000;
const nepalOffset = (5 * 60 + 45) * 60_000;

// Same Nepal calendar days as the ordinary request window. A seal exception still needs manual review.
export function exchangeDeadline(deliveredAt: number, days: number) {
  return (Math.floor((deliveredAt + nepalOffset) / day) + days + 1) * day - nepalOffset - 1;
}

export function exchangeOptions(original: OrderOfferSnapshot, unitPrice: number, current: PublicOfferSet | null) {
  const terms = original.promises;
  if (!terms || terms.exchangeEligible !== 'yes' || !current || current.productId !== original.productId ||
      original.legacySelectionUnknown || current.companySellerName || !Number.isSafeInteger(unitPrice) ||
      original.baseUnit === null || original.unitsPerOffer === null) return [];
  const purchased = {selection:original.selection,pricePaisa:unitPrice,baseUnit:original.baseUnit,unitsPerOffer:original.unitsPerOffer};
  return current.offers.filter(offer => offer.id !== original.offerId && matchingExchange(terms,purchased,offer)).map(offer => ({
      id:offer.id, version:offer.versionId, label:offer.selection.map(value => value.name + ' · ' + value.value).join(' / '),
      available:offer.orderable ? offer.available : 0, sku:offer.sku,
    }));
}

// Call only after checking the receipt owner. A later listing edit cannot add a promise to an old order.
export async function readExchange(db:D1Database, itemId:string, now:number, options:{targetId?:string; previewDelivery?:number}={}) {
  const row = await db.prepare(`SELECT snap.snapshot_json AS snapshot, i.unit_price_paisa AS price, i.order_id AS orderId,
    i.product_id AS product, i.seller_id AS seller, o.return_policy_snapshot_json AS policy
    FROM order_items i JOIN orders o ON o.id=i.order_id
    JOIN order_item_offer_snapshots snap ON snap.order_item_id=i.id
    JOIN products p ON p.id=i.product_id AND p.seller_id=i.seller_id
    WHERE i.id=? AND i.fulfillment_status='delivered'`).bind(itemId)
    .first<{snapshot:string;price:number;orderId:string;product:string;seller:string;policy:string}>();
  if (!row) return null;
  const original = captureOrderOfferSnapshot(JSON.parse(row.snapshot));
  if (original.productId !== row.product || original.promises?.exchangeEligible !== 'yes' ||
      originalVoluntaryDeliveryTerms(row.policy)) return null;
  const policy = parseReturnPolicySnapshot(row.policy);
  if (!policy.changeOfMindEnabled || policy.generalRequestWindowDays < 0) return null;
  // order_items holds the seller's base amount. Compare the same customer price shown on the receipt.
  const prices = await readOriginalBuyerLinePricing(db,row.orderId);
  const unitPrice = prices?.get(itemId)?.customerUnitPaisa ?? row.price;
  if (!Number.isSafeInteger(unitPrice) || unitPrice <= 0 || original.legacySelectionUnknown) return null;
  const {getPublicOfferSet,shopExchangeOffers} = await import('../products/public-offers');
  const shopProduct = original.promises.exchangeShopProduct === 'yes';
  const variants = Boolean(original.promises.exchangeColours || original.promises.exchangeSizes);
  const choices: ExchangeTarget[] = [];
  const result = {product:row.product, seller:row.seller, days:policy.generalRequestWindowDays, shopProduct, variants,
    unitPricePaisa:unitPrice, choices, deliveryPaisa:0};
  // A request made in time can be reviewed later. Expired previews need no catalogue reads.
  if (options.previewDelivery && now > exchangeDeadline(options.previewDelivery,result.days)) return result;
  if (variants) {
    const current = await getPublicOfferSet(db,row.product,now);
    for (const choice of exchangeOptions(original,unitPrice,current)) {
      const label = shopProduct ? original.productName + ' / ' + choice.label : choice.label;
      choices.push({...choice,label,productId:row.product});
    }
  }
  if (shopProduct && (!options.targetId || !choices.some(choice=>choice.id===options.targetId))) {
    const listings = await shopExchangeOffers(db,row.seller,row.product,unitPrice,now,options.targetId);
    for (const listing of listings) choices.push(listing);
  }
  return result;
}

export async function exchangePreview(db:D1Database,itemId:string,deliveredAt:number,now:number):Promise<ExchangePreview|null> {
  if (deliveredAt <= 0 || deliveredAt > now) return null;
  const offer = await readExchange(db,itemId,now,{previewDelivery:deliveredAt});
  if (!offer) return null;
  const deadline = exchangeDeadline(deliveredAt,offer.days);
  const choices = offer.choices.map(({id,label,available,version,productId}) => ({
    id,label,available,version,...(productId !== offer.product ? {otherProduct:true} : {}),
  }));
  return {choices, deadline, deliveryPaisa:offer.deliveryPaisa, expired:now > deadline, variants:offer.variants,
    ...(offer.shopProduct ? {shopProduct:true,unitPricePaisa:offer.unitPricePaisa} : {})};
}

export const exchangeChanged = 'That exchange is no longer available. Reload the order to see the latest choices or ask for help.';

export async function checkExchange(db:D1Database,itemId:string,selection:ExchangeSelection,quantity:number,now:number) {
  if (!selection.id || !selection.version || !Number.isSafeInteger(quantity) || quantity < 1) return null;
  const offer = await readExchange(db,itemId,now,{targetId:selection.id});
  const choice = offer?.choices.find(item => item.id === selection.id && item.version === selection.version);
  if (!offer || !choice || choice.available < quantity) return null;
  const guards = [
    ...offerGuard(db,`EXISTS(SELECT 1 FROM product_offer_current c JOIN offer_stock s ON s.offer_id=c.offer_id
      JOIN product_offer_heads h ON h.product_id=c.product_id AND h.current_version_id=c.version_id
      WHERE c.product_id=? AND c.offer_id=? AND c.version_id=? AND s.available>=?
        AND s.confirmed_at IS NOT NULL AND s.paused=0 AND s.needs_reconfirmation=0)`,[choice.productId,choice.id,choice.version,quantity]),
    ...offerGuard(db,`EXISTS(SELECT 1 FROM products p WHERE p.id=? AND p.seller_id=? AND ${publicProductEligibility('p',now)})`,[choice.productId,offer.seller]),
  ];
  if (choice.publication) {
    const {version,name,returnEligible,priceVersion} = choice.publication;
    guards.push(...offerGuard(db,`EXISTS(SELECT 1 FROM products p
      JOIN product_publication_heads pub ON pub.product_id=p.id
      WHERE p.id=? AND p.id<>? AND p.name_en=? AND p.return_eligible=? AND pub.current_version_id=?)`,
      [choice.productId,offer.product,name,returnEligible,version]));
    if (priceVersion !== null) guards.push(...offerGuard(db,`COALESCE((SELECT MAX(version) FROM business_setting_versions
      WHERE setting_key='price_addition_policy' AND status='published'),0)=?`,[priceVersion]));
    const {sellerOrderReadinessGuards} = await import('../sellers/order-readiness-guards');
    guards.push(...await sellerOrderReadinessGuards(db,offer.seller,now));
  }
  const {id,version,label,sku} = choice;
  return {guards,product:choice.productId,selection:{id,version,label,sku,deliveryPaisa:offer.deliveryPaisa,
    ...(offer.shopProduct ? {productId:choice.productId,unitPricePaisa:offer.unitPricePaisa} : {})},days:offer.days};
}

// Read a string, without JSON quotes, on both supported databases.
export function exchangeTextFunction(db:D1Database) {
  return (db as D1Database & {dialect?:string}).dialect === 'mariadb' ? 'JSON_VALUE' : 'json_extract';
}

// The return's original command receipt is immutable. Never read a target SKU from buyer or staff notes.
export function exchangeReceiptSql() { return `(SELECT a.command_result_json FROM audit_logs a
  WHERE a.subject_type='return_request' AND a.subject_id=return_requests.id AND a.action='return.customer.requested'
    AND a.request_id=return_requests.created_request_id AND a.command_key IS NOT NULL LIMIT 1)`; }
export async function savedExchange(db:D1Database,caseId:string):Promise<ExchangeReceipt|null> {
  const row = await db.prepare(`SELECT ${exchangeReceiptSql()} AS receipt FROM return_requests WHERE id=?`)
    .bind(caseId).first<{receipt:string|null}>();
  return row?.receipt ? JSON.parse(row.receipt).exchange : null;
}
