import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { chmod, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildHostedSecurityCli } from '../scripts/build-hosted-security-cli.mjs';

void test('standalone provider checks accept a private test key and reject missing, mixed or exposed settings without printing secrets', async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'hb-offline-provider-'));
  try {
    const app = join(root, 'app');
    await buildHostedSecurityCli(app);
    const key = join(root, 'fictional-key.pem');
    const password = 'test-private-passphrase';
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    await writeFile(key, privateKey.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: password }), { mode: 0o600 });
    const settings = {
      NODE_ENV: 'production', HASTABAZAAR_RUNTIME_ENV: 'production', APP_ORIGIN: 'https://hastabazaar.com',
      FONEPAY_CHECKOUT_MODE: 'public', FONEPAY_USERNAME: 'fictional-user', FONEPAY_PASSWORD: 'fictional-pass',
      FONEPAY_TERMINAL_ID: 'Fixture1', FONEPAY_CHECKOUT_MAX_PAISA: '1500000',
      FONEPAY_PRIVATE_KEY_PASSPHRASE: password, FONEPAY_PRIVATE_KEY_PATH: key, FONEPAY_AUTO_RELEASE: 'on',
      NCM_API_BASE_URL: 'https://courier.invalid', NCM_API_TOKEN: 'fictional-token', NCM_AUTO_BOOK_STAFF_ID: 'fictional-staff',
      NCM_WEBHOOK_KEY: 'a'.repeat(43), ORDER_EMAIL_JOB_SECRET: 'b'.repeat(43),
    };
    const run = (file: string, args: string[], extra: Record<string,string | undefined>) => {
      const result = spawnSync(process.execPath, [file, ...args], {
        cwd: app, encoding: 'utf8', timeout: 10000, env: { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT, ...extra, NODE_ENV: 'production' },
      });
      for (const secret of [key, password, settings.FONEPAY_PASSWORD, settings.NCM_API_TOKEN, settings.NCM_WEBHOOK_KEY, settings.ORDER_EMAIL_JOB_SECRET])
        assert.ok(!(result.stdout + result.stderr).includes(secret));
      return result;
    };
    const check = (overrides = {}, mode = '--public') => run('check-order-settings.mjs', [mode], { ...settings, ...overrides }).status;
    assert.equal(check(), 0);
    const pilot = {
      FONEPAY_CHECKOUT_MODE: 'restricted', FONEPAY_CHECKOUT_TEST_BUYER_ID: 'buyer', FONEPAY_CHECKOUT_TEST_PRODUCT_ID: 'product',
      FONEPAY_AUTO_RELEASE: '', NCM_AUTO_BOOK_STAFF_ID: '', NCM_API_TOKEN: '', NCM_WEBHOOK_KEY: '', NCM_API_BASE_URL: '',
    };
    assert.equal(check(pilot, '--restricted'), 0);
    const delivery = { ...pilot, FONEPAY_CHECKOUT_MODE:'restricted-delivery',
      FONEPAY_CHECKOUT_TEST_SELLER_ID:'fixture-shop', FONEPAY_AUTO_RELEASE:'on',
      NCM_API_BASE_URL:'https://portal.nepalcanmove.com', NCM_API_TOKEN:'fictional-token',
      NCM_WEBHOOK_KEY:'a'.repeat(43) };
    assert.equal(check(delivery,'--restricted-delivery'),0);
    for (const override of [{FONEPAY_CHECKOUT_TEST_SELLER_ID:''},{NCM_AUTO_BOOK_STAFF_ID:'staff'},
      {NCM_API_TOKEN:''},{NCM_WEBHOOK_KEY:''},{FONEPAY_AUTO_RELEASE:'off'},{NCM_API_BASE_URL:'https://demo.nepalcanmove.com'},
      {APP_ORIGIN:'https://staging.hastabazaar.com'}])
      assert.equal(check({...delivery,...override},'--restricted-delivery'),1);
    const staging = {
      ...pilot, APP_ORIGIN: 'https://staging.hastabazaar.com', DB_HOST:'localhost', DB_PORT:'3306',
      DB_NAME:'hastabaz_staging', DB_USER:'hastabaz_stageapp', FONEPAY_CHECKOUT_MODE:'staging-restricted',
      FONEPAY_AUTO_RELEASE:'off', FONEPAY_STAGING_APPROVED_ORIGIN:'https://staging.hastabazaar.com',
      FONEPAY_STAGING_STARTED_AT:String(Date.now()),
    };
    assert.equal(check(staging,'--staging-restricted'),0);
    assert.equal(check(staging,'--restricted'),1);
    assert.equal(check(pilot,'--staging-restricted'),1);
    assert.equal(check({...staging,FONEPAY_CHECKOUT_MODE:'staging-status'},'--staging-status'),0);
    assert.equal(check({...staging,FONEPAY_STAGING_STARTED_AT:String(Date.now()-1_800_001)},'--staging-restricted'),1);
    assert.equal(check({...staging,FONEPAY_AUTO_RELEASE:'on'},'--staging-restricted'),1);
    assert.equal(check({...staging,NCM_API_TOKEN:'fixture'},'--staging-restricted'),1);
    assert.equal(check({ ...pilot, FONEPAY_AUTO_RELEASE: 'on' }, '--restricted'), 1);
    assert.equal(check({ ...pilot, NCM_AUTO_BOOK_STAFF_ID: 'staff' }, '--restricted'), 1);
    assert.equal(check({ ...pilot, FONEPAY_CHECKOUT_TEST_BUYER_ID: '' }, '--restricted'), 1);
    assert.equal(check({}, '--restricted'), 1);
    for (const bad of [
      { FONEPAY_CHECKOUT_MODE: 'off' }, { FONEPAY_AUTO_RELEASE: '' }, { FONEPAY_CHECKOUT_MAX_PAISA: '0' },
      { FONEPAY_PRIVATE_KEY_PASSPHRASE: 'wrong' }, { NCM_API_BASE_URL: 'https://demo.nepalcanmove.com' },
      { NCM_API_TOKEN: '' }, { NCM_AUTO_BOOK_STAFF_ID: '' }, { NCM_WEBHOOK_KEY: settings.ORDER_EMAIL_JOB_SECRET },
      { ORDER_EMAIL_JOB_SECRET: '' }, { HASTABAZAAR_PAYMENT_MODE: 'simulated' },
    ]) assert.equal(check(bad), 1);
    await chmod(key, 0o644);
    assert.equal(check(), 1);
    const help = run('run-order-automation.mjs', ['--help'], {});
    assert.equal(help.status, 0);
    assert.match(help.stdout, /--ncm-updates/);
    for (const args of [[], ['--ncm-updates'], ['--unknown']])
      assert.equal(run('run-order-automation.mjs', args, {}).status, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
