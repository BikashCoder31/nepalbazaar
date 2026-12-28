import {withPublicPromises} from './product-promises';
import {productDetailKeys,type ProductDetailAnswers} from './category-fields';
import {publicProductEligibility,publicProductVisibility} from './eligibility';
import { companyOfferForBuyer, isCompanyBuyer, type CompanyOffer } from './buyer-eligibility';
import { COMPANY_SALE_PRICE } from '../payments/company-owned';
import {currentProductMediaSql,currentProductMediaOrder} from './publication-media';
import {getSellerReadiness} from '../sellers/readiness';
import {packedWeightSchemaAvailable} from '../shipping/packed-weight-storage';
import {offerMoney,offerPackedWeightGrams,physicalOfferIdentity,type OfferDraft,type OfferMatrix} from './offer-contracts';
import {publicPricePreview} from './price-guidance';
import {priceApprovedVariant,readPricingPolicy,variantPricingMode,variantPricingPublishedOfferSql,type VARIANT_PRICING_RULE_VERSION} from './variant-pricing';
import { summarizePublicOffers } from './offer-price-display';
import type { PricingMode } from './price-additions';
import type { publicCatalogueQuery } from './public-catalogue-query';
export { summarizePublicOffers } from './offer-price-display';

export interface PublicOffer {
 id:string;versionId:string;sku:string;selection:{axisId:string;valueId:string;name:string;value:string}[];
 pricePaisa:number;compareAtPricePaisa:number|null;mediaId:string|null;available:number;orderable:boolean;
 pricingRuleVersion?:typeof VARIANT_PRICING_RULE_VERSION;packedWeightGrams?:number|null;hasMatchedPhoto?:boolean;
 availability:'available'|'out_of_stock'|'unavailable_to_order';baseUnit:'piece'|'gram'|'millilitre';unitsPerOffer:number;
}
export interface PublicOfferSet {
 companySellerName?:string;
 productId:string;publicVersionId:string|null;versionId:string;details?:ProductDetailAnswers;axes:OfferMatrix['axes'];offers:PublicOffer[];orderable:boolean;
 display:{pricePaisa:number|null;maximumPricePaisa:number|null;from:boolean;compareAtPricePaisa:number|null};
}
/** Explicit public allowlist. No private workspace, evidence reference, cost or stock intent is returned. */
export async function getPublicOfferSet(db:D1Database,productId:string,now=Date.now(),expectedPublicVersionId?:string|null,orderingAllowed?:boolean):Promise<PublicOfferSet|null>{
 return readPublicOfferSet(db,productId,now,await variantPricingMode(db),{expectedPublicVersionId,orderingAllowed});
}

/** Price and stock previews need the same publication checks, but no parcel schema or delivery quote. */
export async function getPublicOfferPricing(db:D1Database,productId:string,now:number){
 return readPublicOfferSet(db,productId,now,await variantPricingMode(db),{packedWeightAvailable:false});
}

/** Personal purchase permissions must never populate the shared catalogue. */
export async function getBuyerOfferSet(db:D1Database,productId:string,buyerId?:string|null,now=Date.now(),packedWeightAvailable?:boolean) {
 const company=await companyOfferForBuyer(db,productId,now,buyerId);
 return readPublicOfferSet(db,productId,now,await variantPricingMode(db),{
  expectedPublicVersionId:company?.publicVersionId,company:company??undefined,packedWeightAvailable,
 });
}

export async function productForBuyer<T extends {id:string} & PublicOfferProductFields>(
 db:D1Database, product:T, buyerId?:string | null,
) {
 if(!product.offerSet || !isCompanyBuyer(product.id,buyerId))return product;
 const set=await getBuyerOfferSet(db,product.id,buyerId);
 if(!set?.companySellerName || !set.orderable || set.publicVersionId!==product.offerSet.publicVersionId ||
   set.versionId!==product.offerSet.versionId)return product;
 return {...product,offerSet:set,companyOwned:true,legalSellerName:set.companySellerName,
   purchasable:true,inventoryQuantity:1,pricePaisa:set.display.pricePaisa};
}

