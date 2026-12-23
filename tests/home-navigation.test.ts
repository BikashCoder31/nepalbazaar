import assert from 'node:assert/strict';
import test from 'node:test';
import {
  invalidateHomepageNavigation, listHomepageCategories, listHomepageOccasions,
} from '../lib/catalog/home-navigation';
import { listActiveCategories, listPublicDiscoveryCategories } from '../lib/db/repositories/products';
import { saveTaxonomy } from '../lib/db/repositories/catalog-admin';
import { categoryMediaDb } from './helpers/category-media-db';

void test('home shares only short-lived public links on one database and forgets failures and invalidated requests', async t => {
  t.mock.timers.enable({apis:['Date'], now:100_000});
  let reads = 0;
  let fail = false;
  function directory(name: string) {
    return {
      dialect: 'mariadb',
      prepare() {
        reads++;
        return {async all() {
          if (fail) throw new Error('Failed read');
          return {results:[{id:name, nameEn:name}]};
        }};
      },
    } as unknown as D1Database;
  }
  const first = directory('First');
  const second = directory('Second');
  const [a, b] = await Promise.all([listHomepageCategories(first), listHomepageCategories(first)]);
  assert.deepEqual(a, b);
  assert.equal(reads, 1);
  assert.equal((await listHomepageCategories(second))[0].nameEn, 'Second');
  await listHomepageOccasions(first);
  assert.equal(reads, 3);
  t.mock.timers.tick(2999);
  await listHomepageCategories(first);
  assert.equal(reads, 3);
  t.mock.timers.tick(1);
  fail = true;
  await assert.rejects(listHomepageCategories(first), /Failed read/);
  fail = false;
  const oldRead = listHomepageCategories(first);
  invalidateHomepageNavigation(first);
  await oldRead;
  await listHomepageCategories(first);
  assert.equal(reads, 6);
});

void test('saving category visibility clears the home links and keeps shop and seller choices in sync', async () => {
  const f = await categoryMediaDb();
  try {
    f.sqlite.exec(`
      INSERT INTO users(id,email,display_name,status,created_at,updated_at)
        VALUES ('staff','staff@example.invalid','Fictional staff','active',1,1);
      INSERT INTO user_roles(user_id,role,assigned_at) VALUES ('staff','super_admin',1);
      INSERT INTO form_config_versions(id,form_id,version,status,config_json,reason,created_by,created_at,updated_by,updated_at,published_by,published_at,last_request_id)
        VALUES ('v1','staff.catalog',1,'published','{"formId":"staff.catalog","fields":[]}','Fixture','staff',1,'staff',1,'staff',1,'config');
      INSERT INTO categories(id,slug,name_en,is_active,sort_order,created_at,updated_at)
        VALUES ('crafts','crafts','Crafts',1,5,1,1);
    `);
    // Use the pooled navigation path only for its portable public SELECT.
    // The staff workflow runs the real SQLite fixture's permission checks.
    const db = Object.assign(f.db, { dialect: 'sqlite' });
    const visible = async (expected: boolean) => {
      db.dialect = 'mariadb';
      const home = await listHomepageCategories(db);
      db.dialect = 'sqlite';
      for (const rows of [home, await listPublicDiscoveryCategories(db), await listActiveCategories(db)]) {
        assert.equal(rows.some(row => row.id === 'crafts'), expected);
      }
    };
    await visible(true);
    for (const [isActive, now] of [[false, 2], [true, 3]] as const) {
      const requestId = 'fictional-visibility-' + now;
      await saveTaxonomy(db, {
        kind:'category', id:'crafts', actorId:'staff', expectedUpdatedAt:now - 1, now, requestId,
        input:{slug:'crafts', nameEn:'Crafts', isActive, sortOrder:5},
        form:{requestId, versionId:'v1', answers:{formId:'staff.catalog', version:1, answers:[]}},
      });
      await visible(isActive);
    }
  } finally {
    f.dispose();
  }
});
