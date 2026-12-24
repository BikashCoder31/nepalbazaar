import {prepareInitialResponseNotices} from './response-notifications';
import {prepareOrderResponseRelease} from './response-workflow';
import { staffMutationGuard } from '../db/repositories/staff-mutation-guard';

// All pending reviews need the same phone call, including reviews saved
// before customer flags were added. Neither a failed call nor age releases it.
export const pendingCodCallsSql = `FROM first_cod_reviews r JOIN orders o ON o.id=r.order_id
  JOIN users buyer ON buyer.id=r.customer_id
  WHERE r.status='pending' AND o.status='confirmed' AND o.payment_mode='cod'`;

export const FIRST_COD_THRESHOLD_PAISA = 500000;
export class FirstCodReviewConflictError extends Error {}
export interface FirstCodReview {
  orderId: string;
  customerId: string;
  totalPaisa: number;
  status: 'pending' | 'confirmed';
  createdAt: number;
  confirmedBy: string | null;
  confirmedAt: number | null;
  reason: string | null;
  requestId: string | null;
  holdSource?: 'first_order' | 'customer_flag';
}

export async function customerCodSchemaAvailable(db: D1Database): Promise<boolean> {
  if ((db as D1Database & { dialect?: string }).dialect === 'mariadb') {
    const row = await db.prepare(`SELECT COUNT(*) AS found FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA=DATABASE() AND ((TABLE_NAME='users' AND COLUMN_NAME='cod_confirmation_required')
        OR (TABLE_NAME='first_cod_reviews' AND COLUMN_NAME='hold_source'))`).first<{ found: number }>();
    return Number(row?.found) === 2;
  }
  const [users, reviews] = await Promise.all([
    db.prepare('PRAGMA table_info(users)').all<{ name: string }>(),
    db.prepare('PRAGMA table_info(first_cod_reviews)').all<{ name: string }>(),
  ]);
  return users.results.some(column => column.name === 'cod_confirmation_required') &&
    reviews.results.some(column => column.name === 'hold_source');
}

export async function customerMustConfirmCod(db: D1Database, customerId: string): Promise<boolean> {
  if (!await customerCodSchemaAvailable(db)) return false;
  return Boolean(await db.prepare(`SELECT 1 FROM users WHERE id=? AND HEX(id)=HEX(?)
    AND status='active' AND cod_confirmation_required=1`).bind(customerId, customerId).first());
}

