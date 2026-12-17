import { readBoundedForm } from '@/lib/http/bounded-body';
import { env } from 'cloudflare:workers';
import { clearGoogleLink, confirmGoogleLink, linkPage, readGoogleLink } from '@/lib/auth/google-link';
import { googleConfiguration } from '@/lib/auth/google-oauth';
import { requireDatabase } from '@/lib/db/d1';
import type { SecurityPolicyBindings } from '@/lib/security/runtime-policy';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const bindings = env as unknown as SecurityPolicyBindings & {
    GOOGLE_CLIENT_ID?: string; GOOGLE_CLIENT_SECRET?: string; DB?: D1Database;
  };
  const config = googleConfiguration(bindings);
  const noStore = { 'Cache-Control': 'no-store' };
  if (!config || request.headers.get('origin') !== config.appOrigin ||
    !request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')) {
    return new Response('Please start again.', { status: 403, headers: noStore });
  }
  const pending = readGoogleLink(request.headers, config);
  const redirect = (destination: string) => new Response(null, { status: 303, headers: {
    ...noStore, Location: destination, 'Set-Cookie': clearGoogleLink,
  } });
  if (!pending) return redirect(linkPage);
  const data = await readBoundedForm(request, 256).catch(() => null);
  if (!data) return new Response('Please start again.', { status: 400, headers: noStore });
  if (data.get('confirmation') !== pending.confirmation)
    return new Response('Please start again.', { status: 403, headers: noStore });
  if (data.get('choice') === 'skip') return redirect(pending.returnTo);
  try {
    if (data.get('choice') === 'link' &&
      await confirmGoogleLink(requireDatabase(bindings), request.headers, bindings, pending)) {
      return redirect(pending.returnTo);
    }
  } catch {
    // A changed account, a duplicate Google ID or a missing security check must fail closed.
  }
  return redirect(linkPage + '?failed=1');
}
