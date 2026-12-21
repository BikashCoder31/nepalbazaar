import assert from 'node:assert/strict';
import test from 'node:test';
import { ncmParcelPrice, ncmWeightTariff } from '../lib/delivery/ncm-weight-price';

const sample = { includedGrams: 1500, extraBpsPerKg: 5000, maxGrams: 15000 };

void test('only a complete private tariff enables weight pricing', () => {
  const parse = (value: unknown) => ncmWeightTariff({ HB_NCM_WEIGHT_TARIFF: value });
  assert.deepEqual(parse(JSON.stringify(sample)), sample);
  for (const bad of ['', '[]', 'null', '{', '{}', 'false', sample,
    ...[{ includedGrams: -1 }, { extraBpsPerKg: '5000' }, { maxGrams: 100 },
      { maxGrams: 31000 }, { includedGrams: 15.5 }, { maxGram: 10000 }, { extraBpsPerKg: 0 }]
      .map(overrides => JSON.stringify({ ...sample, ...overrides }))]) {
     assert.throws(() => parse(bad), /settings/);
  }
});

void test('charge for the whole parcel once and never round up a partial kilogram', () => {
  assert.equal(ncmParcelPrice(17000, 50, sample), 17000);
  assert.equal(ncmParcelPrice(17000, 1500, sample), 17000);
  assert.equal(ncmParcelPrice(17000, 1501, sample), 17008);
  assert.equal(ncmParcelPrice(17000, 1502, sample), 17017);
  assert.equal(ncmParcelPrice(17000, 2000, sample), 21250);
  assert.equal(ncmParcelPrice(17000, 2500, sample), 25500);
  assert.equal(ncmParcelPrice(17000, 15000, sample), 131750);
  for (const grams of [0, 1, 1500.5, 15001, NaN]) assert.throws(() => ncmParcelPrice(17000, grams, sample));
  for (const base of [-1, 0, 1.1, Infinity, Number.MAX_SAFE_INTEGER])
    assert.throws(() => ncmParcelPrice(base, 2500, sample));
});
