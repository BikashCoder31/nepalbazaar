import { stagingMailOrigin } from './staging-qa-recipients.mjs';
import { sellerNotificationEmail } from '../sellers/registration-email';

type Settings = Record<string, string | undefined>;

// Direct delivery and the scheduled sender both need an explicit staging cutover.
export function stagingGmailFrom(
  settings: Settings,
  now = Date.now(),
): number | null {
  const value = settings.STAGING_GMAIL_FROM;
  if (
    settings.APP_ORIGIN !== stagingMailOrigin ||
    settings.DB_NAME !== 'hastabaz_staging' ||
    settings.DB_USER !== 'hastabaz_stageapp' ||
    settings.SMTP_USER !== 'qa-staging@hastabazaar.com' ||
    !value ||
    !/^[1-9]\d{12}$/.test(value) ||
    Number(value) > now
  )
    return null;
  return Number(value);
}

export function isTestGmail(address: string) {
  return (
    address.length <= 74 &&
    !/[\s,;<>]/.test(address) &&
    /^[a-z0-9]+(?:\.[a-z0-9]+)*(?:\+[a-z0-9._+-]+)?@gmail\.com$/i.test(address)
  );
}

const orderNotices = new Set([
  'business.order.response',
  'business.cancellation.updated',
  'business.order.preparation_update',
  'business.order.pickup_ready',
  'business.payment.order',
  'business.payment.reminder',
  'business.parcel.delivery_missed',
  'business.parcel.courier_booked',
  'business.parcel.customer_courier_booked',
]);

// Read the current owner and verification again at handoff. A guest address or
// another customer's verified address must never qualify as proof for this job.
export async function verifiedGmailOrder(
  db: D1Database,
  deliveryId: string,
  recipient: string,
  from: number,
): Promise<boolean> {
  const split = deliveryId.indexOf(':');
  if (split < 1 || !isTestGmail(recipient)) return false;
  const kind = deliveryId.slice(0, split);
  const id = deliveryId.slice(split + 1);
  if (!id) return false;
  if (kind === 'order') {
    return Boolean(
      await db
        .prepare(`
      SELECT 1 FROM order_email_jobs j JOIN orders o ON o.id=j.order_id
      JOIN users u ON u.id=o.customer_id
      JOIN account_email_verifications v ON v.user_id=u.id AND v.email=lower(u.email)
      WHERE j.id=? AND j.created_at>=? AND o.created_at>=? AND u.status='active'
        AND v.verified_at>0 AND v.email=lower(o.customer_email) AND v.email=?
    `)
        .bind(id, from, from, recipient)
        .first(),
    );
  }
  if (kind !== 'business') return false;
  const notice = await db
    .prepare(`
    SELECT n.template_key AS template, lower(u.email) AS email, v.verified_at AS verified,
      CASE WHEN n.audience_role='seller' THEN i.answers_json END AS answers
    FROM notification_messages n JOIN users u ON u.id=n.recipient_user_id
    LEFT JOIN account_email_verifications v ON v.user_id=u.id AND v.email=lower(u.email)
    LEFT JOIN seller_registration_intakes i ON i.user_id=u.id
    WHERE n.id=? AND n.created_at>=? AND n.channel='email' AND u.status='active'
      AND n.audience_role IN ('customer','seller') AND n.template_key=n.business_event_key
  `)
    .bind(id, from)
    .first<{
      template: string;
      email: string;
      verified: number | null;
      answers: string | null;
    }>();
  if (
    !notice ||
    !orderNotices.has(notice.template) ||
    sellerNotificationEmail(notice.email, notice.answers) !== recipient
  )
    return false;
  if (notice.email === recipient) return Number(notice.verified) > 0;
  // Seller registration may use a separately verified contact address.
  return Boolean(
    await db
      .prepare(`
    SELECT 1 FROM notification_messages n JOIN users u ON u.id=n.recipient_user_id
    JOIN account_contact_challenges c ON c.user_id=u.id
    WHERE n.id=? AND n.audience_role='seller' AND c.auth_subject=u.auth_subject
      AND c.channel='email' AND c.contact_value=? AND c.contact_snapshot=lower(u.email)
      AND c.delivered_at IS NOT NULL AND c.consumed_at IS NOT NULL AND c.consumed_at<c.expires_at
  `)
      .bind(id, recipient)
      .first(),
  );
}
