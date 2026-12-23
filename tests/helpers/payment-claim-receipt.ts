import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { uploadPaymentClaimFile } from '../../lib/payments/payment-claim-files';
import type { manualOrderFixture } from './manual-payment-fixture';

export async function claimReceiptPdf(text = 'Fictional bank receipt') {
  const pdf = await PDFDocument.create();
  pdf.addPage([300, 160]).drawText(text);
  return new Uint8Array(await pdf.save({ useObjectStreams: false }));
}

export function paymentReceiptBucket() {
  const objects = new Map<string, ArrayBuffer>();
  const bucket = {
    async get(key: string) {
      const value = objects.get(key);
      return value ? { arrayBuffer: async () => value.slice(0), body: new Response(value.slice(0)).body } : null;
    },
    async put(key: string, value: ArrayBuffer) {
      objects.set(key, value.slice(0));
      return {};
    },
  } as unknown as R2Bucket;
  return { objects, bucket };
}

/** Store a real, validated receipt in the same isolated payment fixture as its order. */
export async function uploadClaimReceipt(
  f: Awaited<ReturnType<typeof manualOrderFixture>>,
  name = 'fictional-receipt.pdf',
  storage = paymentReceiptBucket(),
) {
  assert.ok(f.sqlite.prepare('PRAGMA database_list').all().every(row => row.file === ''));
  const bytes = await claimReceiptPdf(name);
  const { objects, bucket } = storage;
  const saved = await uploadPaymentClaimFile(f.db, bucket, {
    actorId: 'customer', requestId: crypto.randomUUID(), expectedRevision: null, now: f.now,
  }, f.orderId, new File([bytes], name, { type: 'application/pdf' }));
  const stored = objects.get(`private/payment-claims/${f.orderId}/${saved.id}`);
  assert.ok(stored);
  assert.deepEqual(new Uint8Array(stored), bytes);
  return saved.id;
}
