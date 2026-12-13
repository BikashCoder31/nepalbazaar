import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { readPrivateStamp } from '../lib/documents/private-stamp';

void test('an optional private seal must be the exact approved image', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stamp-test-'));
  const path = join(dir, 'image.json');
  assert.equal(readPrivateStamp(undefined), undefined);
  assert.equal(readPrivateStamp('image.json'), undefined);
  assert.equal(readPrivateStamp(dir), undefined);
  assert.equal(readPrivateStamp(path), undefined);
  writeFileSync(path, JSON.stringify({ mimeType: 'image/png', base64: Buffer.from('arbitrary image').toString('base64') }));
  assert.equal(readPrivateStamp(path), undefined);
});
