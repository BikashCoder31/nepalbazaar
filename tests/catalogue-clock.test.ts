import assert from 'node:assert/strict';
import test from 'node:test';
import { catalogueClock } from '../lib/products/catalogue-clock';
import { publicProductVisibility } from '../lib/products/eligibility';
import { publicCatalogueQuery } from '../lib/products/public-catalogue-query';
import { publicSellingIdentityColumns } from '../lib/products/selling-identity';
import { publicProfileEligibility } from '../lib/sellers/public-profile-workflow';
import { bindCatalogueClock } from '../lib/runtime/mariadb-catalogue-clock';
import { translateSqliteSql } from '../lib/runtime/node-bindings';
import { publishedOfferFixture } from './helpers/public-offer-fixture';

void test('catalogue clock keeps parameters in place and leaves SQL data and comments alone', () => {
  const quoted = [
    "'? /*hb-ms*/123'", "'it''s ?'", '"?"', '`?`', '/* ignore ? */', '-- ?\n', '# ?\n',
  ].join(' ');
  const query = `SELECT ?,${catalogueClock(0)},${quoted},?,${catalogueClock(Number.MAX_SAFE_INTEGER)},?`;
  const before = ['first', null, 'last'];
  const bound = bindCatalogueClock(query, before);
  assert.equal(bound.sql, `SELECT ?,CAST(? AS SIGNED),${quoted},?,CAST(? AS SIGNED),?`);
  assert.deepEqual(bound.bindings, ['first', 0, null, Number.MAX_SAFE_INTEGER, 'last']);
  assert.deepEqual(before, ['first', null, 'last']);
  assert.throws(() => bindCatalogueClock(query, []), /Missing catalogue binding/);
  assert.throws(() => bindCatalogueClock(query, [...before, 1]), /Unexpected catalogue binding/);
  for (const n of [-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => catalogueClock(n), /Invalid catalogue observation time/);
  }
  const write = `UPDATE t SET observed_at=${catalogueClock(50)} WHERE id=?`;
  assert.deepEqual(bindCatalogueClock(write, [7]), { sql: write, bindings: [7] });
});

void test('a new observation time reuses the same native catalogue, maker and media statements', async () => {
  const f = await publishedOfferFixture();
  try {
    const render = async (now: number) => {
      const view = await publicCatalogueQuery(f.db, now);
      const visible = publicProductVisibility('products', now);
      const statements = [
        view.withClause + ' SELECT ' + publicSellingIdentityColumns(now) + ', ' + view.price() +
          ', ' + view.purchasable() + ' FROM products JOIN seller_profiles ON seller_profiles.id=products.seller_id' +
          ' WHERE products.id=? AND ' + visible,
        'SELECT id FROM seller_profiles WHERE ' + publicProfileEligibility('seller_profiles.id', now) +
          ' AND EXISTS(SELECT 1 FROM products WHERE products.seller_id=seller_profiles.id AND ' + visible + ') AND id=?',
        'SELECT id FROM products WHERE id=? AND ' + visible,
      ];
      return statements.map(sql => {
        const native = bindCatalogueClock(translateSqliteSql(sql), [f.productId]);
        assert.ok(!native.sql.includes(String(now)) && !native.sql.includes('/*hb-ms*/'));
        assert.ok(native.bindings.includes(now));
        assert.deepEqual(native.bindings.filter(value => value !== now), [f.productId]);
        return native.sql;
      });
    };
    const start = Date.now();
    const first = await render(start);
    for (const delta of [1, 20, 1234, 60001]) assert.deepEqual(await render(start + delta), first);
  } finally { f.dispose(); }
});
