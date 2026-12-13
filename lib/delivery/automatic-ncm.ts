import { readDispatchParcels } from '@/app/admin/orders/dispatch/read-dispatch';
import { staffMutationGuard } from '../db/repositories/staff-mutation-guard';
import { resolvePublishedForm } from '../forms/runtime';
import { validateSellerFormSubmission } from '../forms/submission';
import { automaticPickupActor } from '../shipping/nepal-can-move';
import { packedWeightSchemaAvailable } from '../shipping/packed-weight-storage';
import {
  bookWithNcm,
  getNcmBookingDraft,
  ncmBookingForParcel,
  NcmBookingError,
} from './ncm-booking';
import { pickupStatus } from './ncm-pickup';
import { ncmSchemaAvailable } from './ncm-settings';

export { automaticPickupActor };

type Candidate = {
  orderId: string;
  sellerId: string;
  eventId: string;
  partnerId: string;
};

async function bookReadyParcel(
  db: D1Database,
  runtime: unknown,
  actor: string,
  c: Candidate,
) {
  const { orderId, sellerId, partnerId } = c;
  const [parcel] = await readDispatchParcels(db, { orderId, sellerId });
  if (
    parcel?.lane !== 'ready' ||
    !parcel.packedWeightGrams ||
    parcel.trackingNumber
  )
    return false;
  const selection = {
    orderId,
    sellerId,
    jobId: parcel.jobId,
    version: parcel.version,
  };
  const requestId = 'auto-ncm-' + c.eventId;
  const config = await resolvePublishedForm(db, 'staff.parcel-control');
  // Required questions must be answered by a person, never filled in by a job.
  const validated = await validateSellerFormSubmission(
    db,
    'staff.parcel-control',
    config.version,
    [],
    requestId,
  );
  const draft = await getNcmBookingDraft(db, runtime, selection, partnerId);
  if (
    !draft.destinationBranch ||
    !draft.reviewKey ||
    draft.chargePaisa === null
  )
    return false;
  await bookWithNcm(db, runtime, actor, {
    selection,
    partnerId,
    requestId,
    reviewKey: draft.reviewKey,
    destinationBranch: draft.destinationBranch,
    automatic: true,
    form: {
      requestId,
      versionId: validated.versionId,
      answers: validated.answers,
    },
  });
  const booked = await ncmBookingForParcel(db, orderId, sellerId);
  return booked?.state === 'booked' && pickupStatus(booked.responseJson,Date.now())?.state === 'requested';
}

// The weight row and the ready audit record commit together. This also gives
// the scheduled job a durable queue if the original HTTP request is interrupted.
export async function bookReadyNcmParcels(
  db: D1Database,
  runtime: unknown,
  requestId?: string,
) {
  const started = performance.now();
  const actor = automaticPickupActor(runtime);
  const result = { booked: 0, review: 0 };
  if (!actor) {
    if ((runtime as { NCM_AUTO_BOOK_STAFF_ID?: unknown } | null)?.NCM_AUTO_BOOK_STAFF_ID)
      throw new Error('Check automatic pickup settings.');
    return result;
  }
  if (!(await ncmSchemaAvailable(db)) || !(await packedWeightSchemaAvailable(db)))
    throw new Error('Automatic pickup requires courier and weight records.');
  await staffMutationGuard(db, actor, 'order.manage', NcmBookingError);
  const { results } = await db
    .prepare(`SELECT w.order_id AS orderId,w.seller_id AS sellerId,
    a.id AS eventId,partner.id AS partnerId FROM seller_parcel_weights w
    JOIN audit_logs a ON a.request_id=w.request_id AND a.subject_id=w.order_id AND a.subject_type='order'
      AND a.actor_id=w.recorded_by AND a.created_at=w.recorded_at
    JOIN orders o ON o.id=w.order_id
    JOIN delivery_partners partner ON LOWER(TRIM(partner.name))='nepal can move'
      AND partner.status='in_use' AND partner.booking_mode='api'
    JOIN ncm_partner_settings ns ON ns.partner_id=partner.id AND ns.connected_at IS NOT NULL
    WHERE a.action IN ('order.company.ready_for_pickup','order.seller.ready_for_pickup')
      AND json_extract(a.next_json,'$.automaticPickup')=1
      AND json_extract(a.next_json,'$.packedParcelWeightGrams')=w.weight_grams
      AND o.status IN ('confirmed','packing','ready_for_pickup','dispatched')
      AND ((o.payment_mode='cod' AND o.payment_status='pending')
        OR (o.payment_mode='prepaid' AND o.payment_status='paid'))
      AND NOT EXISTS(SELECT 1 FROM shipping_jobs j LEFT JOIN shipping_parcels p ON p.shipping_job_id=j.id
        LEFT JOIN ncm_bookings b ON b.job_id=j.id WHERE j.direction='outbound' AND j.order_id=w.order_id
        AND j.seller_id=w.seller_id AND (b.job_id IS NOT NULL OR p.method IS NOT NULL OR j.tracking_code IS NOT NULL))
      AND NOT EXISTS(SELECT 1 FROM audit_logs review WHERE review.subject_id=a.id AND review.action='ncm.manual_review')
      ${requestId ? 'AND w.request_id=?' : ''}
    ORDER BY w.recorded_at,a.id LIMIT 8`)
    .bind(...(requestId ? [requestId] : []))
    .all<Candidate>();
  for (const candidate of results) {
    // Leave time for rate, branch, booking and pickup ticket requests before the 55-second timeout.
    // Leave untouched events in the queue. Never interrupt a booking in progress.
    if (performance.now() - started >= 10_000) return { ...result, deferred: true };
    try {
      if (await bookReadyParcel(db, runtime, actor, candidate)) {
        result.booked++;
        continue;
      }
    } catch {
      // Never retry an uncertain create. Dispatch owns rejection and recovery.
      const exists = await db
        .prepare(`SELECT 1 FROM ncm_bookings b JOIN shipping_jobs j ON j.id=b.job_id
        WHERE j.order_id=? AND j.seller_id=? AND j.direction='outbound'`)
        .bind(candidate.orderId, candidate.sellerId)
        .first();
      if (exists) {
        result.review++;
        continue;
      }
    }
    result.review++;
    await db
      .prepare(`INSERT OR IGNORE INTO audit_logs(id,actor_id,action,subject_type,subject_id,reason,next_json,request_id,created_at)
      VALUES(?,?,'ncm.manual_review','audit_log',?,'Check pickup, payment, parcel and delivery details in Dispatch.',?,?,?)`)
      .bind(
        crypto.randomUUID(),
        actor,
        candidate.eventId,
        JSON.stringify(candidate),
        'auto-review-' + candidate.eventId,
        Date.now(),
      )
      .run();
  }
  return result;
}

// A failed courier request must never make a committed packing action look lost.
export async function requestReadyPickup(
  db: D1Database,
  runtime: unknown,
  requestId: string,
) {
  if (!automaticPickupActor(runtime)) return;
  try {
    await bookReadyNcmParcels(db, runtime, requestId);
  } catch {
    console.warn(
      'Automatic pickup is unavailable. Check ready parcels in Dispatch.',
    );
  }
}
