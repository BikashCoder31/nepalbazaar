import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { inspectCurrentRuntimeSchema } from '../lib/operations/runtime-schema-readiness.mjs';

void test('all migrations in order are ready and each replaced approval rule is still required', () => {
  execFileSync(process.execPath, [fileURLToPath(new URL('./helpers/check-full-runtime-schema.mjs', import.meta.url))], {
    env: { ...process.env, NODE_OPTIONS: '' },
  });
});

function applyCurrentReviews(sqlite: DatabaseSync) {
  const directory = new URL('../drizzle/', import.meta.url);
  if (readdirSync(directory).includes('0181_single_super_admin_reviews.sql')) {
    sqlite.exec(readFileSync(new URL('0181_single_super_admin_reviews.sql', directory), 'utf8'));
  }
}

function historicalSchema(beforeNewReviews = false) {
  const sqlite = new DatabaseSync(':memory:');
  const directory = new URL('../drizzle/', import.meta.url);
  for (const name of readdirSync(directory).filter(name => /^\d{4}_.+\.sql$/.test(name) && name < '0164_').sort()) {
    sqlite.exec(readFileSync(new URL(name, directory), 'utf8'));
  }
  // The legacy harness models the pre-0181 installation. Outside that
  // harness mandatory updates still apply, even with no optional features.
  if (!beforeNewReviews) applyCurrentReviews(sqlite);
  return sqlite;
}

void test('maker order preflight accepts the original or fully upgraded guards and rejects a partial upgrade', () => {
  const sqlite = historicalSchema();
  try {
    assert.equal(inspectCurrentRuntimeSchema(sqlite, {}).ready, true);
    // The first guard in 0177 was replaced by 0181. Reinstalling it out of
    // order must fail even if every other optional guard is present.
    const current = sqlite.prepare("SELECT sql FROM sqlite_schema WHERE name='managed_live_clearance_original'").get()!.sql;
    const [drop, create, nextDrop, nextCreate, ...remaining] = readFileSync(new URL('../drizzle/0177_managed_order_bank_deferral.sql', import.meta.url), 'utf8').split('--> statement-breakpoint');
    sqlite.exec(drop + create + nextDrop + nextCreate);
    assert.equal(inspectCurrentRuntimeSchema(sqlite, {}).ready, false);
    sqlite.exec(remaining.join('\n'));
    if (readdirSync(new URL('../drizzle/', import.meta.url)).includes('0181_single_super_admin_reviews.sql')) {
      assert.deepEqual(inspectCurrentRuntimeSchema(sqlite, {}).changed, ['trigger:managed_live_clearance_original']);
      sqlite.exec(drop + String(current));
    }
    assert.equal(inspectCurrentRuntimeSchema(sqlite, {}).ready, true);
  } finally { sqlite.close(); }
});

void test('pricing preflight checks the whole trigger against the migration record and launch switch', () => {
  const sqlite = historicalSchema();
  const migration = '0176_d1_pricing_snapshot_expression_depth.sql';
  const trigger = 'order_item_pricing_snapshot_insert';
  const key = 'trigger:' + trigger;
  try {
    const readTrigger = () => String(sqlite.prepare('SELECT sql FROM sqlite_schema WHERE type=\'trigger\' AND name=?').get(trigger)!.sql);
    const original = readTrigger();
    sqlite.exec(readFileSync(new URL('../drizzle/' + migration, import.meta.url), 'utf8'));
    const grouped = readTrigger();
    sqlite.exec(readFileSync(new URL('../deployment/babal/price-additions/d1.sql', import.meta.url), 'utf8'));
    const adjustable = readTrigger();
    sqlite.exec('CREATE TABLE _hastabazaar_local_migrations(name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)');
    for (const recorded of [false, true]) {
      if (recorded) sqlite.prepare('INSERT INTO _hastabazaar_local_migrations VALUES (?, 1)').run(migration);
      for (const setting of ['off', 'on']) {
        const required = recorded || setting === 'on';
        for (const [name, sql] of Object.entries({
          original, grouped, adjustable, missing: '',
          alteredAdjustable: adjustable.replace(/BETWEEN 0 AND 10000\b/, 'BETWEEN 0 AND 10001'),
          alteredOriginal: original.replace('item.quantity BETWEEN 1 AND 1000', 'item.quantity BETWEEN 0 AND 1000'),
          alteredGrouped: grouped.replace('item.quantity BETWEEN 1 AND 1000', 'item.quantity BETWEEN 0 AND 1000'),
        })) {
          sqlite.exec('DROP TRIGGER IF EXISTS ' + trigger);
          if (sql) sqlite.exec(sql);
          const result = inspectCurrentRuntimeSchema(sqlite, { HASTABAZAAR_VARIANT_PRICING: setting });
          const valid = name === 'grouped' || name === 'adjustable' || (name === 'original' && !required);
          const context = `recorded=${recorded}, pricing=${setting}, trigger=${name}`;
          assert.equal(result.ready, valid, context);
          assert.deepEqual(result.missing, name === 'missing' ? [key] : [], context);
          assert.deepEqual(result.changed, !valid && name !== 'missing' ? [key] : [], context);
        }
      }
    }
  } finally { sqlite.close(); }
});

