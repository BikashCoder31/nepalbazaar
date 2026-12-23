import { staffMutationGuard } from '../db/repositories/staff-mutation-guard';
import {
  automaticPickupActor,
  ncmOrderId,
  type NcmDeliveryType,
} from '../shipping/nepal-can-move';
import {
  activeNcmConnection,
  ncmSchemaAvailable,
  ncmTransactionGuard,
} from './ncm-settings';
import { reserveNcmUsage } from './ncm-usage';

type Connection = NonNullable<Awaited<ReturnType<typeof activeNcmConnection>>>;
export type PickupLocation = {
  sellerId: string;
  pickupId: string;
  pickupUpdatedAt: number;
  pickupBranch: string;
  locality: string;
  municipality: string;
  district: string;
  province: string;
  ward: string | null;
  supportPhone: string;
};

export function collectsAtDoor(type: NcmDeliveryType) {
  return type === 'Door2Door' || type === 'Door2Branch';
}

// Pickup tickets go only to the courier. The customer address, label instructions,
// tracking pages and audit logs must not contain the seller's private contact details.
export function pickupContact(location: PickupLocation) {
  const clean = (v: string | null) => (v ?? '').replace(/\s+/gu, ' ').trim();
  const phone = clean(location.supportPhone).replace(
    /^(?:\+?977)(?=\d{10}$)/,
    '',
  );
  const parts = [
    location.locality,
    location.municipality,
    location.district,
    location.province,
  ].map(clean);
  // Registration and Shop profile store the full address in locality. Older
  // shops may have separate ward, municipality, district and province fields.
  if (
    !/^9[678]\d{8}$/.test(phone) ||
    parts[0].length < 3 ||
    !/\p{L}/u.test(parts[0])
  )
    return null;
  if (clean(location.ward)) parts.splice(1, 0, 'Ward ' + clean(location.ward));
  const address = parts.filter(Boolean).join(', ');
  // Reserve space for the longest tracking number and courier reference.
  if (address.length > 386) return null;
  return { phone, address };
}

export async function pickupFingerprint(location: PickupLocation) {
  const bytes = new TextEncoder().encode(
    JSON.stringify([
      location.sellerId,
      location.pickupId,
      Number(location.pickupUpdatedAt),
      location.pickupBranch,
      pickupContact(location),
    ]),
  );
  return Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    (n) => n.toString(16).padStart(2, '0'),
  ).join('');
}

export const locationFields = `a.id AS pickupId,a.updated_at AS pickupUpdatedAt,m.branch AS pickupBranch,
  a.locality,a.ward,a.municipality,a.district,a.province,s.support_phone AS supportPhone`;

// Start at checkout, even for made-to-order or unpaid items. This is one read-only
// provider check for the whole cart. It cannot send a driver or disclose an address.
export async function planSellerPickups(
  db: D1Database,
  runtime: unknown,
  orderNumber: string,
) {
  try {
    const actor = automaticPickupActor(runtime);
    if (!actor || !(await ncmSchemaAvailable(db))) return;
    const row = await db
      .prepare(`SELECT o.id AS orderId,p.id AS partnerId FROM orders o
      JOIN delivery_partners p ON LOWER(TRIM(p.name))='nepal can move' AND p.status='in_use' AND p.booking_mode='api'
      WHERE o.order_number=? AND o.status NOT IN ('cancelled','delivered')
      AND NOT EXISTS(SELECT 1 FROM audit_logs l WHERE l.subject_type='order' AND l.subject_id=o.id AND l.action='ncm.pickup_plan')`)
      .bind(orderNumber)
      .first<{ orderId: string; partnerId: string }>();
    if (!row) return;
    const connection = await activeNcmConnection(db, row.partnerId, runtime);
    if (!connection || !collectsAtDoor(connection.settings.deliveryType))
      return;
    const authority = await staffMutationGuard(
      db,
      actor,
      'order.manage',
      Error,
    );
    const { results } = await db
      .prepare(`SELECT DISTINCT i.seller_id AS sellerId,${locationFields}
      FROM order_items i JOIN seller_profiles s ON s.id=i.seller_id
      LEFT JOIN seller_operational_addresses a ON a.seller_id=i.seller_id AND a.purpose='pickup'
      LEFT JOIN ncm_pickup_branches m ON m.pickup_address_id=a.id AND m.address_updated_at=a.updated_at AND m.partner_id=?
      WHERE i.order_id=? AND i.fulfillment_status<>'cancelled'`)
      .bind(row.partnerId, row.orderId)
      .all<PickupLocation>();
    if (!results.length || !(await reserveNcmUsage(db, 'view', 1, Date.now())))
      return;
    const assigned = await connection.client.assignedBranches(2000);
    const pickups = await Promise.all(
      results.map(async (location) => ({
        sellerId: location.sellerId,
        fingerprint: await pickupFingerprint(location),
        ready: Boolean(
          pickupContact(location) &&
          assigned.includes(location.pickupBranch) &&
          connection.settings.assignedBranches.includes(location.pickupBranch),
        ),
      })),
    );
    const id = 'ncm-plan-' + row.orderId;
    await db.batch([
      ...authority.statements,
      db
        .prepare(`INSERT INTO audit_logs(id,actor_id,action,subject_type,subject_id,reason,next_json,request_id,created_at)
        VALUES(?,?,'ncm.pickup_plan','order',?,?,?,?,?)`)
        .bind(
          id,
          actor,
          row.orderId,
          pickups.every((p) => p.ready)
            ? 'Pickup branches checked. Wait for the shops to pack.'
            : 'Check shop pickup details in Delivery partners.',
          JSON.stringify({ partnerId: row.partnerId, pickups }),
          id,
          Date.now(),
        ),
    ]);
  } catch {
    // The order is committed. Booking rechecks saved locations and provider access.
    console.warn(
      'Pickup details will be checked again when the parcel is ready.',
    );
  }
}

