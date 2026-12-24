import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { cancellationPreview, cancelSelectedParcels } from '../lib/cancellation/repository';
import {
  addCustomerComplaintReply,
  ComplaintConflictError,
  createCustomerComplaint,
  respondToComplaintAsSeller,
} from '../lib/db/repositories/complaints';
import { translateSqliteSql } from '../lib/runtime/node-bindings';
import { commerceOrderFixture } from './helpers/commerce-order-fixture';
import { publishCareForm } from './helpers/published-care-form';

const fixture = { db: null as D1Database | null };
Object.assign(globalThis, { complaintReplyFixture: fixture });
registerHooks({
  resolve(specifier, context, next) {
    const modules: Record<string, string> = {
      'cloudflare:workers': 'export const env = {get DB(){return globalThis.complaintReplyFixture.db}};',
      '@/lib/auth/staff': `
        export class StaffAuthorizationError extends Error {}
        export async function requireStaffApi() { return {id: "owner", role: "super_admin"}; }
      `,
    };
    return modules[specifier]
      ? { url: 'data:text/javascript,' + encodeURIComponent(modules[specifier]), shortCircuit: true }
      : next(specifier, context);
  },
});

// SQLite allows a SELECT from complaints in the INSERT. MariaDB returns 1442
// when either AFTER INSERT trigger then tries to update that same table.
function watchReplySql(db: D1Database) {
  const sql = new WeakMap<D1PreparedStatement, string>();
  const inserts: { previous: string; insert: string }[] = [];
  const database = {
    prepare(query: string) {
      const statement = db.prepare(query);
      sql.set(statement, query);
      return statement;
    },
    batch(statements: D1PreparedStatement[]) {
      for (const [i, statement] of statements.entries()) {
        const query = sql.get(statement) ?? '';
        if (/INSERT INTO complaint_events\b/i.test(query)) {
          inserts.push({ previous: sql.get(statements[i - 1]) ?? '', insert: translateSqliteSql(query) });
        }
      }
      return db.batch(statements);
    },
  } as D1Database;
  return { database, inserts };
}

