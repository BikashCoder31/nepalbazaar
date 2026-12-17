import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { GoogleConfiguration } from './google-oauth';
import { safeSignInReturnPath } from './sign-in-destination';
import { getHostedIdentity, hostedSessionHash, readHostedSession } from './hosted-session';
import { readSecurityInitialization, type SecurityPolicyBindings } from '../security/runtime-policy';

export const linkPage = '/auth/link-google';
const cookie = '__Host-hastabazaar_google_link';
const lifetime = 600;
const attributes = 'Path=/; HttpOnly; Secure; SameSite=Lax';
export const clearGoogleLink = `${cookie}=; ${attributes}; Max-Age=0`;

export type GoogleAccount = {
  id: string;
  subject: string | null;
  email: string;
  status: string;
};

// Never reassign an existing external identity, even if its email matches.
export function canLink(account: GoogleAccount) {
  return account.status === 'active' && (account.subject === null ||
    account.subject === 'password:' + account.id || account.subject === 'local:' + account.id);
}

type Pending = {
  id: string;
  email: string;
  subject: string;
  returnTo: string;
  issued: number;
  confirmation: string;
};

function signature(config: GoogleConfiguration, body: string) {
  return createHmac('sha256', config.clientSecret)
    .update(JSON.stringify(['google-link-v1', config.clientId, config.appOrigin, body]))
    .digest('base64url');
}

// This short-lived proof of a Google login cannot create a shop session.
// Only the server can issue it. Keep it out of URLs and the browser history.
export function googleLinkCookie(config: GoogleConfiguration, account: GoogleAccount,
  subject: string, destination: string, now = Date.now()) {
  if (!canLink(account)) throw new Error('This account already has a sign-in provider.');
  const pending: Pending = {
    id: account.id, email: account.email.toLowerCase(), subject,
    returnTo: safeSignInReturnPath(destination), issued: now,
    confirmation: Buffer.from(randomBytes(24)).toString('base64url'),
  };
  const body = Buffer.from(JSON.stringify(pending)).toString('base64url');
  if (body.length > 3500) throw new Error('The sign-in request is too long.');
  return `${cookie}=${body}.${signature(config, body)}; ${attributes}; Max-Age=${lifetime}`;
}

export function readGoogleLink(headers: Pick<Headers, 'get'>, config: GoogleConfiguration, now = Date.now()) {
  const value = headers.get('cookie')?.split(';').map(item => item.trim())
    .find(item => item.startsWith(cookie + '='))?.slice(cookie.length + 1);
  if (!value || !/^[\w-]{1,3500}\.[\w-]{43}$/.test(value)) return null;
  const [body, mac] = value.split('.');
  if (!timingSafeEqual(Buffer.from(mac), Buffer.from(signature(config, body)))) return null;
  const pending = JSON.parse(Buffer.from(body, 'base64url').toString()) as Pending;
  return pending.issued <= now && now - pending.issued < lifetime * 1000 ? pending : null;
}

export async function confirmGoogleLink(db: D1Database, headers: Headers, bindings: SecurityPolicyBindings,
  pending: Pending, now = Date.now()) {
  const session = await readHostedSession(db, headers, now);
  if (!session || session.createdAt < pending.issued || session.accountId !== pending.id ||
    session.email.toLowerCase() !== pending.email || !session.mailboxVerified ||
    !canLink({ id: session.accountId, email: session.email, subject: session.userId, status: 'active' })) return false;

  // Existing seller/staff second-factor and lock checks apply before linking.
  const initialized = await readSecurityInitialization(bindings);
  if (session.isStaff && !initialized) return false;
  const identity = await getHostedIdentity(db, headers, now, {
    readOnly: true, activity: false, securityKey: bindings.HASTABAZAAR_SECURITY_KEY,
    initialized,
  });
  if (!identity || identity.userId !== session.userId) return false;

  // Keep the account ID, password, permissions, verification and history.
  // The unique provider key and compare-and-set prevent concurrent relinking.
  const result = await db.prepare(`UPDATE users SET auth_subject=?, updated_at=?
    WHERE id=? AND status='active' AND HEX(auth_subject)=HEX(?) AND HEX(lower(email))=HEX(?)
    AND EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=users.id AND r.role IN ('admin','super_admin'))=?
    AND EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=users.id AND r.role='seller')=?
    AND EXISTS(SELECT 1 FROM user_sessions s WHERE s.token_hash=? AND s.user_id=users.id
      AND s.created_at>=? AND s.expires_at>?)
    AND EXISTS(SELECT 1 FROM account_email_verifications v WHERE v.user_id=users.id AND v.email=lower(users.email))`)
    .bind(pending.subject, now, pending.id, session.userId, pending.email,
      Number(session.isStaff), Number(session.isSeller), hostedSessionHash(headers),
      pending.issued, now).run();
  return Number(result.meta.changes) === 1;
}