/** Prepared after the order INSERT, with purchase history evaluated in the same commit. Total includes delivery and discounts, before wallet credit. */
export function prepareFirstCodReview(
  db: D1Database,
  o: { customerId: string; orderId: string; totalPaisa: number; now: number; customerFlagAvailable?: boolean },
): D1PreparedStatement[] {
  if (!o.customerId || !Number.isSafeInteger(o.totalPaisa) || o.totalPaisa < 0)
    throw new FirstCodReviewConflictError(
      'A verified buyer and valid order total are required.',
    );
  if (o.customerFlagAvailable) {
    return [db.prepare(`INSERT INTO first_cod_reviews(order_id,customer_id,total_paisa,status,created_at,hold_source)
      SELECT o.id,o.customer_id,?,'pending',?,CASE WHEN buyer.cod_confirmation_required=1 THEN 'customer_flag' ELSE 'first_order' END
      FROM orders o JOIN users buyer ON buyer.id=o.customer_id
      WHERE o.id=? AND o.customer_id=? AND o.payment_mode='cod' AND o.status='confirmed'
        AND o.grand_total_paisa+o.wallet_credit_paisa=?
        AND (buyer.cod_confirmation_required=1 OR (? >= ? AND NOT EXISTS(
          SELECT 1 FROM orders history WHERE history.customer_id=o.customer_id AND history.status='delivered'
        )))`).bind(o.totalPaisa, o.now, o.orderId, o.customerId, o.totalPaisa, o.totalPaisa, FIRST_COD_THRESHOLD_PAISA)];
  }
  return [
    db
      .prepare(
        "INSERT INTO first_cod_reviews(order_id,customer_id,total_paisa,status,created_at) SELECT id,customer_id,?,'pending',? FROM orders WHERE id=? AND customer_id=? AND payment_mode='cod' AND status='confirmed' AND grand_total_paisa+wallet_credit_paisa=? AND ?>=? AND NOT EXISTS(SELECT 1 FROM orders history WHERE history.customer_id=? AND history.status='delivered')",
      )
      .bind(
        o.totalPaisa,
        o.now,
        o.orderId,
        o.customerId,
        o.totalPaisa,
        o.totalPaisa,
        FIRST_COD_THRESHOLD_PAISA,
        o.customerId,
      ),
  ];
}
export async function getFirstCodReview(
  db: D1Database,
  orderId: string,
  includeHoldSource = false,
): Promise<FirstCodReview | null> {
  return db
    .prepare(
      `SELECT order_id AS orderId,customer_id AS customerId,total_paisa AS totalPaisa,status,created_at AS createdAt,
        confirmed_by AS confirmedBy,confirmed_at AS confirmedAt,reason,request_id AS requestId${includeHoldSource ? ',hold_source AS holdSource' : ''}
        FROM first_cod_reviews WHERE order_id=?`,
    )
    .bind(orderId)
    .first<FirstCodReview>();
}
export async function assertFirstCodFulfillmentAllowed(
  db: D1Database,
  orderId: string,
  Conflict: new (message: string) => Error = FirstCodReviewConflictError,
) {
  if ((await getFirstCodReview(db, orderId))?.status === 'pending')
    throw new Conflict(
      'This cash-on-delivery order is awaiting staff confirmation before fulfillment.',
    );
}
export async function confirmFirstCodReview(
  db: D1Database,
  o: {
    orderId: string;
    actorId: string;
    reason: string;
    requestId: string;
    now: number;
  },
) {
  const reason = o.reason.trim();
  if (reason.length < 8 || reason.length > 500)
    throw new FirstCodReviewConflictError(
      'Confirmation reason must contain 8–500 characters.',
    );
  if (!/^[a-zA-Z0-9:_-]{1,100}$/.test(o.requestId))
    throw new FirstCodReviewConflictError(
      'A valid confirmation request reference is required.',
    );
  const authority = await staffMutationGuard(
    db,
    o.actorId,
    'order.manage',
    FirstCodReviewConflictError,
  );
  const review = await getFirstCodReview(db, o.orderId);
  const order = await db
    .prepare('SELECT status FROM orders WHERE id=?')
    .bind(o.orderId)
    .first<{ status: string }>();
  if (!review || !order || order.status === 'cancelled')
    throw new FirstCodReviewConflictError(
      'COD confirmation is not available for this order, or it was cancelled.',
    );
  if (review.status === 'confirmed') {
    if (
      review.confirmedBy === o.actorId &&
      review.reason === reason &&
      review.requestId === o.requestId
    ) {
      const replayGuard = crypto.randomUUID();
      try {
        await db.batch([
          ...authority.statements,
          db
            .prepare(
              "INSERT INTO operation_transaction_guards(id,valid) SELECT ?,CASE WHEN EXISTS(SELECT 1 FROM first_cod_reviews r JOIN orders o ON o.id=r.order_id WHERE r.order_id=? AND r.status='confirmed' AND r.confirmed_by=? AND r.reason=? AND r.request_id=? AND o.status<>'cancelled') AND EXISTS(SELECT 1 FROM audit_logs WHERE action='order.first_cod_confirmed' AND subject_id=? AND actor_id=? AND request_id=? AND reason=?) THEN 1 ELSE 0 END",
            )
            .bind(
              replayGuard,
              o.orderId,
              o.actorId,
              reason,
              o.requestId,
              o.orderId,
              o.actorId,
              o.requestId,
              reason,
            ),
          db
            .prepare('DELETE FROM operation_transaction_guards WHERE id=?')
            .bind(replayGuard),
        ]);
      } catch {
        throw new FirstCodReviewConflictError(
          'The order or staff permission changed. Refresh before confirming.',
        );
      }
      return review;
    }
    throw new FirstCodReviewConflictError(
      'This confirmation reference belongs to a different decision.',
    );
  }
  const guardId = crypto.randomUUID();
  try {
    await db.batch([
      ...authority.statements,
      db
        .prepare(
          "INSERT INTO operation_transaction_guards(id,valid) SELECT ?,CASE WHEN EXISTS(SELECT 1 FROM first_cod_reviews r JOIN orders o ON o.id=r.order_id WHERE r.order_id=? AND r.status='pending' AND o.status='confirmed') AND NOT EXISTS(SELECT 1 FROM audit_logs WHERE request_id=?) AND NOT EXISTS(SELECT 1 FROM first_cod_reviews WHERE request_id=?) THEN 1 ELSE 0 END",
        )
        .bind(guardId, o.orderId, o.requestId, o.requestId),
      db
        .prepare(
          "UPDATE first_cod_reviews SET status='confirmed',confirmed_by=?,confirmed_at=?,reason=?,request_id=? WHERE order_id=? AND status='pending'",
        )
        .bind(o.actorId, o.now, reason, o.requestId, o.orderId),
      db
        .prepare(
          "INSERT INTO audit_logs(id,actor_id,action,subject_type,subject_id,reason,previous_json,next_json,request_id,created_at) VALUES (?,?,'order.first_cod_confirmed','order',?,?,?, ?,?,?)",
        )
        .bind(
          crypto.randomUUID(),
          o.actorId,
          o.orderId,
          reason,
          JSON.stringify({ status: 'pending' }),
          JSON.stringify({
            status: 'confirmed',
            totalPaisa: review.totalPaisa,
          }),
          o.requestId,
          o.now,
        ),
      ...prepareOrderResponseRelease(db,o.orderId),...await prepareInitialResponseNotices(db,o.orderId),
      db
        .prepare('DELETE FROM operation_transaction_guards WHERE id=?')
        .bind(guardId),
    ]);
  } catch (error) {
    if (
      error instanceof Error &&
      /constraint|confirmation|guard|immutable/i.test(error.message)
    )
      throw new FirstCodReviewConflictError(
        'The order or staff permission changed. Refresh before confirming.',
      );
    throw error;
  }
  return getFirstCodReview(db, o.orderId);
}

