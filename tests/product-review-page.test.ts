import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { publishedReviewPage } from '../lib/db/repositories/customers';

void test('product rating includes reviews beyond the page, excludes pending reviews and reads once', async () => {
  const sqlite = new DatabaseSync(':memory:');
  let reads = 0;
  const db = { prepare(sql: string) {
    reads++;
    const statement = sqlite.prepare(sql);
    return { bind(...args: SQLInputValue[]) { return { all: async () => ({ results: statement.all(...args) }) }; } };
  } } as unknown as D1Database;
  try {
    sqlite.exec(`CREATE TABLE users (id TEXT,display_name TEXT);
      CREATE TABLE product_reviews (id TEXT,product_id TEXT,customer_id TEXT,rating INTEGER,title TEXT,body TEXT,status TEXT,created_at INTEGER);
      INSERT INTO users VALUES ('buyer','Buyer');
      INSERT INTO product_reviews VALUES
      ('old','cup','buyer',3,NULL,'Older','published',1),
      ('new','cup','buyer',4,NULL,'Newer','published',2),
      ('private','cup','buyer',1,NULL,'Private','pending',3),
      ('other','tray','buyer',5,NULL,'Other','published',4);`);
    const page = await publishedReviewPage(db, 'cup', 1);
    assert.equal(reads, 1);
    assert.deepEqual(page.rating, { count: 2, average: 3.5 });
    assert.deepEqual(page.reviews, [{id:'new',rating:4,title:null,body:'Newer',customerName:'Buyer',createdAt:2}]);
    assert.deepEqual(await publishedReviewPage(db, 'unrated'), { reviews: [], rating: { count: 0, average: null } });
  } finally { sqlite.close(); }
});
