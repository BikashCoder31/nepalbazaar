import { getFormAnswerById, type StoredFormAnswer } from '../db/repositories/form-answers';
import { authorizeFormAnswerRead, currentStaffGrant, type FormAnswerViewer } from './access';
import type { Permission } from '../marketplace/permissions';
import { coreFormContract } from './core-contracts';
import { formAnswerSourceSql } from './answer-proof';

export const STAFF_HISTORY_KINDS = [
  { kind: 'return-case-action', section: 'customer-care', label: 'Return case decisions and operational context', formId: 'staff.return-case-action', subjectType: 'return_request', permission: 'refund.approve.standard',otherReadPermissions:['order.manage','support.manage'] },
  { kind: 'complaint-case-action', section: 'customer-care', label: 'Complaint case decisions', formId: 'staff.complaint-case-action', subjectType: 'complaint', permission: 'support.manage' },
  { kind: 'cancellation-approved', section: 'orders-delivery', label: 'Cancellation approvals', formId: 'staff.cancellation-review', subjectType: 'order_cancellation_event', permission: 'order.manage' },
  { kind: 'cancellation-rejected', section: 'orders-delivery', label: 'Cancellation rejections', formId: 'staff.cancellation-review', subjectType: 'order_cancellation_review', permission: 'order.manage' },
  { kind: 'seller-review-action', section: 'sellers', label: 'Seller application decisions', formId: 'staff.seller-review-action', subjectType: 'seller', permission: 'seller.application.review' },
  { kind: 'homepage-hero-settings', section: 'pages-promotions', label: 'Homepage hero settings', formId: 'staff.homepage-hero-manager', subjectType: 'business_setting', permission: 'business_settings.approve', superAdminOnly: true },
  { kind: 'homepage-occasion-settings', section: 'pages-promotions', label: 'Homepage occasion settings', formId: 'staff.homepage-occasion-manager', subjectType: 'business_setting', permission: 'business_settings.approve', superAdminOnly: true },
  { kind: 'business-settings', section: 'settings-staff', label: 'Business settings', formId: 'staff.business-settings-manager', subjectType: 'business_setting', permission: 'business_settings.approve', superAdminOnly: true },
  { kind: 'homepage-visibility', section: 'pages-promotions', label: 'Homepage visibility decisions', formId: 'staff.homepage-visibility', subjectType: 'product', permission: 'admin.invite', superAdminOnly: true },
  { kind: 'order-fulfillment', section: 'orders-delivery', label: 'Order fulfillment', formId: 'staff.order-fulfillment', subjectType: 'order', permission: 'order.manage' },
  { kind: 'order-fulfillment-cancellation', section: 'orders-delivery', label: 'Fulfillment cancellations', formId: 'staff.order-fulfillment', subjectType: 'order_cancellation_event', permission: 'order.manage' },
  { kind: 'order-fulfillment-cancellation-review', section: 'orders-delivery', label: 'Fulfillment cancellation requests', formId: 'staff.order-fulfillment', subjectType: 'order_cancellation_review', permission: 'order.manage' },
  { kind: 'review-moderation', section: 'products-reviews', label: 'Product review moderation', formId: 'staff.review-moderation', subjectType: 'product_review', permission: 'product.review' },
  { kind: 'reply-moderation', section: 'products-reviews', label: 'Seller reply moderation', formId: 'staff.review-moderation', subjectType: 'review_reply', permission: 'product.review' },
  { kind: 'seller-governance', section: 'sellers', label: 'Seller restrictions', formId: 'staff.seller-governance', subjectType: 'seller', permission: 'seller.suspend', superAdminOnly: true },
  { kind: 'product-review', section: 'products-reviews', label: 'Product review decisions', formId: 'staff.product-review', subjectType: 'product', permission: 'product.review', anyPermission: 'product.publish' },
  { kind: 'delivery-rate', section: 'orders-delivery', label: 'Delivery rate changes', formId: 'staff.delivery-rate', subjectType: 'delivery_rate_version', permission: 'admin.invite', superAdminOnly: true },
  { kind: 'referral-settings', section: 'pages-promotions', label: 'Referral offer changes', formId: 'staff.referral-settings', subjectType: 'referral_campaign', permission: 'admin.invite', superAdminOnly: true },
  { kind: 'staff-invitation', section: 'settings-staff', label: 'Staff invitations', formId: 'staff.staff-invitation', subjectType: 'staff_invitation', permission: 'admin.invite', superAdminOnly: true },
  { kind: 'staff-permission-proposal', section: 'settings-staff', label: 'Staff permission proposals', formId: 'staff.staff-permission-1', subjectType: 'staff_permission_request', permission: 'admin.permissions.manage', superAdminOnly: true },
  { kind: 'staff-permission-decision', section: 'settings-staff', label: 'Staff permission decisions', formId: 'staff.staff-permission-2', subjectType: 'staff_permission_request', permission: 'admin.permissions.manage', superAdminOnly: true },
  { kind: 'payout-preparation', section: 'payments-payouts', label: 'Payout preparations', formId: 'staff.payout-1', subjectType: 'payout', permission: 'payout.prepare' },
  { kind: 'payout-action', section: 'payments-payouts', label: 'Payout decisions', formId: 'staff.payout-2', subjectType: 'payout', permission: 'payout.approve', superAdminOnly: true },
  { kind: 'catalog-category', section: 'products-reviews', label: 'Catalog categories', formId: 'staff.catalog', subjectType: 'category', permission: 'catalog.manage' },
  { kind: 'catalog-occasion', section: 'products-reviews', label: 'Catalog occasions', formId: 'staff.catalog', subjectType: 'occasion', permission: 'catalog.manage' },
  { kind: 'product-classification', section: 'products-reviews', label: 'Product classifications', formId: 'staff.product-classification', subjectType: 'product', permission: 'catalog.manage' },
  { kind: 'exception-work', section: 'orders-delivery', label: 'Exception follow-up', formId: 'staff.exception-work', subjectType: 'exception_work', permission: 'order.manage' },
  { kind: 'invoice-adjustment', section: 'payments-payouts', label: 'Invoice adjustments', formId: 'staff.invoice-adjustment', subjectType: 'managed_invoice_adjustment', permission: 'tax_policy.manage' },
  { kind: 'managed-maker-activation', section: 'sellers', label: 'Managed maker activations', formId: 'staff.managed-maker-activation', subjectType: 'seller', permission: 'business_settings.approve', superAdminOnly: true },
  { kind: 'managed-eligibility-release', section: 'payments-payouts', label: 'Maker earning releases', formId: 'staff.managed-eligibility-release', subjectType: 'seller', permission: 'payout.prepare', superAdminOnly: true },
  { kind: 'managed-payout-preparation', section: 'payments-payouts', label: 'Sale-linked maker payment preparations', formId: 'staff.managed-payout-preparation', subjectType: 'managed_payout', permission: 'payout.prepare', superAdminOnly: true },
  { kind: 'managed-payout-action', section: 'payments-payouts', label: 'Sale-linked maker payment actions', formId: 'staff.managed-payout-action', subjectType: 'managed_payout', permission: 'payout.approve', superAdminOnly: true },
  { kind: 'managed-supply-decision', section: 'sellers', label: 'Managed supply decisions', formId: 'staff.managed-supply-decision', subjectType: 'managed_supply', permission: 'seller.application.review', superAdminOnly: true },
  { kind: 'managed-adjustment', section: 'sellers', label: 'Managed supply adjustments', formId: 'staff.managed-adjustment', subjectType: 'managed_supply', permission: 'refund.approve.high_value', superAdminOnly: true },
  { kind: 'managed-payment-preparation', section: 'payments-payouts', label: 'Managed payment preparations', formId: 'staff.managed-payment-preparation', subjectType: 'managed_supplier_payment', permission: 'payout.prepare', superAdminOnly: true },
  { kind: 'managed-payment-action', section: 'payments-payouts', label: 'Managed payment actions', formId: 'staff.managed-payment-action', subjectType: 'managed_supplier_payment', permission: 'payout.approve', superAdminOnly: true },
  { kind: 'managed-transition-decision', section: 'sellers', label: 'Managed route transitions', formId: 'staff.managed-transition-decision', subjectType: 'seller_route_transition', permission: 'seller.application.review', superAdminOnly: true },
  { kind: 'parcel-control', section: 'orders-delivery', label: 'Parcel controls', formId: 'staff.parcel-control', subjectType: 'shipping_job', permission: 'order.manage' },
  { kind: 'payout-request-action', section: 'payments-payouts', label: 'Payout request actions', formId: 'staff.payout-request-action', subjectType: 'payout_request', permission: 'payout.prepare' },
  { kind: 'privacy-action', section: 'customer-care', label: 'Privacy decisions', formId: 'staff.privacy-action', subjectType: 'data_rights_request', permission: 'support.manage' },
  { kind: 'rider-control', section: 'archived-delivery', label: 'Rider profile controls', formId: 'staff.rider-control-1', subjectType: 'rider', permission: 'admin.invite', superAdminOnly: true },
  { kind: 'rider-report-control', section: 'archived-delivery', label: 'Rider report controls', formId: 'staff.rider-control-1', subjectType: 'rider_report', permission: 'order.manage', superAdminOnly: true },
  { kind: 'rider-policy', section: 'archived-delivery', label: 'Rider policy', formId: 'staff.rider-control-2', subjectType: 'rider_policy', permission: 'admin.invite', superAdminOnly: true },
  { kind: 'governance-rule-create', section: 'products-reviews', label: 'Product rules', formId: 'staff.governance-rule-create', subjectType: 'prohibited_product_rule', permission: 'catalog.manage' },
  { kind: 'governance-promotion-create', section: 'pages-promotions', label: 'Promotion proposals', formId: 'staff.governance-promotion-create', subjectType: 'promotion', permission: 'catalog.manage' },
  { kind: 'governance-incident-create', section: 'system-backups', label: 'Incident reports', formId: 'staff.governance-incident-create', subjectType: 'operational_incident', permission: 'catalog.manage', superAdminOnly: true },
  { kind: 'governance-incident-update', section: 'system-backups', label: 'Incident updates', formId: 'staff.governance-incident-update', subjectType: 'operational_incident', permission: 'catalog.manage', superAdminOnly: true },
  { kind: 'governance-backup-verify', section: 'system-backups', label: 'Backup verifications', formId: 'staff.governance-backup-verify', subjectType: 'backup_verification', permission: 'catalog.manage', superAdminOnly: true },
] as const;

