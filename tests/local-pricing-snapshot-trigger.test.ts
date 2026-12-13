import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import { t33NativeMigrationFixture } from './helpers/t33-native-migration-fixture';

void test('0176 only groups the existing pricing predicates and keeps both rejection paths', async () => {
  const readTrigger = async (file: string) => {
    const sql = await readFile(new URL('../drizzle/' + file, import.meta.url), 'utf8');
    const trigger = sql.split('--> statement-breakpoint').map(part => part.trim())
      .find(part => part.startsWith('CREATE TRIGGER order_item_pricing_snapshot_insert '));
    assert.ok(trigger);
    return trigger.replaceAll('\r\n', '\n');
  };
  const original = await readTrigger('0157_order_item_pricing_snapshots.sql');
  const grouped = await readTrigger('0176_d1_pricing_snapshot_expression_depth.sql');
  const ungrouped = grouped.replace('    WHERE (\n        ', '    WHERE ')
    .replaceAll('\n      )\n      AND (\n        ', '\n      AND ')
    .replace('\n      )\n  ) THEN RAISE', '\n  ) THEN RAISE');
  assert.equal(ungrouped.replace(/\s+/g, ' '), original.replace(/\s+/g, ' '));
});

void test('D1 compiles the pricing insert trigger and rejects an unmatched snapshot with its business error', async () => {
  const fixture = await t33NativeMigrationFixture(async () => {});
  try {
    const insert = fixture.db.prepare(
      "INSERT INTO order_item_pricing_snapshots(order_item_id,order_id,snapshot_json,created_at) VALUES ('fixture-item','fixture-order','{}',1)",
    );
    await assert.rejects(() => insert.run(), /order_item_pricing_mismatch/);
    assert.equal((await fixture.db.prepare('SELECT COUNT(*) AS n FROM order_item_pricing_snapshots').first<{n:number}>())?.n, 0);
  } finally { await fixture.dispose(); }
});