type OfferHead = {
  sellerId: string;
  versionId: string;
  publicVersionId: string | null;
  matrix: string;
  publicJson: string | null;
  returnEligible: number;
  sharedGrams: number | null;
  updatedAt: number;
  pricingApproved: number;
  eligible: number;
};
type OfferRow = {
  id: string;
  offer: string;
  sku: string;
  available: number | null;
  paused: number | null;
  reconfirm: number | null;
  confirmedAt: number | null;
};
type OfferMedia = { id: string };
type OfferProof = {
  offerId: string;
  decision: string;
  physicalIdentity: string;
  sellingPaisa: number;
  compareAtPaisa: number;
};

// Single-product reads and catalogue lists must select and validate the same sources.
function headProjection(now: number, mode: PricingMode, packedWeightAvailable: boolean) {
  const pricingSource = mode ? variantPricingPublishedOfferSql('p.id', 'h.current_version_id') : '0';
  return `p.seller_id AS sellerId,h.current_version_id AS versionId,pub.current_version_id AS publicVersionId,
 p.updated_at AS updatedAt,${packedWeightAvailable?'p.packed_weight_grams':'NULL'} AS sharedGrams,
 pub_dec.public_json AS publicJson,v.matrix_json AS matrix,p.return_eligible AS returnEligible,
 CASE WHEN ${pricingSource} THEN 1 ELSE 0 END AS pricingApproved,CASE WHEN ${publicProductEligibility('p', now)} THEN 1 ELSE 0 END AS eligible
 FROM products p JOIN product_offer_heads h ON h.product_id=p.id JOIN product_offer_versions v ON v.id=h.current_version_id
 LEFT JOIN product_publication_heads pub ON pub.product_id=p.id LEFT JOIN product_publication_decisions pub_dec ON pub_dec.id=pub.current_publication_id`;
}
const currentProjection = `c.offer_id AS id,c.offer_json AS offer,i.platform_sku AS sku,s.available,s.paused,s.needs_reconfirmation AS reconfirm,s.confirmed_at AS confirmedAt
   FROM product_offer_current c JOIN product_offer_heads h ON h.product_id=c.product_id AND h.current_version_id=c.version_id
   JOIN product_offer_identities i ON i.id=c.offer_id AND i.product_id=c.product_id LEFT JOIN offer_stock s ON s.offer_id=c.offer_id`;
const proofProjection = `r.offer_id AS offerId,r.decision,r.physical_json AS physicalIdentity,r.selling_paisa AS sellingPaisa,r.compare_paisa AS compareAtPaisa
   FROM product_price_reference_reviews r`;
const currentMedia = `${currentProductMediaSql()} AND mime_type IN ('image/jpeg','image/png','image/webp')`;
const latestProof = `NOT EXISTS(SELECT 1 FROM product_price_reference_reviews newer WHERE newer.product_id=r.product_id AND newer.offer_id=r.offer_id AND newer.version_id=r.version_id AND newer.review_revision>r.review_revision)`;
const currentHeadFrom = `FROM products p JOIN product_offer_heads h ON h.product_id=p.id LEFT JOIN product_publication_heads pub ON pub.product_id=p.id`;

