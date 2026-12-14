import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { initialPriceAdditions, validatePriceAdditions } from '../lib/products/price-additions';
import { priceApprovedVariant, variantCustomerUnitPriceSql } from '../lib/products/variant-pricing';
import { t33NativeMigrationFixture } from './helpers/t33-native-migration-fixture';
import { priceAdditionAccess } from '../lib/products/price-addition-access';
import { requireDatabase } from '../lib/db/d1';

void test('custom pricing validates inputs and matches catalogue SQL at the limit and half rupees', () => {
  for (const invalid of [{ enabled: 1 }, { thresholdPaisa: 0 }, { highAdditionPaisa: 99 },
    { lowAdditionPaisa: -100 }, { nonReturnableBps: 10001 }, { nonReturnableBps: 1.2 }, { injected: 'bad' }]) {
    assert.throws(() => validatePriceAdditions({...initialPriceAdditions, ...invalid}));
  }
  const db = new DatabaseSync(':memory:');
  try {
    for (const nonReturnableBps of [0, 25, 500, 725, 10000]) {
      const rules = {enabled: true, thresholdPaisa: 50000, lowAdditionPaisa: 1700, highAdditionPaisa: 6200, nonReturnableBps, version: 3};
      const price = db.prepare('SELECT ' + variantCustomerUnitPriceSql('base', 'eligible', 'sqlite', rules) + ' AS price FROM (SELECT ? AS base, ? AS eligible)');
      for (const base of [1, 999, 1000, 21000, 49999, 50000, 50301, 999999, 1000000, 123456789]) {
        for (const returns of [false, true]) {
          const actual = priceApprovedVariant(base, returns, rules);
          assert.equal(actual.customerUnitPaisa, price.get(base, Number(returns))?.price);
          assert.equal(actual.additionPaisa, returns ? (base < 50000 ? 1700 : 6200) : Math.round(base * nonReturnableBps / 1000000) * 100);
        }
      }
    }
  } finally { db.close(); }
});

void test('D1 accepts only the reviewed upgrade and rejects unmatched pricing snapshots', async () => {
  const f = await t33NativeMigrationFixture(async () => {});
  try {
    const sql = await readFile('deployment/babal/price-additions/d1.sql', 'utf8');
    await f.db.batch(sql.split('--> statement-breakpoint').map(s => f.db.prepare(s.trim())));
    const db = requireDatabase({DB: f.db, HASTABAZAAR_VARIANT_PRICING:'on', HASTABAZAAR_RUNTIME_ENV:'local_staging', NODE_ENV:'development', APP_ORIGIN:'http://localhost:3018'});
    assert.equal(await priceAdditionAccess(db), 'adjustable');
    await assert.rejects(f.db.prepare("INSERT INTO order_item_pricing_snapshots(order_item_id,order_id,snapshot_json,created_at) VALUES ('fixture-item','fixture-order','{}',1)").run(), /order_item_pricing_mismatch/);
  } finally { await f.dispose(); }
});
