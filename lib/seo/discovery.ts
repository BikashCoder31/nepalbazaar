import type {PublicOfferSet} from '@/lib/products/public-offers';
import { publicProductVisibility } from '@/lib/products/eligibility';
import { isProductImageType } from '@/lib/products/intake-media-limits';
export const PUBLIC_ORIGIN = 'https://hastabazaar.com';
export const PUBLIC_PAGES = [
  '/',
  '/shop',
  '/about',
  '/contact-us',
  '/categories',
  '/occasions',
  '/legal',
  '/shipping',
  '/returns',
  '/privacy',
  '/terms',
  '/cookies',
  '/prohibited-products',
  '/help',
];
export function isDiscoverablePath(path: string): boolean {
  return (
    PUBLIC_PAGES.includes(path) || path === '/robots.txt' || path === '/sitemap.xml' || path === '/icon.png' ||
    /^\/brand\/hastabazaar-(?:mark-(?:96|192|512)|icon-32|apple-touch-icon|logo(?:-lockup(?:-640)?)?)\.(?:png|webp)$/.test(path) ||
    /^\/(?:sitemap-|sitemaps\/)(?:0|[1-9][0-9]{0,5})\.xml$/.test(path) ||
    /^\/(?:products|makers)\/[^/]+$/.test(path) || /^\/api\/product-media\/[^/]+$/.test(path)
  );
}
export function permitsPublicIndexing(requestUrl: string, configuredOrigin?: string): boolean {
  try {
    const request = new URL(requestUrl);
    if (request.username || request.password) return false;
    if (configuredOrigin) {
      const configured = new URL(configuredOrigin);
      if (configured.origin !== PUBLIC_ORIGIN || configured.username || configured.password ||
        configured.pathname !== '/' || configured.search || configured.hash) return false;
    }
    if (request.origin === PUBLIC_ORIGIN) return true;
    // Passenger terminates TLS before Node. Permit its HTTP representation only
    // for the exact canonical host with explicit production configuration.
    // Never infer production from client-controlled forwarded headers.
    return Boolean(configuredOrigin) && request.origin === 'http://hastabazaar.com';
  } catch { return false; }
}
export function publicUrl(path: string): string {
  return PUBLIC_ORIGIN + path;
}
export function xmlEscape(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (c) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&apos;',
      })[c]!,
  );
}
export function safeJsonLd(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}
export function productPhotoUrls(media: readonly { id: string; mimeType?: string }[]) {
  return media
    .filter(file => isProductImageType(file.mimeType ?? ''))
    .map(file => publicUrl('/api/product-media/' + encodeURIComponent(file.id)));
}

export function productStructuredData(
  product: {
    slug: string;
    nameEn: string;
    descriptionEn: string;
    pricePaisa: number | null;
    offerSet?:PublicOfferSet|null;
    inventoryQuantity: number;
    purchasable?: boolean;
    media: readonly { id: string; mimeType?: string }[];
  },
  rating: { count: number; average: number | null },
) {
  const url = publicUrl('/products/' + encodeURIComponent(product.slug));
  const images = productPhotoUrls(product.media);
  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.nameEn,
    description: product.descriptionEn,
    url,
    ...(images.length ? { image: images } : {}),
    offers: structuredOffers(product,url),
    ...(rating.count > 0 && rating.average != null
      ? {
          aggregateRating: {
            '@type': 'AggregateRating',
            reviewCount: rating.count,
            ratingValue: Number(Number(rating.average).toFixed(2)),
            bestRating: 5,
            worstRating: 1,
          },
        }
      : {}),
  };
}
export async function publishedRating(database: D1Database, productId: string) {
  return (
    (await database
      .prepare(
        "SELECT COUNT(*) AS count, AVG(rating) AS average FROM product_reviews WHERE product_id=? AND status='published'",
      )
      .bind(productId)
      .first<{ count: number; average: number | null }>()) ?? {
      count: 0,
      average: null,
    }
  );
}
export async function sitemapProductCount(
  database: D1Database,
): Promise<number> {
  const row = await database
    .prepare(
      `SELECT COUNT(*) AS count FROM products WHERE ${publicProductVisibility()}`,
    )
    .first<{ count: number }>();
  return Number(row?.count ?? 0);
}
export async function sitemapProducts(database: D1Database, page: number) {
  return (
    await database
      .prepare(
        `SELECT slug,updated_at AS updatedAt FROM products WHERE ${publicProductVisibility()} ORDER BY id LIMIT 1000 OFFSET ?`,
      )
      .bind((page - 1) * 1000)
      .all<{ slug: string; updatedAt: number }>()
  ).results;
}
export function xmlResponse(body: string): Response {
  return new Response('<?xml version="1.0" encoding="UTF-8"?>\n' + body, {
    headers: {
      'content-type': 'application/xml; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

interface StructuredOffers {'@type':'Offer'|'AggregateOffer';url:string;priceCurrency:'NPR';price?:string;lowPrice?:string;highPrice?:string;offerCount?:number;availability:string;}
function structuredOffers(product:{pricePaisa:number|null;inventoryQuantity:number;purchasable?:boolean;offerSet?:PublicOfferSet|null},url:string):StructuredOffers|undefined{
 const set=product.offerSet,price=set?set.display.pricePaisa:product.pricePaisa;if(price===null||price<=0)return undefined;
 const base={url,priceCurrency:'NPR' as const,availability:'https://schema.org/'+((set?set.orderable:product.purchasable!==false&&product.inventoryQuantity>0)?'InStock':'OutOfStock')};
 if(set&&set.offers.length>1){const eligible=set.offers.filter(offer=>offer.orderable);return {...base,'@type':'AggregateOffer',lowPrice:(price/100).toFixed(2),highPrice:((set.display.maximumPricePaisa??price)/100).toFixed(2),offerCount:(eligible.length?eligible:set.offers).length};}
 return {...base,'@type':'Offer',price:(price/100).toFixed(2)};
}
