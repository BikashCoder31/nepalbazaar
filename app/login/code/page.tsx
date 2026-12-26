import { AuthPanels, authSubmit, authField } from '@/components/account/customer-auth-panels';
import { FormGuide } from '@/components/forms/form-guide';
import { ConfiguredFields } from '@/components/forms/configured-fields';
import { env } from 'cloudflare:workers';
import { requireDatabase } from '@/lib/db/d1';
import { resolvePublishedForm } from '@/lib/forms/runtime';
import { safeSignInReturnPath } from '@/lib/auth/sign-in-destination';
import { readEmailCodeAddress } from '@/lib/auth/email-otp';
import { headers } from 'next/headers';
import { RequestCodeButton } from '@/components/auth/request-code-button';
import { redirect } from 'next/navigation';

import { getAuthenticatedUser } from '@/app/auth';

const errors: Record<string, string> = {
  invalid: 'That code didn’t work. Try the latest code or request another one below.',
  rate: 'Too many tries. Wait 10 minutes, then request a new code.',
  missing: 'Check your email address below and try again.',
  email_code_unavailable: 'We can’t email a code right now. Please try again later.',
  check_request: 'We couldn’t take that request. Check the details below and try again.',
  duplicate: 'You already asked for a new code. Check your inbox for the latest one.',
};

export default async function EmailCodePage({
  searchParams,
}: {
  searchParams: Promise<{ return_to?: string; error?: string; wait?: string; requested?: string }>;
}) {
  const identity = await getAuthenticatedUser();
  const query = await searchParams;
  const returnTo = safeSignInReturnPath(query.return_to ?? '/account');
  if (identity) redirect(returnTo);
  const db = requireDatabase(env as unknown as { DB?: D1Database });
  const [config, requestConfig, requestHeaders] = await Promise.all([
    resolvePublishedForm(db, 'identity.email-code-verify'),
    resolvePublishedForm(db, 'identity.email-code-request').catch(() => null),
    headers(),
  ]);
  const address = readEmailCodeAddress(requestHeaders);
  const wait = Number(query.wait);
  const minutes = Number.isInteger(wait) && wait >= 1 && wait <= 15 ? wait : 15;
  const requestError = query.error === 'request_rate'
    ? `Please wait ${minutes} ${minutes === 1 ? 'minute' : 'minutes'} before asking for another code. You can still try your latest code.`
    : query.error && Object.hasOwn(errors, query.error) ? errors[query.error] : null;
  const codeError = query.error === 'invalid' || query.error === 'rate';

  return (
    <AuthPanels page="login" returnTo={returnTo} challenge>
        <h1 className="font-heading text-4xl tracking-tight">Check your email</h1>
        {query.requested === '1' && !requestError ? <output className="mt-3 block rounded-xl bg-secondary p-3 text-sm">New code requested. Use only the latest email.</output> : null}
        <p className="mt-2 text-sm leading-6 text-muted-foreground">If you have an account, a six-digit code may arrive shortly. It works for 10 minutes. Check your spam folder too.</p>
        {codeError ? <p role="alert" className="mt-4 text-sm text-destructive">{requestError}</p> : null}
        <form data-form-id="identity.email-code-verify" action="/api/auth/email-code/verify" method="post" className="mt-6 space-y-4">
          <FormGuide formId="identity.email-code-verify" />
          <p className="text-xs text-muted-foreground">* Required field</p>
          <input type="hidden" name="return_to" value={returnTo} />
          <label className="block text-sm font-medium">Sign-in code <span aria-hidden="true">*</span><input required name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" minLength={6} maxLength={6} className={authField + " text-center font-mono text-2xl tracking-[0.35em]"} /></label>
          <input type="hidden" name="requestId" value={crypto.randomUUID()} />
          <ConfiguredFields config={config} baseKeys={['code', 'return_to', 'requestId', 'formVersion']} />
          <button type="submit" className={authSubmit}>Verify and sign in</button>
        </form>
        <section aria-labelledby="request-again" className="mt-6 border-t pt-5">
          <h2 id="request-again" className="font-semibold">Didn’t get a code?</h2>
          {requestConfig ? (
            <form data-form-id="identity.email-code-request" action="/api/auth/email-code/request?resend=1" method="post" className="mt-3 space-y-3">
              <input type="hidden" name="return_to" value={returnTo} />
              <input type="hidden" name="requestId" value={crypto.randomUUID()} />
              <label className="block text-sm font-medium">Email address *
                <input required type="email" name="email" defaultValue={address} autoComplete="email" maxLength={254} className={authField} />
              </label>
              <ConfiguredFields config={requestConfig} baseKeys={['email', 'return_to', 'requestId', 'formVersion']} />
              {requestError && !codeError ? <p role="alert" className="text-sm text-destructive">{requestError}</p> : null}
              <RequestCodeButton />
            </form>
          ) : <p className="mt-2 text-sm">You can still enter your code above. To request another, reload this page in a moment.</p>}
        </section>
    </AuthPanels>
  );
}

export const metadata = { title: 'Enter sign-in code' };
