'use client';

import { AdminPageTitle } from '@/components/admin/page-help';
import { useState } from 'react';
import Link from 'next/link';
import { Archive, BookOpen, CalendarClock, ChevronRight, Coins, LockKeyhole, Mail, NotebookPen, Search, ShieldCheck, Sparkles, Truck, Users } from 'lucide-react';

type Status = Record<'ai' | 'maintenance' | 'email', string>;
type Row = { name: string; detail: string; href: string; icon: typeof Mail; status?: keyof Status; keywords?: string };

const sections: { title: string; rows: Row[] }[] = [
  { title: 'People & sign-in', rows: [
    { name: 'Add or remove staff', detail: 'Invite someone, change access or plan cover', href: '/admin/team?tab=people', icon: Users },
    { name: 'My sign-in and recovery', detail: 'Password, two-step verification and recovery codes', href: '/security?return_to=%2Fadmin%2Fteam', icon: LockKeyhole, keywords: "security MFA 2FA authentication" },
    { name: 'My automatic logout', detail: 'Choose how long you can be away', href: '/admin/runtime-controls#logout', icon: CalendarClock },
  ] },
  { title: 'Shop settings', rows: [
    { name: 'Selling fees & payments', detail: 'Seller fees, payment day and waiting time', href: '/admin/business-settings', icon: Coins, keywords: 'commission business settings' },
    { name: 'Edit forms', detail: 'Preview and change questions', href: '/admin/forms', icon: NotebookPen },
    { name: 'AI listing help', detail: 'Optional writing help and daily limits for sellers', href: '/admin/business-settings?setting=seller_listing_ai_enabled', icon: Sparkles, keywords: 'seller product budget' },
    { name: 'AI replies in Help', detail: 'Regular Help stays available', href: '/admin/business-settings?setting=support_ai_replies_enabled', icon: Sparkles, status: 'ai' },
    { name: 'Delivery charges', detail: 'How much customers pay for delivery', href: '/admin/delivery-rates', icon: Truck },
  ] },
  { title: 'Website management', rows: [
    { name: 'Pause the shop', detail: 'Schedule time for an upgrade', href: '/admin/runtime-controls', icon: CalendarClock, status: 'maintenance', keywords: 'maintenance' },
    { name: 'Email delivery', detail: 'Waiting, sent and failed messages', href: '/admin/business-emails', icon: Mail, status: 'email' },
    { name: 'Website checks & backups', detail: 'Check for problems or download a backup', href: '/admin/system-health', icon: ShieldCheck },
  ] },
  { title: 'Rules & other features', rows: [
    { name: 'Staff rules & procedures', detail: 'Read current instructions or prepare a new version', href: '/admin/legal-policies', icon: BookOpen },
    { name: 'Features currently off', detail: 'See what is switched off and why', href: '/admin/not-in-use', icon: Archive },
  ] },
];

export function SettingsFinder({ access, status }: {
  access: readonly string[];
  status: Status;
}) {
  const [search, setSearch] = useState('');
  const terms = search.trim().toLowerCase().split(/\s+/);
  const visible = sections.map(section => ({
    title: section.title,
    rows: section.rows.filter(row => access.includes(row.href.split(/[?#]/)[0]) &&
      terms.every(word => [section.title, row.name, row.detail, row.keywords].join(' ').toLowerCase().includes(word))),
  })).filter(group => group.rows.length);

  return <div className="min-w-0 space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <AdminPageTitle><h1 className="section-title">Settings and staff access</h1></AdminPageTitle>
      <label className="relative w-full sm:max-w-72">
        <Search className="absolute top-3.5 left-3 size-4 text-muted-foreground" aria-hidden />
        <input type="search" placeholder="Find a setting" aria-label="Search settings" value={search}
          onChange={event => setSearch(event.target.value)} className="min-h-11 w-full rounded-lg border bg-card pr-3 pl-10" />
      </label>
    </div>
    {visible.length ? <div className="grid items-start gap-5 xl:grid-cols-2">
      {visible.map(group => <section key={group.title} className="min-w-0 rounded-2xl border bg-card">
        <h2 className="border-b px-5 py-4 font-heading text-[23px]">{group.title}</h2>
        <ul className="divide-y">
          {group.rows.map(row => <li key={row.href}>
            <Link href={row.href} prefetch={false} className="flex min-h-16 flex-wrap items-center gap-3 px-4 py-3 hover:bg-muted/40 sm:px-5">
              <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-[#eaf0f9] text-[#324d78]"><row.icon aria-hidden className="size-5" /></span>
              <span className="min-w-0 flex-[1_1_9rem]"><strong className="block">{row.name}</strong>
                <span className="mt-0.5 block text-sm text-muted-foreground">{row.detail}</span></span>
              {row.status && <span className="rounded-full min-w-0 bg-muted px-3 py-1 text-xs font-semibold">{status[row.status]}</span>}
              <ChevronRight aria-hidden className="size-4 text-muted-foreground" />
            </Link>
          </li>)}
        </ul>
      </section>)}
    </div> : <output className="block rounded-2xl border bg-card p-5">No settings match. Try forms, email or fees.</output>}
  </div>;
}
