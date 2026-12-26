import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerHooks } from 'node:module';
import { commerceOrderFixture } from './helpers/commerce-order-fixture';
import { recordBankReceipt } from '../lib/payments/manual-receipts';
import { recordReceiptReversal } from '../lib/payments/receipt-corrections';
import {
  fonepaySettlement,
  matchFonepayReceipt,
} from '../lib/payments/fonepay-settlement';
import { ledgerFonepayReadySql } from '../lib/payments/fonepay-settlement-sql';
import {
  requestFonepayQr,
  checkFonepayPayment,
} from '../lib/payments/fonepay-checkout-orders';
declare global {
  var fpFinanceDb: D1Database;
  var fpActor: string;
}
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'next/navigation')
      return {
        url: 'data:text/javascript,export function redirect(url){throw Error(url)}',
        shortCircuit: true,
      };
    if (specifier === '@/app/auth')
      return {
        url: 'data:text/javascript,export async function getAuthenticatedUser(){const id=globalThis.fpActor;return{userId:id,email:id+"@local.hastabazaar.test",fullName:"Fictional finance actor",mailboxVerified:true}};export const requireAuthenticatedUser=getAuthenticatedUser;',
        shortCircuit: true,
      };
    if (specifier === 'cloudflare:workers')
      return {
        url: 'data:text/javascript,export const env={get DB(){return globalThis.fpFinanceDb}}',
        shortCircuit: true,
      };
    return next(specifier, context);
  },
});
void test('finance matches the exact QR credit through the protected payment route, recovers the result and blocks a reversed credit', () =>
  exerciseSettlement());
for (const party of ['buyer', 'shop'] as const) {
  void test(`only an active Super Admin can match their own Fonepay credit as ${party}`, () =>
    exerciseSettlement(party));
}

