import { usesLocalInvoiceNumbers } from '../staging/local-invoice-database';
import { loadFonepaySigningKey, readMerchant } from './fonepay-checkout-config';
import { createFonepayCheckoutClient } from './fonepay-checkout-v2';
import type { FonepayTarget } from './fonepay-checkout-orders';

// The checked development launcher marks only the local, simulated D1 connection.
// The client never chooses the buyer, merchant, mode, payment reference or amount.
export function checkoutFonepay(
  db: D1Database,
  buyerId: string | undefined,
  existing = false,
): FonepayTarget | null {
  if (!buyerId) return null;
  if (usesLocalInvoiceNumbers(db) && process.env.NODE_ENV !== 'production') {
    return {
      buyerId,
      terminalId: 'LOCALHBTEST',
      productId: '',
      maxAmountPaisa: 999_999_900,
      publicCheckout: true,
      simulated: true,
      autoRelease: true,
    };
  }
  const config = readMerchant(process.env, existing);
  if (!config || (!config.publicCheckout && config.buyerId !== buyerId))
    return null;
  return {
    buyerId,
    productId: config.productId,
    deliverySellerId: config.deliverySellerId,
    terminalId: config.terminalId,
    maxAmountPaisa: config.maxAmountPaisa,
    publicCheckout: config.publicCheckout,
    autoRelease: config.autoRelease,
    paused: config.paused,
    ...(config.stagingUntil ? { stagingUntil: config.stagingUntil } : {}),
  };
}

export async function paymentClient(
  db: D1Database,
  target: FonepayTarget,
  simulate = false,
) {
  if (
    target.simulated &&
    usesLocalInvoiceNumbers(db) &&
    process.env.NODE_ENV !== 'production' &&
    target.terminalId === 'LOCALHBTEST'
  ) {
    return {
      async authenticate() {},
      async generateQr(order: { referenceLabel: string }) {
        return {
          qrString: 'local-' + order.referenceLabel,
          displayName: 'Hastabazaar',
        };
      },
      async getStatus(order: { referenceLabel: string }) {
        return simulate
          ? { status: 'success' as const, traceId: 'L' + order.referenceLabel }
          : { status: 'pending' as const };
      },
    };
  }
  const config = readMerchant(process.env, true);
  if (simulate || !config || target.terminalId !== config.terminalId ||
      target.deliverySellerId !== config.deliverySellerId ||
      (config.deliverySellerId && (target.buyerId !== config.buyerId || target.productId !== config.productId ||
        target.maxAmountPaisa !== config.maxAmountPaisa || !target.autoRelease || target.publicCheckout)) ||
      target.stagingUntil !== config.stagingUntil ||
      (config.stagingUntil && (target.buyerId !== config.buyerId || target.productId !== config.productId ||
        target.maxAmountPaisa !== config.maxAmountPaisa || target.autoRelease || target.publicCheckout ||
        (!target.paused && config.paused))))
    throw new Error('Payment settings changed.');
  return createFonepayCheckoutClient(
    { ...config, privateKey: await loadFonepaySigningKey(config) },
    fetch,
  );
}
