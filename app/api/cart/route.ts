import {addOfferCartLine,type UpdateOfferCartChoice} from '@/lib/cart/offer-cart';
import { env } from 'cloudflare:workers';
import { savedQuantity, startBuyNow } from '@/lib/cart/buy-now';
import { buyNowCartHash, checkoutCartHash, isBuyNowReference } from '@/lib/cart/checkout-scope';
import { consumePublicRequestRateLimit, rateLimitJson } from '@/lib/http/rate-limit';
import { companySaleTarget } from '@/lib/checkout/company-sale-sql';

import { recordRequestTrafficEvent } from '@/lib/analytics/request';
import {
  CART_COOKIE,
  cartCookie,
  createOpaqueToken,
  hashOpaqueToken,
  readCookie,
} from '@/lib/cart/session';
import {
  addCartItem,
  CartConflictError,
  getCart,
  removeCartItem,
  updateCartItem,
} from '@/lib/db/repositories/cart';
import { requireDatabase } from '@/lib/db/d1';
import { isTrustedMutationRequest } from '@/lib/http/request-security';

export const dynamic = 'force-dynamic';

function database(): D1Database {
  return requireDatabase(env as unknown as { DB?: D1Database });
}

function json(data: unknown, status = 200, cookie?: string): Response {
  const headers = new Headers({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  if (cookie) headers.append('set-cookie', cookie);
  return new Response(JSON.stringify(data), { status, headers });
}

function rejectedOrigin(request: Request): Response {
  const reference = crypto.randomUUID();
  let origin = 'invalid';
  try { origin = new URL(request.headers.get('origin') ?? '').origin; } catch { /* malformed header */ }
  const site = request.headers.get('sec-fetch-site');
  // Keep diagnostic context server-side; exclude cookies, query strings,
  // authorization, request bodies and unbounded/raw header values.
  console.warn('cart.origin_rejected', {
    reference, method: request.method, path: new URL(request.url).pathname,
    origin: origin.slice(0, 300),
    fetchSite: ['same-origin', 'same-site', 'cross-site', 'none'].includes(site ?? '') ? site : 'unknown',
  });
  const response = json({
    error: `We couldn’t update your cart. Refresh this page and try again. If it still fails, contact support with reference ${reference}.`,
    reference,
  }, 403);
  response.headers.set('x-request-id', reference);
  return response;
}

async function cartIdentity(
  request: Request,
): Promise<{ hash: string; cookie?: string }> {
  const existing = readCookie(request, CART_COOKIE);
  const validExisting=Boolean(existing&&existing.length>=32&&existing.length<=128);
  const token =
    validExisting
      ? existing!
      : createOpaqueToken();
  return {
    hash: await hashOpaqueToken(token),
    cookie: validExisting ? undefined : cartCookie(request, token),
  };
}

function parseQuantity(value: unknown): number {
  return typeof value === 'number' ? value : Number.NaN;
}

// The cart token is anonymous and can outlive a sign-out. Recheck the current
// account on every request while the single-buyer sale is enabled.
async function buyerIdForCart() {
  const target = companySaleTarget();
  if (!target) return null;
  const { requireExistingCustomerApi, CustomerAuthorizationError } = await import('@/lib/auth/customer');
  try {
    const customer = await requireExistingCustomerApi();
    return customer.userId === target.buyerId ? customer.userId : null;
  } catch (error) {
    if (error instanceof CustomerAuthorizationError) return null;
    throw error;
  }
}

export async function GET(request: Request): Promise<Response> {
  const buyNow = new URL(request.url).searchParams.get('buyNow');
  if (buyNow !== null) {
    const token = readCookie(request, CART_COOKIE);
    const scopedHash = token && await checkoutCartHash(token, request);
    if (!scopedHash) return json({ error: 'Open the product and choose Buy now again.' }, 409);
    const db = database();
    const cart = await getCart(db, scopedHash, await buyerIdForCart());
    const inCartQuantity = cart.items.length
      ? await savedQuantity(db, await hashOpaqueToken(token), cart.items[0]) : 0;
    return json({ ...cart, buyNow, inCartQuantity });
  }
  const identity = await cartIdentity(request);
  return json(await getCart(database(), identity.hash, await buyerIdForCart()), 200, identity.cookie);
}

export async function POST(request: Request): Promise<Response> {
  if (!isTrustedMutationRequest(request))
    return rejectedOrigin(request);
  if (new URL(request.url).searchParams.has('buyNow'))
    return json({ error: 'Open the product to change a Buy now order.' }, 400);
  const identity = await cartIdentity(request);
  try {
    const submitted: unknown = await request.json();
    if (!submitted || typeof submitted !== 'object' || Array.isArray(submitted) ||
      Object.keys(submitted).some(key=>!['productId','quantity','offerId','versionId','publicVersionId','pricePaisa','requestId','buyNow'].includes(key)))
      return json({ error: 'Choose a product, an exact option when required, and its quantity.' }, 400, identity.cookie);
    const body = submitted as Record<string, unknown>;
    const productId = typeof body.productId === 'string' ? body.productId : '';
    if (!productId || productId.length > 64)
      return json(
        { error: 'A valid product is required.' },
        400,
        identity.cookie,
      );
    const db = database();
    const offered = Object.hasOwn(body, 'offerId');
    const reference = body.buyNow;
    const allowed = reference === undefined ? ['productId', 'quantity'] : ['productId', 'quantity', 'pricePaisa', 'buyNow'];
    if (!offered && Object.keys(body).some(key => !allowed.includes(key)))
      return json({ error: 'An exact offer is required for these cart fields.' }, 400, identity.cookie);
    if(offered&&(typeof body.offerId!=='string'||typeof body.versionId!=='string'||(typeof body.publicVersionId!=='string'&&body.publicVersionId!==null)||typeof body.pricePaisa!=='number'||typeof body.quantity!=='number'||typeof body.requestId!=='string'))return json({error:'Review the exact option and its current price.'},400,identity.cookie);
    const buyerId=offered ? await buyerIdForCart() : null;
    const now=Date.now();
    const choice = offered ? { productId, offerId: body.offerId as string, versionId: body.versionId as string,
      publicVersionId: body.publicVersionId as string | null, pricePaisa: body.pricePaisa as number,
      quantity: body.quantity as number, requestId: body.requestId as string } : null;
    if (reference !== undefined) {
      if (!isBuyNowReference(reference) || (choice && choice.requestId !== reference) ||
          typeof body.pricePaisa !== 'number' || typeof body.quantity !== 'number')
        return json({ error: 'Check your choice, price and quantity again.' }, 400, identity.cookie);
      // Establish the anonymous cookie before the first write. If that reply
      // never reaches the browser, there is no orphan checkout to duplicate.
      if (identity.cookie) return json({ confirmCookie: true }, 202, identity.cookie);
      const rate = await consumePublicRequestRateLimit(db, request, {
        scope: 'buy-now', limit: 30, windowMs: 60_000,
      });
      if (!rate.allowed) return rateLimitJson(rate);
      await startBuyNow(db, await buyNowCartHash(identity.hash, reference),
        choice ?? { productId, pricePaisa: body.pricePaisa, quantity: body.quantity }, now, buyerId);
      return json({ buyNow: reference }, 200, identity.cookie);
    }
    if (choice) await addOfferCartLine(db, identity.hash, choice, now, buyerId);
    const cart=offered?await getCart(db,identity.hash,buyerId):await addCartItem(db,identity.hash,productId,parseQuantity(body.quantity),now);
    const response = json(cart, 200, identity.cookie);
    try {
      const analytics = await recordRequestTrafficEvent(db, request, {
        eventType: 'add_to_cart',
        path: '/cart',
        entityKey: productId,
      });
      if (analytics.cookie)
        response.headers.append('set-cookie', analytics.cookie);
    } catch (error) {
      console.error('Add-to-cart analytics failed', error);
    }
    return response;
  } catch (error) {
    if (error instanceof CartConflictError)
      return json({ error: error.message }, 409, identity.cookie);
    if (error instanceof SyntaxError)
      return json({ error: 'Invalid request.' }, 400, identity.cookie);
    console.error('Cart add failed', error);
    return json(
      { error: 'The cart could not be updated.' },
      500,
      identity.cookie,
    );
  }
}

export async function PATCH(request: Request): Promise<Response> {
  if (!isTrustedMutationRequest(request))
    return rejectedOrigin(request);
  if (new URL(request.url).searchParams.has('buyNow'))
    return json({ error: 'Open the product to change a Buy now order.' }, 400);
  const identity = await cartIdentity(request);
  try {
    const submitted:unknown=await request.json();if(!submitted||typeof submitted!=='object'||Array.isArray(submitted)||Object.keys(submitted).some(key=>!['itemId','quantity','revision','requestId','refresh'].includes(key)))return json({error:'Use the saved cart line and current quantity.'},400,identity.cookie);
    const body=submitted as Record<string,unknown>;
    if(body.refresh!==undefined&&(!body.refresh||typeof body.refresh!=='object'||Array.isArray(body.refresh)||Object.keys(body.refresh).some(key=>!['versionId','publicVersionId','pricePaisa'].includes(key))))return json({error:'Review the current option before confirming its update.'},400,identity.cookie);
    const itemId = typeof body.itemId === 'string' ? body.itemId : '';
    if (!itemId || itemId.length > 64)
      return json(
        { error: 'A valid cart item is required.' },
        400,
        identity.cookie,
      );
    const cart = await updateCartItem(
      database(),
      identity.hash,
      itemId,
      parseQuantity(body.quantity),
      Date.now(),
      Object.hasOwn(body,'revision')||Object.hasOwn(body,'requestId')?{revision:body.revision as number,requestId:body.requestId as string,refresh:body.refresh as UpdateOfferCartChoice['refresh']}:undefined,
      await buyerIdForCart(),
    );
    return json(cart, 200, identity.cookie);
  } catch (error) {
    if (error instanceof CartConflictError)
      return json({ error: error.message }, 409, identity.cookie);
    if (error instanceof SyntaxError)
      return json({ error: 'Invalid request.' }, 400, identity.cookie);
    console.error('Cart update failed', error);
    return json(
      { error: 'The cart could not be updated.' },
      500,
      identity.cookie,
    );
  }
}

export async function DELETE(request: Request): Promise<Response> {
  if (!isTrustedMutationRequest(request))
    return rejectedOrigin(request);
  if (new URL(request.url).searchParams.has('buyNow'))
    return json({ error: 'Open the product to change a Buy now order.' }, 400);
  const identity = await cartIdentity(request);
  try {
    const body = (await request.json()) as Record<string, unknown>;
    const itemId = typeof body.itemId === 'string' ? body.itemId : '';
    if (!itemId || itemId.length > 64)
      return json(
        { error: 'A valid cart item is required.' },
        400,
        identity.cookie,
      );
    return json(
      await removeCartItem(database(), identity.hash, itemId, await buyerIdForCart()),
      200,
      identity.cookie,
    );
  } catch (error) {
    if (error instanceof SyntaxError)
      return json({ error: 'Invalid request.' }, 400, identity.cookie);
    console.error('Cart removal failed', error);
    return json(
      { error: 'The cart could not be updated.' },
      500,
      identity.cookie,
    );
  }
}
