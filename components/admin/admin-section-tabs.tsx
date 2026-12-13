'use client';

import { ChevronRight, LayoutGrid, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useId, useRef, useState } from 'react';
import { activeAdminSection, adminSections, type AdminStaffAccess } from './admin-sections';
import { AdminPageHelpProvider, AdminPageTitle } from './page-help';
import { getAdminPageHelp } from './page-help-copy';

export function AdminSectionTabs({ role, permissions, bankTransfers }: AdminStaffAccess & { bankTransfers?: number }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const tools = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const heading = useId();
  const current = activeAdminSection(adminSections(role, permissions), pathname, params);
  if (!current) return null;
  const { section, tab: active } = current;
  const providesHeading = pathname === '/admin/offers' || active.href === '/admin/payments?view=incoming';
  // A detail screen still needs a shortcut back to its list.
  const shortcuts = section.tabs.filter(tab => tab !== active || pathname !== tab.href.split('?')[0]).slice(0, 3);
  const links = (all: boolean) => (all ? section.tabs : shortcuts).map(tab => (
    <Link key={tab.href} href={tab.href} prefetch={false} aria-current={active.href === tab.href ? 'page' : undefined}
      onClick={all ? () => tools.current?.close() : undefined}>
      <span>{tab.title}
        {tab.href === '/admin/payments?view=incoming' && bankTransfers ? <span className="admin-nav-count ml-2"
          aria-label={bankTransfers + ' transfers needing attention'}>{bankTransfers}</span> : null}
        {all && tab.title !== tab.label && <small>{tab.label}</small>}
      </span>
      {all && <ChevronRight size={16} aria-hidden />}
    </Link>
  ));

  return <header className="admin-section-header">
    <nav aria-label={section.title + ' pages'} className="admin-tools">
      <button type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => {
        tools.current?.showModal();
        setOpen(true);
      }}><LayoutGrid size={17} aria-hidden />All tools ({section.tabs.length})</button>
      {links(false)}
    </nav>
    <dialog ref={tools} aria-labelledby={heading} className="admin-tools-picker" onClose={() => setOpen(false)}>
      <div>
        <h2 id={heading}>{section.title}</h2>
        <button type="button" className="admin-toolbar-icon" aria-label="Close tools" onClick={() => tools.current?.close()}>
          <X size={20} aria-hidden />
        </button>
      </div>
      <nav aria-label={section.title + ' tools'}>{links(true)}</nav>
    </dialog>
    {active.related.length ? (
      <nav aria-label={active.title + ' links'} className="admin-related-links">
        {active.related.map(link => <Link key={link.href} href={link.href}
          aria-current={pathname === link.href ? 'page' : undefined}>{link.label}</Link>)}
      </nav>
    ) : null}
    {providesHeading && (
      <AdminPageHelpProvider help={getAdminPageHelp(pathname, { role, permissions }, params)}>
        <AdminPageTitle><h1>{active.title}</h1></AdminPageTitle>
      </AdminPageHelpProvider>
    )}
  </header>;
}
