import { staffMutationGuard } from '../db/repositories/staff-mutation-guard';
import { ncmApiConfiguration } from '../shipping/nepal-can-move';
import { packedWeightSchemaAvailable } from '../shipping/packed-weight-storage';
import { commandReceipt } from '../workflows/contracts';
import { activeNcmConnection, NcmSettingsError, ncmTransactionGuard } from './ncm-settings';
import { ncmWeightTariff } from './ncm-weight-price';

export type AutomaticPickupView = {
  enabled: boolean;
  revision: string | null;
  blockedReason: string | null;
  unconfirmed?: boolean;
};
type Policy = {
  enabled: boolean;
  revision: string;
  actorId: string;
  partnerId: string;
  fingerprint: string | null;
  partnerRevision: number | null;
};
const key = 'delivery:ncm-automatic-pickup';
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const reference = /^[a-zA-Z0-9_-]{1,100}$/;
const changed = 'Pickup settings changed. Reload this page and check the switch.';
const activePartner = "LOWER(TRIM(name))='nepal can move' AND status='in_use' AND booking_mode='api'";
const setting = 'SELECT value,updated_by AS actorId FROM marketplace_settings WHERE `key`=?';

async function readPolicy(db: D1Database) {
  const row = await db.prepare(setting).bind(key).first<{value:string;actorId:string}>();
  if (!row) return null;
  const policy = JSON.parse(row.value) as Policy;
  if (!policy || typeof policy.enabled !== 'boolean' || typeof policy.revision !== 'string' ||
    !uuid.test(policy.revision) || typeof policy.actorId !== 'string' || !policy.actorId ||
    policy.actorId !== row.actorId || typeof policy.partnerId !== 'string' || !reference.test(policy.partnerId) ||
    (policy.enabled && (typeof policy.fingerprint !== 'string' || !policy.fingerprint || !Number.isSafeInteger(policy.partnerRevision))))
    throw new NcmSettingsError('Staff must book in Dispatch. Ask site support to check the saved pickup setting.');
  return { policy, raw: row.value };
}

// An older scheduled configuration must never override a saved decision, even OFF.
export async function hasPickupSwitch(db: D1Database) {
  return Boolean(await db.prepare(setting).bind(key).first());
}

// The check is local. Opening this page or changing the switch never contacts the courier.
async function connection(db: D1Database, runtime: unknown, partnerId: string) {
  const env = runtime as { HASTABAZAAR_RUNTIME_ENV?: string; NCM_AUTO_BOOK_STAFF_ID?: string;
    FONEPAY_CHECKOUT_MODE?: string; NCM_DEMO_API_TOKEN?: string } | null;
  const config = ncmApiConfiguration(runtime);
  const mode = env?.FONEPAY_CHECKOUT_MODE ?? process.env.FONEPAY_CHECKOUT_MODE;
  if (env?.NCM_AUTO_BOOK_STAFF_ID)
    throw new NcmSettingsError('Ask site support to check the older pickup job before using this switch.');
  if (env?.NCM_DEMO_API_TOKEN || (env?.HASTABAZAAR_RUNTIME_ENV === 'production'
    ? mode !== 'public-manual' && mode !== 'public'
    : !config?.origin.startsWith('http://')))
    throw new NcmSettingsError('Automatic pickup is unavailable on this test site. Staff can check parcels in Dispatch.');
  if (!config) throw new NcmSettingsError('Ask site support to check the Nepal Can Move connection.');
  let tariff;
  try { tariff = ncmWeightTariff(runtime); } catch { /* Explain missing and invalid rates together. */ }
  if (!tariff || !await packedWeightSchemaAvailable(db))
    throw new NcmSettingsError('Ask site support to check the weight and delivery price settings.');
  const {results} = await db.prepare(`SELECT id,revision FROM delivery_partners WHERE ${activePartner} LIMIT 2`)
    .all<{id:string;revision:number}>();
  if (results.length !== 1 || results[0].id !== partnerId)
    throw new NcmSettingsError('Choose one Nepal Can Move partner and set it to take bookings by API.');
  const active = await activeNcmConnection(db, partnerId, runtime);
  if (!active || !active.settings.fingerprint || !active.settings.assignedBranches.length)
    throw new NcmSettingsError('Test the Nepal Can Move connection and check your pickup branches below.');
  if (active.settings.deliveryType !== 'Door2Door')
    throw new NcmSettingsError('Choose door-to-door delivery in the Nepal Can Move settings.');
  if (!active.settings.branches.length)
    throw new NcmSettingsError('Refresh the Nepal Can Move branch list below.');
  return { fingerprint: active.settings.fingerprint, partnerRevision: Number(results[0].revision),
    settingsRevision: active.settings.revision };
}
type Connection = Awaited<ReturnType<typeof connection>>;

