import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import test from 'node:test';
import type { TLSSocket } from 'node:tls';
import { DeliveryObsolete } from '../lib/email/delivery-attempts';
import { sendEmailLoginCode } from '../lib/email/login-code';
import {
  isTestGmail,
  stagingGmailFrom,
  verifiedGmailOrder,
} from '../lib/email/staging-gmail';
import { SmtpEmailService } from '../lib/runtime/node-bindings';

const start = 1_700_000_000_000;
const gmail = (tag: string) => 'test.shopper+' + tag + '@gmail.com';
const address = gmail('buyer');
const staging = {
  APP_ORIGIN: 'https://staging.hastabazaar.com',
  DB_NAME: 'hastabaz_staging',
  DB_USER: 'hastabaz_stageapp',
  SMTP_USER: 'qa-staging@hastabazaar.com',
  SMTP_HOST: 'fake.invalid',
  SMTP_PORT: '465',
  SMTP_PASSWORD: 'fixture-value',
  EMAIL_FROM: 'qa-staging@hastabazaar.com',
  SMTP_RECIPIENT_ALLOWLIST: JSON.stringify(['qa-staging@hastabazaar.com']),
  STAGING_GMAIL_FROM: String(start),
};

void test('only an explicitly enabled staging app can use the Gmail exception', () => {
  assert.equal(stagingGmailFrom(staging, start), start);
  for (const key of [
    'APP_ORIGIN',
    'DB_NAME',
    'DB_USER',
    'SMTP_USER',
    'STAGING_GMAIL_FROM',
  ]) {
    assert.equal(
      stagingGmailFrom({ ...staging, [key]: undefined }, start),
      null,
    );
  }
  for (const origin of [
    'https://hastabazaar.com',
    'http://localhost:3018',
    staging.APP_ORIGIN + '.invalid',
  ]) {
    assert.equal(
      stagingGmailFrom({ ...staging, APP_ORIGIN: origin }, start),
      null,
    );
  }
  assert.equal(stagingGmailFrom(staging, start - 1), null);
  assert.ok(isTestGmail(address.toUpperCase()));
  assert.ok(isTestGmail('secondperson' + '@gmail.com'));
  for (const bad of [
    address + '.invalid',
    'x@' + address,
    address + ',x@example.test',
    address + '\n',
    '@gmail.com',
    'fake..name' + '@gmail.com',
    'name@sub.gmail.com',
    address + '\r\nBcc: x@example.test',
  ])
    assert.equal(isTestGmail(bad), false);
});

function fixture() {
  const store = new DatabaseSync(':memory:');
  store.exec(`
    CREATE TABLE users(id TEXT PRIMARY KEY,email TEXT,status TEXT,auth_subject TEXT);
    CREATE TABLE account_email_verifications(user_id TEXT PRIMARY KEY,email TEXT,verified_at INTEGER);
    CREATE TABLE orders(id TEXT PRIMARY KEY,customer_id TEXT,customer_email TEXT,created_at INTEGER);
    CREATE TABLE order_email_jobs(id TEXT PRIMARY KEY,order_id TEXT,created_at INTEGER);
    CREATE TABLE notification_messages(id TEXT PRIMARY KEY,recipient_user_id TEXT,channel TEXT,created_at INTEGER,
      template_key TEXT,business_event_key TEXT,audience_role TEXT);
    CREATE TABLE seller_registration_intakes(user_id TEXT,answers_json TEXT);
    CREATE TABLE account_contact_challenges(user_id TEXT,auth_subject TEXT,channel TEXT,contact_value TEXT,
      contact_snapshot TEXT,delivered_at INTEGER,consumed_at INTEGER,expires_at INTEGER);
    CREATE TABLE email_transport_backoff(transport_key TEXT,blocked_until INTEGER,failure_code TEXT,config_fingerprint TEXT);
  `);
  store.prepare("INSERT INTO users VALUES ('a',?,'active','sub')").run(address);
  store
    .prepare("INSERT INTO account_email_verifications VALUES('a',?,1)")
    .run(address);
  store.prepare("INSERT INTO orders VALUES('o','a',?,?)").run(address, start);
  store.prepare("INSERT INTO order_email_jobs VALUES('j','o',?)").run(start);
  store
    .prepare(`INSERT INTO notification_messages VALUES('n','a','email',?,
    'business.payment.order','business.payment.order','customer')`)
    .run(start);
  const db = {
    prepare(sql: string) {
      return {
        bind(...args: SQLInputValue[]) {
          return { first: async () => store.prepare(sql).get(...args) ?? null };
        },
      };
    },
  } as unknown as D1Database;
  return { store, db };
}