void test('the preview schema check accepts the complete pre-feature database and still requires historical guards', () => {
  const sqlite = historicalSchema();
  try {
    assert.equal(inspectCurrentRuntimeSchema(sqlite).ready, true);
    sqlite.exec('DROP TRIGGER first_cod_orders_update');
    assert.deepEqual(inspectCurrentRuntimeSchema(sqlite).missing, ['trigger:first_cod_orders_update']);
  } finally { sqlite.close(); }
});

void test('the preview schema check validates complete optional features and reports incomplete storage', () => {
  const sqlite = historicalSchema();
  try {
    // Model the installed storage independently on this disposable fixture.
    sqlite.exec(`ALTER TABLE shipping_jobs ADD COLUMN delivery_failure_reason TEXT DEFAULT NULL
      CHECK(delivery_failure_reason IN ('refused','not_reached','wrong_address','courier_problem','other'));
      ALTER TABLE products ADD COLUMN packed_weight_grams INTEGER DEFAULT NULL
      CHECK(packed_weight_grams IS NULL OR (typeof(packed_weight_grams)='integer' AND packed_weight_grams BETWEEN 50 AND 30000));`);
    assert.deepEqual(inspectCurrentRuntimeSchema(sqlite).missing, ['table:seller_parcel_weights']);
    sqlite.exec(`CREATE TABLE seller_parcel_weights(
      order_id TEXT NOT NULL REFERENCES orders(id), seller_id TEXT NOT NULL REFERENCES seller_profiles(id),
      weight_grams INTEGER NOT NULL CHECK(typeof(weight_grams)='integer' AND weight_grams BETWEEN 50 AND 30000),
      item_count INTEGER NOT NULL CHECK(typeof(item_count)='integer' AND item_count>0),
      recorded_by TEXT NOT NULL REFERENCES users(id), request_id TEXT NOT NULL CHECK(length(request_id) BETWEEN 1 AND 150),
      recorded_at INTEGER NOT NULL, PRIMARY KEY(order_id,seller_id));
      CREATE TABLE seller_staff_notes(
        id TEXT PRIMARY KEY NOT NULL, seller_id TEXT NOT NULL REFERENCES seller_profiles(id),
        author_user_id TEXT NOT NULL REFERENCES users(id), body TEXT NOT NULL CHECK(length(trim(body)) BETWEEN 1 AND 2000),
        created_at INTEGER NOT NULL, pinned INTEGER NOT NULL DEFAULT 0 CHECK(pinned IN (0,1)));
      CREATE INDEX seller_staff_notes_timeline ON seller_staff_notes(seller_id,created_at,id);`);
    for (const table of ['order_cancellation_events', 'order_cancellation_reviews']) {
      sqlite.exec(`ALTER TABLE ${table} ADD COLUMN cause TEXT DEFAULT NULL
        CHECK(cause IN ('seller','customer','courier','hastabazaar','payment'))`);
    }
    const result = inspectCurrentRuntimeSchema(sqlite);
    assert.equal(result.ready, true, JSON.stringify(result));
    sqlite.exec('DROP INDEX seller_staff_notes_timeline; CREATE INDEX seller_staff_notes_timeline ON seller_staff_notes (seller_id)');
    assert.deepEqual(inspectCurrentRuntimeSchema(sqlite).changed, ['index:seller_staff_notes_timeline']);
  } finally { sqlite.close(); }
});

