import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readMerchant } from '../lib/payments/fonepay-checkout-config';
import { automaticPickupActor } from '../lib/shipping/nepal-can-move';
import { ncmRateCheckout } from '../lib/delivery/ncm-checkout';

const settings = {
  APP_ORIGIN: 'https://hastabazaar.com', NODE_ENV: 'production', HASTABAZAAR_RUNTIME_ENV: 'production',
  FONEPAY_CHECKOUT_MODE: 'public-manual', FONEPAY_AUTO_RELEASE: 'on',
  FONEPAY_CHECKOUT_MAX_PAISA: '50000', FONEPAY_TERMINAL_ID: 'EXAMPLE',
  FONEPAY_USERNAME: 'fixture', FONEPAY_PASSWORD: 'simulation', FONEPAY_PRIVATE_KEY_PATH: '/fixture/example.pem',
  FONEPAY_PRIVATE_KEY_PASSPHRASE: 'unused', NCM_API_TOKEN: 'fixture-token',
  NCM_API_BASE_URL: 'https://portal.nepalcanmove.com', NCM_WEBHOOK_KEY: 'w'.repeat(32),
};
void test('public payments can release for packing with live quotes and staff-booked pickup', () => {
  const config = readMerchant(settings);
  assert.ok(config?.publicCheckout && config.autoRelease);
  assert.equal(config.maxAmountPaisa,50000);
  assert.equal(automaticPickupActor(settings),null);
  assert.equal(ncmRateCheckout(settings)?.kind,'ncm');
});
void test('manual dispatch requires a clean switch, live delivery settings and no automatic pickup', () => {
  for (const change of [
    { FONEPAY_AUTO_RELEASE:'off' }, { FONEPAY_CHECKOUT_MODE:'unknown' }, { NCM_AUTO_BOOK_STAFF_ID:'staff' },
    { FONEPAY_CHECKOUT_TEST_SELLER_ID:'shop' }, { FONEPAY_CHECKOUT_TEST_PRODUCT_ID:'product' },
    { FONEPAY_CHECKOUT_TEST_BUYER_ID:'buyer' }, { APP_ORIGIN:'https://staging.hastabazaar.com' },
    { NCM_API_TOKEN:'' }, { NCM_DEMO_API_TOKEN:'demo' }, { NCM_WEBHOOK_KEY:'short' },
    { NCM_API_BASE_URL:'https://demo.nepalcanmove.com' }, { HASTABAZAAR_PAYMENT_MODE:'simulated' },
  ]) assert.equal(readMerchant({...settings,...change}),null,Object.keys(change)[0]);
});