async function exerciseSettlement(party?: 'buyer' | 'shop') {
  const t = {
    publicCheckout: true,
    buyerId: 'checkout-buyer',
    productId: '',
    terminalId: 'LOCALHBTEST',
    autoRelease: true,
    maxAmountPaisa: 999999900,
  };
  const f = await commerceOrderFixture(true, 3000, true, t);
  try {
    const db = (globalThis.fpFinanceDb = f.database);
    globalThis.fpActor = 'owner';
    f.sqlite.exec(
      "UPDATE users SET auth_subject=id WHERE id IN ('owner','checkout-buyer')",
    );
    const { financePaymentCommand, financePaymentsRead } =
      await import('../lib/payments/payment-http');
    const {
      orderId,
      placed: { orderNumber, grandTotalPaisa },
    } = f;
    const client = {
      async authenticate() {},
      async generateQr({ referenceLabel }: { referenceLabel: string }) {
        return { qrString: referenceLabel, displayName: 'Fictional' };
      },
      async getStatus() {
        return { status: 'success' as const, traceId: '5544332' };
      },
    };
    const qr = await requestFonepayQr(db, t, orderNumber, client);
    assert.ok(qr);
    await checkFonepayPayment(db, t, orderNumber, client);
    const ctx = (
      requestId: string,
      expectedRevision: string | null = null,
    ) => ({ actorId: 'owner', requestId, expectedRevision, now: Date.now() });
    const record = (payerReference: string, amountMinor: number, key: string) =>
      recordBankReceipt(db, ctx('record-' + key), {
        accountVersionId: f.accountVersionId!,
        transactionIdentity: 'FICTIONAL-' + key,
        bankAt: Date.now() - 5,
        amountMinor,
        currency: 'NPR',
        payerReference,
        payerUserId: null,
        evidenceReference: 'FICTIONAL-COMPLETED-CREDIT',
        completedCreditConfirmed: true,
        conflictUserIds: [],
        reason: 'Verify the fictional payment from an independent bank record.',
      });
    const wrong = await record('other-order', grandTotalPaisa, 'mismatch');
    await record(qr.qrString, grandTotalPaisa - 1, 'short');
    const check = () => fonepaySettlement(db, 'owner', orderId);
    assert.equal((await check()).credits.length, 0);
    const receipt = await record(qr.qrString, grandTotalPaisa, 'exact');
    if (party) {
      const actorId = party === 'buyer' ? 'checkout-buyer' : 'user-b';
      f.sqlite
        .prepare(
          "INSERT INTO user_roles(user_id,role,assigned_at) VALUES(?,'admin',1)",
        )
        .run(actorId);
      f.sqlite
        .prepare(
          "INSERT INTO staff_permission_profiles(user_id,permissions_json,version,updated_by,updated_at) VALUES(?,?,1,'owner',1)",
        )
        .run(actorId, JSON.stringify(['job.cash']));
      const see = () => fonepaySettlement(db, actorId, orderId);
      const match = (requestId: string, confirmed = true) =>
        matchFonepayReceipt(
          db,
          { ...ctx(requestId, '0'), actorId },
          {
            orderId,
            receiptId: receipt.id,
            traceId: '5544332',
            confirmed,
          },
        );
      assert.deepEqual((await see()).credits, []);
      await assert.rejects(match('own-admin-attempt'), /check the bank amount/);
      f.sqlite
        .prepare(
          "UPDATE user_roles SET role='super_admin' WHERE user_id=? AND role='admin'",
        )
        .run(actorId);
      assert.deepEqual(
        (await see()).credits.map((c) => c.id),
        [receipt.id],
      );
      await assert.rejects(
        match('own-no-confirm', false),
        /Check the bank credit/,
      );
      f.sqlite
        .prepare("UPDATE users SET status='suspended' WHERE id=?")
        .run(actorId);
      await assert.rejects(match('own-suspended'), /staff permission/);
      f.sqlite
        .prepare("UPDATE users SET status='active' WHERE id=?")
        .run(actorId);
      const result = await match('own-super-match');
      assert.equal((await see()).settled, true);
      assert.deepEqual(await match('own-super-match'), result);
      const audit = f.sqlite
        .prepare(
          "SELECT next_json FROM audit_logs WHERE action='payment.fonepay_matched' AND subject_id=? AND actor_id=?",
        )
        .all(orderId, actorId);
      assert.equal(audit.length, 1);
      assert.deepEqual(JSON.parse(String(audit[0].next_json)), {
        receiptId: receipt.id,
        traceId: '5544332',
        ownOrder: Number(party === 'buyer'),
        ownShop: Number(party === 'shop'),
      });
      return;
    }
    assert.deepEqual(
      (await check()).credits.map((c) => c.id),
      [receipt.id],
    );
    const ready = () =>
      f.sqlite
        .prepare(
          `SELECT ${ledgerFonepayReadySql('e')} AS ready FROM (SELECT id order_item_id,1 amount_paisa FROM order_items) e`,
        )
        .all()
        .every((r) => r.ready === 1);
    assert.equal(ready(), false);
    const origin = 'https://local.hastabazaar.test',
      base = origin + '/api/admin/payments';
    const headers = {
      origin,
      'Content-Type': 'application/json',
      'X-Hastabazaar-Actor': 'owner',
    };
    const body = {
      action: 'match_fonepay',
      expectedRevision: '0',
      requestId: 'match-one-time',
      input: {
        orderId,
        receiptId: receipt.id,
        traceId: '5544332',
        confirmed: true,
      },
    };
    const send = (data: unknown = body, h = headers) =>
      financePaymentCommand(
        new Request(base, {
          method: 'POST',
          headers: h,
          body: JSON.stringify(data),
        }),
      );
    assert.equal(
      (await send(body, { ...headers, origin: 'https://wrong.test' })).status,
      403,
    );
    assert.equal(
      (await send(body, { ...headers, 'X-Hastabazaar-Actor': 'different' }))
        .status,
      403,
    );
    assert.equal((await send({ ...body, actorId: 'another' })).status, 400);
    for (const input of [
      { receiptId: wrong.id },
      { traceId: '1214' },
      { confirmed: false },
    ])
      assert.ok(
        (await send({ ...body, input: { ...body.input, ...input } })).status >=
          400,
      );
    assert.equal(ready(), false);
    if (process.env.CHROME_PATH) {
      const { build } = await import('esbuild');
      const { chromium } = await import('playwright-core');
      const props = {
        actorId: 'owner',
        orderId,
        amount: grandTotalPaisa,
        traceId: body.input.traceId,
        state: await check(),
      };
      const bundle = await build({
        stdin: {
          loader: 'tsx',
          resolveDir: process.cwd(),
          contents: `
        import React from 'react';
        import {createRoot} from 'react-dom/client';
        import {FonepayCredit} from './components/admin/fonepay-credit';
        createRoot(document.querySelector('main')).render(<FonepayCredit {...${JSON.stringify(props)}}/>);
      `,
        },
        bundle: true,
        write: false,
        platform: 'browser',
        format: 'iife',
        jsx: 'automatic',
        define: { 'process.env.NODE_ENV': '"production"' },
        plugins: [
          {
            name: 'navigation',
            setup(b) {
              b.onResolve(
                { filter: /^next\/(navigation|link)$/ },
                ({ path }) => ({ path, namespace: 'fixture' }),
              );
              b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
                contents:
                  'const router={refresh(){}};export const useRouter=()=>router;export default "a";',
              }));
            },
          },
        ],
      });
      const browser = await chromium.launch({
        executablePath: process.env.CHROME_PATH,
        headless: true,
      });
      try {
        const page = await browser.newPage({
          viewport: { width: 390, height: 860 },
          timezoneId: 'Asia/Kathmandu',
        });
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(e.message));
        let sent = 0;
        await page.route('**/*', async (route) => {
          const req = route.request(),
            url = new URL(req.url());
          if (url.origin !== origin) return route.abort();
          if (url.pathname === '/')
            return route.fulfill({
              contentType: 'text/html',
              body: '<!doctype html><main></main>',
            });
          if (url.pathname !== '/api/admin/payments') return route.abort();
          const command = req.postData();
          if (command) {
            sent++;
            const posted = JSON.parse(command);
            assert.deepEqual(posted.input, body.input);
            body.requestId = posted.requestId;
          }
          const request = new Request(url, {
            headers: req.headers(),
            method: req.method(),
            body: command,
          });
          const response = await (command
            ? financePaymentCommand(request)
            : financePaymentsRead(request));
          return route.fulfill({
            status: response.status,
            contentType: 'application/json',
            body: await response.text(),
          });
        });
        await page.goto(origin);
        await page.addScriptTag({ content: bundle.outputFiles[0].text });
        const button = page.getByRole('button', { name: 'Match bank credit' });
        await button.waitFor();
        assert.equal(await button.isDisabled(), true);
        await page.getByRole('checkbox').check();
        await button.click();
        await page.getByText('Bank credit matched to this payment.').waitFor();
        assert.equal(sent, 1);
        assert.deepEqual(errors, []);
      } finally {
        await browser.close();
      }
    }
    const saved = await send();
    const result = (await saved.json()) as { id: string };
    assert.equal(saved.status, 200, JSON.stringify(result));
    assert.deepEqual(await (await send()).json(), result);
    assert.equal(
      (await send({ ...body, requestId: 'another-attempt' })).status,
      409,
    );
    assert.equal((await check()).settled, true);
    assert.equal(ready(), true);
    const original = await financePaymentsRead(
      new Request(
        base +
          '?attempt=' +
          body.requestId +
          '&action=match_fonepay&source=' +
          receipt.id,
        { headers },
      ),
    );
    assert.equal(original.status, 200);
    assert.equal(
      ((await original.json()) as { outcome: { entity: { id: string } } })
        .outcome.entity.id,
      result.id,
    );
    await recordReceiptReversal(db, ctx('reverse-matched-credit', '1'), {
      receiptId: receipt.id,
      amountMinor: 1000,
      transactionIdentity: 'FICTIONAL-QR-REVERSAL',
      bankAt: Date.now(),
      evidenceReference: 'FICTIONAL-QR-BANK-REVERSAL',
      reason: 'Actual partial bank reversal in the isolated test.',
    });
    assert.equal((await check()).review, true);
    assert.equal(ready(), false);
    assert.equal(
      f.sqlite.prepare('SELECT payment_status FROM orders').get()!
        .payment_status,
      'paid',
    );
  } finally {
    await f.dispose();
  }
}
