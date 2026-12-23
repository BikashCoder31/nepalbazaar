import { ncmParcelPrice, ncmWeightTariff, type NcmWeightTariff } from './ncm-weight-price';
import { offerPackedWeightGrams, type OfferDraft } from '../products/offer-contracts';
import { MAX_CART_LINES } from '../cart/storage';
import { normalizeDistrict } from '../checkout/nepal-address';
import type { NcmDeliveryQuote } from '../checkout/reviewed-quote';
import { NcmApiError, ncmApiConfiguration, ncmConnectionFingerprint } from '../shipping/nepal-can-move';
import { activeNcmConnection, ncmSchemaAvailable, suggestNcmBranch, ncmTransactionGuard } from './ncm-settings';
import { locationFields, pickupContact, pickupFingerprint, type PickupLocation } from './ncm-pickup';
import { reserveNcmUsage } from './ncm-usage';

type ParcelLine = { sellerId: string; productId: string; quantity: number; offerId?: string | null; offerVersionId?: string | null };
type Destination = { district: string; municipality: string; locality: string };
export type NcmQuoteReason = 'address' | 'bag' | 'pickup' | 'courier';
export class NcmQuoteError extends Error {
  constructor(message: string, readonly reason: NcmQuoteReason = 'courier', readonly sellerIds: string[] = []) {
    super(message);
  }
}
const unavailable = 'We could not get a delivery fee from Nepal Can Move. Try again in a moment. If you still need help, contact us before you pay.';
const activePartner = "LOWER(TRIM(name))='nepal can move' AND status='in_use' AND booking_mode='api'";

// Check only the connection and cash flag here. The branch directory belongs to
// the full quote. Count all active partners, even one with no settings yet.
async function canCollectCod(db: D1Database, runtime: unknown) {
  try {
    const config = ncmApiConfiguration(runtime);
    if (!config) return false;
    const {results} = await db.prepare(`SELECT p.collects_cod AS collectsCod, n.connection_fingerprint AS fingerprint,
      n.delivery_type AS deliveryType, n.connected_at AS connectedAt FROM delivery_partners p
      LEFT JOIN ncm_partner_settings n ON n.partner_id=p.id WHERE ${activePartner} LIMIT 2`)
      .all<{collectsCod:number; fingerprint:string|null; deliveryType:string|null; connectedAt:number|null}>();
    const partner = results[0];
    return results.length === 1 && Number(partner.collectsCod) === 1 && partner.connectedAt != null &&
      partner.deliveryType === 'Door2Door' && partner.fingerprint === await ncmConnectionFingerprint(config);
  } catch {
    return false;
  }
}

// Missing credentials must not switch an automatic order to district pricing.
// Manual courier installations and the separate test-only demo retain their own rules.
export function ncmRateCheckout(runtime: unknown, deliveryTest = false) {
  // Keep the usual delivery prices for other shops during the one-order test.
  if (process.env.FONEPAY_CHECKOUT_MODE === 'restricted-delivery' && !deliveryTest) return undefined;
  const env = runtime as { NCM_AUTO_BOOK_STAFF_ID?: string; NCM_API_TOKEN?: string; NCM_API_BASE_URL?: string } | null;
  if (!env?.NCM_AUTO_BOOK_STAFF_ID && !env?.NCM_API_TOKEN && !env?.NCM_API_BASE_URL) return undefined;
  return {
    kind: 'ncm' as const,
    canCollectCod: (db: D1Database) => canCollectCod(db, runtime),
    quote: (db: D1Database, ids: readonly string[], destination: Destination, requireCod = false,
      lines?: readonly ParcelLine[]) => quote(db, runtime, ids, destination, requireCod, lines),
  };
}

export type NcmRateCheckout = NonNullable<ReturnType<typeof ncmRateCheckout>>;

