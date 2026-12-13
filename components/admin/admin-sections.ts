import { adminNavigation } from '@/lib/admin/navigation';
import { can, type Permission } from '@/lib/marketplace/permissions';

type RelatedLink = { href: string; label: string };
type TabDefinition = RelatedLink & {
  title: string;
  access?: string;
  routes?: readonly string[];
  detailRoutes?: readonly string[];
  related?: readonly RelatedLink[];
  fallback?: string;
  fallbackLabel?: string;
  superAdmin?: boolean;
  anyPermission?: readonly Permission[];
};

const moneyNoticePermissions = [
  'payment.receipt.verify', 'payout.prepare', 'refund.approve.standard', 'commercial_policy.manage',
] as const satisfies readonly Permission[];

const definitions = [
  { id: 'today', label: 'Today', title: 'Today', tabs: [
    { href: '/admin', label: 'Overview', title: 'Today’s work' },
    { href: '/admin?workspace=reviews', label: 'Review tasks', title: 'Tasks to review', access: '/admin', routes: ['/admin/review-tasks'] },
    { href: '/admin/notifications?view=reminders', label: 'Reminders', title: 'Reminders', access: '/admin/notifications', routes: ['/admin/reminders'] },
    { href: '/admin/exceptions', label: 'Problems', title: 'Problems to fix' },
    { href: '/admin/notifications', label: 'Notifications', title: 'All notifications', routes: ['/admin/operational-notices'] },
  ] },
  { id: 'orders', label: 'Orders', title: 'Orders & delivery', tabs: [
    { href: '/admin/orders', label: 'All orders', title: 'Find and manage orders' },
    { href: '/admin/orders/dispatch', label: 'Dispatch', title: 'Book pickups' },
    { href: '/admin/shipping', label: 'Parcel problems', title: 'Track parcels and fix delays' },
    { href: '/admin/delivery-rates', label: 'Delivery rates', title: 'Delivery charges' },
    { href: '/admin/orders/delivery-partners', label: 'Delivery partners', title: 'Couriers and booking settings', superAdmin: true },
    { href: '/admin/order-emails', label: 'Order emails', title: 'Order email history' },
    { href: '/admin/orders?workspace=answers', label: 'Seller answers', title: 'Seller replies about orders', access: '/admin/orders',
      routes: ['/admin/order-responses'] },
  ] },
  { id: 'care', label: 'Care', title: 'Customer support', tabs: [
    { href: '/admin/cases', label: 'Returns & complaints', title: 'Returns and complaints' },
    { href: '/admin/customers', label: 'Customers', title: 'Find a customer' },
    { href: '/admin/feedback', label: 'Contact & feedback', title: 'Messages and feedback' },
    { href: '/admin/reviews', label: 'Customer reviews', title: 'Customer reviews and seller replies' },
    { href: '/admin/privacy', label: 'Privacy requests', title: 'Personal information requests' },
  ] },
  { id: 'sellers', label: 'Sellers', title: 'Sellers', tabs: [
    { href: '/admin/sellers/desk', label: 'Seller desk', title: 'Seller work in one place', access: '/admin/sellers', superAdmin: true },
    { href: '/admin/sellers?reviewType=seller_application', label: 'Applications', title: 'Seller applications', access: '/admin/sellers', routes: ['/admin/sellers'] },
    { href: '/admin/sellers?workspace=directory', label: 'All sellers', title: 'All shops', access: '/admin/sellers',
      detailRoutes: ['/admin/sellers'] },
    { href: '/admin/sellers?reviewType=seller_document', label: 'Documents', title: 'Seller documents', access: '/admin/sellers',
      routes: ['/admin/seller-documents'], superAdmin: true },
    { href: '/admin/sellers?reviewType=document_change', label: 'Updated documents', title: 'Replacement documents', access: '/admin/sellers',
      routes: ['/admin/seller-document-change-requests'], superAdmin: true },
    { href: '/admin/sellers?reviewType=protected_change', label: 'Bank & owner changes', title: 'Bank and owner changes', access: '/admin/sellers',
      routes: ['/admin/seller-protected-changes'], superAdmin: true },
    { href: '/admin/sellers?reviewType=public_profile_correction', label: 'Shop detail fixes', title: 'Shop profile corrections', access: '/admin/sellers',
      routes: ['/admin/seller-profile-corrections'] },
    { href: '/admin/form-submissions', label: 'ID requests', title: 'Sign-in code request history' },
  ] },
  { id: 'catalog', label: 'Catalog', title: 'Products & homepage', tabs: [
    { href: '/admin/products', label: 'Product review', title: 'Review products' },
    { href: '/admin/products/intakes', label: 'Help requests', title: 'Help a seller list a product' },
    { href: '/admin/products/publications', label: 'Publishing', title: 'Ready to publish' },
    { href: '/admin/catalog', label: 'Categories & occasions', title: 'Categories and gift occasions' },
    { href: '/admin/homepage', label: 'Homepage', title: 'Homepage and banners' },
  ] },
  { id: 'money', label: 'Money', title: 'Payments', tabs: [
    { href: '/admin/payments', label: 'Courier cash', title: 'Cash collected by couriers' },
    { href: '/admin/payments?view=incoming', label: 'Bank transfers', title: 'Customer bank transfers', access: '/admin/payments',
      anyPermission: ['payment.receipt.verify'], detailRoutes: ['/admin/payments/orders'] },
    { href: '/admin/payouts', label: 'Payouts', title: 'Seller payments', routes: ['/admin/payments/payouts'] },
    { href: '/admin/payouts/run', label: 'Payout run', title: 'Pay several sellers' },
    { href: '/admin/payments/refunds', label: 'Refunds & recoveries', title: 'Refunds and money to collect', fallback: '/admin/payments/recoveries',
      routes: ['/admin/payments/recoveries'] },
    { href: '/admin/accounting', label: 'Books', title: 'Accounts and invoices' },
    { href: '/admin/commission', label: 'Commission', title: 'Commission rates and earnings' },
    { href: '/admin/fees', label: 'Fees & waivers', title: 'Fees and fee waivers',
      related: [{ href: '/admin/fee-waivers', label: 'Manage marketplace fee waivers' }] },
    { href: '/admin/notifications?view=money-notices', label: 'Money notices', title: 'Payment alerts', access: '/admin/notifications',
      routes: ['/admin/financial-notices'], anyPermission: moneyNoticePermissions },
  ] },
  { id: 'growth', label: 'Growth', title: 'Offers & rewards', tabs: [
    { href: '/admin/offers', label: 'All offers', title: 'Offers at a glance' },
    { href: '/admin/promo-codes', label: 'Promo codes', title: 'Discount codes' },
    { href: '/admin/referrals', label: 'Referrals & wallet', title: 'Referrals and shopping credit' },
    { href: '/admin/loyalty', label: 'Loyalty points', title: 'Daily points' },
    { href: '/admin/gift-cards', label: 'Gift cards', title: 'Issue and redeem gift cards' },
    { href: '/admin/programs', label: 'Programs', title: 'Maker programmes' },
  ] },
  { id: 'reports', label: 'Reports', title: 'Reports', tabs: [
    { href: '/admin/analytics', label: 'Business report', title: 'Business report' },
    { href: '/admin/progress', label: 'Work log', title: 'Work by person' },
    { href: '/admin/activity', label: 'Staff history', title: 'Who changed what' },
    { href: '/admin/staff-form-history', label: 'Form answers', title: 'Staff form answers' },
  ] },
  { id: 'settings', label: 'Settings', title: 'Settings', tabs: [
    { href: '/admin/team', label: 'Settings', title: 'Settings and staff access' },
    { href: '/admin/business-settings', label: 'Business', title: 'Business settings' },
    { href: '/admin/legal-policies', label: 'Legal & procedures', title: 'Policies and staff instructions', fallback: '/admin/legal-policies/active', fallbackLabel: 'Staff instructions',
      related: [{ href: '/admin/legal-policies/active', label: 'Active staff procedure' }] },
    { href: '/admin/forms', label: 'Forms', title: 'Edit forms' },
    { href: '/admin/business-emails', label: 'Email delivery', title: 'Outgoing emails' },
    { href: '/admin/system-health', label: 'System health & backups', title: 'Website checks and backups', fallback: '/admin/system-health/incidents',
      fallbackLabel: 'Incidents', routes: ['/admin/governance', '/admin/system-health/incidents', '/admin/backup-transfer'] },
    { href: '/admin/runtime-controls', label: 'Maintenance & sign-in', title: 'Pause the shop and set logout time' },
    { href: '/security', label: 'Security', title: 'My sign-in and recovery' },
    { href: '/admin/not-in-use', label: 'Not in use yet', title: 'Features currently off', routes: ['/admin/riders'] },
  ] },
] as const satisfies readonly { id: string; label: string; title: string; tabs: readonly TabDefinition[] }[];