void test('the optional COD table replacement requires its strengthened immutability guard', () => {
  const sqlite = historicalSchema();
  try {
    const objects = sqlite.prepare(`SELECT name, sql FROM sqlite_master
      WHERE tbl_name='first_cod_reviews' AND type IN ('index','trigger') AND sql IS NOT NULL`).all() as Array<{ name: string; sql: string }>;
    sqlite.exec(`PRAGMA legacy_alter_table=ON;
      ALTER TABLE first_cod_reviews RENAME TO original_cod;
      CREATE TABLE first_cod_reviews (
        order_id TEXT PRIMARY KEY NOT NULL REFERENCES orders(id),
        customer_id TEXT NOT NULL REFERENCES users(id),
        total_paisa INTEGER NOT NULL CHECK(typeof(total_paisa)='integer' AND total_paisa BETWEEN 0 AND 9007199254740991),
        status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','confirmed')),
        created_at INTEGER NOT NULL, confirmed_by TEXT REFERENCES users(id),
        confirmed_at INTEGER, reason TEXT, request_id TEXT UNIQUE,
        hold_source TEXT NOT NULL DEFAULT 'first_order' CHECK(hold_source IN ('first_order','customer_flag')),
        CHECK(hold_source='customer_flag' OR total_paisa>=500000),
        CHECK((status='pending' AND confirmed_by IS NULL AND confirmed_at IS NULL AND reason IS NULL AND request_id IS NULL)
          OR (status='confirmed' AND confirmed_by IS NOT NULL AND confirmed_at>=created_at
            AND length(trim(reason)) BETWEEN 8 AND 500 AND length(request_id) BETWEEN 1 AND 100)));
      DROP TABLE original_cod;
      PRAGMA legacy_alter_table=OFF;
      ALTER TABLE users ADD COLUMN cod_confirmation_required INTEGER NOT NULL DEFAULT 0 CHECK(cod_confirmation_required IN (0,1));`);
    for (const { sql } of objects) sqlite.exec(sql);
    assert.deepEqual(inspectCurrentRuntimeSchema(sqlite).changed, ['trigger:first_cod_review_immutable']);
    const previousGuard = objects.find(row => row.name === 'first_cod_review_immutable');
    assert.ok(previousGuard);
    sqlite.exec('DROP TRIGGER first_cod_review_immutable');
    sqlite.exec(previousGuard.sql.replace(' BEGIN', ' OR NEW.hold_source<>OLD.hold_source BEGIN'));
    const result = inspectCurrentRuntimeSchema(sqlite);
    assert.equal(result.ready, true, JSON.stringify(result));
  } finally { sqlite.close(); }
});

void test('occasion images stay optional until their storage is present', () => {
  const sqlite = historicalSchema();
  try {
    assert.equal(inspectCurrentRuntimeSchema(sqlite).ready, true);
    // Model the optional storage in memory without applying the owner migration.
    sqlite.exec(`CREATE TABLE occasion_media (
      id TEXT PRIMARY KEY,
      occasion_id TEXT REFERENCES occasions(id) ON DELETE RESTRICT,
      object_key TEXT NOT NULL UNIQUE,
      original_name TEXT NOT NULL,
      mime_type TEXT NOT NULL CHECK(mime_type='image/webp'),
      size_bytes INTEGER NOT NULL CHECK(size_bytes>0 AND size_bytes<=5242880),
      width INTEGER NOT NULL CHECK(width>0 AND width<=2400),
      height INTEGER NOT NULL CHECK(height>0 AND height<=1600),
      content_hash TEXT NOT NULL CHECK(length(content_hash)=64),
      created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      request_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      UNIQUE(created_by,request_id)
    );`);
    assert.deepEqual(inspectCurrentRuntimeSchema(sqlite).missing, [
      'index:idx_occasion_media_occasion',
      'table:occasion_image_assignments',
    ]);
    sqlite.exec(`CREATE INDEX idx_occasion_media_occasion ON occasion_media(occasion_id,id);
      CREATE TABLE occasion_image_assignments (
        occasion_id TEXT PRIMARY KEY REFERENCES occasions(id) ON DELETE RESTRICT,
        media_id TEXT UNIQUE REFERENCES occasion_media(id) ON DELETE RESTRICT,
        updated_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        updated_at INTEGER NOT NULL
      );`);
    const result = inspectCurrentRuntimeSchema(sqlite);
    assert.equal(result.ready, true, JSON.stringify(result));
  } finally { sqlite.close(); }
});

void test('a simulated preview accepts absent Fonepay storage and rejects a partial install', () => {
  const sqlite = historicalSchema();
  try {
    assert.equal(inspectCurrentRuntimeSchema(sqlite).ready, true);
    const migration = readFileSync(new URL('../drizzle/0173_fonepay_checkout.sql', import.meta.url), 'utf8');
    sqlite.exec(migration);
    assert.equal(inspectCurrentRuntimeSchema(sqlite).ready, true);
    sqlite.exec('DROP INDEX idx_fonepay_terminal_trace');
    assert.deepEqual(inspectCurrentRuntimeSchema(sqlite).missing, ['index:idx_fonepay_terminal_trace']);
  } finally { sqlite.close(); }
});