/** Call only on an already authorized order list. Financial and fulfillment status remain unchanged. */
export async function withFirstCodPresentation<
  T extends { orderNumber: string; status: string },
>(
  db: D1Database,
  orders: readonly T[],
): Promise<(T & { firstCodPending: boolean })[]> {
  if (!orders.length) return [];
  const pending = new Set<string>();
  for (let offset = 0; offset < orders.length; offset += 100) {
    const chunk = orders.slice(offset, offset + 100);
    const rows = await db
      .prepare(
        "SELECT o.order_number AS orderNumber FROM orders o JOIN first_cod_reviews r ON r.order_id=o.id WHERE r.status='pending' AND o.status<>'cancelled' AND o.order_number IN (" +
          chunk.map(() => '?').join(',') +
          ')',
      )
      .bind(...chunk.map((order) => order.orderNumber))
      .all<{ orderNumber: string }>();
    for (const row of rows.results) pending.add(row.orderNumber);
  }
  return orders.map((order) => ({
    ...order,
    firstCodPending: pending.has(order.orderNumber),
  }));
}

export async function recordMissedCodCall(db:D1Database, input:{orderId:string;actorId:string;requestId:string;now:number}) {
  const authority=await staffMutationGuard(db,input.actorId,'order.manage',FirstCodReviewConflictError);
  if (!/^[a-zA-Z0-9:_-]{1,100}$/.test(input.requestId)) throw new FirstCodReviewConflictError('Refresh and try again.');
  const id=crypto.randomUUID();
  const state=JSON.stringify({status:'pending'});
  try {
    await db.batch([
      ...authority.statements,
      db.prepare(`INSERT INTO audit_logs(id,actor_id,action,subject_type,subject_id,reason,previous_json,next_json,request_id,created_at)
        SELECT ?,?,'order.cod_no_answer','order',o.id,'No answer. Call again.',?,?,?,?
        ${pendingCodCallsSql} AND o.id=? AND NOT EXISTS(SELECT 1 FROM audit_logs WHERE request_id=?)`)
        .bind(crypto.randomUUID(),input.actorId,state,state,input.requestId,input.now,input.orderId,input.requestId),
      db.prepare(`INSERT INTO operation_transaction_guards(id,valid) SELECT ?,CASE WHEN EXISTS(
        SELECT 1 FROM audit_logs WHERE request_id=? AND actor_id=? AND subject_id=? AND action='order.cod_no_answer'
      ) THEN 1 ELSE 0 END`).bind(id,input.requestId,input.actorId,input.orderId),
      db.prepare('DELETE FROM operation_transaction_guards WHERE id=?').bind(id),
    ]);
  } catch (error) {
    if(error instanceof Error && /constraint|guard|duplicate/i.test(error.message))
      throw new FirstCodReviewConflictError('This order changed. Refresh before calling again.');
    throw error;
  }
}
