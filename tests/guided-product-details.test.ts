import assert from 'node:assert/strict';
import test from 'node:test';
import { convertSizeMeasurements, defaultNewProductCondition, handmadeColourNote, optionDetailNames, readSizeMeasurements, renameSizeGuideEntries, writeSizeMeasurements, updateSizeGuide, withHandmadeColourNote } from '../lib/products/guided-product-details';

void test('guided drafts default new goods and preserve an existing condition', () => {
  assert.deepEqual(defaultNewProductCondition({ nameEn: 'Sample cup' }), { nameEn: 'Sample cup', condition: 'new' });
  const retained = { nameEn: 'Earlier draft', condition: 'display' };
  assert.equal(defaultNewProductCondition(retained), retained);
});

void test('colour variation and measurements use readable existing answers without losing older text', () => {
  const original = 'Celadon and cream · matte finish';
  assert.equal(withHandmadeColourNote(withHandmadeColourNote(original, true), false), original);
  assert.equal(withHandmadeColourNote(original, true), `${original}\n${handmadeColourNote}`);

  const size = readSizeMeasurements('Across the rim: 7 cm\nHeight 8 cm · Holds 150 ml');
  assert.deepEqual(size, { height: '8', capacity: '150', notes: 'Across the rim: 7 cm' });
  assert.equal(writeSizeMeasurements({ ...size, width: '8.5' }), 'Height 8 cm · Width 8.5 cm · Holds 150 ml\nAcross the rim: 7 cm');
  assert.equal(updateSizeGuide('Small: Height 8 cm\nMeasure from the rim.', 'Large', 'Height 10 cm'),
    'Small: Height 8 cm\nMeasure from the rim.\nLarge: Height 10 cm');
});

void test('size measurements round-trip the chosen unit and preserve capacity and notes during conversion', () => {
  const measurements = readSizeMeasurements('Height 8 in · Width 12 in · Holds 150 ml · Measure flat.');
  assert.deepEqual(measurements, { height: '8', width: '12', capacity: '150', lengthUnit: 'in', notes: 'Measure flat.' });
  const converted = convertSizeMeasurements(measurements, 'cm');
  assert.equal(writeSizeMeasurements(converted, ' · '), 'Height 20.32 cm · Width 30.48 cm · Holds 150 ml · Measure flat.');
  assert.deepEqual(convertSizeMeasurements(converted, 'in'), measurements);
  assert.equal(writeSizeMeasurements(convertSizeMeasurements(readSizeMeasurements('Width 1 ft'), 'mm')), 'Width 304.8 mm');
  assert.equal(writeSizeMeasurements(convertSizeMeasurements(readSizeMeasurements('Depth 2.5 m'), 'cm')), 'Depth 250 cm');
});

void test('removing the last option value clears its derived name and keeps other detail text', () => {
  const red = { id: 'colour', label: 'Colour', values: [{ id: 'red', label: 'Red' }] };
  const cleared = { ...red, values: [] };
  assert.equal(optionDetailNames([red], [cleared], 'colour', `Red\n${handmadeColourNote}`), handmadeColourNote);
  assert.equal(optionDetailNames([red], [cleared], 'colour', 'Hand-painted glaze'), 'Hand-painted glaze');
  assert.equal(optionDetailNames([red], [], 'colour', `Red\n${handmadeColourNote}`), `Red\n${handmadeColourNote}`);
});

void test('renamed size keeps its measurements under the new name', () => {
  const size = { id: 'size', label: 'Size', values: [{ id: 'small', label: 'Small' }] };
  const renamed = { ...size, values: [{ id: 'small', label: 'Small (16 × 10 cm)' }] };
  const guide = 'Small: Width 16 cm · Height 10 cm\nHow to measure: Lay it flat.\nActual sizes can vary.';
  assert.equal(renameSizeGuideEntries([size], [renamed], guide), guide.replace('Small:', 'Small (16 × 10 cm):'));
});
