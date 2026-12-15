import {
  buildEmailLoginCodeMessage,
  type EmailLoginEnvironment,
} from './login-code';
import { isLocalSimulation } from '../security/local-simulation';

export type LocalResetBindings = {
  HASTABAZAAR_RUNTIME_ENV?: string;
  APP_ORIGIN?: string;
  LOCAL_SEED_RESET_MAIL?: { put(key: string, value: string, options: { expirationTtl: number }): Promise<unknown> };
};

export const creationBajarResetEmail = 'seller1@local.hastabazaar.test';

// This namespace exists only in the checked development preview. It has no HTTP reader.
export function localResetMailbox(env: LocalResetBindings, origin: string, email: string) {
  const store = env.LOCAL_SEED_RESET_MAIL;
  if (!store || env.APP_ORIGIN !== origin || !isLocalSimulation(env, new URL(origin).host, email)) return null;
  if (email !== creationBajarResetEmail && !/^lt-[a-z0-9-]+@local\.hastabazaar\.test$/.test(email)) return null;
  return async (requestId: string, code: string) => {
    if (!/^[\da-f-]{36}$/i.test(requestId) || !/^\d{6}$/.test(code)) throw new Error('Invalid local reset delivery.');
    await store.put(requestId, code, { expirationTtl: 600 });
  };
}

export async function canCaptureLocalReset(db: D1Database, email: string): Promise<boolean> {
  // Creation Bajar predates the catalog seed. Pin its existing application and
  // owner and allow capture only until the first password has been set.
  const creationBajar = email === creationBajarResetEmail;
  const evidence = creationBajar
    ? `u.id=? AND EXISTS (SELECT 1 FROM seller_profiles s
        WHERE s.user_id=u.id AND s.id=? AND s.application_reference=?)
      AND NOT EXISTS (SELECT 1 FROM user_credentials c WHERE c.user_id=u.id)`
    : `EXISTS (SELECT 1 FROM form_answer_sets f
        WHERE f.form_id='identity.register' AND f.subject_id=u.id AND f.actor_id=u.id AND f.request_id=?)`;
  const proof = creationBajar
    ? ['a68c793a-5c92-422c-86ba-db54ab716a4e', '7d12d969-b0e7-4d50-9e4f-bee5551b4f8a', 'HK-S-2026-71909B8B']
    : ['LT-register-' + email.split('@')[0].slice(3)];
  return Boolean(await db.prepare(`SELECT 1 FROM users u
    JOIN account_email_verifications v ON v.user_id=u.id AND v.email=lower(u.email)
    WHERE lower(u.email)=? AND u.status='active'
      AND NOT EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.role IN ('admin','super_admin'))
      AND ${evidence}`).bind(email, ...proof).first());
}

export async function sendPasswordResetCode(
  env: EmailLoginEnvironment,
  email: string,
  code: string,
) {
  if (
    !env.EMAIL ||
    (env.EMAIL_DELIVERY_CONFIGURED !== 'true' && env.EMAIL.configured !== true)
  )
    throw new Error('Email delivery unavailable');
  if (!/^\d{6}$/.test(code)) throw new Error('Invalid reset code');
  const message = buildEmailLoginCodeMessage({ email, code });
  await env.EMAIL.send({
    to: email,
    verificationCode: true,
    subject: 'Reset your Hastabazaar password',
    text: message.text.replaceAll('sign-in code', 'password reset code'),
    html: message.html
      .replaceAll('sign-in code', 'password reset code')
      .replace(
        'Enter this code to sign in:',
        'Enter this code on the password reset page to choose a new password:',
      ),
  });
}
