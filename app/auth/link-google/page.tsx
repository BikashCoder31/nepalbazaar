import { env } from 'cloudflare:workers';
import { headers } from 'next/headers';
import Link from 'next/link';
import { requireAuthenticatedUser } from '@/app/auth';
import { googleConfiguration } from '@/lib/auth/google-oauth';
import { linkPage, readGoogleLink } from '@/lib/auth/google-link';
import { readHostedSession } from '@/lib/auth/hosted-session';
import { requireDatabase } from '@/lib/db/d1';

export const dynamic = 'force-dynamic';

export default async function LinkGooglePage() {
  const bindings = env as unknown as { APP_ORIGIN?: string; GOOGLE_CLIENT_ID?: string; GOOGLE_CLIENT_SECRET?: string; DB?: D1Database };
  const config = googleConfiguration(bindings);
  const requestHeaders = await headers();
  const pending = config && readGoogleLink(requestHeaders, config);
  const identity = await requireAuthenticatedUser(linkPage);
  const session = await readHostedSession(requireDatabase(bindings), requestHeaders);
  const matches = pending && session && session.accountId === pending.id &&
    identity.email.toLowerCase() === pending.email && session.createdAt >= pending.issued;

  return <main className="mx-auto my-10 w-full max-w-lg space-y-5 rounded-2xl border bg-white p-6">
    {matches && session.mailboxVerified ? <>
      <h1 className="font-heading text-3xl">Link your Google account?</h1>
      <p className="break-words">Next time, you can use Google to sign in to {identity.email}. Your orders and password stay the same.</p>
      <form data-form-id="system.google-link" method="post" action="/api/auth/google/link" className="grid gap-3">
        <input type="hidden" name="confirmation" value={pending.confirmation} />
        <button className="min-h-11 rounded-xl bg-primary px-4 py-3 font-semibold text-white" name="choice" value="link">Link Google and continue</button>
        <button className="min-h-11 rounded-xl border px-4 py-3 font-semibold" name="choice" value="skip">Continue without linking</button>
      </form>
    </> : <>
      <h1 className="font-heading text-3xl">Google wasn’t linked</h1>
      <p>{matches ? 'Confirm your email with a sign-in code first.' : 'The request ended or the accounts didn’t match.'} You can still use your usual sign-in method.</p>
      <Link className="inline-block min-h-11 font-semibold underline" href="/auth/continue">Continue to my account</Link>
    </>}
  </main>;
}

export const metadata = { title: 'Link Google account' };
