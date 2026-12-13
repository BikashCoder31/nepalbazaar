import { createHash } from 'node:crypto';
import { staffMutationGuard } from '../db/repositories/staff-mutation-guard';
import { ADMIN_IDLE_MS } from '../security/model';

const maintenanceKey = 'operations:maintenance-window';
const idleKey = (userId: string) => 'operations:staff-idle:' + createHash('sha256').update(userId).digest('hex');

export interface MaintenanceWindow {
  startsAt: number;
  endsAt: number;
}
interface Control<T> {
  revision: string | null;
  value: T;
}
interface StoredControl<T> extends Control<T> { raw: string | null }
export class RuntimeControlConflict extends Error {}

function validWindow(value: unknown): value is MaintenanceWindow | null {
  if (value === null) return true;
  if (!value || typeof value !== 'object') return false;
  const { startsAt, endsAt } = value as MaintenanceWindow;
  return Number.isSafeInteger(startsAt) && Number.isSafeInteger(endsAt) &&
    startsAt >= 0 && endsAt > startsAt && endsAt - startsAt <= 1440 * 60_000;
}

function validIdleMinutes(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 5 && value <= 120;
}

async function readControl<T>(db: D1Database, key: string, fallback: T, validate: (value: unknown) => value is T, actorId?: string): Promise<StoredControl<T>> {
  const query = 'SELECT value FROM marketplace_settings WHERE `key`=?' +
    (actorId ? " AND EXISTS(SELECT 1 FROM user_roles WHERE user_id=? AND role='super_admin')" : '');
  const row = await db.prepare(query).bind(key, ...(actorId ? [actorId] : [])).first<{ value: string }>();
  if (!row) return { revision: null, value: fallback, raw: null };
  const record = JSON.parse(row.value) as { revision?: unknown; value?: unknown } | null;
  if (!record || typeof record.revision !== 'string' || !validate(record.value))
    throw new Error('Stored runtime controls are invalid.');
  return { revision: record.revision, value: record.value, raw: row.value };
}

export async function readMaintenanceWindow(db: D1Database): Promise<Control<MaintenanceWindow | null>> {
  const { revision, value } = await readControl(db, maintenanceKey, null, validWindow);
  return { revision, value };
}

export async function readStaffIdleControl(db: D1Database, actorId: string): Promise<Control<number>> {
  const { revision, value } = await readControl(db, idleKey(actorId), ADMIN_IDLE_MS / 60_000, validIdleMinutes, actorId);
  return { revision, value };
}

export type RuntimeControlAction =
  | { action: 'schedule'; revision: string | null; startsAt: number | null; minutes: number }
  | { action: 'end'; revision: string | null }
  | { action: 'idle'; revision: string | null; minutes: number };

export function parseRuntimeControlAction(body: Record<string, unknown>, now: number): RuntimeControlAction {
  const { action, revision, startsAt, minutes } = body;
  if (revision !== null && (typeof revision !== 'string' || !/^[0-9a-f-]{36}$/.test(revision)))
    throw new RangeError('Refresh the settings before saving.');
  if (action === 'end' && Object.keys(body).every(key => ['action', 'revision'].includes(key)))
    return { action, revision };
  if (action === 'idle' && Object.keys(body).every(key => ['action', 'revision', 'minutes'].includes(key))) {
    if (!validIdleMinutes(minutes)) throw new RangeError('Enter an inactivity limit from 5 to 120 minutes.');
    return { action, revision, minutes };
  }
  if (action === 'schedule' && Object.keys(body).every(key => ['action', 'revision', 'startsAt', 'minutes'].includes(key))) {
    if (typeof minutes !== 'number' || !Number.isSafeInteger(minutes) || minutes < 5 || minutes > 1440)
      throw new RangeError('Enter a maintenance duration from 5 to 1,440 minutes.');
    if (startsAt !== null && (typeof startsAt !== 'number' || !Number.isSafeInteger(startsAt) ||
      startsAt < now || startsAt > now + 90 * 86_400_000))
      throw new RangeError('Select a start time within the next 90 days, or start now.');
    return { action, revision, startsAt, minutes };
  }
  throw new RangeError('Choose a valid setting to update.');
}

export async function saveRuntimeControl(db: D1Database, actorId: string, input: RuntimeControlAction, now: number) {
  const authority = await staffMutationGuard(db, actorId, 'account.self.manage', RuntimeControlConflict, 'super_admin');
  const key = input.action === 'idle' ? idleKey(actorId) : maintenanceKey;
  const current = input.action === 'idle'
    ? await readControl(db, key, ADMIN_IDLE_MS / 60_000, validIdleMinutes, actorId)
    : await readControl(db, key, null, validWindow);
  if (current.revision !== input.revision)
    throw new RuntimeControlConflict('The setting changed. Refresh the page and try again.');
  const startsAt = input.action === 'schedule' ? input.startsAt ?? now : now;
  const value = input.action === 'idle' ? input.minutes : input.action === 'end' ? null :
    { startsAt, endsAt: startsAt + input.minutes * 60_000 };
  const revision = crypto.randomUUID();
  const raw = JSON.stringify({ revision, value });
  const guard = crypto.randomUUID();
  const write = current.raw === null
    ? db.prepare('INSERT INTO marketplace_settings (`key`,value,updated_by,updated_at) VALUES (?,?,?,?)')
      .bind(key, raw, actorId, now)
    : db.prepare('UPDATE marketplace_settings SET value=?,updated_by=?,updated_at=? WHERE `key`=? AND HEX(value)=HEX(?)')
      .bind(raw, actorId, now, key, current.raw);
  try {
    await db.batch([
      ...authority.statements,
      write,
      db.prepare('INSERT INTO operation_transaction_guards(id,valid) SELECT ?,CASE WHEN EXISTS(SELECT 1 FROM marketplace_settings WHERE `key`=? AND HEX(value)=HEX(?)) THEN 1 ELSE 0 END')
        .bind(guard, key, raw),
      db.prepare('DELETE FROM operation_transaction_guards WHERE id=?').bind(guard),
      db.prepare(`INSERT INTO audit_logs(id,actor_id,action,subject_type,subject_id,reason,previous_json,next_json,created_at)
        VALUES (?,?,?,'runtime_control',?,?,?,?,?)`)
        .bind(revision, actorId, 'runtime_control.' + input.action, key,
          input.action === 'idle' ? 'Changed own inactivity limit' : input.action === 'end' ? 'Ended or cancelled maintenance' : 'Set a maintenance window',
          JSON.stringify(current.value), JSON.stringify(value), now),
    ]);
  } catch (error) {
    if (/constraint|duplicate|operation_transaction_guards|staff_permission_guards/i.test(String(error)))
      throw new RuntimeControlConflict('The setting or your access changed. Refresh the page and try again.');
    throw error;
  }
  return { revision, value };
}