// One packed weight per sellable item or pack. Stock and pieces per pack
// are not multipliers. A shop shares one parcel across all its cart lines.
async function parcelWeights(db: D1Database, ids: string[], lines: readonly ParcelLine[] | undefined, tariff: NcmWeightTariff) {
  const badBag = () => new NcmQuoteError('Your bag changed. Check the items and try again.', 'bag');
  if (!lines?.length || lines.length > MAX_CART_LINES || lines.some(line =>
    !line.productId || !ids.includes(line.sellerId) || !Number.isSafeInteger(line.quantity) || line.quantity < 1))
    throw badBag();
  const productIds = [...new Set(lines.map(line => line.productId))];
  const { results } = await db.prepare(`SELECT id, seller_id AS sellerId, packed_weight_grams AS grams
    FROM products WHERE id IN (${productIds.map(() => '?').join(',')})`).bind(...productIds)
    .all<{ id: string; sellerId: string; grams: number | null }>();
  const products = new Map(results.map(row => [row.id, row]));
  // Read the selected choice from the live listing. Cart snapshots can predate
  // an audited correction, and a missing choice must never use another weight.
  const offerIds = [...new Set(lines.flatMap(line => line.offerId ? [line.offerId] : []))];
  const choices = offerIds.length ? (await db.prepare(`SELECT c.product_id AS productId, c.offer_id AS id,
      c.version_id AS versionId, c.offer_json AS offer
    FROM product_offer_current c JOIN product_offer_heads h
      ON h.product_id=c.product_id AND h.current_version_id=c.version_id
    WHERE c.offer_id IN (${offerIds.map(() => '?').join(',')})`).bind(...offerIds)
    .all<{ productId: string; id: string; versionId: string; offer: string }>()).results : [];
  const byOffer = new Map(choices.map(row => [row.id, row]));
  const totals = new Map<string, number>();
  const missing = new Set<string>();
  for (const line of lines) {
    const row = products.get(line.productId);
    if (!row || row.sellerId !== line.sellerId) throw badBag();
    let choice: Pick<OfferDraft, 'packedWeightGrams'> = {};
    if (line.offerId != null || line.offerVersionId != null) {
      const selected = line.offerId && byOffer.get(line.offerId);
      if (!selected || selected.productId !== line.productId || selected.versionId !== line.offerVersionId) throw badBag();
      const offer = JSON.parse(selected.offer) as OfferDraft;
      if (!offer.included || offer.id !== line.offerId || offer.browseOnly) throw badBag();
      choice = offer;
    }
    const grams = offerPackedWeightGrams(choice, row.grams);
    if (grams === null) {
      missing.add(row.sellerId);
      continue;
    }
    const total = (totals.get(row.sellerId) ?? 0) + grams * line.quantity;
    if (!Number.isSafeInteger(total)) throw badBag();
    totals.set(row.sellerId, total);
  }
  if (missing.size) throw new NcmQuoteError(
    'The shop needs to save the packed weight. Ask us for help or remove the items from this shop and try again.', 'bag', [...missing]);
  if (totals.size !== ids.length) throw badBag();
  const heavy = ids.filter(id => totals.get(id)! > tariff.maxGrams);
  if (heavy.length) throw new NcmQuoteError(
    `One shop’s parcel is over ${tariff.maxGrams / 1000} kg. Choose fewer items from that shop or ask us for help.`, 'bag', heavy);

  // Lock the same weights and owners in the order transaction. A seller may
  // have edited a product while checkout was waiting for a live route price.
  const guards = () => [...ncmTransactionGuard(db,
    `(SELECT COUNT(*) FROM products WHERE ${results.map(() =>
      '(id=? AND seller_id=? AND COALESCE(packed_weight_grams,-1)=?)').join(' OR ')})=?`,
    ...results.flatMap(row => [row.id, row.sellerId, row.grams ?? -1]), productIds.length),
    ...(choices.length ? ncmTransactionGuard(db,
      `(SELECT COUNT(*) FROM product_offer_current c JOIN product_offer_heads h
        ON h.product_id=c.product_id AND h.current_version_id=c.version_id
        WHERE ${choices.map(() => '(c.offer_id=? AND c.product_id=? AND c.version_id=? AND c.offer_json=?)').join(' OR ')})=?`,
      ...choices.flatMap(row => [row.id, row.productId, row.versionId, row.offer]), choices.length) : []),
  ];
  return { totals, guards, tariff };
}

