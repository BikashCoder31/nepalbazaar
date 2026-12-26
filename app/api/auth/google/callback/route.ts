import { accountCreated } from '@/lib/auth/account-history';
import { env } from 'cloudflare:workers';
import { securitySignInDestination } from '@/lib/auth/sign-in-destination';

import {
  clearGoogleFlowCookie,
  finishGoogleFlow,
  googleConfiguration,
  readGoogleFlow,
} from '@/lib/auth/google-oauth';
import {
  createHostedSessionForUser,
  hostedSessionCookie,
} from '@/lib/auth/hosted-session';
import { canLink, clearGoogleLink, googleLinkCookie, linkPage, type GoogleAccount } from '@/lib/auth/google-link';
import { requireDatabase } from '@/lib/db/d1';

export const dynamic = 'force-dynamic';

function failed(request: Request, reason: string): Response {
  const location = new URL('/login', request.url);
  location.searchParams.set('error', reason);
  const headers = new Headers({
    Location: location.pathname + location.search,
    'Cache-Control': 'no-store',
  });
  headers.append('Set-Cookie', clearGoogleFlowCookie());
  return new Response(null, { status: 303, headers });
}

export async function GET(request: Request): Promise<Response> {
  const configuration = googleConfiguration(
    env as unknown as {
      APP_ORIGIN?: string;
      GOOGLE_CLIENT_ID?: string;
      GOOGLE_CLIENT_SECRET?: string;
    },
  );
  const requestUrl = new URL(request.url);
  const flow = readGoogleFlow(request);
  const code = requestUrl.searchParams.get('code');
  const state = requestUrl.searchParams.get('state');
  if (
    !configuration ||
    !flow ||
    !code ||
    !state ||
    state !== flow.state ||
    requestUrl.searchParams.has('error')
  ) {
    return failed(request, 'google');
  }

  try {
    const identity = await finishGoogleFlow({ configuration, code, flow });
    const database = requireDatabase(env as unknown as { DB?: D1Database });
    const subject = 'google:' + identity.subject;
    // One Google account and one mailbox must never resolve to different owners.
    const matches = await database.prepare(
      'SELECT id, auth_subject AS subject, email, status FROM users WHERE auth_subject=? OR lower(email)=? LIMIT 2',
    ).bind(subject, identity.email).all<GoogleAccount>();
    const existing = matches.results[0];
    if (matches.results.length > 1 || (existing &&
      (existing.status !== 'active' || existing.email.toLowerCase() !== identity.email))) {
      return failed(request, 'google');
    }
    if (existing && existing.subject !== subject) {
      if (!canLink(existing)) return failed(request, 'google');
      const location = new URL('/login', request.url);
      location.searchParams.set('return_to', linkPage);
      location.searchParams.set('reauth', '1');
      return new Response(null, { status: 303, headers: [
        ['Location', location.pathname + location.search],
        ['Cache-Control', 'no-store'],
        ['Set-Cookie', clearGoogleFlowCookie()],
        ['Set-Cookie', googleLinkCookie(configuration, existing, subject, flow.returnTo)],
      ] });
    }
    let userId = existing?.id;
    if (!userId) {
      userId = crypto.randomUUID();
      const now = Date.now();
      await database.batch([
        database
          .prepare(
            `INSERT INTO users (id, auth_subject, email, phone, display_name, locale, status, created_at, updated_at)
             VALUES (?, ?, ?, NULL, ?, 'en-NP', 'active', ?, ?)`,
          )
          .bind(
            userId,
            subject,
            identity.email,
            identity.displayName,
            now,
            now,
          ),
        accountCreated(database,userId,now),
        database
          .prepare(
            "INSERT INTO user_roles (user_id, role, assigned_by, assigned_at) VALUES (?, 'customer', NULL, ?)",
          )
          .bind(userId, now),
      ]);
    }
    let choosePassword = false;
    const session = await createHostedSessionForUser(
      database,
      userId,
      Date.now(),
      { mailbox: true, onPasswordRemoved: () => { choosePassword = true; } },
      undefined,
      undefined,
      database.prepare(`SELECT CASE WHEN EXISTS(
        SELECT 1 FROM users WHERE id=? AND status='active' AND HEX(auth_subject)=HEX(?)
          AND HEX(lower(email))=HEX(?)
      ) THEN 1 ELSE json_extract('invalid', '$') END`).bind(userId, subject, identity.email),
    );
    const headers = new Headers({
      Location: await securitySignInDestination(
        database,
        userId,
        choosePassword ? '/choose-password?return_to=' + encodeURIComponent(flow.returnTo) : flow.returnTo,
      ),
      'Cache-Control': 'no-store',
    });
    headers.append('Set-Cookie', hostedSessionCookie(session));
    headers.append('Set-Cookie', clearGoogleLink);
    headers.append('Set-Cookie', clearGoogleFlowCookie());
    return new Response(null, { status: 303, headers });
  } catch {
    return failed(request, 'google');
  }
}
