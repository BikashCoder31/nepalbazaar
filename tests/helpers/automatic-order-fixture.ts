import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { readDispatchParcels } from '../../app/admin/orders/dispatch/read-dispatch';
import {
  bookReadyNcmParcels,
  requestReadyPickup,
} from '../../lib/delivery/automatic-ncm';
import { planSellerPickups } from '../../lib/delivery/ncm-pickup';
import { applyConfirmedNcmProgress } from '../../lib/delivery/ncm-progress';
import {
  createNcmClient,
  ncmApiConfiguration,
  ncmConnectionFingerprint,
} from '../../lib/shipping/nepal-can-move';
import {
  checkOutstandingFonepay,
  readFonepayIntent,
  requestFonepayQr,
  type FonepayTarget,
} from '../../lib/payments/fonepay-checkout-orders';
import { createFonepayCheckoutClient } from '../../lib/payments/fonepay-checkout-v2';
import { fictionalFonepayQr } from './fictional-fonepay-qr';

const runtime = {
  HASTABAZAAR_RUNTIME_ENV: 'test',
  NCM_API_BASE_URL: 'http://127.0.0.1:3120',
  NCM_API_TOKEN: 'fixture-token',
  NCM_AUTO_BOOK_STAFF_ID: 'reviewer',
};

export function installOrderAutomationTables(sqlite: DatabaseSync) {
  assert.ok(
    sqlite
      .prepare('PRAGMA database_list')
      .all()
      .every((row) => row.file === ''),
  );
  for (const name of [
    '0165_delivery_failure_reasons',
    '0168_packed_parcel_weight',
    '0171_delivery_partners',
    '0172_ncm_api',
    '0173_fonepay_checkout',
  ]) {
    sqlite.exec(
      readFileSync(
        new URL('../../drizzle/' + name + '.sql', import.meta.url),
        'utf8',
      ),
    );
  }
}
export async function connectTestCourier(db: D1Database, sellerId: string) {
  await db
    .prepare(
      "INSERT INTO delivery_partners(id,name,status,booking_mode,collects_cod,created_at,updated_at) VALUES('ncm','Nepal Can Move','in_use','api',1,1,1)",
    )
    .run();
  const fingerprint = await ncmConnectionFingerprint(
    ncmApiConfiguration(runtime)!,
  );
  await db
    .prepare(
      "INSERT INTO ncm_partner_settings(partner_id,connection_fingerprint,assigned_branches_json,branches_json,connected_at,package_name,updated_at) VALUES('ncm',?,?,?,1,'Cups',1)",
    )
    .bind(
      fingerprint,
      JSON.stringify(['KATHMANDU']),
      JSON.stringify([
        { name: 'KATHMANDU', district: 'Kathmandu', areas: ['Kathmandu'] },
      ]),
    )
    .run();
  const mapping = await db
    .prepare(
      "INSERT INTO ncm_pickup_branches SELECT id,'ncm',updated_at,'KATHMANDU',1 FROM seller_operational_addresses WHERE seller_id=? AND purpose='pickup'",
    )
    .bind(sellerId)
    .run();
  assert.equal(mapping.meta.changes, 1);
}

export async function planTestPickup(db: D1Database, orderNumber: string) {
  const previous = globalThis.fetch;
  let checks = 0;
  try {
    globalThis.fetch = async (url, options) => {
      const u = new URL(url instanceof Request ? url.url : String(url));
      assert.equal(u.origin, runtime.NCM_API_BASE_URL);
      assert.equal(u.pathname, '/api/v2/vendor/assigned-branches');
      assert.equal(options?.method, 'GET');
      assert.equal(options?.body, undefined);
      checks++;
      return Response.json(['KATHMANDU']);
    };
    await planSellerPickups(db, runtime, orderNumber);
    await planSellerPickups(db, runtime, orderNumber);
    assert.equal(checks, 1);
    const row = await db.prepare("SELECT next_json AS plan FROM audit_logs WHERE action='ncm.pickup_plan' AND subject_id=(SELECT id FROM orders WHERE order_number=?)")
      .bind(orderNumber).first<{plan:string}>();
    assert.ok(row);
    assert.equal(JSON.parse(row.plan).pickups[0].ready, true);
    assert.doesNotMatch(row.plan, /Sample Lane|9866666662/);
    assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM ncm_bookings').first<{n:number}>())?.n,0);
  } finally {
    globalThis.fetch = previous;
  }
}