// Direct reads (including the cart) always check pricing independently.
// A catalogue row uses the policy that already priced and sorted that row.
async function readPublicOfferSet(
  db: D1Database,
  productId: string,
  now: number,
  mode: PricingMode,
  {expectedPublicVersionId,orderingAllowed,company,packedWeightAvailable}:{
    expectedPublicVersionId?: string | null;
    orderingAllowed?: boolean;
    company?: CompanyOffer;
    packedWeightAvailable?: boolean;
  },
): Promise<PublicOfferSet | null> {
  const head = await db
    .prepare(`SELECT ${headProjection(now, mode, packedWeightAvailable ?? await packedWeightSchemaAvailable(db))} WHERE p.id=? AND ${publicProductVisibility('p', now)}`)
    .bind(productId)
    .first<OfferHead>();
  if (!head || (expectedPublicVersionId !== undefined && head.publicVersionId !== expectedPublicVersionId))
    return null;
  if (company && company.versionId !== head.versionId) return null;
  const [current, media, proofs, readiness] = await Promise.all([
    db
      .prepare(`SELECT ${currentProjection}
   WHERE c.product_id=? AND c.version_id=? ORDER BY c.offer_id`)
      .bind(productId, head.versionId)
      .all<OfferRow>(),
    db
      .prepare(
        `SELECT id FROM product_media WHERE product_id=? AND ${currentMedia} ORDER BY ${currentProductMediaOrder()},id`,
      )
      .bind(productId)
      .all<OfferMedia>(),
    db
      .prepare(`SELECT ${proofProjection} WHERE r.product_id=? AND r.seller_id=? AND r.version_id=?
   AND ${latestProof}`)
      .bind(productId, head.sellerId, head.versionId)
      .all<OfferProof>(),
    orderingAllowed === undefined
      ? getSellerReadiness(db, head.sellerId, now)
      : Promise.resolve({ newOrders: orderingAllowed }),
  ]);

  const choices = publicChoices(
    head,
    current.results,
    media.results,
    proofs.results,
    readiness.newOrders,
    mode,
    company,
  );
  // A concurrent publication/withdrawal cannot pair an old product with a new offer/media set.
  const check = currentHeadCheck(productId, head);
  if (
    !(await db
      .prepare(`SELECT 1 ${currentHeadFrom} WHERE ${check.sql} AND ${publicProductVisibility('p', now)}`)
      .bind(...check.values)
      .first())
  )
    return null;
  return publicSet(productId, head, choices, company);
}

function currentHeadCheck(productId: string, head: OfferHead) {
  const pricingApproved = Number(head.pricingApproved) === 1;
  return {
    sql: `p.id=? AND p.updated_at=? AND h.current_version_id=? AND COALESCE(pub.current_version_id,'')=? ${pricingApproved ? 'AND p.return_eligible=?' : ''}`,
    values: [
      productId,
      head.updatedAt,
      head.versionId,
      head.publicVersionId ?? '',
      ...(pricingApproved ? [head.returnEligible] : []),
    ],
  };
}

function publicChoices(head:OfferHead,current:OfferRow[],media:OfferMedia[],proofs:OfferProof[],
  orderingAllowed:boolean,mode:PricingMode,company?:CompanyOffer){
 const pricingApproved=Number(head.pricingApproved)===1;
 const matrix=JSON.parse(head.matrix) as OfferMatrix,allowedMedia=new Set(media.map(row=>row.id));
 const offers=current.map(row=>{
  const offer=JSON.parse(row.offer) as OfferDraft,sellerBasePaisa=offerMoney(offer.price),compare=offerMoney(offer.compareAt);
  if(offer.id!==row.id||!offer.included||sellerBasePaisa===null)throw new Error('The published offer needs source reconciliation.');
  const selection=matrix.axes.map(axis=>{const value=axis.values.find(value=>value.id===offer.selection[axis.id]);if(!value)throw new Error('The published option identity is unavailable.');return {axisId:axis.id,valueId:value.id,name:axis.label,value:value.label};});
  const pricing=pricingApproved?priceApprovedVariant(sellerBasePaisa,Number(head.returnEligible)===1,mode):null;
  const pricePaisa=pricing?.customerUnitPaisa??sellerBasePaisa;
  // The review supports the recorded price pair. Savings depend on the customer price.
  const proof=proofs.find(proof=>proof.offerId===row.id),preview=publicPricePreview({offerId:row.id,versionId:head.versionId,physicalIdentity:physicalOfferIdentity(offer),sellingPaisa:sellerBasePaisa,compareAtPaisa:compare,reference:proof?{...proof,versionId:head.versionId,approved:proof.decision==='approved'}:null});
  const compareAtPricePaisa=preview.compareAtPaisa!==null&&preview.compareAtPaisa>pricePaisa?preview.compareAtPaisa:null;
  const allowed=company ? row.id===company.offerId && pricingApproved && sellerBasePaisa===COMPANY_SALE_PRICE.sellerBasePaisa && pricePaisa===COMPANY_SALE_PRICE.customerUnitPaisa
    : Boolean(head.eligible)&&orderingAllowed;
  const eligible=allowed&&!offer.browseOnly&&row.paused===0&&row.reconfirm===0&&row.confirmedAt!==null;
  const available=company ? Math.min(row.available??0,1) : row.available??0,orderable=eligible&&available>0;
  const grams=offerPackedWeightGrams(offer,head.sharedGrams);
  const hasMatchedPhoto=Boolean(offer.mediaId&&allowedMedia.has(offer.mediaId));
  return {id:row.id,versionId:head.versionId,...(grams===null?{}:{packedWeightGrams:grams}),hasMatchedPhoto,sku:row.sku,selection,pricePaisa,compareAtPricePaisa,...(pricing?{pricingRuleVersion:pricing.ruleVersion}:{}),mediaId:hasMatchedPhoto?offer.mediaId:media[0]?.id??null,available,orderable,availability:orderable?'available':eligible?'out_of_stock':'unavailable_to_order',baseUnit:offer.baseUnit,unitsPerOffer:Number(offer.unitsPerOffer)} satisfies PublicOffer;
 });

 return {matrix,offers};
}