void test('a Gmail order needs new work, its own active verified user and an exact recipient', async () => {
  const { store, db } = fixture();
  try {
    for (const id of ['order:j', 'business:n']) {
      assert.ok(await verifiedGmailOrder(db, id, address, start));
      assert.equal(await verifiedGmailOrder(db, id, address, start + 1), false);
      assert.equal(
        await verifiedGmailOrder(db, id, gmail('another'), start),
        false,
      );
    }
    for (const change of [
      'UPDATE orders SET customer_id=NULL',
      'UPDATE orders SET created_at=1',
      "UPDATE users SET status='suspended'",
      "UPDATE users SET email='changed@example.test'",
      'DELETE FROM account_email_verifications',
    ]) {
      store.exec('SAVEPOINT example;' + change);
      assert.equal(
        await verifiedGmailOrder(db, 'order:j', address, start),
        false,
      );
      store.exec('ROLLBACK TO example;RELEASE example');
    }
    store.exec(
      "UPDATE notification_messages SET template_key='business.cancellation.updated',business_event_key='business.cancellation.updated'",
    );
    assert.ok(await verifiedGmailOrder(db, 'business:n', address, start));
    assert.equal(await verifiedGmailOrder(db, 'business:n', gmail('another'), start), false);
    store.exec(
      "UPDATE notification_messages SET template_key='business.product.result',business_event_key='business.product.result'",
    );
    assert.equal(
      await verifiedGmailOrder(db, 'business:n', address, start),
      false,
    );
    store.exec(
      "UPDATE notification_messages SET template_key='business.order.response',business_event_key='business.order.response',audience_role='seller'",
    );
    const alternate = gmail('seller');
    store
      .prepare("INSERT INTO seller_registration_intakes VALUES ('a',?)")
      .run(JSON.stringify({ registrationEmail: [alternate] }));
    assert.equal(
      await verifiedGmailOrder(db, 'business:n', alternate, start),
      false,
    );
    store
      .prepare(
        "INSERT INTO account_contact_challenges VALUES ('a','sub','email',?,?,1,2,3)",
      )
      .run(alternate, address);
    assert.ok(await verifiedGmailOrder(db, 'business:n', alternate, start));
  } finally {
    store.close();
  }
});

void test('staging sends requested codes and verified order messages, then rechecks before submission', async () => {
  const old = { ...process.env };
  const { store, db } = fixture();
  const sent: string[] = [];
  class Socket extends EventEmitter {
    private replies = [
      '250 hello',
      '334 user',
      '334 pass',
      '235 ok',
      '250 from',
      '250 to',
      '354 data',
      '250 accepted',
      '221 bye',
    ];
    constructor() {
      super();
      queueMicrotask(() => {
        this.emit('secureConnect');
        this.emit('data', '220 ready\r\n');
      });
    }
    setEncoding() {}
    setTimeout() {}
    destroy() {}
    end() {}
    write(line: string) {
      sent.push(line);
      const reply = this.replies.shift();
      queueMicrotask(() => this.emit('data', reply + '\r\n'));
      return true;
    }
  }
  const connect = () => new Socket() as unknown as TLSSocket;
  const mail = new SmtpEmailService(connect);
  const worker = new SmtpEmailService(connect, db);
  const content = { to: address, subject: 'Order', text: 'Test', html: 'Test' };
  const context = {
    deliveryId: 'order:j',
    messageId: 'fixture',
    attemptId: 't',
    beforeHandoff: async () => {},
  };
  try {
    Object.assign(process.env, staging);
    await assert.rejects(mail.send(content), /not permitted/);
    await assert.rejects(
      mail.send({
        ...content,
        verificationCode: true,
        to: address + '.invalid',
      }),
      /not permitted/,
    );
    assert.equal(sent.length, 0);
    await sendEmailLoginCode(
      {
        EMAIL: {
          configured: true,
          send: async (m) => {
            await mail.send(m);
          },
        },
      },
      { email: address, code: '000000' },
    );
    assert.ok(
      sent.some((l) =>
        l.includes('Subject: [Staging] Your Hastabazaar sign-in code'),
      ),
    );
    assert.equal((await worker.send(content, context)).outcome, 'accepted');
    const count = sent.length;
    await assert.rejects(
      worker.send({ ...content, to: gmail('other') }, context),
      DeliveryObsolete,
    );
    assert.equal(sent.length, count);
    await assert.rejects(
      worker.send(content, {
        ...context,
        beforeHandoff: async () => {
          store.exec("UPDATE users SET status='suspended'");
        },
      }),
      DeliveryObsolete,
    );
    assert.equal(
      sent.filter((l) => l.includes('Subject: [Staging] Order')).length,
      1,
    );
    delete process.env.STAGING_GMAIL_FROM;
    await assert.rejects(
      mail.send({ ...content, verificationCode: true }),
      /not permitted/,
    );
  } finally {
    for (const key of Object.keys(staging)) {
      if (old[key] === undefined) delete process.env[key];
      else process.env[key] = old[key];
    }
    store.close();
  }
});

void test('the scheduled sender admits Gmail only on opted-in staging and keeps QA restrictions', async () => {
  const { assertStagingQaQueueRecipients } =
    await import('../lib/email/staging-queue-scope');
  const env = {
    ...staging,
    SMTP_RECIPIENT_ALLOWLIST: JSON.stringify([staging.SMTP_USER]),
  };
  const old = { ...process.env };
  const rows = [{ address }, { address: staging.SMTP_USER }];
  const db = {
    prepare(sql: string) {
      if (sql.includes('SELECT DATABASE()'))
        return {
          first: async () => ({
            databaseName: staging.DB_NAME,
            principal: staging.DB_USER + '@localhost',
          }),
        };
      return { bind: () => ({ all: async () => ({ results: rows }) }) };
    },
  } as unknown as D1Database;
  const check = () =>
    assertStagingQaQueueRecipients(db, start, staging.APP_ORIGIN);
  try {
    Object.assign(process.env, env);
    await check();
    rows[0].address = address + '.invalid';
    await assert.rejects(check, /outside the approved scope/);
    rows[0].address = address;
    delete process.env.STAGING_GMAIL_FROM;
    await assert.rejects(check, /outside the approved scope/);
  } finally {
    for (const key of Object.keys(env)) {
      if (old[key] === undefined) delete process.env[key];
      else process.env[key] = old[key];
    }
  }
});