export async function plannedPickupMatches(
  db: D1Database,
  orderId: string,
  location: PickupLocation,
  connection: Connection,
  fingerprint: string,
) {
  const saved = await db
    .prepare(
      "SELECT next_json AS plan FROM audit_logs WHERE id=? AND action='ncm.pickup_plan' AND subject_id=?",
    )
    .bind('ncm-plan-' + orderId, orderId)
    .first<{ plan: string }>();
  if (saved) {
    const plan = JSON.parse(saved.plan);
    if (plan.partnerId !== connection.partner.id) return false;
    const shop = plan.pickups.find(
      (p: { sellerId: string }) => p.sellerId === location.sellerId,
    );
    if (shop?.ready) return shop.fingerprint === fingerprint;
  }
  // Older orders, a failed checkout lookup or a newly mapped branch.
  return (
    (await reserveNcmUsage(db, 'view', 1, Date.now())) &&
    (await connection.client.assignedBranches(2000)).includes(
      location.pickupBranch,
    )
  );
}

export type PickupStatus = {
  state: 'pending' | 'sending' | 'review' | 'requested';
  ticket?: string;
};
export function pickupStatus(
  json: string | null,
  now: number,
): PickupStatus | undefined {
  if (!json) return;
  try {
    const { pickup, ticket, at } = JSON.parse(json);
    if (pickup === 'requested' && ncmOrderId(ticket))
      return { state: 'requested', ticket: String(ticket) };
    if ((pickup === 'pending' || pickup === 'sending') && now - at < 60_000)
      return { state: pickup };
    if (pickup) return { state: 'review' };
  } catch {
    return { state: 'review' };
  }
}

// Sellers only need the outcome for their own outbound parcel. Keep the NCM
// ticket number and all other booking details on the staff side.
export async function sellerPickupMessage(
  db: D1Database,
  sellerId: string,
  orderId: string,
  jobId: string,
  now: number,
) {
  if (!(await ncmSchemaAvailable(db))) return '';
  const row = await db
    .prepare(`SELECT b.response_json AS saved FROM ncm_bookings b
      JOIN shipping_jobs j ON j.id=b.job_id
      JOIN shipping_parcels p ON p.shipping_job_id=j.id
      WHERE j.id=? AND j.order_id=? AND j.seller_id=? AND j.direction='outbound'
      AND b.state='booked' AND j.tracking_code=b.ncm_order_id
      AND p.delivery_partner_id=b.partner_id AND p.method='courier'`)
    .bind(jobId, orderId, sellerId)
    .first<{ saved: string | null }>();
  const pickup = pickupStatus(row?.saved ?? null, now);
  if (!pickup) return '';
  if (pickup.state === 'requested')
    return 'Nepal Can Move received the pickup request. Keep the parcel ready at your saved pickup address.';
  if (pickup.state === 'review')
    return 'Hastabazaar needs to check the pickup with Nepal Can Move. Keep the parcel ready. You do not need to book again.';
  return 'We are asking Nepal Can Move to collect your parcel. Check here again in a minute.';
}

