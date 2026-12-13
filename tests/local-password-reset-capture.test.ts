import assert from 'node:assert/strict';
import test from 'node:test';
import * as mail from '../lib/email/password-reset';
import { completeVersionFixture } from './helpers/complete-version-fixture';

void test('the checked preview can deliver a reset code to a private expiring fixture mailbox', async () => {
  const writes: unknown[][] = [];
  const env = {
    HASTABAZAAR_RUNTIME_ENV: 'local_staging',
    APP_ORIGIN: 'http://localhost:3018',
    LOCAL_SEED_RESET_MAIL: { async put(...args: unknown[]) { writes.push(args); } },
  };
  const email = 'lt-kiln@local.hastabazaar.test';
  const requestId = '99000000-0000-4000-8000-000000000001';
  assert.ok('localResetMailbox' in mail);
  const mailbox = mail.localResetMailbox(env, env.APP_ORIGIN, email);
  assert.ok(mailbox);
  await mailbox(requestId, '123456');
  assert.deepEqual(writes, [[requestId, '123456', { expirationTtl: 600 }]]);
  for (const recipient of ['admin@local.hastabazaar.test', 'seller@local.hastabazaar.test', 'seller2@local.hastabazaar.test', 'lt-kiln@example.org'])
    assert.equal(mail.localResetMailbox(env, env.APP_ORIGIN, recipient), null);
  assert.ok(mail.localResetMailbox(env, env.APP_ORIGIN, 'seller1@local.hastabazaar.test'));
  assert.equal(mail.localResetMailbox(env, 'https://example.org', email), null);
  assert.equal(mail.localResetMailbox({ ...env, HASTABAZAAR_RUNTIME_ENV: 'production' }, env.APP_ORIGIN, email), null);
  assert.equal(mail.localResetMailbox({ ...env, LOCAL_SEED_RESET_MAIL: undefined }, env.APP_ORIGIN, email), null);
});

void test('Creation Bajar reset capture requires the verified local owner before password setup', async () => {
  const fixture = await completeVersionFixture();
  const { db, sqlite, now } = fixture;
  const email = 'seller1@local.hastabazaar.test';
  const owner = 'a68c793a-5c92-422c-86ba-db54ab716a4e';
  const seller = '7d12d969-b0e7-4d50-9e4f-bee5551b4f8a';
  const reference = 'HK-S-2026-71909B8B';
  try {
    sqlite.exec(`CREATE TABLE user_credentials(
      user_id TEXT PRIMARY KEY REFERENCES users(id), password_hash TEXT NOT NULL, password_salt TEXT NOT NULL,
      password_version INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    )`);
    sqlite.prepare("INSERT INTO users(id,auth_subject,email,display_name,status,created_at,updated_at) VALUES(?,?,?,'Fictional recovery owner','active',?,?)")
      .run(owner, owner, email, now, now);
    sqlite.prepare('INSERT INTO account_email_verifications(user_id,email,verified_at) VALUES(?,?,?)').run(owner, email, now);
    assert.equal(await mail.canCaptureLocalReset(db, email), false, 'The email alone is insufficient');
    sqlite.prepare(`INSERT INTO seller_profiles(id,user_id,application_reference,legal_name,trading_name,representative_name,
        registration_authority,registration_number,tax_mode,tax_registration_number,
        support_phone,support_email,province,district,municipality,locality,payout_account_reference,status,created_at,updated_at)
      SELECT ?,?,?,'Fictional recovery owner','Fictional shop','Fictional recovery owner',
        registration_authority,'TEST-RESET-REG',tax_mode,'TEST-RESET-PAN',
        support_phone,?,province,district,municipality,locality,payout_account_reference,'submitted',?,?
      FROM seller_profiles WHERE id='registered'`)
      .run(seller, owner, reference, email, now, now);
    assert.equal(await mail.canCaptureLocalReset(db, email), true);
    sqlite.prepare("INSERT INTO user_roles(user_id,role,assigned_at) VALUES(?,'admin',?)").run(owner, now);
    assert.equal(await mail.canCaptureLocalReset(db, email), false);
    sqlite.prepare("DELETE FROM user_roles WHERE user_id=? AND role='admin'").run(owner);
    sqlite.prepare(`INSERT INTO user_credentials(user_id,password_hash,password_salt,password_version,created_at,updated_at)
      VALUES(?,'fictional-hash','fictional-salt',1,?,?)`).run(owner, now, now);
    assert.equal(await mail.canCaptureLocalReset(db, email), false);
  } finally {
    fixture.dispose();
  }
});