export type StaffHistoryKind = (typeof STAFF_HISTORY_KINDS)[number];
export type StaffHistoryItem = Pick<StoredFormAnswer, 'id' | 'formId' | 'subjectType' | 'subjectId' | 'actorId' | 'requestId' | 'createdAt'>;

function ruleFor(kind: string): StaffHistoryKind | null {
  return STAFF_HISTORY_KINDS.find((rule) => rule.kind === kind) ?? null;
}

async function mayList(db: D1Database, viewer: FormAnswerViewer, rule: StaffHistoryKind): Promise<boolean> {
  if (viewer.role !== 'admin' && viewer.role !== 'super_admin') return false;
  const active = await db.prepare(`SELECT 1 AS valid FROM users u JOIN user_roles r ON r.user_id=u.id
    WHERE u.id=? AND u.status='active' AND r.role=? LIMIT 1`)
    .bind(viewer.id, viewer.role).first();
  if (!active || ('superAdminOnly' in rule && rule.superAdminOnly && viewer.role !== 'super_admin')) return false;
  return await currentStaffGrant(db, viewer, rule.permission as Permission) ||
    ('otherReadPermissions' in rule && (await Promise.all(rule.otherReadPermissions.map(permission=>currentStaffGrant(db,viewer,permission as Permission)))).some(Boolean)) ||
    ('anyPermission' in rule && await currentStaffGrant(db, viewer, rule.anyPermission as Permission));
}

