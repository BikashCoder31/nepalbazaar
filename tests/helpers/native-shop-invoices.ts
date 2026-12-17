import assert from 'node:assert/strict';
import type { Connection, RowDataPacket } from 'mysql2/promise';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { sqlStatements } from '../../scripts/testing/verify-current-native.mjs';

/** Only called after the native fixture has attested its disposable database. */
export async function installNativeShopInvoices(connection: Connection) {
  assert.equal(process.env.HATSKALA_STAGING_NATIVE, '1');
  const [rows] = await connection.query<RowDataPacket[]>('SELECT DATABASE() AS db, (SELECT COUNT(*) FROM users) AS users');
  assert.equal(rows[0].db, process.env.DB_NAME);
  assert.equal(Number(rows[0].users), 0);
  // The native runner starts each file on the pre-owner schema. Apply the
  // reviewed invoice migration only inside this attested empty test database.
  const manifest = JSON.parse(await readFile('deployment/babal/release-manifest.json','utf8'));
  const migration = manifest.ownerAppliedMigrations.find((entry:{path:string}) => entry.path==='deployment/babal/mariadb-shop-invoices.sql');
  assert.ok(migration?.requiresWriterPause);
  const source = await readFile('deployment/babal/mariadb-shop-invoices.sql');
  assert.equal(createHash('sha256').update(source).digest('hex'),migration.sha256);
  for (const sql of sqlStatements(new TextDecoder().decode(source))) await connection.query(sql);
  const [counts] = await connection.query<RowDataPacket[]>('SELECT last_number FROM shop_invoice_counter WHERE id=1');
  assert.equal(Number(counts[0].last_number), 0);
}
