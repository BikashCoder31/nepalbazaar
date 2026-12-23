import { getCart, prepareProductCartGuards, type CartItemRow } from '../db/repositories/cart';
import { isBuyNowCartHash } from './checkout-scope';
import { prepareReplacementOfferCartLine, type OfferCartChoice } from './offer-cart';
import { CART_LIFETIME_MS, cartGuard, CartConflictError, findCart } from './storage';

type BuyNowChoice = Omit<OfferCartChoice, 'requestId'> | {
  productId: string;
  pricePaisa: number;
  quantity: number;
};

// The unique cart hash and its only line commit together. On a lost response
// or a concurrent retry, read the winner. Never append, replace or refill a
// cart, including an empty one that has already been ordered.
export async function startBuyNow(
  db: D1Database,
  hash: string,
  input: BuyNowChoice,
  now: number,
  buyerId?: string | null,
) {
  const { productId, pricePaisa, quantity } = input;
  const changed = 'This choice changed. Check the price and quantity on the product page, then try again.';
  if (!isBuyNowCartHash(hash) || !Number.isSafeInteger(pricePaisa) || pricePaisa < 1) throw new CartConflictError(changed);
  if (!await findCart(db, hash)) {
    const id = crypto.randomUUID();
    const line = 'offerId' in input
      ? await prepareReplacementOfferCartLine(db, id, input, now, buyerId)
      : [
          ...await prepareProductCartGuards(db, productId, quantity, now),
          ...cartGuard(db, 'EXISTS(SELECT 1 FROM products WHERE id=? AND price_paisa=?)', [productId, pricePaisa]),
          db.prepare(`INSERT INTO cart_items(id,cart_id,product_id,quantity,created_at,updated_at)
            VALUES(?,?,?,?,?,?)`).bind(crypto.randomUUID(), id, productId, quantity, now, now),
        ];
    try {
      await db.batch([
        db.prepare(`INSERT INTO carts(id,user_id,anonymous_token_hash,currency,expires_at,created_at,updated_at)
          VALUES(?,NULL,?,'NPR',?,?,?)`).bind(id, hash, now + CART_LIFETIME_MS, now, now),
        ...line,
      ]);
    } catch (cause) {
      if (!await findCart(db, hash)) throw new CartConflictError(changed, { cause });
    }
  }
  const cart = await getCart(db, hash, buyerId);
  const item = cart.items[0];
  if (cart.items.length !== 1 || cart.hasUnavailableItems || item.productId !== productId ||
      item.pricePaisa !== pricePaisa || item.quantity !== quantity ||
      ('offerId' in input ? item.offerId !== input.offerId || item.offerVersionId !== input.versionId ||
          item.publicVersionId !== input.publicVersionId : item.offerId !== undefined)) {
    throw new CartConflictError(changed);
  }
}

// A saved count is informational. Other cart lines (even unavailable ones)
// must not affect Buy now prices, delivery, eligibility or checkout.
export async function savedQuantity(db: D1Database, regularHash: string, item: CartItemRow) {
  const line = item.offerId
    ? db.prepare(`SELECT l.quantity FROM carts c JOIN cart_offer_lines l ON l.cart_id=c.id
        WHERE c.anonymous_token_hash=? AND l.product_id=? AND l.offer_id=?`)
        .bind(regularHash, item.productId, item.offerId)
    : db.prepare(`SELECT l.quantity FROM carts c JOIN cart_items l ON l.cart_id=c.id
        WHERE c.anonymous_token_hash=? AND l.product_id=?`).bind(regularHash, item.productId);
  return (await line.first<{ quantity: number }>())?.quantity ?? 0;
}
