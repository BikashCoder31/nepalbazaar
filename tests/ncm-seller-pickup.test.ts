import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bookReadyNcmParcels } from '../lib/delivery/automatic-ncm';
import { ncmDispatchState } from '../lib/delivery/ncm-booking';
import { planSellerPickups } from '../lib/delivery/ncm-pickup';
import { commerceOrderFixture } from './helpers/commerce-order-fixture';
import {
  installOrderAutomationTables,
  connectTestCourier,
} from './helpers/automatic-order-fixture';

const runtime = {
  HASTABAZAAR_RUNTIME_ENV: 'test',
  NCM_API_BASE_URL: 'http://127.0.0.1:3120',
  NCM_API_TOKEN: 'fixture-token',
  NCM_AUTO_BOOK_STAFF_ID: 'owner',
};

for (const scenario of [
  'normal',
  'ticket lost',
  'address changed',
  'phone changed',
  'no phone',
  'parallel workers',
  'changed during booking',
  'branch only',
  'unavailable',
] as const) {
  void test(
    'two seller checkout on one pickup branch · ' + scenario,
    async (t) => {
      const f = await commerceOrderFixture(true);
      const { database: db, sqlite } = f;
      t.after(() => f.dispose());
      installOrderAutomationTables(sqlite);
      for (const [id, phone, street] of [
        ['seller-a', '9811111101', 'North Lane'],
        ['seller-b', '+9779811111102', 'South Lane'],
      ]) {
        sqlite
          .prepare('UPDATE seller_profiles SET support_phone=? WHERE id=?')
          .run(phone, id);
        sqlite
          .prepare(`INSERT INTO seller_operational_addresses(id,seller_id,purpose,province,district,municipality,locality,created_at,updated_at)
        VALUES(?,?,'pickup','Bagmati','Kathmandu','Kathmandu',?,1,1)
        ON CONFLICT(seller_id,purpose) DO UPDATE SET locality=excluded.locality,updated_at=1`)
          .run('pick-' + id, id, street);
      }
      await connectTestCourier(db, 'seller-a');
      sqlite.exec(`INSERT INTO ncm_pickup_branches SELECT id,'ncm',updated_at,'KATHMANDU',1 FROM seller_operational_addresses
      WHERE purpose='pickup' AND seller_id='seller-b'`);
      let checks = 0;
      const bookings: Array<{
        vref_id: string;
        weight: number;
        address: string;
        phone: string;
      }> = [];
      const tickets: Array<{
        branch: string;
        ticket_type: string;
        message: string;
      }> = [];
      t.mock.method(
        globalThis,
        'fetch',
        async (url: URL, options: RequestInit) => {
          assert.equal(url.origin, runtime.NCM_API_BASE_URL);
          if (url.pathname === '/api/v2/vendor/assigned-branches') {
            assert.equal(options.method, 'GET');
            assert.equal(options.body, undefined);
            checks++;
            if (scenario === 'unavailable')
              throw new Error('fixture connection down');
            return Response.json(['KATHMANDU']);
          }
          if (url.pathname === '/api/v1/shipping-rate')
            return Response.json({ charge: '110.25' });
          assert.equal(options.method, 'POST');
          assert.ok(typeof options.body === 'string');
          if (url.pathname === '/api/v1/order/create') {
            const body = JSON.parse(options.body);
            bookings.push(body);
            if (scenario === 'changed during booking' && body.weight === 0.51)
              sqlite.exec(
                "UPDATE seller_operational_addresses SET locality='New place',updated_at=3 WHERE seller_id='seller-a'",
              );
            return Response.json({ orderid: 800 + bookings.length });
          }
          assert.equal(url.pathname, '/api/v2/vendor/ticket/create/new');
          tickets.push(JSON.parse(options.body));
          if (scenario === 'ticket lost' && tickets.length === 1)
            throw new Error('lost response');
          return Response.json(
            { ticket: 900 + tickets.length },
            { status: 201 },
          );
        },
      );
      if (scenario === 'no phone')
        sqlite.exec(
          "UPDATE seller_profiles SET support_phone='' WHERE id='seller-a'",
        );
      await planSellerPickups(db, runtime, f.placed.orderNumber);
      if (scenario === 'phone changed')
        sqlite.exec(
          "UPDATE seller_profiles SET support_phone='9800000010' WHERE id='seller-a'",
        );
      assert.equal(checks, 1);
      const run = () => bookReadyNcmParcels(db, runtime);
      assert.deepEqual(await run(), { booked: 0, review: 0 });
      assert.equal(bookings.length + tickets.length, 0);
      if (scenario === 'address changed') {
        sqlite.exec(`UPDATE seller_operational_addresses SET locality='New Lane',updated_at=2 WHERE seller_id='seller-a';
        UPDATE ncm_pickup_branches SET address_updated_at=2 WHERE pickup_address_id IN
          (SELECT id FROM seller_operational_addresses WHERE seller_id='seller-a')`);
      }
      if (scenario === 'branch only')
        sqlite.exec(
          "UPDATE ncm_partner_settings SET delivery_type='Branch2Door'",
        );
      sqlite.exec(
        "UPDATE order_items SET fulfillment_status='ready_for_pickup'; UPDATE orders SET status='ready_for_pickup'",
      );
      for (const [index, shop] of ['seller-a', 'seller-b'].entries()) {
        const request = 'pack-' + shop,
          weight = 510 + index;
        sqlite
          .prepare(
            'INSERT INTO seller_parcel_weights(order_id,seller_id,weight_grams,item_count,recorded_by,recorded_at,request_id) VALUES(?,?,?,1,?,?,?)',
          )
          .run(
            f.orderId,
            shop,
            weight,
            'user-' + shop.slice(-1),
            index + 1,
            request,
          );
        sqlite
          .prepare(`INSERT INTO audit_logs(id,actor_id,action,subject_type,subject_id,reason,next_json,request_id,created_at)
        VALUES(?,?,'order.seller.ready_for_pickup','order',?,'Packed and weighed',?,?,?)`)
          .run(
            'event-' + shop,
            'user-' + shop.slice(-1),
            f.orderId,
            JSON.stringify({
              sellerId: shop,
              packedParcelWeightGrams: weight,
              automaticPickup: 1,
            }),
            request,
            index + 1,
          );
      }
      const results = await Promise.all(
        scenario === 'parallel workers' ? [run(), run()] : [run()],
      );
      assert.deepEqual(await run(), { booked: 0, review: 0 });
      const bothBlocked =
        scenario === 'branch only' || scenario === 'unavailable';
      const firstBlocked = [
        'address changed',
        'phone changed',
        'no phone',
      ].includes(scenario);
      assert.equal(bookings.length, bothBlocked ? 0 : firstBlocked ? 1 : 2);
      assert.equal(
        tickets.length,
        bookings.length - Number(scenario === 'changed during booking'),
      );
      if (scenario !== 'parallel workers')
        assert.equal(
          results[0].review,
          bothBlocked ? 2 : scenario === 'normal' ? 0 : 1,
        );
      if (firstBlocked) assert.equal(bookings[0].weight, 0.511);
      const history = sqlite
        .prepare(
          "SELECT reason,next_json FROM audit_logs WHERE action LIKE 'ncm.%'",
        )
        .all();
      assert.doesNotMatch(
        JSON.stringify(history),
        /981111110[12]|South Lane|North Lane/,
      );
      assert.equal(
        new Set(bookings.map((b) => b.vref_id)).size,
        bookings.length,
      );
      const records = sqlite
        .prepare('SELECT job_id AS id,ncm_order_id AS n FROM ncm_bookings')
        .all();
      const statuses = await ncmDispatchState(
        db,
        Date.now(),
        records.map((row) => String(row.id)),
      );
      for (const row of records) {
        const state = statuses.byJob.get(String(row.id));
        assert.equal(state?.state, 'booked');
        assert.equal(
          state.pickup?.state,
          (scenario === 'ticket lost' ||
            scenario === 'changed during booking') &&
            row.n === '801'
            ? 'review'
            : 'requested',
        );
      }
      for (const ticket of tickets) {
        assert.equal(ticket.branch, 'KATHMANDU');
        assert.equal(ticket.ticket_type, 'Pickup');
        assert.ok(ticket.message.length <= 500);
        const booking = bookings.find((b) =>
          ticket.message.includes(b.vref_id),
        );
        assert.ok(booking);
        assert.ok(
          ticket.message.includes(
            'NCM order ' + (801 + bookings.indexOf(booking)),
          ),
        );
        assert.equal(booking.phone, '9811111111');
        assert.doesNotMatch(booking.address, /Lane/);
        assert.doesNotMatch(ticket.message, /9811111111|Fictional Buyer/);
        const first = booking.weight === 0.51;
        assert.match(
          ticket.message,
          first ? /9811111101.*North Lane/ : /9811111102.*South Lane/,
        );
        assert.doesNotMatch(
          ticket.message,
          first ? /South Lane|9811111102/ : /North Lane|9811111101/,
        );
      }
    },
  );
}
