import Link from 'next/link';
import { Store, Wallet } from 'lucide-react';
import type { SellerReadiness } from '@/lib/sellers/readiness';

const checks = [
  { field: 'newOrders', label: 'Taking orders', Icon: Store, good: 'Allowed', blocked: 'On hold' },
  { field: 'payouts', label: 'Receiving payments', Icon: Wallet, good: 'Ready for review', blocked: 'Unavailable' },
] as const;

export function ShopStatus({ readiness, href }: { readiness: SellerReadiness | null; href: string }) {
  return (
    <section aria-label="Shop status" className="rounded-2xl border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
        <h2 className="font-heading text-xl">Shop status</h2>
        <Link href={href} className="section-link inline-flex min-h-11 items-center">See all checks →</Link>
      </div>
      {readiness ? checks.map(({ field, label, Icon, good, blocked }) => {
        const issue = readiness.blockers.find(blocker => blocker.capability === field);
        const allowed = readiness[field];
        return (
          <div key={field} className="flex flex-wrap items-center gap-3 border-t px-5 py-4">
            <span className="grid size-11 place-items-center rounded-xl bg-[#eaf0f9] text-[#324d78]">
              <Icon aria-hidden size={21} />
            </span>
            <div className="min-w-0 flex-1 basis-40">
              <h3 className="font-semibold">{label}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{issue?.reason ?? (!allowed
                ? 'See all checks to find out what this shop still needs.'
                : field === 'newOrders'
                ? 'Customers can order available products.'
                : 'Check the amount and bank details before approving a payment.')}</p>
            </div>
            <span className={'rounded-full px-3 py-1 text-sm font-semibold ' + (allowed
              ? 'bg-[#e3f2e9] text-[#176046]' : 'bg-[#fcf0d2] text-[#8a5111]')}>
              {allowed ? good : blocked}
            </span>
          </div>
        );
      }) : <output className="block border-t px-5 py-4">Shop checks couldn’t load. Refresh to try again.</output>}
    </section>
  );
}
