import type { FonepayTarget } from '../payments/fonepay-checkout-orders';

type Line = { sellerId: string; productId: string; quantity: number };

// Run on both the checkout preview and the authoritative order rows. A shop
// reserved for a live test must not sell the only unit via another method.
export function deliveryTestCart(lines: readonly Line[], buyerId: string | null | undefined,
  target?: FonepayTarget | null): 'ordinary' | 'reserved' | 'eligible' {
  const settings = process.env;
  const testing = settings.FONEPAY_CHECKOUT_MODE === 'restricted-delivery';
  const seller = settings.FONEPAY_CHECKOUT_TEST_SELLER_ID;
  const product = settings.FONEPAY_CHECKOUT_TEST_PRODUCT_ID;
  if (!testing || !lines.some(i => i.sellerId === seller || i.productId === product))
    return 'ordinary';
  return seller && target?.deliverySellerId === seller && target.autoRelease && !target.paused &&
    !target.publicCheckout && buyerId && buyerId === target.buyerId && buyerId === settings.FONEPAY_CHECKOUT_TEST_BUYER_ID &&
    lines.length === 1 && lines[0].sellerId === seller && lines[0].productId === product &&
    target.productId === product && lines[0].quantity === 1 ? 'eligible' : 'reserved';
}