function guardConnection(db: D1Database, partnerId: string, current: Connection) {
  return [
    db.prepare('UPDATE delivery_partners SET revision=revision WHERE id=?').bind(partnerId),
    ...ncmTransactionGuard(db, `(SELECT COUNT(*) FROM delivery_partners WHERE ${activePartner})=1
      AND EXISTS(SELECT 1 FROM delivery_partners p JOIN ncm_partner_settings n ON n.partner_id=p.id
        WHERE p.id=? AND p.revision=? AND ${activePartner} AND n.revision=?
        AND n.connection_fingerprint=? AND n.connected_at IS NOT NULL AND n.delivery_type='Door2Door')`,
    partnerId, current.partnerRevision, current.settingsRevision, current.fingerprint),
  ];
}

async function checkPermission(db: D1Database, runtime: unknown, partnerId: string, policy: Policy) {
  const current = await connection(db, runtime, partnerId);
  if (policy.partnerId !== partnerId || policy.fingerprint !== current.fingerprint ||
    policy.partnerRevision !== current.partnerRevision)
    throw new NcmSettingsError('Courier settings changed. Check them, then turn automatic pickup off and back on.');
  try {
    const authority = await staffMutationGuard(db, policy.actorId, 'order.manage', NcmSettingsError, 'super_admin');
    return { current, authority };
  } catch {
    throw new NcmSettingsError('A current Super Admin needs to turn automatic pickup off and back on.');
  }
}

export async function automaticPickupView(db: D1Database, runtime: unknown, partnerId: string): Promise<AutomaticPickupView> {
  let saved;
  try {
    saved = await readPolicy(db);
  } catch {
    return { enabled:false, revision:null, unconfirmed:true,
      blockedReason:'We could not check the switch. Reload the page. If this keeps happening, ask site support for help.' };
  }
  const enabled = saved?.policy.enabled ?? false;
  const revision = saved?.policy.revision ?? null;
  try {
    if (saved?.policy.enabled) await checkPermission(db, runtime, partnerId, saved.policy);
    else await connection(db, runtime, partnerId);
    return { enabled, revision, blockedReason: null };
  } catch (error) {
    return { enabled, revision, blockedReason: error instanceof NcmSettingsError ? error.message :
      'Ask site support to check pickup settings. Staff can book in Dispatch.' };
  }
}