export async function payByTestQr(
  db: D1Database,
  target: FonepayTarget,
  orderNumber: string,
) {
  const original = await readFonepayIntent(db, target, orderNumber);
  assert.ok(original);
  assert.equal(original.orderStatus, 'pending_payment');
  const amount = (original.amountPaisa / 100).toFixed(2);
  const { terminalId } = target;
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  let requests = 0,
    status = 'pending',
    checks = 0;
  const client = createFonepayCheckoutClient(
    { username: 'fictional', password: 'fictional', terminalId, privateKey },
    async (url) => {
      if (url.endsWith('/login'))
        return Response.json({
          accessToken: 'fictional',
          tokenType: 'Bearer',
          expiresIn: 3600,
        });
      if (url.endsWith('/generate-intent-qr')) {
        requests++;
        return Response.json({
          qrString: fictionalFonepayQr(
            terminalId,
            amount,
            original.referenceLabel,
          ),
          status: 'Success',
          prn: original.referenceLabel,
          qrDisplayName: 'Fictional company',
        });
      }
      assert.ok(url.endsWith('/thirdPartyDynamicQrGetStatus'));
      checks++;
      return Response.json({
        prn: original.referenceLabel,
        merchantCode: terminalId,
        fonepayTraceId: 12345,
        paymentStatus: status,
        requestedAmount: amount,
        totalTransactionAmount: amount,
      });
    },
  );
  const job = () => checkOutstandingFonepay(db, target, client);
  assert.equal(await job(), 'idle');
  assert.ok(
    (await requestFonepayQr(db, target, orderNumber, client))?.qrString,
  );
  await requestFonepayQr(db, target, orderNumber, client);
  assert.equal(requests, 1);
  assert.equal(await job(), 'pending');
  assert.equal(
    (await readFonepayIntent(db, target, orderNumber))?.orderStatus,
    'pending_payment',
  );
  status = 'success';
  assert.equal(await job(), 'paid');
  assert.equal(await job(), 'idle');
  assert.equal(checks, 2);
  const refreshed = await readFonepayIntent(db, target, orderNumber);
  assert.equal(refreshed?.orderPaymentStatus, 'paid');
  assert.equal(refreshed.orderStatus, 'confirmed');
  assert.equal(refreshed.traceId, '12345');
  const count = async (sql: string) =>
    (await db.prepare(sql).bind(original.orderId).first<{ n: number }>())?.n;
  assert.equal(
    await count(
      'SELECT COUNT(*) n FROM order_fulfillment_holds WHERE source_id=? AND ended_at IS NULL',
    ),
    0,
  );
  assert.equal(
    await count(
      'SELECT COUNT(*) n FROM order_response_portions WHERE order_id=?',
    ),
    1,
  );
  assert.equal(
    await count(
      "SELECT COUNT(*) n FROM payments WHERE order_id=? AND status='captured'",
    ),
    1,
  );
  assert.equal(
    await count(
      "SELECT COUNT(*) n FROM audit_logs WHERE subject_id=? AND action='payment.fonepay_released'",
    ),
    1,
  );
  return original.referenceLabel;
}

