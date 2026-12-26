import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { readOrderRefundInquiry } from '../lib/payments/order-refund-inquiry';

// Node's SQLite allows a deeper expression tree than the preview. Use the
// actual D1 parser on both scopes, alongside the detailed amount tests.
void test('D1 can evaluate the customer and guest refund inquiries', async () => {
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: 'export default {fetch(){return new Response("fixture")}}',
    d1Databases: { DB: crypto.randomUUID() },
  }));
  const schema = new DatabaseSync(':memory:');
  try {
    const directory = new URL('../drizzle/', import.meta.url);
    schema.exec('PRAGMA foreign_keys=OFF');
    for (const name of readdirSync(directory).filter(file => /^\d{4}_.+\.sql$/.test(file)).sort()) {
      schema.exec(readFileSync(new URL(name, directory), 'utf8'));
    }
    // Only names and columns are needed to compile the read. No customer data.
    const db = await mf.getD1Database('DB');
    const tables = schema.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
    const fields = schema.prepare('SELECT name FROM pragma_table_info(?)');
    await db.exec(tables.map(({ name }) => {
      const columns = fields.all(name).map(column => '"' + column.name + '"').join(',');
      return 'CREATE TABLE "' + name + '" (' + columns + ');';
    }).join('\n'));
    assert.equal(await readOrderRefundInquiry(db, 'missing', { kind: 'account', customerId: 'sample' }), null);
    assert.equal(await readOrderRefundInquiry(db, 'missing', { kind: 'guest', receiptTokenHash: 'a'.repeat(64) }), null);
  } finally {
    schema.close();
    await mf.dispose();
  }
});
