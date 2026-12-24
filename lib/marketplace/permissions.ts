import type { MarketplaceRole } from './types';

export const permissions = [
  'account.self.manage',
  'catalog.public.view',
  'order.self.manage',
  'seller.application.create',
  'seller.profile.own.manage',
  'seller.product.own.manage',
  'seller.order.own.fulfill',
  'seller.finance.own.view',
  'seller.application.review',
  'seller.suspend',
  'product.review',
  'product.publish',
  'catalog.manage',
  'order.manage',
  'support.manage',
  'refund.view',
  'refund.approve.standard',
  'refund.approve.high_value',
  'payout.view',
  'cod.view',
  'payout.prepare',
  'payout.approve',
  'payout.mark_paid',
  'commercial_policy.manage',
  'tax_policy.manage',
  'shipping_credentials.manage',
  'payment_credentials.manage',
  'payment.receipt.verify',
  'admin.invite',
  'email.delivery.manage',
  'system.health.view',
  'system.incidents.manage',
  'admin.permissions.manage',
  'legal_content.publish',
  'audit_log.view',
  'business_settings.view',
  'business_settings.manage',
  'business_settings.approve',
] as const;

export type Permission = (typeof permissions)[number];

const customerPermissions: readonly Permission[] = [
  'account.self.manage',
  'catalog.public.view',
  'order.self.manage',
  'seller.application.create',
];

const sellerPermissions: readonly Permission[] = [
  ...customerPermissions,
  'seller.profile.own.manage',
  'seller.product.own.manage',
  'seller.order.own.fulfill',
  'seller.finance.own.view',
];

const adminPermissions: readonly Permission[] = [
  ...customerPermissions,
  'seller.application.review',
  'product.review',
  'product.publish',
  'catalog.manage',
  'order.manage',
  'support.manage',
  'refund.approve.standard',
  'payout.prepare',
  'audit_log.view',
];

export const rolePermissions: Readonly<
  Record<MarketplaceRole, readonly Permission[]>
> = {
  customer: customerPermissions,
  seller: sellerPermissions,
  admin: adminPermissions,
  super_admin: permissions,
};

export interface PermissionSubject {
  role: MarketplaceRole;
  /** Undefined preserves legacy role access; an empty list revokes all configurable access. */
  permissions?: readonly Permission[];
}

export const defaultAdminPermissions = adminPermissions.filter(
  (permission) => !customerPermissions.includes(permission),
);

/** Special finance and technical grants are explicit; legacy Admin access is unchanged. */
export const moneyViewPermissions = ['payout.view', 'cod.view', 'refund.view'] as const satisfies readonly Permission[];

export function isMoneyViewOnly({ role, permissions: granted }: PermissionSubject): boolean {
  return role === 'admin' && granted?.length === moneyViewPermissions.length &&
    moneyViewPermissions.every(permission => granted.includes(permission));
}

export const configurableAdminPermissions: readonly Permission[] = [
  ...defaultAdminPermissions, 'payment.receipt.verify', 'system.health.view', 'system.incidents.manage',
  ...moneyViewPermissions,
];

export function validateAdminPermissions(value: unknown): Permission[] {
  if (!Array.isArray(value) || value.some((item) => !configurableAdminPermissions.includes(item))) {
    throw new Error('Select only the listed Admin permissions. Reserved Super Admin actions cannot be delegated.');
  }
  return configurableAdminPermissions.filter((item) => value.includes(item));
}

export function effectivePermissions(subject: PermissionSubject): readonly Permission[] {
  if (subject.role !== 'admin' || subject.permissions === undefined) return rolePermissions[subject.role];
  return [...customerPermissions, ...configurableAdminPermissions.filter((item) => subject.permissions!.includes(item))];
}

export function can(subject: MarketplaceRole | PermissionSubject, permission: Permission): boolean {
  return effectivePermissions(typeof subject === 'string' ? { role: subject } : subject).includes(permission);
}

export const superAdminApprovalRequiredFor = [
  'commercial_policy.manage',
  'tax_policy.manage',
  'admin.permissions.manage',
  'refund.approve.high_value',
  'payout.approve',
  'seller.suspend',
  'business_settings.approve',
] as const satisfies readonly Permission[];

export const nonDelegableProtections = [
  'Only an active Super Admin can approve work for their own shop or order. Money checks and history still apply.',
  'An admin cannot change their own role or permissions.',
  'Only a super admin can grant or revoke admin access.',
  'Payouts prepared by an authorized active Super Admin are approved directly; Admin preparations require Super Admin confirmation. Financial checks and audit records remain required.',
  'Audit records are append-only; even super admins cannot delete them through the application.',
  'An authorized Super Admin can save controlled business settings directly; validation, effective-date rules and audit records remain required.',
] as const;