async function quote(db: D1Database, runtime: unknown, sellerIds: readonly string[], address: Destination,
    requireCod: boolean, lines?: readonly ParcelLine[]) {
  const ids = [...new Set(sellerIds)].sort();
  const district = normalizeDistrict(address.district);
  if (!district) throw new NcmQuoteError('Check the district in your delivery address.', 'address');
  if (!ids.length || ids.length > MAX_CART_LINES) throw new NcmQuoteError('Check your bag before you continue.', 'bag');
  if (!await ncmSchemaAvailable(db)) throw new NcmQuoteError(unavailable);
  const partners = await db.prepare(`SELECT id FROM delivery_partners WHERE ${activePartner} LIMIT 2`).all<{id:string}>();
  if (partners.results.length !== 1) throw new NcmQuoteError(unavailable);
  const partnerId = partners.results[0].id;
  const connection = await activeNcmConnection(db, partnerId, runtime);
  if (!connection || connection.settings.deliveryType !== 'Door2Door') throw new NcmQuoteError(unavailable);
  if (requireCod && !connection.partner.collectsCod)
    throw new NcmQuoteError('Cash on delivery is unavailable. Reload checkout to see other payment options.');
  const { settings, client } = connection;
  if (!settings.branches.length)
    throw new NcmQuoteError('Hastabazaar needs to refresh the delivery areas. Keep your address as it is and contact us for help.');
  const destinationBranch = suggestNcmBranch(settings.branches, { ...address, district });
  if (!destinationBranch)
    throw new NcmQuoteError('We could not find one delivery area for this address. Check your district, town and tole. If they are right, ask us for help.', 'address');
  const { results } = await db.prepare(`SELECT s.id AS sellerId,${locationFields}
    FROM seller_profiles s JOIN seller_operational_addresses a ON a.seller_id=s.id AND a.purpose='pickup'
    JOIN ncm_pickup_branches m ON m.pickup_address_id=a.id AND m.address_updated_at=a.updated_at AND m.partner_id=?
    WHERE s.id IN (${ids.map(() => '?').join(',')})`).bind(partnerId, ...ids).all<PickupLocation>();
  const duplicates = new Set<string>();
  const bySeller = new Map<string, PickupLocation>();
  for (const row of results) {
    if (bySeller.has(row.sellerId)) duplicates.add(row.sellerId);
    bySeller.set(row.sellerId, row);
  }
  const affected = ids.filter(id => {
    const row = bySeller.get(id);
    return !row || duplicates.has(id) || !pickupContact(row) || !settings.assignedBranches.includes(row.pickupBranch);
  });
  if (affected.length || results.length !== ids.length || bySeller.size !== ids.length)
    throw new NcmQuoteError('Hastabazaar needs to check the shop’s pickup address, phone or courier branch. Keep your address as it is. Contact us for help or remove the affected items from your bag.', 'pickup', affected);

  let parcels;
  try {
    const tariff = ncmWeightTariff(runtime);
    parcels = tariff ? await parcelWeights(db, ids, lines, tariff) : undefined;
  } catch (error) {
    if (error instanceof NcmQuoteError) throw error;
    throw new NcmQuoteError('Hastabazaar needs to check the delivery price settings. Please contact us before you pay.');
  }

  // A rate lookup depends on the route. Even if two shops use one branch,
  // allocate one full returned rate to each independent pickup.
  const branches = [...new Set(results.map(row => row.pickupBranch))];
  if (!await reserveNcmUsage(db, 'view', branches.length, Date.now())) throw new NcmQuoteError(unavailable);
  const rates = new Map<string, number>();
  try {
    await Promise.all(branches.map(async origin => {
      rates.set(origin, await client.shippingRate(origin, destinationBranch, 'Door2Door'));
    }));
  } catch (error) {
    if (error instanceof NcmApiError) throw new NcmQuoteError(unavailable);
    throw error;
  }
  const quotes: NcmDeliveryQuote[] = ids.map(sellerId => {
    const originBranch = bySeller.get(sellerId)!.pickupBranch;
    const basePaisa = rates.get(originBranch)!;
    if (!parcels) return { sellerId, originBranch, destinationBranch, amountPaisa: basePaisa };
    const packedWeightGrams = parcels.totals.get(sellerId)!;
    try {
      return { sellerId, originBranch, destinationBranch, packedWeightGrams, basePaisa,
        amountPaisa: ncmParcelPrice(basePaisa, packedWeightGrams, parcels.tariff) };
    } catch {
      throw new NcmQuoteError(unavailable);
    }
  });
  const deliveryPaisa = quotes.reduce((sum, row) => sum + row.amountPaisa, 0);
  if (!Number.isSafeInteger(deliveryPaisa)) throw new NcmQuoteError(unavailable);
  const shipments = await Promise.all(quotes.map(async row => ({
    ...row, pickupFingerprint: await pickupFingerprint(bySeller.get(row.sellerId)!),
  })));
  return {
    quotes, deliveryPaisa, snapshot: { partnerId, deliveryType: settings.deliveryType, shipments },
    guards: () => [
      ...(parcels?.guards() ?? []),
      ...ncmTransactionGuard(db, `EXISTS(SELECT 1 FROM ncm_partner_settings n JOIN delivery_partners p ON p.id=n.partner_id
        WHERE p.id=? AND p.status='in_use' AND p.booking_mode='api' AND LOWER(TRIM(p.name))='nepal can move'
        ${requireCod ? `AND p.collects_cod=1 AND (SELECT COUNT(*) FROM delivery_partners WHERE ${activePartner})=1` : ''}
        AND n.revision=? AND n.connection_fingerprint=? AND n.connected_at IS NOT NULL AND n.delivery_type='Door2Door')`,
        partnerId, settings.revision, settings.fingerprint),
      ...results.flatMap(row => ncmTransactionGuard(db, `EXISTS(SELECT 1 FROM seller_operational_addresses a
        JOIN seller_profiles s ON s.id=a.seller_id JOIN ncm_pickup_branches m ON m.pickup_address_id=a.id
        WHERE a.purpose='pickup' AND a.id=? AND a.seller_id=? AND a.updated_at=? AND a.locality=? AND s.support_phone=?
        AND m.address_updated_at=a.updated_at AND m.partner_id=? AND m.branch=?)`,
        row.pickupId, row.sellerId, row.pickupUpdatedAt, row.locality, row.supportPhone, partnerId, row.pickupBranch)),
    ],
  };
}