export async function changeAutomaticPickup(db: D1Database, runtime: unknown, actorId: string,
  body: Record<string, unknown>, now = Date.now()) {
  const { partnerId, requestId, action, enabled, expectedRevision } = body;
  if (Object.keys(body).length !== 5 || action !== 'automatic-pickup' || typeof enabled !== 'boolean' ||
    typeof partnerId !== 'string' || !reference.test(partnerId) || typeof requestId !== 'string' ||
    !reference.test(requestId) || (expectedRevision !== null &&
      (typeof expectedRevision !== 'string' || !uuid.test(expectedRevision))))
    throw new NcmSettingsError('Reload this page and use the automatic pickup switch.', 400);
  const authority = await staffMutationGuard(db, actorId, 'order.manage', NcmSettingsError, 'super_admin');
  const receipt = await commandReceipt(db, {actorId, requestId, now, expectedRevision}, {
    action: 'ncm.automatic_pickup', subjectType: 'delivery_partner', subjectId: partnerId,
    auditReason: enabled ? 'Allowed automatic pickup for new seller-ready parcels.' : 'Stopped new automatic pickups.',
  }, {enabled});
  const response = async () => ({ok: true, pickup: await automaticPickupView(db, runtime, partnerId)});
  if (receipt.replayed) return response();
  const prior = await readPolicy(db);
  if ((prior?.policy.revision ?? null) !== expectedRevision || (prior?.policy.enabled ?? false) === enabled)
    throw new NcmSettingsError(changed);
  // Turning off must work even if the old approver or courier is no longer available.
  const current = enabled ? await connection(db, runtime, partnerId) : null;
  if (!enabled && prior?.policy.partnerId !== partnerId &&
    !await db.prepare("SELECT 1 FROM delivery_partners WHERE id=? AND LOWER(TRIM(name))='nepal can move'").bind(partnerId).first())
    throw new NcmSettingsError(changed);
  const revision = crypto.randomUUID();
  const raw = JSON.stringify({enabled, revision, actorId, partnerId,
    fingerprint: current?.fingerprint ?? null, partnerRevision: current?.partnerRevision ?? null} satisfies Policy);
  const write = prior
    ? db.prepare('UPDATE marketplace_settings SET value=?,updated_by=?,updated_at=? WHERE `key`=? AND HEX(value)=HEX(?)')
      .bind(raw, actorId, now, key, prior.raw)
    : db.prepare('INSERT INTO marketplace_settings (`key`,value,updated_by,updated_at) VALUES(?,?,?,?)')
      .bind(key, raw, actorId, now);
  try {
    await db.batch([...authority.statements, ...(current ? guardConnection(db, partnerId, current) : []), write,
      ...ncmTransactionGuard(db, 'EXISTS(SELECT 1 FROM marketplace_settings WHERE `key`=? AND HEX(value)=HEX(?))', key, raw),
      receipt.insert({enabled, revision, previousRevision: expectedRevision}),
    ]);
  } catch (error) {
    if (/constraint|duplicate|guards/i.test(String(error))) throw new NcmSettingsError(changed);
    throw error;
  }
  return response();
}

// Capture only the server's revision. The packing request cannot nominate an approver.
export async function pickupRevisionForReady(db: D1Database, runtime: unknown) {
  if (!ncmApiConfiguration(runtime)) return undefined;
  try {
    const saved = await readPolicy(db);
    if (saved?.policy.enabled) {
      await checkPermission(db, runtime, saved.policy.partnerId, saved.policy);
      return saved.policy.revision;
    }
  } catch {
    console.warn('Automatic pickup unavailable. Staff should check ready parcels in Dispatch.');
  }
}

export async function pickupApprover(db: D1Database, revision: string) {
  const saved = await readPolicy(db);
  if (!saved?.policy.enabled || saved.policy.revision !== revision) throw new NcmSettingsError(changed);
  return saved;
}

export async function pickupAuthorizationGuards(db: D1Database, runtime: unknown, actorId: string,
  partnerId: string, revision: string): Promise<D1PreparedStatement[]> {
  const {policy, raw} = await pickupApprover(db, revision);
  if (policy.actorId !== actorId) throw new NcmSettingsError(changed);
  const {current, authority} = await checkPermission(db, runtime, partnerId, policy);
  return [...authority.statements, ...guardConnection(db, partnerId, current),
    ...ncmTransactionGuard(db, 'EXISTS(SELECT 1 FROM marketplace_settings WHERE `key`=? AND HEX(value)=HEX(?) AND updated_by=?)',
      key, raw, actorId)];
}