void test('the preview accepts the old and complete new approval guards and rejects a partial replacement', () => {
  const sqlite = historicalSchema(true);
  try {
    const name = 'parcel_cash_records_single_sa_insert';
    const original = sqlite.prepare('SELECT sql FROM sqlite_master WHERE type=\'trigger\' AND name=?').get(name)?.sql;
    assert.equal(typeof original, 'string');
    const directory = new URL('../drizzle/', import.meta.url);
    sqlite.exec(readFileSync(new URL('0174_single_super_admin_conflict_decisions.sql', directory), 'utf8'));
    if (readdirSync(directory).includes('0181_single_super_admin_reviews.sql')) {
      assert.equal(inspectCurrentRuntimeSchema(sqlite).ready, false);
      sqlite.exec(readFileSync(new URL('0181_single_super_admin_reviews.sql', directory), 'utf8'));
    }
    assert.equal(inspectCurrentRuntimeSchema(sqlite).ready, true);
    sqlite.exec('DROP TRIGGER ' + name);
    sqlite.exec(String(original));
    assert.deepEqual(inspectCurrentRuntimeSchema(sqlite).changed, ['trigger:' + name]);
  } finally { sqlite.close(); }
});

void test('company sale migration is optional as a whole and requires all new guards once started', () => {
  const sqlite = historicalSchema(true);
  const migration = (name:string) => readFileSync(new URL('../drizzle/' + name + '.sql', import.meta.url), 'utf8');
  try {
    sqlite.exec(migration('0177_managed_order_bank_deferral'));
    sqlite.exec(migration('0178_shop_invoices'));
    applyCurrentReviews(sqlite);
    const adjustable = readFileSync(new URL('../deployment/babal/price-additions/d1.sql', import.meta.url), 'utf8');
    sqlite.exec(adjustable);
    assert.equal(inspectCurrentRuntimeSchema(sqlite, {}).ready, true);
    // Simulate a previously issued invoice without creating a live order.
    sqlite.exec('UPDATE shop_invoice_counter SET last_number=1 WHERE id=1');
    const [first, ...rest] = migration('0179_company_sale_permits').split('--> statement-breakpoint');
    sqlite.exec(first);
    assert.equal(inspectCurrentRuntimeSchema(sqlite, {}).ready, false);
    sqlite.exec(rest.join('\n'));
    const result = inspectCurrentRuntimeSchema(sqlite, {});
    assert.equal(result.ready, true, JSON.stringify(result));
    assert.equal(sqlite.prepare('SELECT last_number FROM shop_invoice_counter').get()?.last_number, 1);
    for (const table of ['company_sale_permits', 'company_sale_revocations', 'company_sale_lines']) {
      assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM ' + table).get()?.n, 0);
    }
    assert.throws(() => sqlite.exec("INSERT INTO company_sale_lines VALUES ('missing','order','item',1)"),
      /company_sale_evidence_required/);
    sqlite.exec(adjustable);
    assert.deepEqual(inspectCurrentRuntimeSchema(sqlite, {}).changed, ['trigger:order_item_pricing_snapshot_insert']);
    sqlite.exec('DROP TRIGGER company_sale_item_locked');
    assert.deepEqual(inspectCurrentRuntimeSchema(sqlite, {}).missing, ['trigger:company_sale_item_locked']);
  } finally { sqlite.close(); }
});

void test('the preview accepts either complete company line key and rejects mixed guard versions or an incomplete copy', () => {
  const sqlite = historicalSchema(true);
  const migration = (name:string) => readFileSync(new URL('../drizzle/' + name + '.sql', import.meta.url), 'utf8');
  try {
    for (const name of ['0177_managed_order_bank_deferral', '0178_shop_invoices', '0179_company_sale_permits'])
      sqlite.exec(migration(name));
    applyCurrentReviews(sqlite);
    const inspect = () => inspectCurrentRuntimeSchema(sqlite, {});
    assert.equal(inspect().ready, true);
    const oldGuard = sqlite.prepare("SELECT sql FROM sqlite_master WHERE name='company_sale_line_source'").get()?.sql;
    assert.equal(typeof oldGuard, 'string');
    sqlite.exec(migration('0180_company_sale_replacement'));
    const complete = inspect();
    assert.equal(complete.ready, true, JSON.stringify(complete));
    sqlite.exec('CREATE TABLE company_sale_lines_0180(id TEXT)');
    assert.deepEqual(inspect().changed, ['table:company_sale_lines_0180']);
    sqlite.exec('DROP TABLE company_sale_lines_0180');
    sqlite.exec('DROP TRIGGER company_sale_line_source');
    sqlite.exec(String(oldGuard));
    assert.deepEqual(inspect().changed, ['trigger:company_sale_line_source']);
    sqlite.exec('DROP TRIGGER company_sale_replacement_update');
    assert.deepEqual(inspect().missing, ['trigger:company_sale_replacement_update']);
  } finally { sqlite.close(); }
});
