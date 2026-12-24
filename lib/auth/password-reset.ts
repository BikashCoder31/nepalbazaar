import { randomUUID } from 'node:crypto';
import { checkEmailOtpChallenge, emailOtpTokenHash } from './email-otp';
import { PasswordResetStore } from './password-reset-store';
import { passwordRecord } from './hosted-session';

export const resetCookieName = 'hastabazaar_password_reset';
export function resetCookie(token: string, clear = false) {
  return `${resetCookieName}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${clear ? 0 : 600}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`;
}
export function readResetCookie(headers: Headers) {
  return (
    (headers.get('cookie') ?? '')
      .split(';')
      .map((v) => v.trim())
      .find((v) => v.startsWith(resetCookieName + '='))
      ?.slice(resetCookieName.length + 1) ?? ''
  );
}

export async function resetPassword(
  db: D1Database,
  token: string,
  code: string,
  password: string,
  now = Date.now(),
  linkedAnswer?: (userId: string) => D1PreparedStatement,
  versionGuard?: D1PreparedStatement,
): Promise<boolean> {
  if (
    password.length < 10 ||
    password.length > 256 ||
    !/^[A-Za-z0-9_-]{43}$/.test(token)
  )
    return false;
  const store = new PasswordResetStore(db);
  const record = await store.findChallenge(emailOtpTokenHash(token));
  if (!record) return false;
  const status = checkEmailOtpChallenge(record, token, code, now);
  if (status !== 'valid') {
    if (status === 'invalid') await store.recordFailedAttempt(record.tokenHash);
    return false;
  }
  const passwordData = await passwordRecord(password);
  const completion = randomUUID();
  // The claim and every credential/session change commit together. A replay or
  // racing request cannot act using another request's completion marker.
  const owner =
    'SELECT user_id FROM password_reset_challenges WHERE token_hash=? AND completion_id=?';
  const statements = [
    // Contact proof mutations acquire this same account lock before checking
    // their originating session. Serialize reset and contact claims together.
    db.prepare('UPDATE users SET updated_at=updated_at WHERE id=?').bind(record.userId),
    db
      .prepare(`UPDATE password_reset_challenges SET consumed_at=?, completion_id=?
      WHERE token_hash=? AND code_hash=? AND consumed_at IS NULL AND expires_at>? AND attempts<5
      AND EXISTS (SELECT 1 FROM users WHERE users.id=password_reset_challenges.user_id AND users.status='active')`)
      .bind(now, completion, record.tokenHash, record.codeHash, now),
    db
      .prepare(`INSERT OR IGNORE INTO user_credentials(user_id,password_hash,password_salt,password_version,created_at,updated_at)
      SELECT user_id,?,?,1,?,? FROM password_reset_challenges WHERE token_hash=? AND completion_id=?`)
      .bind(
        passwordData.hash,
        passwordData.salt,
        now,
        now,
        record.tokenHash,
        completion,
      ),
    db
      .prepare(
        `UPDATE user_credentials SET password_hash=?,password_salt=?,password_version=password_version+1,updated_at=? WHERE user_id IN (${owner})`,
      )
      .bind(
        passwordData.hash,
        passwordData.salt,
        now,
        record.tokenHash,
        completion,
      ),
    db.prepare(`INSERT OR IGNORE INTO account_email_verifications(user_id,email,verified_at)
      SELECT u.id,lower(u.email),? FROM users u WHERE u.id IN (${owner})`).bind(now,record.tokenHash,completion),
    db
      .prepare(`DELETE FROM user_sessions WHERE user_id IN (${owner})`)
      .bind(record.tokenHash, completion),
    db
      .prepare(`DELETE FROM email_login_challenges WHERE user_id IN (${owner})`)
      .bind(record.tokenHash, completion),
    db.prepare(`DELETE FROM local_contact_captures WHERE user_id IN (${owner})`)
      .bind(record.tokenHash, completion),
    db.prepare(`DELETE FROM account_contact_challenges WHERE user_id IN (${owner})`)
      .bind(record.tokenHash, completion),
    db
      .prepare(`UPDATE password_reset_challenges SET consumed_at=? WHERE user_id=? AND consumed_at IS NULL
      AND EXISTS (SELECT 1 FROM user_credentials WHERE user_id=? AND password_hash=?)`)
      .bind(now, record.userId, record.userId, passwordData.hash),
  ];
  if (linkedAnswer) {
    // The challenge claim carries a random completion marker. This guard
    // aborts the batch if another request consumed it before this one.
    statements.push(db.prepare(`SELECT CASE WHEN EXISTS(
      SELECT 1 FROM password_reset_challenges WHERE token_hash=? AND completion_id=?
    ) THEN 1 ELSE json_extract('invalid', '$') END`).bind(record.tokenHash, completion));
    statements.push(linkedAnswer(record.userId));
  }
  if (versionGuard) statements.unshift(versionGuard);
  const results = await db.batch(statements);
  return Number(results[versionGuard ? 2 : 1].meta.changes ?? 0) === 1;
}

// A first mailbox claim ended the untrusted sessions and removed the old
// password. The new mailbox session can set a password once, for ten minutes.
// Never overwrite an existing credential, including one restored concurrently.
export async function setClaimedPassword(
  db: D1Database, sessionHash: string | null, userId: string, password: string, now: number,
  linkedAnswer: D1PreparedStatement, versionGuard: D1PreparedStatement,
) {
  if (!sessionHash || password.length < 10 || password.length > 256) return false;
  const eligible = `EXISTS(SELECT 1 FROM user_sessions s JOIN users u ON u.id=s.user_id
    JOIN account_email_verifications v ON v.user_id=u.id AND v.email=lower(u.email)
    WHERE s.user_id=? AND s.token_hash=? AND u.status='active' AND s.expires_at>?
      AND s.created_at>? AND s.created_at<=? AND v.verified_at=s.created_at
      AND NOT EXISTS(SELECT 1 FROM user_credentials c WHERE c.user_id=u.id)
      AND NOT EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.role IN ('admin','super_admin')))`;
  const params = [userId, sessionHash, now, now - 600000, now];
  if (!await db.prepare('SELECT 1 WHERE ' + eligible).bind(...params).first()) return false;
  const record = await passwordRecord(password);
  await db.batch([
    versionGuard,
    db.prepare('UPDATE users SET updated_at=updated_at WHERE id=?').bind(userId),
    db.prepare(`SELECT CASE WHEN ${eligible} THEN 1 ELSE json_extract('invalid','$') END`).bind(...params),
    db.prepare(`INSERT INTO user_credentials(user_id,password_hash,password_salt,password_version,created_at,updated_at)
      VALUES (?,?,?,1,?,?)`).bind(userId,record.hash,record.salt,now,now),
    db.prepare('DELETE FROM user_sessions WHERE user_id=?').bind(userId),
    db.prepare('DELETE FROM email_login_challenges WHERE user_id=?').bind(userId),
    db.prepare('DELETE FROM local_contact_captures WHERE user_id=?').bind(userId),
    db.prepare('DELETE FROM account_contact_challenges WHERE user_id=?').bind(userId),
    db.prepare('UPDATE password_reset_challenges SET consumed_at=? WHERE user_id=? AND consumed_at IS NULL').bind(now,userId),
    linkedAnswer,
  ]);
  return true;
}
