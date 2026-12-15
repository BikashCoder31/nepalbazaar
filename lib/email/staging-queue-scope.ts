import { sellerNotificationEmail } from '../sellers/registration-email';
import { isAllowedStagingAlias } from './staging-qa-recipients.mjs';
import { isTestGmail, stagingGmailFrom } from './staging-gmail';

const maxPendingQaMessages = 100;

export async function assertStagingQaQueueRecipients(db: D1Database, createdFrom: number, origin: string) {
  const identity = await db.prepare('SELECT DATABASE() AS databaseName, CURRENT_USER() AS principal')
    .first<{ databaseName: string; principal: string }>();
  if (identity?.databaseName !== 'hastabaz_staging' || identity.principal !== 'hastabaz_stageapp@localhost') {
    throw new Error('Staging QA mail database identity differs.');
  }

  const configured: unknown = JSON.parse(process.env.SMTP_RECIPIENT_ALLOWLIST ?? 'null');
  if (!Array.isArray(configured) || !configured.length || !configured.every(address =>
    typeof address === 'string' && /^qa-staging(?:\+(?:buyer|seller|maker|rider|admin|superadmin))?@hastabazaar\.com$/.test(address)
  )) {
    throw new Error('Staging QA mail requires the restricted recipient list.');
  }
  const allowed = new Set<string>(configured);
  const environment = { ...process.env, APP_ORIGIN: origin };
  // Only admit Gmail into the worker when explicitly enabled. The SMTP
  // handoff checks each job's current owner, age, template and mailbox proof.
  const gmailEnabled = stagingGmailFrom(process.env) !== null && origin === process.env.APP_ORIGIN;
  const isAllowed = (address: string | null) => {
    const email = address?.trim().toLowerCase() ?? '';
    return allowed.has(email) || (gmailEnabled && isTestGmail(email)) || isAllowedStagingAlias(email, environment);
  };

  const orders = await db.prepare(`
    SELECT o.customer_email AS address
    FROM order_email_jobs j LEFT JOIN orders o ON o.id=j.order_id
    WHERE j.created_at>=? AND j.status IN ('queued','retry','sending')
    ORDER BY j.id LIMIT ?
  `).bind(createdFrom, maxPendingQaMessages + 1).all<{ address: string | null }>();
  const notices = await db.prepare(`
    SELECT COALESCE(u.email,n.guest_email) AS address,
      (SELECT i.answers_json FROM seller_registration_intakes i WHERE i.user_id=n.recipient_user_id
        AND (n.audience_role='seller' OR (n.audience_role='customer' AND n.related_type='seller_application'))) AS answers
    FROM notification_messages n LEFT JOIN users u ON u.id=n.recipient_user_id
    WHERE n.created_at>=? AND n.channel='email' AND n.status IN ('queued','failed')
    ORDER BY n.id LIMIT ?
  `).bind(createdFrom, maxPendingQaMessages + 1).all<{ address: string | null; answers: string | null }>();

  if (orders.results.length + notices.results.length > maxPendingQaMessages ||
    orders.results.some(row => !isAllowed(row.address)) ||
    notices.results.some(row => !isAllowed(sellerNotificationEmail(row.address, row.answers)))) {
    throw new Error('Staging QA mail queue is outside the approved scope.');
  }
}
