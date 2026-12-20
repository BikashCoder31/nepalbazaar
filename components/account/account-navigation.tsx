'use client';

import {
  Bell,
  CircleHelp,
  Gift,
  Heart,
  House,
  LogOut,
  MapPin,
  Package,
  ShieldCheck,
  Undo2,
  UserRound,
  UsersRound,
  Wallet,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { isRiderPortalEnabled } from '@/lib/riders/availability';

const groups = [
  { title: 'Shopping', links: [
    { href: '/account', label: 'Overview', icon: House },
    { href: '/account/orders', label: 'My orders', icon: Package },
    { href: '/account/refunds', label: 'Returns & help', icon: Undo2 },
    { href: '/account/wishlist', label: 'Saved items', icon: Heart },
  ] },
  { title: 'Money & rewards', links: [
    { href: '/account/wallet', label: 'Wallet & rewards', icon: Wallet },
    { href: '/account/referrals', label: 'Refer a friend', icon: UsersRound },
  ] },
  { title: 'Settings', links: [
    { href: '/account/addresses', label: 'Addresses', icon: MapPin },
    { href: '/account/profile', label: 'Profile & sign-in', icon: UserRound },
    { href: '/account/notifications', label: 'Notifications', icon: Bell },
    { href: '/account/privacy', label: 'Privacy', icon: ShieldCheck },
  ] },
] as const;

const baseLink = 'flex min-h-11 min-w-0 items-center gap-3 rounded-[10px] px-3 text-left text-sm text-[#344766] hover:bg-[#F6F1E8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#14213D] aria-[current=page]:bg-[#F3ECDF] aria-[current=page]:font-semibold aria-[current=page]:text-[#14213D]';

export function AccountNavigation({ displayName, email, signOutPath, showAssignedDeliveries = false, workspaceLinks }: {
  displayName: string;
  email: string;
  signOutPath: string;
  showAssignedDeliveries?: boolean;
  workspaceLinks?: ReactNode;
}) {
  const pathname = usePathname() ?? '';
  const initial = Array.from(displayName.trim())[0]?.toUpperCase() || 'H';
  const showRiderLink = isRiderPortalEnabled() && showAssignedDeliveries;
  const sidebar = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const panel = sidebar.current;
    const header = document.getElementById('storefront-header');
    if (!panel || !header) return;

    // The utility bar scrolls away. Fit the panel from its current position
    // while keeping its sticky limit below the storefront header.
    const fitPanel = () => {
      const offset = `${Math.ceil(panel.getBoundingClientRect().top)}px`;
      if (panel.style.getPropertyValue('--account-sidebar-offset') !== offset) {
        panel.style.setProperty('--account-sidebar-offset', offset);
      }
    };
    const fitHeader = () => {
      panel.style.setProperty('--account-header-height', `${header.offsetHeight}px`);
      fitPanel();
    };
    fitHeader();
    const observer = new ResizeObserver(fitHeader);
    observer.observe(header);
    window.addEventListener('resize', fitPanel);
    window.addEventListener('scroll', fitPanel, { passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', fitPanel);
      window.removeEventListener('scroll', fitPanel);
    };
  }, []);

  return (
    <aside className="account-sidebar min-w-0" ref={sidebar}>
      <div className="account-menu-panel account-sidebar-desktop hidden flex-col gap-2 px-2 py-3 lg:flex">
        <div className="max-h-[60%] shrink-0 overflow-y-auto">
          {workspaceLinks ? <div className="px-1 pb-1">{workspaceLinks}</div> : null}
          <div className="flex items-center gap-3 px-3 py-2">
            <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-full bg-[#F1E4C5] font-semibold text-[#704D15]">{initial}</span>
            <div className="min-w-0 wrap-anywhere">
              <p className="font-semibold text-[#14213D]">{displayName}</p>
              <p className="text-xs text-[#655848]">{email}</p>
            </div>
          </div>
        </div>
        <AccountLinks pathname={pathname} showRiderLink={showRiderLink} />
        <AccountSignOut action={signOutPath} />
      </div>
      <div className="account-menu-panel lg:hidden">
        {workspaceLinks ? <div className="px-2 pt-2">{workspaceLinks}</div> : null}
        <details>
          <summary aria-label="My account menu" className="min-h-11 cursor-pointer content-center rounded-xl px-4 text-sm font-semibold text-[#14213D] focus-visible:outline-2 focus-visible:outline-[#14213D]">My account</summary>
          <div className="px-2 pb-2">
            <AccountLinks pathname={pathname} showRiderLink={showRiderLink} />
            <AccountSignOut action={signOutPath} />
          </div>
        </details>
      </div>
    </aside>
  );
}

function AccountSignOut({ action }: { action: string }) {
  return (
    <form data-form-id="identity.logout" method="POST" action={action} target="_top" className="shrink-0 border-t border-[#EFE7D9] pt-1">
      <button type="submit" className={`${baseLink} w-full font-semibold`}>
        <LogOut className="size-4 shrink-0" aria-hidden="true" />Sign out
      </button>
    </form>
  );
}

function AccountLinks({ pathname, showRiderLink }: {
  pathname: string;
  showRiderLink: boolean;
}) {
  return (
    <nav aria-label="My account" className="min-h-0 flex-1 scroll-py-2 px-1 lg:overflow-y-auto lg:overscroll-contain">
      {groups.map(({ title, links }) => (
        <div key={title} className="mt-2 border-t border-[#EFE7D9] pt-3.5">
          <p className="mb-1 px-3 text-xs font-semibold text-[#655848]">{title}</p>
          <ul>
            {links.map(({ href, label, icon: Icon }) => {
              const active = pathname === href;
              return (
                <li key={href}>
                  <Link href={href} aria-current={active ? 'page' : undefined}
                    className={baseLink}>
                    <Icon className={`size-4 shrink-0 ${active ? 'text-[#A8232E]' : ''}`} aria-hidden="true" />{label}
                  </Link>
                  {href === '/account/wallet' && (active || pathname === '/account/rewards') ? (
                    <Link href="/account/rewards" aria-current={pathname === '/account/rewards' ? 'page' : undefined} className={`${baseLink} ml-3`}>
                      <Gift className="size-4 shrink-0" aria-hidden="true" />My Rewards
                    </Link>
                  ) : null}
                  {href === '/account/profile' && (active || pathname === '/account/security') ? (
                    <Link href="/account/security" aria-current={pathname === '/account/security' ? 'page' : undefined} className={`${baseLink} ml-3`}>
                      <ShieldCheck className="size-4 shrink-0" aria-hidden="true" />Sign-in & security
                    </Link>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      <div className="mt-2">
        {showRiderLink ? (
          <Link href="/rider" className={baseLink}>
            <Package className="size-4 shrink-0" aria-hidden="true" />Assigned deliveries
          </Link>
        ) : null}
        <Link href="/help" className={baseLink}>
          <CircleHelp className="size-4 shrink-0" aria-hidden="true" />Help centre
        </Link>
      </div>
    </nav>
  );
}
