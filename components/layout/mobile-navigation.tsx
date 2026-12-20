'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, Menu, Store } from 'lucide-react';

import { BrandWordmark } from '@/components/layout/brand-wordmark';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import {
  customerNavigation,
  storefrontNavigation,
} from '@/lib/catalog/storefront-navigation';
import type { SellerWorkspaceLink } from '@/lib/sellers/workspace-link';

export function MobileNavigation({ sellerLink }: { sellerLink?: SellerWorkspaceLink | null } = {}) {
  const [open, setOpen] = useState(false);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        id="mobile-navigation-trigger"
        className="header-action lg:hidden"
        aria-label="Open navigation menu"
      >
        <Menu className="size-5" />
      </SheetTrigger>
      <SheetContent
        side="left"
        className="w-[min(24rem,calc(100%-1.5rem))]! overflow-y-auto overscroll-contain pb-6 [&_[data-slot=sheet-close]]:size-11"
      >
        <SheetHeader className="border-b px-6 py-7">
          <SheetTitle>
            <BrandWordmark className="text-3xl" />
          </SheetTitle>
          <SheetDescription className="mt-2">
            Find a little something with heart.
          </SheetDescription>
        </SheetHeader>
        <div className="px-5">
          {sellerLink && (
            <Link href={sellerLink.href} prefetch={false} onClick={() => setOpen(false)}
              className="mb-3 flex min-h-11 items-center gap-2 rounded-xl bg-[#14213D] px-3 py-2 font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#14213D]">
              <Store className="size-5 shrink-0" aria-hidden="true" />
              {sellerLink.label}
              <ArrowUpRight className="ml-auto size-4 shrink-0" aria-hidden="true" />
            </Link>
          )}
          <nav aria-label="Mobile shopping navigation" className="space-y-1">
            {[{ label: 'Home', href: '/' }, ...storefrontNavigation].map(
              (item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setOpen(false)}
                  className="flex min-h-11 items-center justify-between rounded-xl px-3 py-3 text-base font-semibold hover:bg-secondary"
                >
                  {item.label}
                  <ArrowUpRight className="size-4 text-muted-foreground" />
                </Link>
              ),
            )}
          </nav>
          <h2 className="mt-6 border-t px-3 pt-6 text-sm font-bold uppercase tracking-widest text-primary">
            Your account
          </h2>
          <nav
            aria-label="Mobile customer navigation"
            className="mt-3 space-y-1"
          >
            {customerNavigation.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setOpen(false)}
                className="block min-h-11 rounded-xl px-3 py-3 text-base hover:bg-secondary"
              >
                {item.label}
              </Link>
            ))}
          </nav>
          {!sellerLink && <div className="mt-6 rounded-2xl bg-secondary p-4">
            <p className="flex items-center gap-2 font-semibold">
              <Store className="size-5 text-primary" />
              For our makers
            </p>
            <Link
              href="/sell"
              onClick={() => setOpen(false)}
              className="mt-3 flex min-h-11 items-center rounded-md py-2 text-sm font-semibold text-primary"
            >
              Become a seller →
            </Link>
          </div>}
        </div>
      </SheetContent>
    </Sheet>
  );
}
