import Image from 'next/image';
import Link from 'next/link';
import { Store } from 'lucide-react';

import { getAuthenticatedUser, signInPath, signOutPath } from '@/app/auth';
import { BrandWordmark } from '@/components/layout/brand-wordmark';
import { mediaObjectClass, mediaSizes } from '@/lib/media/responsive-media';

export const dynamic = 'force-dynamic';

export default async function SellerAccessDeniedPage() {
  const user = await getAuthenticatedUser();
  return (
    <main
      tabIndex={-1}
      id="main-content"
      className="flex min-h-screen items-center justify-center bg-muted/40 px-5 py-12"
    >
      <div className="w-full max-w-lg rounded-2xl bg-background p-7 text-center shadow-xl ring-1 ring-foreground/10 sm:p-10">
        <Link href="/" className="inline-flex items-center gap-3">
          <Image
            src="/brand/hastabazaar-mark-96.png"
            alt=""
            width={48}
            height={48}
            priority
            data-media-mode="contain"
            sizes={mediaSizes.brandMark}
            className={mediaObjectClass('contain', 'size-12')}
          />
          <BrandWordmark className="text-2xl" />
        </Link>
        <Store className="mx-auto mt-8 size-12 text-primary" />
        <h1 className="mt-4 font-heading text-3xl tracking-tight">
          Approved seller access required
        </h1>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">
          {user
            ? `${user.email} is signed in, but it is not linked to an approved Hastabazaar seller.`
            : 'Sign in with the same email used on your approved seller application.'}
        </p>
        {user ? <p className="mt-3 text-sm leading-6 text-muted-foreground">
          If you have submitted an application with this account, you can update it and prepare private product drafts while awaiting approval. If you have not applied, start registration below.
        </p> : null}
        <div className="mt-7 flex flex-wrap justify-center gap-3">
          {user ? <Link href="/sell/application" className="inline-flex min-h-11 items-center rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">
            View application and product drafts
          </Link> : null}
          {user ? (
            <form data-form-id="identity.logout" method="POST" action={signOutPath('/seller-access-denied')} target="_top">
            <button
              type="submit"
              className="inline-flex min-h-11 items-center rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
            >
              Use another account
            </button>
            </form>
          ) : (
            <a
              href={signInPath('/seller')}
              target="_top"
              className="inline-flex min-h-11 items-center rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
            >
              Sign in
            </a>
          )}
          <Link
            href="/sell"
            className="inline-flex min-h-11 items-center rounded-lg border px-4 py-2 text-sm font-semibold hover:bg-muted"
          >
            Apply to sell
          </Link>
        </div>
      </div>
    </main>
  );
}

export const metadata = { title: 'Seller access denied' };
