import { listNotifications } from '../db/repositories/operations';
import { canViewStaffNotification, type NotificationAudience } from './notification-links';
import type { PermissionSubject } from '../marketplace/permissions';

// Retry only an interrupted, read-only lookup. A failed query must never
// be presented as zero notifications or cached for a different account.
function interruptedRead(error: unknown) {
  let cause = error;
  for (let i = 0; i < 4 && cause instanceof Error; i++, cause = cause.cause) {
    if ('retryable' in cause && cause.retryable === true && cause.message === 'Network connection lost.') return true;
    if ('code' in cause && (cause.code === 'ECONNRESET' || cause.code === 'PROTOCOL_CONNECTION_LOST')) return true;
  }
  return false;
}

/** Current recipient/permission filtering precedes both the count and the ten-row menu. */
export async function getNotificationPanel(db: D1Database, input: {
  userId: string; audience: NotificationAudience; staff?: PermissionSubject; unreadOnly?: boolean;
}) {
  const read = () => listNotifications(db, input.userId, Number.MAX_SAFE_INTEGER, input.audience);
  const all = await read().catch((error: unknown) => {
    if (!interruptedRead(error)) throw error;
    return read();
  });
  const permitted = input.audience === 'staff'
    ? all.filter(item => input.staff && canViewStaffNotification(input.staff, item.relatedType, item.requiredPermission)) : all;
  return { unreadCount: permitted.filter(item => !item.readAt).length,
    items: permitted.filter(item => !input.unreadOnly || !item.readAt).slice(0, 10) };
}
