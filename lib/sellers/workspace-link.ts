import { getSellerCenterAccess, type SellerCenterAccess } from '@/lib/db/repositories/seller-center-access';

export type SellerWorkspaceLink = {
  href: '/seller' | '/seller/registration';
  label: 'Seller dashboard' | 'Continue seller application' | 'View seller application';
};

/** Send only navigation text and a fixed path to the storefront. The destination checks access again. */
export function sellerWorkspaceLink(access: SellerCenterAccess | null): SellerWorkspaceLink | null {
  if (!access) return null;
  if (access.approvedSeller || access.approvedManagedMaker)
    return { href: '/seller', label: 'Seller dashboard' };
  if (!access.sellerId || access.status === 'draft')
    return { href: '/seller/registration', label: 'Continue seller application' };
  return { href: '/seller', label: 'View seller application' };
}

export async function readSellerWorkspaceLink(
  db: D1Database | undefined,
  authSubject: string | null | undefined,
): Promise<SellerWorkspaceLink | null> {
  if (!db || !authSubject) return null;
  // Optional navigation must not prevent shopping if the private workspace is unavailable.
  const access = await getSellerCenterAccess(db, authSubject, 'navigation').catch(() => null);
  return access?.authSubject === authSubject ? sellerWorkspaceLink(access) : null;
}
