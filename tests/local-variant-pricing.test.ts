import assert from 'node:assert/strict';
import test from 'node:test';
import { requireDatabase } from '../lib/db/d1';
import { getPublicOfferSet } from '../lib/products/public-offers';
import { inspectVariantPricingReadiness, variantPricingEnabled } from '../lib/products/variant-pricing';
import { localPreviewBindings } from '../lib/staging/local-preview-bindings';
import { publishedOfferFixture } from './helpers/public-offer-fixture';

const local = {HASTABAZAAR_RUNTIME_ENV: 'local_staging', NODE_ENV: 'development', APP_ORIGIN: 'http://localhost:3018'};
const enabled = {...local, HASTABAZAAR_VARIANT_PRICING: 'on'};
const index = 'refund_route_original_provider_reference';
const table = 'refund_route_simulation_events';

void test('only exact on in the checked local serve enables launch prices for approved offers', async () => {
  const f = await publishedOfferFixture();
  try {
    for (const setting of [undefined, '', 'off', 'ON']) {
      const vars = localPreviewBindings({...local, HASTABAZAAR_VARIANT_PRICING: setting}, 'serve');
      assert.equal(vars.HASTABAZAAR_VARIANT_PRICING, undefined);
      assert.equal(await variantPricingEnabled(requireDatabase({DB: f.db, ...vars})), false);
    }
    assert.deepEqual(localPreviewBindings(enabled, 'build'), {});
    assert.throws(() => localPreviewBindings({...enabled, APP_ORIGIN: 'https://example.test'}, 'serve'));
    const vars = localPreviewBindings(enabled, 'serve');
    assert.equal(vars.HASTABAZAAR_VARIANT_PRICING, 'on');
    const db = requireDatabase({DB: f.db, ...vars});
    assert.equal(await variantPricingEnabled(db), true);
    const base = (await getPublicOfferSet(f.db, f.productId))!.offers[0];
    const priced = (await getPublicOfferSet(db, f.productId))!.offers[0];
    assert.equal(priced.pricePaisa, base.pricePaisa + 8000);
  } finally { f.dispose(); }
});

void test('local pricing requires the exact reviewed company sale pricing trigger', async () => {
  const f = await publishedOfferFixture();
  try {
    const db = requireDatabase({DB: f.db, ...enabled});
    const name = 'order_item_pricing_snapshot_insert';
    const current = f.sqlite.prepare('SELECT sql FROM sqlite_schema WHERE name=?').get(name)!.sql as string;
    assert.match(current, /company-owned-v1/);
    assert.equal(await variantPricingEnabled(db), true);
    f.sqlite.exec('DROP TRIGGER ' + name);
    f.sqlite.exec(current.replaceAll('company-owned-v1', 'unreviewed-rule'));
    const result = await inspectVariantPricingReadiness(db);
    assert.equal(result.ready, false);
    assert.ok(result.missing.includes('pricing-schema:definitions'));
    await assert.rejects(() => getPublicOfferSet(db, f.productId), /Variant pricing is temporarily unavailable/);
  } finally { f.dispose(); }
});

void test('live local readiness checks the exact unique partial index and blocks catalogue reads on drift', async () => {
  const f = await publishedOfferFixture();
  try {
    const db = requireDatabase({DB: f.db, ...enabled});
    const original = f.sqlite.prepare('SELECT sql FROM sqlite_schema WHERE name=?').get(index)!.sql as string;
    assert.equal(await variantPricingEnabled(db), true);
    f.sqlite.exec('DROP INDEX ' + index);
    const blocked = async () => {
      const status = await inspectVariantPricingReadiness(db);
      assert.equal(status.ready, false);
      assert.ok(status.missing.includes('index:' + index));
      await assert.rejects(() => getPublicOfferSet(db, f.productId), /Variant pricing is temporarily unavailable/);
    };
    await blocked();
    for (const definition of [
      'INDEX NAME ON TABLE(route,provider_reference) WHERE sequence=1',
      'UNIQUE INDEX NAME ON TABLE(provider_reference,route) WHERE sequence=1',
      'UNIQUE INDEX NAME ON TABLE(route,provider_reference,sequence) WHERE sequence=1',
      'UNIQUE INDEX NAME ON TABLE(route,provider_reference)',
      'UNIQUE INDEX NAME ON TABLE(route,provider_reference) WHERE sequence=2',
    ]) {
      f.sqlite.exec('CREATE ' + definition.replace('NAME', index).replace('TABLE', table));
      await blocked();
      f.sqlite.exec('DROP INDEX ' + index);
    }
    f.sqlite.exec(original);
    assert.equal(await variantPricingEnabled(db), true);
    f.sqlite.exec('DROP TRIGGER priced_order_acceptance_delete');
    await assert.rejects(() => variantPricingEnabled(db), /temporarily unavailable/);
  } finally { f.dispose(); }
});