function publicSet(productId:string,head:OfferHead,{matrix,offers}:ReturnType<typeof publicChoices>,company?:CompanyOffer):PublicOfferSet {
 const axes=matrix.axes.map(axis=>({...axis,values:axis.values.filter(value=>offers.some(offer=>offer.selection.some(selected=>selected.axisId===axis.id&&selected.valueId===value.id)))}));
 const rawDetails=head.publicJson?JSON.parse(head.publicJson).details??{}:{},omittedFields=new Set(['condition','inventoryQuantity','price','compareAtPrice','coverImage','occasionIds','sellerSku','originEvidenceReference','licenceReference']);
 const details=Object.fromEntries([...productDetailKeys].filter(key=>!omittedFields.has(key)).flatMap(key=>typeof rawDetails[key]==='string'||Array.isArray(rawDetails[key])&&rawDetails[key].every((value:unknown)=>typeof value==='string')?[[key,rawDetails[key]]]:[])) as ProductDetailAnswers;
 return {productId,publicVersionId:head.publicVersionId,versionId:head.versionId,details:withPublicPromises(details),axes,offers,orderable:offers.some(offer=>offer.orderable),display:summarizePublicOffers(offers),
  ...(company ? {companySellerName:company.legalSellerName} : {})};
}

export interface PublicOfferProductFields {offerSet?:PublicOfferSet|null;priceFrom?:boolean;maximumPricePaisa?:number|null;}
export interface PublicOfferQueryFields {offerMapped?:number;sourcePublicVersionId?:string|null;sourceOrderingAllowed?:number;}
type CatalogueQuery = Awaited<ReturnType<typeof publicCatalogueQuery>>;
type OfferQuery = Pick<CatalogueQuery,'now'|'pricingMode'|'packedWeightAvailable'>;
export function publicOfferQueryColumns(query:CatalogueQuery,product='products'){
 if(!/^[a-z_]+$/.test(product))throw new Error('Invalid public source alias.');
 return `CASE WHEN ${query.mapped(product)} THEN 1 ELSE 0 END AS offerMapped,
 (SELECT current_version_id FROM product_publication_heads WHERE product_id=${product}.id) AS sourcePublicVersionId,
 CASE WHEN ${query.orderingAllowed(product)} THEN 1 ELSE 0 END AS sourceOrderingAllowed`;
}

// One shop page per group. Even the longest final check uses at most 100
// parameters. Larger lists run one group at a time to bound pool pressure.
const offerBatchSize = 20;
type CatalogueSource = PublicOfferQueryFields & { id: string };
type ByProduct<T> = T & { productId: string };

function groupByProduct<T extends { productId: string }>(rows: readonly T[]) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(row.productId);
    if (group) group.push(row);
    else groups.set(row.productId, [row]);
  }
  return groups;
}

function matchesPublication(row: CatalogueSource, head: OfferHead) {
  return row.sourcePublicVersionId === undefined || row.sourcePublicVersionId === head.publicVersionId;
}

