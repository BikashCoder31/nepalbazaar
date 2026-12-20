import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PNG } from 'pngjs';
import { bankQrAvailable, readBankTransferQrs } from '../lib/payments/staging-bank-transfer-qr';

const stagingOrigin = 'https://staging.hastabazaar.com';
const productionOrigin = 'https://hastabazaar.com';
const order = {
  state: 'awaiting_payment',
  now: 1000,
  cutoffAt: 2000,
  remainingPaisa: 12_500,
  instruction: { accountVersionId: 'qa-bank-version-1', requiresAccountReview: false },
};
const png = Buffer.from(PNG.sync.write(new PNG({ width: 8, height: 11 })));

function mediaFixture(missingSuffix?: string) {
  const keys: string[] = [];
  const bucket = {
    async get(key: string) {
      keys.push(key);
      if (missingSuffix && key.endsWith(missingSuffix)) return null;
      return {
        size: png.length,
        httpMetadata: { contentType: 'image/png' },
        body: new Response(Uint8Array.from(png)).body,
      };
    },
  } as unknown as Pick<R2Bucket, 'get'>;
  return { bucket, keys };
}

void test('loads both staged bank codes only for the order’s verified account version', async () => {
  const { bucket, keys } = mediaFixture();
  const posters = await readBankTransferQrs(stagingOrigin, bucket, order);
  assert.deepEqual(posters.map(poster => poster.name), ['Fonepay', 'Nabil NEPALPAY']);
  assert.deepEqual(keys, [
    'private/company-bank-qr/qa-bank-version-1/fonepay.png',
    'private/company-bank-qr/qa-bank-version-1/nepalpay.png',
  ]);
  assert.ok(posters.every(poster => poster.src === 'data:image/png;base64,' + png.toString('base64') &&
    poster.width === 8 && poster.height === 11));
});

void test('skips QR data on other origins and when the buyer should not pay again', async () => {
  const { bucket, keys } = mediaFixture();
  for (const [origin, payment] of [
    ['https://unknown.hastabazaar.com', order],
    ['http://localhost:3018', order],
    [stagingOrigin, { ...order, state: 'under_review' }],
    [stagingOrigin, { ...order, now: order.cutoffAt }],
    [stagingOrigin, { ...order, remainingPaisa: 0 }],
    [stagingOrigin, { ...order, instruction: { ...order.instruction, requiresAccountReview: true } }],
    [stagingOrigin, { ...order, instruction: { ...order.instruction, accountVersionId: '../other' } }],
  ] as const) {
    assert.deepEqual(await readBankTransferQrs(origin, bucket, payment), []);
  }
  assert.deepEqual(keys, []);
});

void test('loads both manual posters for the payable production order and skips them after payment', async () => {
  const { bucket, keys } = mediaFixture();
  const payment = { ...order, instruction: { ...order.instruction, accountVersionId: 'fictional-production-account-2' } };
  const images = await readBankTransferQrs(productionOrigin, bucket, payment);
  assert.deepEqual(images.map(image => image.name), ['Fonepay', 'Nabil NEPALPAY']);
  assert.deepEqual(keys, [
    'private/company-bank-qr/fictional-production-account-2/fonepay.png',
    'private/company-bank-qr/fictional-production-account-2/nepalpay.png',
  ]);
  assert.deepEqual(await readBankTransferQrs(productionOrigin, bucket, { ...payment, remainingPaisa: 0 }), []);
  assert.equal(keys.length, 2);
});

void test('keeps the normal bank instructions usable when the staged upload is incomplete', async () => {
  const { bucket } = mediaFixture('nepalpay.png');
  assert.deepEqual(await readBankTransferQrs(stagingOrigin, bucket, order), []);
});

void test('checkout advertises QR only for the complete verified account image set', async () => {
  const id = order.instruction.accountVersionId;
  const {bucket,keys} = mediaFixture();
  assert.equal(await bankQrAvailable(productionOrigin,bucket,'../other'),false);
  assert.equal(await bankQrAvailable('https://untrusted.example',bucket,id),false);
  assert.deepEqual(keys,[]);
  assert.equal(await bankQrAvailable(productionOrigin,bucket,id),true);
  assert.equal(await bankQrAvailable(stagingOrigin,mediaFixture('fonepay.png').bucket,id),false);
  assert.equal(await bankQrAvailable(productionOrigin,undefined,id),false);
});
