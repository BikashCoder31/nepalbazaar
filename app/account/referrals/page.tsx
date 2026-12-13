import Link from 'next/link';
import {formatPaisaExact as money} from '@/lib/marketplace/money-display';
import { env } from 'cloudflare:workers';
import { Gift } from 'lucide-react';
import { requireCustomerPage } from '@/lib/auth/customer';
import { requireDatabase } from '@/lib/db/d1';
import { getWallet } from '@/lib/db/repositories/wallet';
import { CustomerWallet, accountSurface } from '@/components/account/account-sections';
import { ReferralShare } from '@/components/account/referral-share';
import { referralInvitationLink } from '@/lib/referrals/invitation-link';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Refer & earn' };
const date = (value: number) =>
  new Intl.DateTimeFormat('en-NP', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Kathmandu',
  }).format(value) + ' Nepal time';

export default async function ReferralsPage() {
  const customer = await requireCustomerPage('/account/referrals');
  const wallet = await getWallet(
    requireDatabase(env as unknown as { DB?: D1Database }),
    customer.userId,
  );
  const campaign = wallet.campaign;
  const pending = wallet.referrals
    .filter((r) => r.status === 'pending' || r.status === 'on_hold')
    .reduce((sum, r) => sum + r.rewardPaisa, 0);
  return (
    <CustomerWallet active="referrals">
      <section className={accountSurface + ' p-6 sm:p-8'}>
        <Gift className="size-7 text-[#A8232E]" aria-hidden="true" />
        <h2 className="mt-3 font-heading text-3xl">Refer a friend</h2>
        {campaign.enabled ? <>
          <p className="mt-3 text-xl">
            Give {money(campaign.friendDiscountPaisa)}. Earn{' '}
            {money(campaign.rewardPaisa)}.
          </p>
          <p className="mt-3 max-w-2xl leading-7 text-muted-foreground">
            Your friend gets a discount on their first qualifying order of{' '}
            {money(campaign.minimumSubtotalPaisa)} or more in products. You earn
            shopping credit once we confirm delivery and payment and the{' '}
            {campaign.returnWindowDays}-day wait is over.
          </p>
        </> : <p className="mt-3">New invitations are paused. You can still check earlier rewards below.</p>}
      </section>
      <section className="rounded-3xl border bg-card p-6 sm:p-8">
        <h2 className="font-heading text-2xl">{campaign.enabled ? 'Invite your friends' : 'Earlier invitations'}</h2>
        {campaign.enabled ? (
          <>
            <p className="mt-3 leading-7 text-muted-foreground">
              Share your link or code. Your friend signs in, adds their first
              order and checks the referral code at checkout.
            </p>
            <ReferralShare
              code={wallet.referralCode}
              invitationLink={referralInvitationLink(
                wallet.referralCode,
                (env as unknown as { APP_ORIGIN?: string }).APP_ORIGIN,
              )}
            />
          </>
        ) : (
          <output className="block mt-4 leading-7">
            You can still spend the credit you earned. Earlier orders keep the
            reward and waiting period that applied when they were placed.
          </output>
        )}
        {campaign.enabled ? <ol className="mt-6 list-decimal space-y-3 pl-5 text-sm leading-6 text-muted-foreground">
          <li>Share your personal invitation with a friend who wants it.</li>
          <li>
            Your friend uses your code on their first qualifying signed-in
            order. Delivery charges do not count toward the minimum.
          </li>
          <li>
            The wait starts at delivery. We also need to confirm the payment,
            including any cash collected by the courier. A return or complaint can
            delay a reward. Cancelled or refunded orders do not qualify.
          </li>
          <li>
            Open this page, your wallet or checkout to collect your reward.
            Use your credit for products. Pay for delivery separately.
          </li>
        </ol> : null}
        <p className="mt-5 text-sm leading-6 text-muted-foreground">
          One offer per customer and phone number. No self-referrals or
          duplicate accounts. Rewards cannot be withdrawn or transferred.
          Existing referral amounts shown below are the amounts saved when those
          orders were placed.
        </p>
        <div className="mt-4 flex flex-wrap gap-5">
          <Link
            href="/referral-terms"
            className="inline-flex min-h-11 items-center font-semibold text-primary underline"
          >
            Full referral terms
          </Link>
          <Link
            href="/account/wallet"
            className="inline-flex min-h-11 items-center font-semibold text-primary underline"
          >
            View my wallet →
          </Link>
        </div>
      </section>
      <section className="rounded-3xl border bg-card p-6">
        <h2 className="font-heading text-2xl">Referral progress</h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          {money(pending)} pending or on hold among your latest 100 referrals.
          Friends’ personal and order details stay private.
        </p>
        {wallet.referrals.length ? (
          <ul className="mt-4 divide-y">
            {wallet.referrals.map((r) => (
              <li
                key={r.id}
                className="flex flex-wrap justify-between gap-2 py-4 text-sm"
              >
                <span>
                  Invitation order · {date(r.createdAt)}
                  <span className="block text-muted-foreground">
                    {r.waitUntil != null ? `Check again after ${date(r.waitUntil)}.` : r.message}
                  </span>
                </span>
                <span className="font-semibold">
                  {money(r.rewardPaisa)} · {r.status.replaceAll('_', ' ')}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-5 leading-7 text-muted-foreground">
            No referral orders yet. You’ll see progress here when a friend places a qualifying order.
          </p>
        )}
      </section>
    </CustomerWallet>
  );
}
