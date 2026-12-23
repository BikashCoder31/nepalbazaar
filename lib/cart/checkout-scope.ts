import { hashOpaqueToken } from './session';

// The reference travels through sign-in. It never grants access without the
// original HttpOnly cart cookie, and another tab can have its own selection.
export function isBuyNowReference(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
}

export function checkoutPath(path: string, buyNow?: string) {
  return buyNow === undefined ? path : path + '?buyNow=' + encodeURIComponent(buyNow);
}

export function isBuyNowCartHash(hash: string) {
  return /^buy-[0-9a-f]{64}$/.test(hash);
}

export async function buyNowCartHash(cartHash: string, reference: string) {
  // Ordinary cart hashes are hex. No ordinary cookie value can address this cart.
  return 'buy-' + await hashOpaqueToken(cartHash + ':' + reference);
}

export async function checkoutCartHash(token: string, request: Request) {
  const references = new URL(request.url).searchParams.getAll('buyNow');
  if (!references.length) return hashOpaqueToken(token);
  if (references.length !== 1 || !isBuyNowReference(references[0])) return null;
  return buyNowCartHash(await hashOpaqueToken(token), references[0]);
}
