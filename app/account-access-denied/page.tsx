import Link from 'next/link';
import { signOutPath } from '@/app/auth';
import { getStaffUser } from '@/lib/auth/staff';

export const dynamic = 'force-dynamic';

export default async function AccountAccessDeniedPage() {
  const staff = await getStaffUser({ readOnly: true });
  return (
    <main tabIndex={-1} id="main-content" className="grid min-h-screen place-items-center bg-muted/20 p-6">
      <div className="w-full max-w-lg rounded-3xl border bg-card p-8 text-center">
        <h1 className="font-heading text-3xl sm:text-4xl">
          {staff ? 'You’re signed in as staff' : 'This page needs a shopping account'}
        </h1>
        <p className="mt-4 leading-7 text-muted-foreground">
          {staff
            ? 'You can open Admin with this account. To shop, sign in with a customer account.'
            : 'Use the same sign-in method you used when you created your shopping account. If you still can’t get in, contact Hastabazaar support.'}
        </p>
        {staff ? (
          <Link href="/admin" prefetch={false} className="mt-6 inline-flex min-h-11 items-center rounded-full bg-primary px-5 py-2.5 font-semibold text-primary-foreground">
            Open Admin
          </Link>
        ) : null}
        <form data-form-id="identity.logout" method="POST" action={signOutPath('/')} target="_top">
          <button type="submit" className={staff
            ? 'mt-3 min-h-11 px-4 font-semibold text-primary underline'
            : 'mt-6 min-h-11 rounded-full bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground'}>
            {staff ? 'Sign out to use another account' : 'Use another account'}
          </button>
        </form>
      </div>
    </main>
  );
}

export const metadata = { title: 'Account access denied' };