export async function availableStaffHistoryKinds(db: D1Database,
  viewer: FormAnswerViewer): Promise<StaffHistoryKind[]> {
  const allowed: StaffHistoryKind[] = [];
  for (const rule of STAFF_HISTORY_KINDS) if (await mayList(db, viewer, rule)) allowed.push(rule);
  return allowed;
}

function decodeCursor(raw?: string | null): { createdAt: number; id: string } | null {
  if (!raw) return null;
  if (raw.length > 256 || !/^[A-Za-z0-9_-]+$/.test(raw)) throw new Error('History cursor is invalid.');
  try {
    const decoded = JSON.parse(atob(raw.replace(/-/g, '+').replace(/_/g, '/'))) as unknown;
    if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) throw new Error();
    const value = decoded as Record<string, unknown>;
    if (!Number.isSafeInteger(value.createdAt) || Number(value.createdAt) < 0 ||
        typeof value.id !== 'string' || !value.id || value.id.length > 191) throw new Error();
    return { createdAt: Number(value.createdAt), id: value.id };
  } catch { throw new Error('History cursor is invalid.'); }
}

function encodeCursor({ createdAt, id }: { createdAt: number; id: string }): string {
  return btoa(JSON.stringify({ createdAt, id })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function safeSubjectId(value?: string): string | null {
  if (value === undefined) return null;
  if (!value || value.length > 191 || value.trim() !== value) throw new Error('Record reference is invalid.');
  return value;
}

/** One bounded 50-row candidate page; denied rows do not conceal the next cursor. */
export async function listStaffFormHistory(db: D1Database, viewer: FormAnswerViewer,
  kind: string, options: { subjectId?: string; cursor?: string | null } = {}):
  Promise<{ items: StaffHistoryItem[]; nextCursor: string | null }> {
  const rule = ruleFor(kind);
  if (!rule || !await mayList(db, viewer, rule)) return { items: [], nextCursor: null };
  const subjectId = safeSubjectId(options.subjectId);
  const cursor = decodeCursor(options.cursor);
  const answerSource = coreFormContract(rule.formId) ? formAnswerSourceSql(db) : 'form_answer_sets';
  const rows = await db.prepare(`SELECT a.id,a.form_id AS formId,a.subject_type AS subjectType,
      a.subject_id AS subjectId,a.actor_id AS actorId,a.request_id AS requestId,
      a.created_at AS createdAt FROM ${answerSource} a
    WHERE a.form_id=? AND a.subject_type=?
      AND (? IS NULL OR a.subject_id=?)
      AND (? IS NULL OR a.created_at<? OR (a.created_at=? AND a.id<?))
    ORDER BY a.created_at DESC,a.id DESC LIMIT 51`)
    .bind(rule.formId, rule.subjectType, subjectId, subjectId,
      cursor?.createdAt ?? null, cursor?.createdAt ?? 0,
      cursor?.createdAt ?? 0, cursor?.id ?? '')
    .all<StaffHistoryItem>();
  const candidates = rows.results.slice(0, 50);
  const items: StaffHistoryItem[] = [];
  for (const candidate of candidates)
    if (await authorizeFormAnswerRead(db, viewer, candidate)) items.push(candidate);
  return { items, nextCursor: rows.results.length > 50 && candidates.length
    ? encodeCursor(candidates[candidates.length - 1]) : null };
}

/** The recent feed uses the same current grants and committed-record checks as each form type. */
export async function recentStaffFormHistory(db: D1Database, viewer: FormAnswerViewer, cursorValue?: string) {
  const cursor = decodeCursor(cursorValue);
  const kinds = (await availableStaffHistoryKinds(db, viewer)).filter(rule => rule.section !== 'archived-delivery');
  const items: (StaffHistoryItem & { kind: StaffHistoryKind })[] = [];
  if (!kinds.length) return { kinds, items, nextCursor: null };

  const allowed = JSON.stringify(kinds.map(({ formId, subjectType }) => ({ formId, subjectType })));
  const maria = (db as D1Database & { dialect?: string }).dialect === 'mariadb';
  const visibleTypes = maria
    ? `SELECT formId,subjectType FROM JSON_TABLE(?, '$[*]' COLUMNS (
        formId VARCHAR(191) PATH '$.formId', subjectType VARCHAR(64) PATH '$.subjectType')) AS visible`
    : `SELECT json_extract(value,'$.formId'),json_extract(value,'$.subjectType') FROM json_each(?)`;
  const candidates = await db.prepare(`SELECT a.id,a.form_id AS formId,a.subject_type AS subjectType,
      a.subject_id AS subjectId,a.actor_id AS actorId,a.request_id AS requestId,a.created_at AS createdAt,
      CASE WHEN a.core_config IS NULL THEN 0 ELSE 1 END AS nativeReceipt
    FROM ${formAnswerSourceSql(db)} a
    WHERE (a.form_id,a.subject_type) IN (${visibleTypes})
      AND (? IS NULL OR a.created_at<? OR (a.created_at=? AND a.id<?))
    ORDER BY a.created_at DESC,a.id DESC LIMIT 51`)
    .bind(allowed, cursor?.createdAt ?? null, cursor?.createdAt ?? 0, cursor?.createdAt ?? 0, cursor?.id ?? '')
    .all<StaffHistoryItem & { nativeReceipt: number }>();
  const rules = new Map(kinds.map(rule => [`${rule.formId}/${rule.subjectType}`, rule]));
  let examined = 0;
  for (const { nativeReceipt, ...item } of candidates.results.slice(0, 50)) {
    examined++;
    const kind = rules.get(`${item.formId}/${item.subjectType}`);
    if (!kind || (nativeReceipt && !coreFormContract(kind.formId))) continue;
    if (await authorizeFormAnswerRead(db, viewer, item)) items.push({ ...item, kind });
    if (items.length === 10) break;
  }
  const last = candidates.results[examined - 1];
  return { kinds, items, nextCursor: last && examined < candidates.results.length ? encodeCursor(last) : null };
}

export async function readStaffFormHistoryAnswer(db: D1Database, viewer: FormAnswerViewer,
  kind: string, subjectId: string, answerId: string): Promise<StoredFormAnswer | null> {
  const rule = ruleFor(kind);
  if (!rule || !await mayList(db, viewer, rule)) return null;
  if (!safeSubjectId(subjectId) || !answerId || answerId.length > 191) return null;
  const answer = await getFormAnswerById(db, answerId);
  if (!answer || answer.formId !== rule.formId || answer.subjectType !== rule.subjectType ||
      answer.subjectId !== subjectId) return null;
  return await authorizeFormAnswerRead(db, viewer, answer) ? answer : null;
}