async function readOfferBatch(
  db: D1Database,
  rows: readonly CatalogueSource[],
  catalogue: OfferQuery,
): Promise<(PublicOfferSet | null)[]> {
  const { now, pricingMode } = catalogue;
  if (rows.length === 1) {
    const [row] = rows;
    return [
      await readPublicOfferSet(
        db,
        row.id,
        now,
        pricingMode,
        {
          expectedPublicVersionId:row.sourcePublicVersionId,
          orderingAllowed:Boolean(row.sourceOrderingAllowed),
          packedWeightAvailable:catalogue.packedWeightAvailable,
        },
      ),
    ];
  }

  const ids = [...new Set(rows.map((row) => row.id))];
  const { results } = await db
    .prepare(`
    SELECT p.id AS productId, ${headProjection(now, pricingMode, catalogue.packedWeightAvailable)}
    WHERE p.id IN (${ids.map(() => '?').join(',')}) AND ${publicProductVisibility('p', now)}
  `)
    .bind(...ids)
    .all<ByProduct<OfferHead>>();
  const heads = results.filter((head) =>
    rows.some((row) => row.id === head.productId && matchesPublication(row, head)),
  );
  if (!heads.length) return rows.map(() => null);

  // Bind each product to its own exact version and seller. In particular a
  // reference from another shop or a superseded version must never match.
  const [current, media, proofs] = await Promise.all([
    db
      .prepare(`SELECT c.product_id AS productId, ${currentProjection}
      WHERE ${heads.map(() => '(c.product_id=? AND c.version_id=?)').join(' OR ')}
      ORDER BY c.product_id,c.offer_id`)
      .bind(...heads.flatMap((head) => [head.productId, head.versionId]))
      .all<ByProduct<OfferRow>>(),
    db
      .prepare(`SELECT product_id AS productId,id FROM product_media
      WHERE product_id IN (${heads.map(() => '?').join(',')}) AND ${currentMedia}
      ORDER BY product_id,${currentProductMediaOrder()},id`)
      .bind(...heads.map((head) => head.productId))
      .all<ByProduct<OfferMedia>>(),
    db
      .prepare(`SELECT r.product_id AS productId, ${proofProjection}
      WHERE (${heads.map(() => '(r.product_id=? AND r.seller_id=? AND r.version_id=?)').join(' OR ')})
      AND ${latestProof}`)
      .bind(...heads.flatMap((head) => [head.productId, head.sellerId, head.versionId]))
      .all<ByProduct<OfferProof>>(),
  ]);

  const byId = new Map(heads.map((head) => [head.productId, head]));
  const choices = groupByProduct(current.results);
  const photos = groupByProduct(media.results);
  const reviews = groupByProduct(proofs.results);
  // The same product can occur in more than one promotion. Preserve row order
  // and evaluate the original publication and permission for each occurrence.
  const projected = rows.map((row) => {
    const head = byId.get(row.id);
    if (!head || !matchesPublication(row, head)) return null;
    return publicChoices(
      head,
      choices.get(row.id) ?? [],
      photos.get(row.id) ?? [],
      reviews.get(row.id) ?? [],
      Boolean(row.sourceOrderingAllowed),
      pricingMode,
    );
  });

  const checks = heads.map((head) => currentHeadCheck(head.productId, head));
  const stillCurrent = await db
    .prepare(`SELECT p.id ${currentHeadFrom}
    WHERE (${checks.map((check) => '(' + check.sql + ')').join(' OR ')})
    AND ${publicProductVisibility('p', now)}`)
    .bind(...checks.flatMap((check) => check.values))
    .all<{ id: string }>();
  const confirmed = new Set(stillCurrent.results.map((row) => row.id));
  return rows.map((row, index) => {
    const offers = projected[index];
    const head = byId.get(row.id);
    return offers && head && confirmed.has(row.id) ? publicSet(row.id, head, offers) : null;
  });
}