export type AdminSectionId = (typeof definitions)[number]['id'];
export type AdminStaffAccess = { role: 'admin' | 'super_admin'; permissions?: readonly Permission[] };
type AdminTab = RelatedLink & {
  title: string;
  routes: readonly string[];
  detailRoutes: readonly string[];
  related: readonly RelatedLink[];
};
type AdminSection = { id: AdminSectionId; label: string; title: string; tabs: readonly AdminTab[] };

export function adminSections(role: string, permissions?: readonly Permission[]): AdminSection[] {
  if (role !== 'admin' && role !== 'super_admin') return [];
  const allowed = new Set(adminNavigation(role, permissions).map(({ href }) => href));
  return definitions.map(({ id, label, title, tabs }) => ({
    id, label, title,
    tabs: (tabs as readonly TabDefinition[]).flatMap((tab): AdminTab[] => {
      if (tab.superAdmin && role !== 'super_admin') return [];
      if (tab.anyPermission && !tab.anyPermission.some(permission => can({ role, permissions }, permission))) return [];
      const href = allowed.has(tab.access ?? tab.href) ? tab.href : tab.fallback;
      if (!href || (href === tab.fallback && !allowed.has(href))) return [];
      const label = href === '/admin/team' && role === 'admin' ? 'My responsibilities'
        : href === tab.fallback ? tab.fallbackLabel ?? tab.label : tab.label;
      return [{
        href, label,
        title: href === tab.fallback || label !== tab.label ? label : tab.title,
        routes: tab.routes ?? [],
        detailRoutes: tab.detailRoutes ?? [],
        related: (tab.related ?? []).filter(link => link.href !== href && allowed.has(link.href)),
      }];
    }),
  })).filter(({ tabs }) => tabs.length);
}

export function activeAdminSection(
  sections: readonly AdminSection[],
  pathname: string,
  searchParams: Pick<URLSearchParams, 'get'> = new URLSearchParams(),
) {
  const matchesPath = (path: string) => pathname === path || (path !== '/admin' && pathname.startsWith(path + '/'));
  const matches = sections.flatMap(section => section.tabs.flatMap(tab => {
    const [path, query] = tab.href.split('?');
    const routes = [...tab.routes, ...tab.related.map(link => link.href), ...(!query ? [path] : [])];
    const detailRoutes = tab.detailRoutes.filter(route => pathname.startsWith(route + '/'));
    const routeMatch = Math.max(0, ...routes.filter(matchesPath).map(route => route.length),
      ...detailRoutes.map(route => route.length + 1));
    const queryMatch = query && pathname === path &&
      [...new URLSearchParams(query)].every(([key, value]) => searchParams.get(key) === value);
    return routeMatch || queryMatch ? [{ section, tab, routeMatch, queryMatch: Boolean(queryMatch) }] : [];
  }));
  return matches.sort((a, b) => Number(b.queryMatch) - Number(a.queryMatch) || b.routeMatch - a.routeMatch)[0];
}
