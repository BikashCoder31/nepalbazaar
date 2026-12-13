import { env } from 'cloudflare:workers';
import { requireDatabase } from '../db/d1';
import { deliverBusinessEmails } from '../operations/business-notifications';
import { deliverOrderEmails, type OrderMailService } from './order-updates';
import { stagingMailOrigin } from './staging-qa-recipients.mjs';

export async function processEmailOutbox(
  db: D1Database,
  mail: OrderMailService,
  origin: string,
  options: { limit?: number; now?: number; deadlineMs?:number; createdFrom?:number } = {},
) {
  const limit = Math.max(1, Math.min(options.limit ?? 12, 40));
  const scope = {
    now: options.now,
    deadlineMs: options.deadlineMs,
    createdFrom: options.createdFrom,
  };
  const timeLeft = () => scope.deadlineMs === undefined || Date.now() < scope.deadlineMs;
  const sendOrderEmails = (capacity: number) => capacity > 0 && timeLeft()
    ? deliverOrderEmails(db, mail, origin, { ...scope, limit: capacity })
    : { sent: 0, failed: 0, cancelled: 0 };
  const scopedStaging = origin === stagingMailOrigin && scope.createdFrom !== undefined;
  const firstOrders = scopedStaging ? await sendOrderEmails(limit) : null;
  const firstOrdersProcessed = firstOrders ? firstOrders.sent + firstOrders.failed + firstOrders.cancelled : 0;
  // Keep the existing business batch cap and total per-tick work limit.
  const businessCapacity = Math.min(20, Math.ceil(limit / 2), limit - firstOrdersProcessed);
  const business = businessCapacity > 0 && (!scopedStaging || timeLeft())
    ? await deliverBusinessEmails(db, mail, origin, { ...scope, limit: businessCapacity })
    : { accepted: 0, failed: 0, cancelled: 0 };
  const businessProcessed = business.accepted + business.failed + business.cancelled;
  const orders = firstOrders ?? await sendOrderEmails(limit - businessProcessed);
  return Object.freeze({
    business,
    orders,
    processed:
      businessProcessed + orders.sent + orders.failed + orders.cancelled,
  });
}

export async function runScheduledEmailOutbox(options: {
  limit?: number;
  now?: number;
  deadlineMs?:number;
  createdFrom?:number;
} = {}) {
  const config = env as unknown as {
    DB?: D1Database;
    EMAIL?: OrderMailService & { configured?: boolean };
    APP_ORIGIN?: string;
  };
  if (
    !config.EMAIL ||
    config.EMAIL.configured === false ||
    !config.APP_ORIGIN
  )
    return { pending: true as const, reason: 'email_not_configured' as const };
  return processEmailOutbox(
    requireDatabase(config),
    config.EMAIL,
    config.APP_ORIGIN,
    options,
  );
}