// A shop exchange uses the same approved buyer prices and orderability as a purchase.
// Scope the preview to one shop. Rechecking a request only needs its selected listing.
export async function shopExchangeOffers(db:D1Database, sellerId:string, originalId:string, unitPrice:number, now:number, offerId?:string) {
  const pricing = await readPricingPolicy(db);
  const query = { now, pricingMode: pricing.mode, packedWeightAvailable: false };
  const matches: { id:string; version:string; label:string; sku:string; available:number; productId:string;
    publication:{version:string;name:string;returnEligible:number;priceVersion:number|null} }[] = [];
  if (!(await getSellerReadiness(db,sellerId,now)).newOrders) return matches;
  const {results} = await db.prepare(`SELECT p.id,p.name_en AS name,p.return_eligible AS returnEligible,
      pub.current_version_id AS sourcePublicVersionId,1 AS sourceOrderingAllowed
    FROM products p JOIN product_publication_heads pub ON pub.product_id=p.id
    JOIN product_offer_heads h ON h.product_id=p.id AND h.inventory_mapped=1
    WHERE p.seller_id=? AND p.id<>? AND p.status='published' AND pub.current_version_id IS NOT NULL
      AND EXISTS(SELECT 1 FROM product_offer_current c JOIN offer_stock s ON s.offer_id=c.offer_id
        WHERE c.product_id=p.id AND c.version_id=h.current_version_id AND s.available>0
          AND s.confirmed_at IS NOT NULL AND s.paused=0 AND s.needs_reconfirmation=0${offerId ? ' AND c.offer_id=?' : ''})
    ORDER BY p.name_en,p.id`).bind(sellerId,originalId,...(offerId ? [offerId] : []))
    .all<CatalogueSource & {name:string;returnEligible:number}>();
  for (let index=0; index<results.length; index+=offerBatchSize) {
    const rows=results.slice(index,index+offerBatchSize);
    const sets=await readOfferBatch(db,rows,query);
    sets.forEach((set,i) => {
      if (!set?.orderable || !set.publicVersionId || set.companySellerName) return;
      const {name,returnEligible}=rows[i];
      for (const offer of set.offers) {
        if (!offer.orderable || offer.pricePaisa !== unitPrice || (offerId && offerId !== offer.id)) continue;
        const label = [name,...offer.selection.map(field => field.name + ' · ' + field.value)].join(' / ');
        matches.push({id:offer.id,version:offer.versionId,label,available:offer.available,sku:offer.sku,
          productId:set.productId,publication:{version:set.publicVersionId,name,returnEligible,priceVersion:pricing.version}});
      }
    });
  }
  return matches;
}

export async function attachPublicOfferRows<
  T extends {
    id: string;
    pricePaisa: number | null;
    purchasable?: boolean | number;
    inventoryQuantity?: number;
    compareAtPricePaisa?: number | null;
  } & PublicOfferQueryFields,
>(db: D1Database, rows: readonly T[], catalogue: CatalogueQuery) {
  const mapped = rows.filter((row) => row.offerMapped);
  const sets: (PublicOfferSet | null)[] = [];
  for (let index = 0; index < mapped.length; index += offerBatchSize) {
    sets.push(...(await readOfferBatch(db, mapped.slice(index, index + offerBatchSize), catalogue)));
  }
  let next = 0;
  const projected = rows.map((row) => {
    const { offerMapped, sourcePublicVersionId: _version, sourceOrderingAllowed: _permission, ...publicRow } = row;
    const offerSet = offerMapped ? sets[next++] : null;
    if (offerMapped && !offerSet) return null;
    return {
      ...publicRow,
      purchasable: offerSet ? offerSet.orderable : Number(row.purchasable) === 1,
      ...(offerSet
        ? {
            offerSet,
            pricePaisa: offerSet.display.pricePaisa,
            compareAtPricePaisa: offerSet.display.compareAtPricePaisa,
            priceFrom: offerSet.display.from,
            maximumPricePaisa: offerSet.display.maximumPricePaisa,
            inventoryQuantity: offerSet.offers
              .filter((offer) => offer.orderable)
              .reduce((total, offer) => total + offer.available, 0),
          }
        : { offerSet: null, priceFrom: false, maximumPricePaisa: row.pricePaisa }),
    };
  });
  return projected.filter((row): row is NonNullable<typeof row> => row !== null);
}
