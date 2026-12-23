import { env } from 'cloudflare:workers';
import { CART_COOKIE, readCookie } from '@/lib/cart/session';
import { checkoutCartHash } from '@/lib/cart/checkout-scope';
import { requireDatabase } from '@/lib/db/d1';
import { getCart } from '@/lib/db/repositories/cart';
import { BodyTooLargeError } from '@/lib/http/bounded-body';
import { readBoundedJsonObject } from '@/lib/http/form-json-body';
import { consumePublicRequestRateLimit, rateLimitJson } from '@/lib/http/rate-limit';
import { isTrustedMutationRequest } from '@/lib/http/request-security';
import { ncmRateCheckout, NcmQuoteError } from '@/lib/delivery/ncm-checkout';
import { getCustomerUser } from '@/lib/auth/customer';
import { checkoutFonepay } from '@/lib/payments/fonepay-service';
import { deliveryTestCart } from '@/lib/checkout/delivery-test';
import { matchesCompanyDelivery } from '@/lib/checkout/company-sale';

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request): Promise<Response> {
  if (!isTrustedMutationRequest(request)) return json({ error: 'Request origin was not accepted.' }, 403);
  const testing = process.env.FONEPAY_CHECKOUT_MODE === 'restricted-delivery';
  const service = ncmRateCheckout(env,testing);
  if (!service) return json({ error: 'Reload checkout to see delivery options.' }, 409);
  const token = readCookie(request, CART_COOKIE);
  const cartHash = token && await checkoutCartHash(token, request);
  if (!cartHash) return json({ error: 'Check your bag before you continue.', reason: 'bag' }, 409);
  const db = requireDatabase(env as unknown as { DB?: D1Database });
  const rate = await consumePublicRequestRateLimit(db, request, {
    scope: 'checkout-ncm-quote', limit: 15, windowMs: 60_000,
  });
  if (!rate.allowed) return rateLimitJson(rate);
  try {
    const { district, municipality, locality } = await readBoundedJsonObject(request);
    if (typeof district !== 'string' || district.length > 80 ||
        typeof municipality !== 'string' || !municipality.trim() || municipality.trim().length > 100 ||
        typeof locality !== 'string' || !locality.trim() || locality.trim().length > 160)
      return json({ error: 'Check the district, town and tole in your delivery address.', reason: 'address' }, 400);
    const buyer = testing ? (await getCustomerUser())?.userId : undefined;
    const cart = await getCart(db, cartHash, buyer);
    if (!cart.items.length || cart.hasUnavailableItems) return json({ error: 'Check your bag before you continue.', reason: 'bag' }, 409);
    if (testing) {
      if (deliveryTestCart(cart.items,buyer,checkoutFonepay(db,buyer)) !== 'eligible')
        return json({ error: 'Check your account and bag before asking for a delivery price.', reason: 'bag' },409);
    }
    const { quotes, deliveryPaisa } = await service.quote(db, cart.items.map(item => item.sellerId),
      { district, municipality: municipality.trim(), locality: locality.trim() }, false, cart.items);
    const item = cart.items[0];
    if (item.companyOwned && !matchesCompanyDelivery(quotes[0], item.sellerId, {district,municipality},
        cart.itemSubtotalPaisa + deliveryPaisa))
      return json({ error: 'This order is for Birgunj only. Check your address. If the fee changed, ask Hastabazaar for help.', reason: 'address' }, 409);
    return json({ quotes, deliveryPaisa });
  } catch (error) {
    if (error instanceof NcmQuoteError) return json({
      error: error.message, code: 'ncm_quote_unavailable', reason: error.reason,
      ...(error.sellerIds.length ? { sellerIds: error.sellerIds } : {}),
    }, 503);
    if (error instanceof BodyTooLargeError) return json({ error: 'Quote request is too large.' }, 413);
    if (error instanceof SyntaxError) return json({ error: 'Invalid quote request.' }, 400);
    throw error;
  }
}