export type PickupPolicyClaim = {
  revision: string;
  guards: () => Promise<D1PreparedStatement[]>;
};

// A tracking number and a pickup ticket are separate acknowledgements. Never
// recreate the shipment after a timeout, even if the pickup response was lost.
export async function sendSellerPickup(
  db: D1Database,
  connection: Connection,
  input: {
    jobId: string;
    actorId: string;
    requestId: string;
    trackingNumber: string;
    vendorReference: string;
    pickupPolicy?: PickupPolicyClaim;
  },
) {
  const { jobId, actorId, requestId, trackingNumber, vendorReference } = input;
  const { partner, settings } = connection;
  const current = await db
    .prepare(`SELECT b.response_json AS saved,j.seller_id AS sellerId,${locationFields}
    FROM ncm_bookings b JOIN shipping_jobs j ON j.id=b.job_id JOIN seller_profiles s ON s.id=j.seller_id
    LEFT JOIN seller_operational_addresses a ON a.seller_id=j.seller_id AND a.purpose='pickup'
    LEFT JOIN ncm_pickup_branches m ON m.pickup_address_id=a.id AND m.address_updated_at=a.updated_at AND m.partner_id=b.partner_id
    WHERE b.job_id=? AND b.partner_id=? AND b.request_id=? AND b.state='booked' AND b.ncm_order_id=? AND b.vendor_reference=?`)
    .bind(jobId, partner.id, requestId, trackingNumber, vendorReference)
    .first<PickupLocation & { saved: string | null }>();
  if (!current?.saved) return;
  const plan = JSON.parse(current.saved);
  if (plan.pickup !== 'pending') return;
  const now = Date.now();
  const audit = (
    action: string,
    reason: string,
    ticket: string | null = null,
  ) =>
    db
      .prepare(`INSERT INTO audit_logs(id,actor_id,action,subject_type,subject_id,reason,next_json,request_id,created_at)
       VALUES(?,?,?,'shipping_job',?,?,?,?,?)`)
      .bind(
        crypto.randomUUID(),
        actorId,
        action,
        jobId,
        reason,
        JSON.stringify({ ticket }),
        action + '-' + jobId,
        Date.now(),
      );
  const contact = pickupContact(current);
  const sending = JSON.stringify({ pickup: 'sending', at: now });
  const update = (before: string, after: string) =>
    db
      .prepare(`UPDATE ncm_bookings SET response_json=?,updated_at=?
    WHERE job_id=? AND request_id=? AND state='booked' AND response_json=?`)
      .bind(after, Date.now(), jobId, requestId, before);
  try {
    // Recovering a tracking number later cannot authorize a missing automatic ticket.
    const { pickupPolicy } = input;
    if (
      plan.pickupPolicyRevision !== pickupPolicy?.revision ||
      !contact ||
      !collectsAtDoor(settings.deliveryType) ||
      !settings.assignedBranches.includes(current.pickupBranch) ||
      plan.fingerprint !== (await pickupFingerprint(current))
    )
      throw new Error('Check the shop address.');
    const authority = await staffMutationGuard(
      db,
      actorId,
      'order.manage',
      Error,
    );
    const message = `NCM order ${trackingNumber}, Ref ${vendorReference}. Phone: ${contact.phone}, No. of Packets: 1, Address: ${contact.address}`;
    if (message.length > 500) throw new Error('Check the shop address.');
    // Reserve before POST. A concurrent request cannot send the same ticket.
    const claim = await db.batch([
      ...authority.statements,
      ...(pickupPolicy ? await pickupPolicy.guards() : []),
      ...ncmTransactionGuard(
        db,
        `EXISTS(SELECT 1 FROM ncm_bookings b JOIN shipping_jobs j ON j.id=b.job_id
        JOIN orders o ON o.id=j.order_id JOIN seller_profiles s ON s.id=j.seller_id
        JOIN seller_operational_addresses a ON a.seller_id=s.id AND a.purpose='pickup'
        JOIN ncm_pickup_branches m ON m.pickup_address_id=a.id AND m.partner_id=b.partner_id
        JOIN delivery_partners p ON p.id=b.partner_id JOIN ncm_partner_settings ns ON ns.partner_id=p.id
        WHERE b.job_id=? AND b.ncm_order_id=? AND b.request_id=? AND b.state='booked' AND b.response_json=?
        AND j.direction='outbound' AND j.tracking_code=b.ncm_order_id
        AND EXISTS(SELECT 1 FROM shipping_parcels sp WHERE sp.shipping_job_id=j.id AND sp.method='courier' AND sp.delivery_partner_id=b.partner_id)
        AND j.status IN ('pickup_requested','label_pending','label_ready','pickup_scheduled')
        AND p.status='in_use' AND p.booking_mode='api' AND ns.connection_fingerprint=? AND ns.revision=? AND ns.connected_at IS NOT NULL
        AND a.id=? AND a.updated_at=? AND m.address_updated_at=a.updated_at AND m.branch=? AND s.support_phone=?
        AND o.status IN ('confirmed','packing','ready_for_pickup','dispatched')
        AND ((o.payment_mode='prepaid' AND o.payment_status='paid') OR (o.payment_mode='cod' AND o.payment_status='pending'))
        AND NOT EXISTS (SELECT 1 FROM first_cod_reviews r WHERE r.order_id=o.id AND r.status<>'confirmed')
        AND EXISTS (SELECT 1 FROM order_items i WHERE i.order_id=o.id AND i.seller_id=j.seller_id AND i.fulfillment_status='ready_for_pickup')
        AND NOT EXISTS (SELECT 1 FROM order_items i WHERE i.order_id=o.id AND i.seller_id=j.seller_id
          AND i.fulfillment_status NOT IN ('ready_for_pickup','cancelled'))
        AND NOT EXISTS (SELECT 1 FROM seller_restrictions r WHERE r.seller_id=j.seller_id AND r.obligation_mode<>'allow_existing'
          AND (r.mode='disabled' OR (r.mode='suspended' AND r.suspended_until>?)))
        AND NOT EXISTS (SELECT 1 FROM order_items i JOIN order_fulfillment_holds h ON h.order_item_id=i.id
          WHERE i.order_id=o.id AND i.seller_id=j.seller_id AND h.ended_at IS NULL AND h.prevents_handoff=1))`,
        jobId,
        trackingNumber,
        requestId,
        current.saved,
        settings.fingerprint,
        settings.revision,
        current.pickupId,
        current.pickupUpdatedAt,
        current.pickupBranch,
        current.supportPhone,
        now,
      ),
      audit('ncm.pickup_sending', 'Requesting collection from the shop.'),
      update(current.saved, sending),
    ]);
    if (claim.at(-1)?.meta.changes !== 1) return;
    let ticket: string;
    try {
      if (pickupPolicy) await db.batch([
        ...await pickupPolicy.guards(),
        ...ncmTransactionGuard(db, `EXISTS(SELECT 1 FROM ncm_bookings WHERE job_id=? AND request_id=?
          AND actor_id=? AND state='booked' AND ncm_order_id=? AND response_json=?)`,
          jobId, requestId, actorId, trackingNumber, sending),
      ]);
      ticket = await connection.client.requestPickup(
        current.pickupBranch,
        message,
      );
    } catch {
      await db.batch([
        update(sending, JSON.stringify({ pickup: 'review', at: Date.now() })),
        audit(
          'ncm.pickup_review',
          'Check the pickup with NCM. Do not book this parcel again.',
        ),
      ]);
      return;
    }
    await db.batch([
      update(
        sending,
        JSON.stringify({ pickup: 'requested', ticket, at: Date.now() }),
      ),
      audit(
        'ncm.pickup_requested',
        'NCM received the shop pickup request.',
        ticket,
      ),
    ]);
  } catch {
    // A failed guard leaves the parcel intact. Never overwrite another worker's claim.
    await db
      .prepare(
        `UPDATE ncm_bookings SET response_json=? WHERE job_id=? AND request_id=? AND response_json=?`,
      )
      .bind(
        JSON.stringify({ pickup: 'review', at: Date.now() }),
        jobId,
        requestId,
        current.saved,
      )
      .run();
  }
}
