import Link from 'next/link';
import { ArrowRight, Package, RotateCcw, Store, Truck, Wallet } from 'lucide-react';
import type { SellerCenterAccess } from '@/lib/db/repositories/seller-center-access';
import { SellerApplicationWorkspace } from './application-workspace';
import { SellerOnboardingChecklist } from './onboarding-checklist';
import { newSellerOnboardingChecklist } from '@/lib/sellers/onboarding-checklist';

const setupPages = {
  returns: {
    title: 'Returns',
    icon: RotateCcw,
    heading: 'How returns work',
    description: 'If a customer asks to return an item, you’ll see the reason here and when you need to reply.',
    hint: 'Your return address is where you receive items sent back to you. There’s nothing else to set up here.',
  },
  shipping: {
    title: 'Shipping',
    icon: Truck,
    heading: 'Before your first pickup',
    description: 'Your pickup address tells the courier where to collect parcels. You don’t need to book a pickup during registration.',
    hint: 'Once you have an order to send, you can request a pickup here and check the time after it’s confirmed.',
  },
  products: {
    title: 'Products',
    icon: Package,
    heading: 'Get ready to add your first product',
    description: 'Submit your application first. While we review it, you can save private product drafts here.',
    hint: 'Have a clear photo, your selling price and the number of items in stock ready.',
  },
  finance: {
    title: 'Earnings',
    icon: Wallet,
    heading: 'Getting paid for your sales',
    description: 'Once you start selling, you can see pending earnings, money available for payout and past payments here.',
    hint: 'Submit your application first. You can add your bank account later. We’ll need to verify it before your first payout.',
  },
  profile: {
    title: 'Shop profile',
    icon: Store,
    heading: 'Introduce your shop to buyers',
    description: 'After you submit your application, you can prepare your shop profile here and send it for review.',
    hint: 'Choose a shop photo and write a few lines about what you make.',
  },
} as const;

export function ApplicantSection({ viewer, section }: {
  viewer: SellerCenterAccess; section: 'home' | keyof typeof setupPages;
}) {
  if (viewer.sellerId && section !== 'returns' && section !== 'shipping') {
    return <SellerApplicationWorkspace embedded section={section} />;
  }
  if (section !== 'home') {
    const { title, icon: Icon, heading, description, hint } = setupPages[section];
    return <div className="min-w-0 space-y-5 text-[#14213D]">
      <h1 className="section-title">{title}</h1>
      <section className="flex flex-col gap-4 rounded-2xl border bg-card p-5 sm:flex-row sm:gap-5 sm:p-6" aria-labelledby="seller-setup-heading">
        <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-[#F3ECDF] text-[#74531E]">
          <Icon className="size-6" aria-hidden="true" />
        </span>
        <div className="min-w-0 max-w-2xl space-y-3">
          <h2 id="seller-setup-heading" className="font-heading text-2xl">{heading}</h2>
          <p className="leading-relaxed text-[#465573]">{description}</p>
          <p className="text-sm leading-relaxed text-[#465573]">{hint}</p>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-2">
            <Link href={viewer.sellerId ? '/seller' : '/sell/apply'} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[#14213D] px-4 py-2 text-sm font-semibold text-white hover:bg-[#263C61]">
              {viewer.sellerId ? 'Check shop progress' : 'Continue registration'} <ArrowRight className="size-4" aria-hidden="true" />
            </Link>
            <Link href="/seller/registration" className="section-link inline-flex min-h-11 items-center">View shop checklist</Link>
          </div>
        </div>
      </section>
    </div>;
  }
  return <div className="space-y-6">
    <section className="space-y-5 rounded-2xl border bg-card p-6">
      <p className="eyebrow">Seller Studio</p><h1 className="section-title">Start with what you know</h1>
      <p>Save your registration with the details you have. You can return to complete it and prepare private product drafts. Bank details can be added later.</p>
    </section>
    <SellerOnboardingChecklist model={newSellerOnboardingChecklist()} />
  </div>;
}