void test('cancelled order replies keep MariaDB triggers, access checks and exact retries intact', async (t) => {
  const f = await commerceOrderFixture();
  try {
    const { database: db, sqlite, access } = f;
    const sellerIds = ['seller-a'];
    const { fingerprint } = await cancellationPreview(db, access, sellerIds);
    await cancelSelectedParcels(db, access, {
      sellerIds, fingerprint, note: 'Cancel this fictional order before staff reply.',
      requestId: 'cancel-before-reply', now: Date.now(),
    });
    const order = () => sqlite.prepare('SELECT status, payment_status FROM orders WHERE id=?').get(f.orderId);
    const before = order();
    assert.equal(before?.status, 'cancelled');

    const customer = { ...access, receiptTokenHash: null, locale: 'en-NP' as const };
    const subject = 'Please check this order';
    const detail = 'Please confirm that my parcel will no longer be sent.';
    const { id } = await createCustomerComplaint(db, {
      ...customer, orderItemId: null, category: 'service', subject, detail,
      requestId: 'create-service-case', now: Date.now(),
    });
    const state = () => sqlite.prepare(
      'SELECT status, assigned_to, waiting_for, first_action_at FROM complaints WHERE id=?',
    ).get(id);
    assert.equal(state()?.status, 'open');
    assert.equal(state()?.assigned_to, 'owner');
    const sourceFormId = 'staff.complaint-case-action';
    const { version } = await publishCareForm(db, 'owner', sourceFormId);
    const { database, inserts } = watchReplySql(db);
    fixture.db = database;
    const { POST } = await import('../app/api/admin/complaints/[id]/route');
    const reply = {
      action: 'investigate', publicMessageEn: 'We will check it now.', note: 'We checked the order here.',
      idempotencyKey: 'staff-first-reply', sourceFormId, formVersion: version, customAnswers: [],
    };
    const post = (changes: Record<string, unknown> = {}) => POST(
      new Request('https://example.test/api/admin/complaints/' + id, {
        method: 'POST', headers: { 'content-type': 'application/json', 'X-Hastabazaar-Actor': 'owner' },
        body: JSON.stringify({ ...reply, ...changes }),
      }),
      { params: Promise.resolve({ id }) },
    );
    for (const fieldId of ['action', 'publicMessageEn', 'note', 'resolutionEn']) {
      const invalid = await post({ action: 'resolve', resolutionEn: reply.publicMessageEn, [fieldId]: 'bad' });
      assert.equal(invalid.status, 400);
      const body = await invalid.json() as { fieldId: string };
      assert.equal(body.fieldId, fieldId);
    }
    assert.equal(state()?.first_action_at, null);
    assert.deepEqual(await (await post()).json(), { ok: true });
    assert.deepEqual(await (await post()).json(), { ok: true });
    assert.equal((await post({ publicMessageEn: 'A different reply.' })).status, 409);
    assert.equal(state()?.status, 'investigating');
    assert.ok(state()?.first_action_at);
    assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM complaint_events WHERE request_id=?')
      .get(reply.idempotencyKey)?.n, 1);

    const answer = {
      ...customer, complaintId: id, message: 'Thanks for your help.', now: Date.now(),
      requestId: 'customer-response',
    };
    await assert.rejects(addCustomerComplaintReply(database, answer), ComplaintConflictError);
    assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM complaint_events WHERE request_id=?')
      .get(answer.requestId)?.n, 0);
    const question = { action: 'request_customer', idempotencyKey: 'staff-question' };
    assert.equal((await post(question)).status, 200);
    assert.equal(state()?.waiting_for, 'customer');
    await addCustomerComplaintReply(database, { ...answer, now: Date.now() });
    assert.equal(state()?.waiting_for, 'none');

    const item = sqlite.prepare('SELECT id FROM order_items WHERE order_id=?').get(f.orderId);
    const sellerCase = await createCustomerComplaint(db, {
      ...customer, orderItemId: String(item?.id), category: 'product', subject, detail,
      requestId: 'create-item-case', now: Date.now(),
    });
    await respondToComplaintAsSeller(database, {
      complaintId: sellerCase.id, actorId: 'user-a', sellerId: 'seller-a',
      response: 'This parcel was never sent.', requestId: 'seller-response', now: Date.now(),
    });
    const second = {complaintId:sellerCase.id,actorId:'user-a',sellerId:'seller-a',
      response:'The courier also confirmed the parcel is here.',requestId:'seller-response-again',now:Date.now()};
    await respondToComplaintAsSeller(database,second);
    await respondToComplaintAsSeller(database,second);
    assert.deepEqual(sqlite.prepare("SELECT internal_note FROM complaint_events WHERE complaint_id=? AND action='seller_responded' ORDER BY created_at,request_id").all(sellerCase.id).map(row=>row.internal_note),['This parcel was never sent.',second.response]);
    assert.equal(inserts.length, 6);
    for (const { previous, insert } of inserts) {
      assert.match(previous, /^UPDATE complaints SET/i);
      assert.doesNotMatch(insert, /\b(?:FROM|JOIN)\s+complaints\b/i);
      assert.match(insert, /WHERE ROW_COUNT\(\)\s*=\s*1/i);
    }
    assert.deepEqual(order(), before);

    const log = t.mock.method(console, 'error', () => {});
    t.mock.method(database, 'batch', async () => {
      throw Object.assign(new Error(reply.note), { errno: 1442 });
    });
    const failed = await post({ idempotencyKey: 'failed-attempt' });
    assert.equal(failed.status, 500);
    const result = await failed.json() as { error: string };
    assert.match(result.error, /check the case history/i);
    assert.ok(!JSON.stringify([result, log.mock.calls[0].arguments]).includes(reply.note));
  } finally {
    fixture.db = null;
    await f.dispose();
  }
});