export async function collectByTestCourier(
  db: D1Database,
  orderId: string,
  sellerId: string,
  cash: number,
  status: () => Promise<string | undefined>,
  stages: string[],
) {
  let bookings = 0;
  const pickups: string[] = [];
  const previous = globalThis.fetch;
  try {
    globalThis.fetch = async (url, options) => {
      const u = new URL(url instanceof Request ? url.url : String(url));
      assert.equal(u.origin, runtime.NCM_API_BASE_URL);
      if (u.pathname === '/api/v2/vendor/assigned-branches') return Response.json(['KATHMANDU']);
      if (u.pathname === '/api/v2/vendor/ticket/create/new') {
        assert.ok(typeof options?.body === 'string');
        const body = JSON.parse(options.body);
        assert.equal(body.ticket_type, 'Pickup');
        assert.equal(body.branch, 'KATHMANDU');
        pickups.push(body.message);
        return Response.json({ticket: 961}, {status:201});
      }
      if (u.pathname === '/api/v1/shipping-rate')
        return Response.json({ charge: '110.25' });
      if (u.pathname === '/api/v1/order/create') {
        assert.ok(typeof options?.body === 'string');
        const body = JSON.parse(options.body);
        assert.equal(body.weight, 0.55);
        assert.equal(Number(body.cod_charge) * 100, cash);
        assert.match(body.vref_id, /^HB[A-F0-9]{18}$/);
        bookings++;
        return Response.json({
          Message: 'Order Successfully Created',
          orderid: 747,
        });
      }
      assert.equal(u.pathname + u.search, '/api/v1/order?id=747');
      return Response.json({
        cod_charge: cash / 100,
        delivery_charge: '110.25',
        last_delivery_status: 'Delivered',
      });
    };
    assert.equal(
      (await readDispatchParcels(db, { orderId, sellerId }))[0]
        .packedWeightGrams,
      550,
    );
    assert.equal(
      (
        await bookReadyNcmParcels(db, {
          ...runtime,
          NCM_AUTO_BOOK_STAFF_ID: undefined,
        })
      ).booked,
      0,
    );
    await assert.rejects(
      bookReadyNcmParcels(db, {
        ...runtime,
        NCM_AUTO_BOOK_STAFF_ID: 'unknown-staff',
      }),
      /permission/,
    );
    assert.equal(bookings, 0);
    if (cash) {
      await requestReadyPickup(db, runtime, 'prep-ready_for_pickup');
    } else {
      // Recovery when the connection stops after the packing transaction commits.
      assert.deepEqual(await bookReadyNcmParcels(db, runtime), {
        booked: 1,
        review: 0,
      });
    }
    assert.equal(bookings, 1);
    assert.deepEqual(await bookReadyNcmParcels(db, runtime), {
      booked: 0,
      review: 0,
    });
    assert.equal(bookings, 1);
    assert.equal(pickups.length, 1);
    const seller = await db.prepare("SELECT a.locality,s.support_phone AS phone FROM seller_profiles s JOIN seller_operational_addresses a ON a.seller_id=s.id AND a.purpose='pickup' WHERE s.id=?")
      .bind(sellerId).first<{locality:string;phone:string}>();
    assert.ok(seller && pickups[0].includes(seller.locality) && pickups[0].includes(seller.phone.slice(-10)));
    assert.match(pickups[0], /NCM order 747/);
    const [booked] = await readDispatchParcels(db, { orderId, sellerId });
    assert.equal(booked.trackingNumber, '747');
    assert.equal(booked.codDuePaisa, cash);
    const booking = {
      jobId: booked.jobId!,
      actorId: 'reviewer',
      partnerId: 'ncm',
      ncmOrderId: '747',
    };
    const client = createNcmClient(ncmApiConfiguration(runtime)!);
    for (const milestone of [
      'Pickup Complete',
      'Dispatched',
      'Sent for Delivery',
      'Delivered',
      'Delivered',
    ]) {
      await applyConfirmedNcmProgress(db, {
        booking,
        status: milestone,
        client,
        now: Date.now(),
      });
      const current = String(await status());
      if (current !== stages.at(-1)) stages.push(current);
    }
  } finally {
    globalThis.fetch = previous;
  }
}
