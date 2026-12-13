import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const root = new URL('../../', import.meta.url);
const footer = 'SET FOREIGN_KEY_CHECKS = 1;\n';
const asset = name => readFile(new URL('deployment/babal/mariadb-' + name + '.sql', root), 'utf8');
const digest = data => createHash('sha256').update(data).digest('hex');

// The release tests also run on clean checkouts without a developer's test
// artifacts. Verify any retained files and independently rebuild the inputs
// from checked-in SQL. No database, archive or generated file is modified.
export async function retainedFile(path) {
  try {
    return await readFile(new URL('.test-artifacts/' + path, root));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

async function checked(path, sql, expected) {
  const bytes = Buffer.from(sql);
  assert.equal(digest(bytes), expected, path);
  const retained = await retainedFile(path);
  if (retained) assert.equal(digest(retained), expected, path);
  return bytes;
}

export async function historicalSchema() {
  const original = await asset('schema');
  const recovery = await asset('reset-empty-import');
  const start = 't30/ownership-maria-candidate/';
  const schema152 = await checked(start + 'mariadb-schema.sql', original,
    '70f52749d19f5ec87375f897c8d50c8c040e09bfa20a6f36184c3399e49791e8');
  const reset152 = await checked(start + 'mariadb-reset-empty-import.sql', recovery,
    '2525fc6c7748e012d5e2b43ed2e5d5efa8e8ffeaf79a5a4f71e97a73782d5898');
  const freeze = await retainedFile(start + 'freeze.json');
  if (freeze) {
    const recorded = JSON.parse(freeze.toString());
    assert.equal(digest(schema152), recorded.schemaSha256);
    assert.equal(digest(reset152), recorded.resetSha256);
  }

  const append = async (sql, name) => {
    assert.ok(sql.endsWith(footer));
    return sql.slice(0, -footer.length) + (await asset(name)).trim().replaceAll('\r\n', '\n') + '\n' + footer;
  };
  const legacy = 't33/legacy-transition-candidate-v5/';
  const v153 = await append(original, 'complete-version-legacy-transitions');
  const schema153 = await checked(legacy + 'mariadb-schema.sql', v153,
    '27b50a85e8afd035565a238fb15f0e6a1411b0c8293f403930ad914e8a75ad56');
  const reset153 = await checked(legacy + 'mariadb-reset-empty-import.sql',
    await append(recovery.replace('DROP TABLE IF EXISTS `file_health_incident_links`;',
      'DROP TABLE IF EXISTS `complete_version_legacy_transitions`;\n$&'), 'complete-version-legacy-transitions'),
    'fd37ca2739cfdf7abbeea2af236eabcb9260f642b7f1ad6627df5db00dbec3e2');
  const v154 = await append(v153, 'native-public-feedback-defaults');
  const v155 = await append(v154, 'product-orderable-price-history');
  const schema155 = await checked('t35/price-history-schema-astra-20261104/candidate-v6/mariadb-schema.sql', v155,
    '53c2b2ec52a2abf120056051ef3e276dad409e9243942785c1f2615b1dfe5621');
  const v156 = await append(v155, 'native-form-health');
  const schema156 = await checked('t35/native-health-schema-astra-20261104/candidate-v3/mariadb-schema.sql', v156,
    'eda83b438b617d1ef97e3d9fcbdf42bc30613995c0dd4adcc2e1f7905b618c52');
  const prerequisites = await checked('t35/bootstrap-prerequisites-candidate-20261105-v1/mariadb-schema.sql',
    v156 + '\n' + await asset('bootstrap-prerequisites'),
    'dd751ebe5fe7b0894a96c49646c7d8e413da31137add3dffea3c4461874a18b8');
  return { schema152, reset152, schema153, reset153, schema155, schema156, prerequisites };
}

// Commit 969193aa creates the replacement index before removing the old one.
// Check that exact statement order, then compare every other byte with history.
export function historicalIndexOrder(input) {
  const drop = 'DROP INDEX idx_seller_profile_media_kind ON seller_profile_media;';
  const create = 'CREATE INDEX seller_profile_media_history ON seller_profile_media(seller_id,kind,uploaded_at,id);';
  const ordered = '-- The retained seller foreign key uses the old index until this one exists.\n' + create + '\n\n' + drop;
  const blocks = input.toString().split(ordered);
  assert.equal(blocks.length, 2, 'The seller media foreign key needs a replacement index first');
  return Buffer.from(blocks.join(drop + '\n\n' + create));
}

export async function verifyHistoricalRecovery(bytes) {
  // Recorded in docs/superpowers/plans/2026-11-05-T33-bootstrap-prerequisites-native-astra.md.
  return checked('t35/native-health-schema-astra-20261104/candidate-v3/mariadb-reset-empty-import.sql',
    bytes, 'f71cbde53af46afe3156b2d4df3391c11a1c47590360c23faa41c0ea8b1ffdd3');
}
