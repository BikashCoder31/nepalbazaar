import assert from 'node:assert/strict';
import test from 'node:test';
import mysql, { type Pool, type PoolOptions } from 'mysql2/promise';
import { createMariaDbPool } from '../lib/runtime/mariadb-pool';
import { env } from '../lib/runtime/node-bindings';
import { maintenanceResponse } from '../lib/operations/maintenance-response';

void test('MariaDB validates worker limits before connecting and always bounds the driver queue', () => {
  const original = mysql.createPool;
  const settings: PoolOptions[] = [];
  mysql.createPool = ((options: PoolOptions) => {
    settings.push(options);
    return {} as Pool;
  }) as typeof original;
  try {
    for (const invalid of ['', '0', '-1', '2.5', '3e1', 'NaN', 'Infinity', '33', '9'.repeat(18)]) {
      assert.throws(() => createMariaDbPool({}, invalid), /DB_POOL_SIZE/);
    }
    assert.equal(settings.length, 0);
    for (const limit of ['0', '-1', '129', '1e2', '1.2', '', 'Infinity']) {
      assert.throws(() => createMariaDbPool({}, '4', limit), /DB_STATEMENT_CACHE_LIMIT/);
    }
    assert.equal(settings.length, 0);
    for (const size of [undefined, '1', '32']) {
      createMariaDbPool({ connectionLimit: 0, queueLimit: 0, waitForConnections: false }, size);
    }
    assert.deepEqual(settings.map(s => s.connectionLimit), [4, 1, 32]);
    assert.ok(settings.every(s => s.waitForConnections === true && s.queueLimit === 544));
    assert.ok(settings.every(s => s.maxPreparedStatements === 64));
    createMariaDbPool({}, '3', '24');
    assert.equal(settings.at(-1)?.maxPreparedStatements, 24);
  } finally {
    mysql.createPool = original;
  }
});

void test('a full standalone queue leaves transaction headroom and releases capacity on success and error', async () => {
  const keys = ['DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD', 'DB_POOL_SIZE'];
  const saved = keys.map(key => process.env[key]);
  const original = mysql.createPool;
  const events: string[] = [];
  let resume!: () => void;
  const gate = new Promise<void>(resolve => { resume = resolve; });
  let admitted = 0;
  mysql.createPool = ((options: PoolOptions) => {
    assert.equal(options.connectionLimit, 4);
    assert.equal(options.queueLimit, 544);
    assert.equal(options.jsonStrings, true);
    return {
      async execute(sql: string) {
        admitted++;
        await gate;
        if (sql === 'SELECT bad') throw new Error('fictional query failure');
        return [[{ ok: 1 }], []];
      },
      async getConnection() {
        return {
          async query(sql: string) { events.push(sql); },
          async beginTransaction() { events.push('begin'); },
          async execute(sql: string) { events.push(sql); return [[{ ok: 1 }], []]; },
          async commit() { events.push('commit'); },
          async rollback() { events.push('rollback'); },
          release() { events.push('release'); },
        };
      },
    } as unknown as Pool;
  }) as typeof original;
  try {
    Object.assign(process.env, { DB_HOST: 'unused.invalid', DB_PORT: '3306', DB_NAME: 'fixture', DB_USER: 'fixture', DB_PASSWORD: 'fixture' });
    delete process.env.DB_POOL_SIZE;
    const db = env.DB;
    const read = () => db.prepare('SELECT 1 AS ok').first();
    const busy = { code: 'DB_POOL_BUSY' };
    const first = Array.from({ length: 512 }, read);
    await assert.rejects(read(), busy);
    const page = await maintenanceResponse(db, new Request('https://shop.test/', {
      headers: { Accept: 'text/html' },
    }), '/');
    assert.equal(page?.status, 503);
    assert.equal(page.headers.get('Retry-After'), '60');
    assert.equal(page.headers.get('Cache-Control'), 'no-store');
    assert.match(await page.text(), /Please try again in a moment/);
    assert.equal(admitted, 512);
    await db.batch([db.prepare('SELECT 2'), db.prepare('SELECT 3')]);
    assert.deepEqual(events, ['SET TRANSACTION ISOLATION LEVEL READ COMMITTED', 'begin', 'SELECT 2', 'SELECT 3', 'commit', 'release']);
    resume();
    await Promise.all(first);
    await assert.rejects(db.prepare('SELECT bad').first(), /fictional query failure/);
    await Promise.all(Array.from({ length: 512 }, read));
    assert.equal(admitted, 1025);
  } finally {
    resume();
    mysql.createPool = original;
    keys.forEach((key, index) => {
      if (saved[index] === undefined) delete process.env[key];
      else process.env[key] = saved[index];
    });
  }
});
