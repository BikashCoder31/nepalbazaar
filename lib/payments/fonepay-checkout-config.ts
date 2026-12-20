import { createPrivateKey } from 'node:crypto';
import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { FonepayCheckoutError } from './fonepay-checkout-v2';
import type { FonepayTarget } from './fonepay-checkout-orders';

function inside(root: string, path: string) {
  const part = relative(root, path);
  return part !== '..' && !part.startsWith('..' + sep) && !isAbsolute(part);
}

const stagingOrigin = 'https://staging.hastabazaar.com';
const stagingWindowMs = 30 * 60_000;

// A separate, time-limited opt-in. The usual production variables alone must
// never enable a merchant on staging, even with a production-mode Node build.
function stagingDeadline(env: Record<string, string | undefined>) {
  const start = env.FONEPAY_STAGING_STARTED_AT;
  if (env.APP_ORIGIN !== stagingOrigin || env.FONEPAY_STAGING_APPROVED_ORIGIN !== stagingOrigin ||
      env.APP_ALLOWED_ORIGINS || env.DB_HOST !== 'localhost' || env.DB_PORT !== '3306' ||
      env.DB_NAME !== 'hastabaz_staging' || env.DB_USER !== 'hastabaz_stageapp' ||
      env.HASTABAZAAR_PAYMENT_MODE || env.FONEPAY_AUTO_RELEASE !== 'off' ||
      Object.keys(env).some(key => key.startsWith('NCM_') && env[key]) ||
      !start || !/^\d{13}$/.test(start) || Number(start) > Date.now()) return null;
  return Number(start) + stagingWindowMs;
}

export function readFonepayPilotConfig(environment: Record<string, string | undefined>) {
  const config = readMerchant(environment);
  return config && !config.publicCheckout ? config : null;
}

// Only an explicit public mode admits new public orders. Off still permits
// status checks for existing references if the merchant keys are present.
export function readMerchant(environment: Record<string, string | undefined>, existing = false) {
  const mode = environment.FONEPAY_CHECKOUT_MODE;
  if (environment.NODE_ENV !== 'production' || environment.HASTABAZAAR_RUNTIME_ENV !== 'production' ||
      environment.HASTABAZAAR_PAYMENT_MODE === 'simulated') return null;
  const staging = mode === 'staging-restricted' || mode === 'staging-status';
  const deliveryTest = mode === 'restricted-delivery';
  const staffPickup = mode === 'public-manual';
  const restricted = mode === 'restricted' || staging || deliveryTest;
  const stagingUntil = staging ? stagingDeadline(environment) : null;
  if (staging) {
    if (!stagingUntil) return null;
  } else if (environment.APP_ORIGIN !== 'https://hastabazaar.com' ||
      environment.FONEPAY_STAGING_APPROVED_ORIGIN || environment.FONEPAY_STAGING_STARTED_AT ||
      (!restricted && !staffPickup && mode !== 'public' && mode !== 'off')) return null;
  const paused = mode === 'off' || mode === 'staging-status' || (stagingUntil !== null && Date.now() >= stagingUntil);
  if (paused && !existing) return null;
  const {
    FONEPAY_CHECKOUT_TEST_BUYER_ID: buyerId, FONEPAY_CHECKOUT_TEST_PRODUCT_ID: productId,
    FONEPAY_USERNAME: username, FONEPAY_PASSWORD: password, FONEPAY_TERMINAL_ID: terminalId,
    FONEPAY_PRIVATE_KEY_PATH: keyPath, FONEPAY_PRIVATE_KEY_PASSPHRASE: passphrase,
    FONEPAY_CHECKOUT_MAX_PAISA: amountLimit,
  } = environment;
  const maxAmountPaisa = Number(amountLimit);
  const deliverySellerId = environment.FONEPAY_CHECKOUT_TEST_SELLER_ID;
  // Require a clean switch out of the test. Release verified orders for packing
  // while leaving each pickup request to Dispatch.
  if (staffPickup && (buyerId || productId || deliverySellerId)) return null;
  if (deliveryTest && ![deliverySellerId, buyerId, productId].every(id => /^[a-zA-Z0-9:_-]{1,100}$/.test(id ?? ''))) return null;
  if ((deliveryTest || staffPickup) && (
      environment.FONEPAY_AUTO_RELEASE !== 'on' || environment.NCM_AUTO_BOOK_STAFF_ID ||
      environment.NCM_DEMO_API_TOKEN || !environment.NCM_API_TOKEN ||
      !/^https:\/\/portal\.nepalcanmove\.com\/?$/.test(environment.NCM_API_BASE_URL ?? '') ||
      !/^[A-Za-z0-9_-]{32,512}$/.test(environment.NCM_WEBHOOK_KEY ?? ''))) return null;
  if ((restricted && (!buyerId?.trim() || !productId?.trim())) || !username?.trim() || username.includes(':') || !password ||
      !terminalId || !/^[a-zA-Z0-9]{1,16}$/.test(terminalId) || !passphrase || !keyPath ||
      !isAbsolute(keyPath) || resolve(keyPath) !== keyPath || inside(process.cwd(), keyPath) ||
      (environment.MEDIA_ROOT && inside(resolve(environment.MEDIA_ROOT), keyPath)) || !/^\d{3,9}$/.test(amountLimit ?? '') ||
      maxAmountPaisa < 100 || maxAmountPaisa > 999_999_900) return null;
  return { buyerId: restricted ? buyerId! : '', productId: restricted ? productId! : '', username, password, terminalId, keyPath, passphrase, maxAmountPaisa,
    ...(deliveryTest ? {deliverySellerId} : {}),
    publicCheckout: !restricted, paused,
    ...(stagingUntil ? { stagingUntil } : {}),
    ...(environment.FONEPAY_AUTO_RELEASE === 'on' ? {autoRelease: true} : {}) } satisfies FonepayTarget & {
    username: string; password: string; keyPath: string; passphrase: string;
  };
}

export async function loadFonepaySigningKey({ keyPath, passphrase }: { keyPath: string; passphrase: string }) {
  try {
    if (await realpath(keyPath) !== keyPath) throw new FonepayCheckoutError('configuration');
    const file = await open(keyPath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const info = await file.stat();
      if (!info.isFile() || (info.mode & 0o077) !== 0 || (process.getuid && info.uid !== process.getuid())) {
        throw new FonepayCheckoutError('configuration');
      }
      const limit = 8192;
      const buffer = Buffer.alloc(limit + 1);
      try {
        const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
        const keyPem = buffer.subarray(0, bytesRead);
        if (bytesRead !== info.size || bytesRead > limit || !keyPem.toString('utf8', 0, 37).startsWith('-----BEGIN ENCRYPTED PRIVATE KEY-----')) {
          throw new FonepayCheckoutError('configuration');
        }
        const key = createPrivateKey({ key: keyPem, format: 'pem', passphrase });
        if (key.asymmetricKeyType !== 'rsa') throw new FonepayCheckoutError('configuration');
        return key;
      } finally {
        buffer.fill(0);
      }
    } finally {
      await file.close();
    }
  } catch {
    throw new FonepayCheckoutError('configuration');
  }
}
