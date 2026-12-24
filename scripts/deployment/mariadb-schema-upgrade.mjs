import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, fsyncSync, lstatSync, openSync, readFileSync, writeSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { convergenceColumns, upgradeCheckpoints } from './mariadb-upgrade-checkpoints.mjs';
import { pricingSchemaFindings, pricingSchemaReportSql, pricingSchemaSql, registeredPricingMigrations } from '../../lib/operations/pricing-schema-readiness.mjs';

const historicalRelease = 'hastabazaar-release-ci-45059021181-1';
const historicalManifestSha = 'ed82aaf857f26100233b83263f2814d11cf52f6a7c576954a8263530c28882cd';
const manifestPath = 'deployment/babal/release-manifest.json';
const convergencePath = 'deployment/babal/mariadb-retained-schema-convergence.sql';
const hex = /^[a-f0-9]{64}$/;
const sha256 = value => createHash('sha256').update(value).digest('hex');

function requireThat(condition, message) {
  if (!condition) throw new Error(message);
}

export function migrationSteps(manifest, phase) {
  const pricing = registeredPricingMigrations(manifest);
  if (phase === 'pricing') {
    requireThat(pricing.length > 0, 'This release has no verified pricing migration batch');
    return pricing.map((entry, index) => ({ ...entry, id: 'pricing-' + (index + 1), checkpoint: false }));
  }
  if (phase === 'core') {
    const core = pricing.length ? manifest.migrations.slice(0, -pricing.length) : manifest.migrations;
    const revised = core.length === 143;
    requireThat(revised || core.length === 142, 'Unexpected core manifest length');
    if (revised) requireThat(core[139].path === convergencePath &&
      core[140].path === 'deployment/babal/mariadb-check-parity.sql', 'Unexpected convergence position');
    return core.flatMap((entry, index) => {
      if (revised && index === 139) {
        requireThat(entry.usage === 'additive-maintenance', 'Unexpected convergence migration usage');
        return [{ ...entry, id: '139a', checkpoint: false }];
      }
      const position = index + (revised && index > 139 ? 0 : 1);
      if (position < 59 || position === 139) return [];
      requireThat(entry.usage === 'additive-maintenance', 'Unexpected core migration usage');
      return [{ ...entry, id: String(position), checkpoint: position === 137 }];
    });
  }
  requireThat(phase === 'owner', 'Use core, owner or pricing for --phase');
  const ownerCount = manifest.ownerAppliedMigrations.length;
  const fonepay = manifest.ownerAppliedMigrations[9];
  requireThat(ownerCount === 9 || ((ownerCount >= 10 && ownerCount <= 17) &&
    fonepay.path === 'deployment/babal/mariadb-fonepay-checkout.sql' &&
    fonepay.d1?.path === 'drizzle/0173_fonepay_checkout.sql' && fonepay.requiresWriterPause === true),
  'Unexpected owner manifest length or Fonepay migration');
  if (ownerCount >= 11) {
    const conflicts = manifest.ownerAppliedMigrations[10];
    requireThat(conflicts.path === 'deployment/babal/mariadb-single-super-admin-conflict-decisions.sql' &&
      conflicts.d1?.path === 'drizzle/0174_single_super_admin_conflict_decisions.sql' && conflicts.requiresWriterPause === true,
    'Unexpected owner migration 0174 or writer-pause requirement');
  }
  if (ownerCount >= 12) {
    const cutoff = manifest.ownerAppliedMigrations[11];
    requireThat(cutoff.path === 'deployment/babal/mariadb-manual-bank-transfer-cutoff.sql' &&
      cutoff.d1?.path === 'drizzle/0175_manual_bank_transfer_cutoff.sql' && cutoff.requiresWriterPause === true,
    'Unexpected owner migration 0175 or writer-pause requirement');
  }
  if (ownerCount >= 13) {
    const deferral = manifest.ownerAppliedMigrations[12];
    requireThat(deferral.path === 'deployment/babal/mariadb-managed-order-bank-deferral.sql' &&
      deferral.d1?.path === 'drizzle/0177_managed_order_bank_deferral.sql' && deferral.requiresWriterPause === true,
    'Unexpected owner migration 0177 or writer-pause requirement');
  }
  if (ownerCount >= 14) {
    const invoices = manifest.ownerAppliedMigrations[13];
    requireThat(invoices.path === 'deployment/babal/mariadb-shop-invoices.sql' &&
      invoices.d1?.path === 'drizzle/0178_shop_invoices.sql' && invoices.requiresWriterPause === true,
    'Unexpected owner migration 0178 or writer-pause requirement');
  }
  if (ownerCount >= 15) {
    const company = manifest.ownerAppliedMigrations[14];
    requireThat(company.path === 'deployment/babal/mariadb-company-sale-permits.sql' &&
      company.d1?.path === 'drizzle/0179_company_sale_permits.sql' && company.requiresWriterPause === true,
    'Unexpected owner migration 0179 or writer-pause requirement');
  }
  if (ownerCount >= 16) {
    const replacement = manifest.ownerAppliedMigrations[15];
    requireThat(replacement.path === 'deployment/babal/mariadb-company-sale-replacement.sql' &&
      replacement.d1?.path === 'drizzle/0180_company_sale_replacement.sql' && replacement.requiresWriterPause === true,
    'Unexpected owner migration 0180 or writer-pause requirement');
  }
  if (ownerCount === 17) {
    const reviews = manifest.ownerAppliedMigrations[16];
    requireThat(reviews.path === 'deployment/babal/mariadb-single-super-admin-reviews.sql' &&
      reviews.d1?.path === 'drizzle/0181_single_super_admin_reviews.sql' && reviews.requiresWriterPause === true,
    'Unexpected owner migration 0181 or writer-pause requirement');
  }
  return manifest.ownerAppliedMigrations.map((entry, index) => {
    // 0176 only adjusts D1 expression depth and has no MariaDB companion.
    const id = String(index >= 12 ? 165 + index : 164 + index).padStart(4, '0');
    requireThat(entry.d1.path.startsWith('drizzle/' + id + '_') &&
      entry.usage === 'owner-applied', 'Unexpected owner migration order or usage');
    return { ...entry, id };
  });
}

export function verifiedSql(data, expected, id) {
  requireThat(sha256(data) === expected, 'File fingerprint differs for ' + id);
  return data;
}

export function checkpointSql(sqlBytes) {
  // Retain the manifest-pinned 137 read predicates and stop before its first
  // DDL-building statement. Require the already-completed prerequisite branch.
  const source = sqlBytes.toString('utf8');
  const start = source.indexOf('DELIMITER $$');
  const end = source.indexOf(" SET @hb_bootstrap_ddl='';");
  requireThat(start >= 0 && end > start, 'Unknown position 137 checkpoint boundary');
  return source.slice(start, end) + `
 IF old_index_count<>0 OR new_index_count<>2 OR
   (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()
    AND ((TABLE_NAME='order_items' AND COLUMN_NAME IN ('commission_base_paisa','commission_rule_version','seller_agreement_version'))
      OR (TABLE_NAME='return_requests' AND COLUMN_NAME='original_seal_intact')
      OR (TABLE_NAME='seller_profiles' AND COLUMN_NAME='settlement_terms_reference')))<>5 THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='bootstrap_prerequisites_not_already_installed';
 END IF;
END$$
DELIMITER ;
`;
}

/** @type {(step: {id: string}) => unknown} */
const skipCapture = () => undefined;
/** @type {(step: {id: string}, values: unknown) => void} */
const skipVerify = () => {};

export function applySchema({ steps, approval, hosted, inspect, execute, record, capture = skipCapture, verify = skipVerify }) {
  requireThat(hex.test(approval.target) && hex.test(approval.before), 'Invalid approved fingerprint');
  if (hosted) {
    requireThat(Object.keys(approval.after ?? {}).length === steps.length &&
      steps.every(step => hex.test(approval.after?.[step.id])), 'Hosted apply requires every reviewed post-step fingerprint');
  }
  let expected = approval.before;
  for (const step of steps) {
    const before = inspect();
    requireThat(before.target === approval.target && before.schema === expected,
      'Target or before fingerprint differs at ' + step.id);
    const started = Date.now();
    const originalValues = capture(step);
    record({ event: 'started', id: step.id, before: before.schema });
    execute(step, approval.target);
    const after = inspect();
    requireThat(after.target === approval.target &&
      (!hosted || after.schema === approval.after[step.id]) &&
      (!step.checkpoint || after.schema === before.schema), 'Target or after fingerprint differs at ' + step.id);
    verify(step, originalValues);
    expected = after.schema;
    record({ event: 'finished', id: step.id, after: after.schema, elapsedMs: Date.now() - started });
  }
  return expected;
}

// Session-bound identity used immediately before the migration in that very
// same connection. No reconnect can send a later statement to another server.
const identitySql = 'SHA2(JSON_ARRAY(DATABASE(),@@hostname,@@port,@@socket,@@server_id,@@version,' +
  '@@sql_mode,@@foreign_key_checks,@@check_constraint_checks,@@lower_case_table_names),256)';

const schemaQueries = [
  ['SCHEMATA', 'SCHEMA_NAME', ["'database'", 'DEFAULT_CHARACTER_SET_NAME', 'DEFAULT_COLLATION_NAME']],
  ['TABLES', 'TABLE_SCHEMA', ["'table'", 'TABLE_NAME', 'TABLE_TYPE', 'ENGINE', 'ROW_FORMAT', 'TABLE_COLLATION']],
  ['COLUMNS', 'TABLE_SCHEMA', ["'column'", 'TABLE_NAME', 'COLUMN_NAME', 'ORDINAL_POSITION', 'COLUMN_TYPE',
    'IS_NULLABLE', 'COLUMN_DEFAULT', 'EXTRA', 'COLLATION_NAME', 'GENERATION_EXPRESSION']],
  ['STATISTICS', 'TABLE_SCHEMA', ["'index'", 'TABLE_NAME', 'INDEX_NAME', 'NON_UNIQUE', 'SEQ_IN_INDEX',
    'COLUMN_NAME', 'SUB_PART', 'COLLATION', 'INDEX_TYPE', 'IGNORED']],
  ['KEY_COLUMN_USAGE', 'TABLE_SCHEMA', ["'key-column'", 'TABLE_NAME', 'CONSTRAINT_NAME', 'COLUMN_NAME',
    'ORDINAL_POSITION', "IF(REFERENCED_TABLE_SCHEMA=DATABASE(),'@local',REFERENCED_TABLE_SCHEMA)",
    'REFERENCED_TABLE_NAME', 'REFERENCED_COLUMN_NAME', 'POSITION_IN_UNIQUE_CONSTRAINT']],
  ['REFERENTIAL_CONSTRAINTS', 'CONSTRAINT_SCHEMA',
    ["'foreign-key'", 'TABLE_NAME', 'CONSTRAINT_NAME', 'MATCH_OPTION', 'DELETE_RULE', 'UPDATE_RULE']],
  ['CHECK_CONSTRAINTS', 'CONSTRAINT_SCHEMA', ["'check'", 'TABLE_NAME', 'CONSTRAINT_NAME', 'CHECK_CLAUSE']],
  ['TRIGGERS', 'TRIGGER_SCHEMA', ["'trigger'", 'TRIGGER_NAME', 'EVENT_OBJECT_TABLE', 'ACTION_TIMING',
    'EVENT_MANIPULATION', 'ACTION_ORDER', 'ACTION_STATEMENT', 'SQL_MODE', 'COLLATION_CONNECTION',
    'CHARACTER_SET_CLIENT', 'DATABASE_COLLATION']],
  ['VIEWS', 'TABLE_SCHEMA', ["'view'", 'TABLE_NAME',
    "REPLACE(VIEW_DEFINITION,CONCAT(CHAR(96),DATABASE(),CHAR(96),'.'),'@local.')",
    'CHECK_OPTION', 'SECURITY_TYPE', 'CHARACTER_SET_CLIENT', 'COLLATION_CONNECTION']],
  ['ROUTINES', 'ROUTINE_SCHEMA', ["'routine'", 'ROUTINE_NAME']],
  ['EVENTS', 'EVENT_SCHEMA', ["'event'", 'EVENT_NAME']],
];
const catalogSql = schemaQueries.map(([table, column, fields]) =>
  'SELECT HEX(JSON_ARRAY(' + fields.join(',') + ')) FROM information_schema.' + table +
  ' WHERE ' + column + '=DATABASE()').join('\nUNION ALL\n') + ';\n';

function privateFile(file, label) {
  requireThat(isAbsolute(file ?? ''), 'Use an absolute path for ' + label);
  const metadata = lstatSync(file);
  requireThat(metadata.isFile() && (metadata.mode & 0o777) === 0o600 &&
    metadata.uid === process.getuid(), label + ' must be an owned regular file with mode 0600');
  return readFileSync(file);
}

export function clientProtocol(config, target) {
  const fields = new Map();
  let sectionSeen = false;
  for (const line of config.toString().split(/\r?\n/).map(line => line.trim())) {
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    if (line === '[client]' && !sectionSeen) {
      sectionSeen = true;
      continue;
    }
    const match = /^([a-z-]+)\s*=\s*(.+)$/.exec(line);
    requireThat(sectionSeen && match && ['user', 'password', 'host', 'port', 'socket', 'ssl-ca',
      'ssl-verify-server-cert', 'ssl'].includes(match[1]) && !fields.has(match[1]),
    'Use a single [client] section with only the documented connection options');
    fields.set(match[1], match[2]);
  }
  requireThat(fields.has('user'), 'The connection file must name an account');
  if (fields.has('socket')) {
    requireThat(isAbsolute(fields.get('socket')) && !fields.has('host') && !fields.has('port'),
      'Use an explicit local socket without host or port');
    return 'SOCKET';
  }
  const host = fields.get('host') ?? '';
  const port = Number(fields.get('port') ?? 3306);
  requireThat(/^[A-Za-z0-9.:-]+$/.test(host) && Number.isInteger(port) && port > 0 && port <= 65535,
    'Specify the database host and a valid port');
  const loopback = host === '127.0.0.1' || host === '::1';
  requireThat(target !== 'rehearsal' || loopback, 'Rehearsal requires a local socket or loopback');
  if (!loopback || target !== 'rehearsal') {
    requireThat(fields.get('ssl-verify-server-cert') === '1' && fields.get('ssl') === '1' &&
      isAbsolute(fields.get('ssl-ca') ?? ''), 'Hosted TCP requires TLS with a trusted CA and hostname verification');
  }
  return 'TCP';
}

function makeClient(config, target, database) {
  const protocol = clientProtocol(privateFile(config, 'Connection file'), target);
  return (sql, step = 'read-only check') => {
    const result = spawnSync('mariadb', [
      '--defaults-file=' + config, '--protocol=' + protocol, '--database=' + database,
      '--batch', '--raw', '--skip-column-names', '--skip-force', '--skip-reconnect',
      '--binary-mode', '--comments', '--local-infile=0', '--default-character-set=utf8mb4',
    ], { input: sql, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
      env: { PATH: process.env.PATH, LC_ALL: 'C' } });
    if (result.status !== 0) {
      const number = result.stderr?.match(/ERROR (\d+).*?(?: at line (\d+))?:/);
      throw new Error('MariaDB failed at ' + step + (number ? ' with error ' + number[1] +
        (number[2] ? ' at line ' + number[2] : '') : '') + '. Inspect privately before another attempt.');
    }
    return result.stdout.trimEnd();
  };
}

function identity(client, database) {
  const [observed, target, version, foreignKeys, checks] = client(
    'SELECT DATABASE(),' + identitySql + ',@@version,@@foreign_key_checks,@@check_constraint_checks;').split('\t');
  requireThat(observed === database && hex.test(target) && /^10\.11\.\d+.*MariaDB/i.test(version) &&
    foreignKeys === '1' && checks === '1', 'Check the intended MariaDB 10.11 target and active constraint checks');
  return target;
}

function inspectSchema(client, database, absentTriggers = []) {
  const target = identity(client, database);
  const rows = readOnTarget(client, target, catalogSql).split('\n').sort();
  const definitions = rows.map(row => JSON.parse(Buffer.from(row, 'hex').toString('utf8')));
  requireThat(definitions.some(row => row[0] === 'table') &&
    definitions.some(row => row[0] === 'trigger') &&
    definitions.every(row => !['routine', 'event'].includes(row[0]) &&
      !(row[0] === 'trigger' && row[6] == null) && !(row[0] === 'view' && row[2] == null)),
  'The schema fingerprint requires visible trigger and view definitions and no stored routines or events');
  requireThat(absentTriggers.length === 0 ||
    !definitions.some(row => row[0] === 'trigger' && absentTriggers.includes(row[1])),
    'The four new staging 0175 triggers must be absent from both starting catalogs');
  return { target, schema: sha256(rows.join('\n')) };
}

function readOnTarget(client, target, sql) {
  const output = client('START TRANSACTION READ ONLY;\nSELECT ' + identitySql + ';\n' + sql + '\nROLLBACK;');
  const newline = output.indexOf('\n');
  requireThat(newline > 0 && output.slice(0, newline) === target, 'Target changed during the metadata check');
  return output.slice(newline + 1);
}

function convergenceData(client, target) {
  return Object.fromEntries(Object.entries(convergenceColumns).flatMap(([table, columns]) => {
    const fields = columns.map(column => `SHA2(JSON_ARRAY(HEX(CAST(id AS BINARY)),HEX(CAST(\`${column}\` AS BINARY))),256)`);
    const [count, ...rows] = readOnTarget(client, target, `SELECT COUNT(*) FROM \`${table}\`;
      SELECT ${fields.join(',')} FROM \`${table}\` ORDER BY BINARY id;`).split('\n');
    const cells = rows.map(row => row.split('\t'));
    requireThat(count === String(cells.length) && cells.every(row => row.length === columns.length && row.every(value => hex.test(value))),
      'Could not capture original column values for ' + table);
    return columns.map((column, index) => [table + '.' + column, sha256(cells.map(row => row[index]).join('\n'))]);
  }));
}

function guardSession(target) {
  return `DELIMITER $$
BEGIN NOT ATOMIC
 IF NOT (${identitySql} <=> '${target}') THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='approved_schema_target_changed';
 END IF;
END$$
DELIMITER ;
`;
}

function schemaReport(manifest, includeInventory = false) {
  const generator = fileURLToPath(new URL('../generate-production-schema-check.mjs', import.meta.url));
  const format = includeInventory ? '--metadata-with-inventory-stdout' : '--metadata-only-stdout';
  const result = spawnSync(process.execPath, [generator, '--manifest', manifest, format],
    { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  const message = 'Could not build the pinned metadata report';
  requireThat(result.status === 0, message);
  const report = includeInventory ? JSON.parse(result.stdout) : { sql: result.stdout };
  requireThat(report.sql?.startsWith('-- MariaDB 10.11.'), message);
  return report;
}

function verifyPricingSchema(client, target, inventory) {
  const output = readOnTarget(client, target, pricingSchemaSql(inventory) + ';');
  const findings = pricingSchemaFindings(output.split('\n').map(row => {
    const [kind, objectName, matched] = row.split('\t');
    return { kind, objectName, matched: Number(matched) };
  }));
  requireThat(findings.ready, 'Pricing metadata is missing or different. Review the private pricing schema report.');
}

function assertStagingPriorHistory({
  target, before, coreRelease, pricingRelease, core, owner, pricing, stepIds, owner0173, owner0173Release, owner0174, owner0174Release,
}, through = 172) {
  const message = 'Invalid or incomplete prior staging journal chain';
  const releaseId = /^hastabazaar-release-[a-z0-9][a-z0-9-]*$/;
  requireThat(hex.test(target) && hex.test(before) && releaseId.test(coreRelease) && releaseId.test(pricingRelease), message);
  const phases = [['core', coreRelease, core, stepIds.core], ['owner', coreRelease, owner, stepIds.owner],
    ['pricing', pricingRelease, pricing, stepIds.pricing]];
  if (through >= 173) {
    requireThat(Array.isArray(owner0173) && releaseId.test(owner0173Release) &&
      owner0173Release !== coreRelease && owner0173Release !== pricingRelease, message);
    phases.push(['owner-staging-0173', owner0173Release, owner0173, ['0173']]);
  }
  if (through >= 174) {
    requireThat(Array.isArray(owner0174) && releaseId.test(owner0174Release) &&
      ![coreRelease, pricingRelease, owner0173Release].includes(owner0174Release), message);
    phases.push(['owner-staging-0174', owner0174Release, owner0174, ['0174']]);
  }
  let previous;
  for (const [phase, release, rows, ids] of phases) {
    const first = rows[0];
    requireThat(first?.event === 'phase' && first.release === release && first.phase === phase &&
      first.target === target, message);
    let cursor = 1;
    for (const id of ids) {
      const started = rows[cursor++];
      requireThat(started?.event === 'started' && started.id === id && hex.test(started.before) &&
        (previous === undefined || started.before === previous), message);
      if (id === '139a') {
        for (const [table, columns] of Object.entries(convergenceColumns)) {
          for (const column of columns) {
            const check = rows[cursor++];
            requireThat(check?.event === 'column-check' && check.id === id &&
              check.column === table + '.' + column && check.mismatches === 0, message);
          }
        }
      }
      if (id === '0173' || id === '0174' || Object.hasOwn(upgradeCheckpoints, id)) {
        const check = rows[cursor++];
        requireThat(check?.event === (id === '0174' ? 'schema-check' : 'data-check') && check.id === id && check.mismatches === 0, message);
      }
      const finished = rows[cursor++];
      requireThat(finished?.event === 'finished' && finished.id === id && hex.test(finished.after) &&
        Number.isSafeInteger(finished.elapsedMs) && finished.elapsedMs >= 0, message);
      if (id === '137') requireThat(finished.after === started.before, message);
      previous = finished.after;
    }
    const terminal = rows[cursor++];
    requireThat(terminal?.event === 'complete' && terminal.after === previous && cursor === rows.length, message);
  }
  requireThat(previous === before, message);
}

export function assertStaging0173PriorHistory(inputs) {
  assertStagingPriorHistory(inputs);
}

export function assertStaging0174PriorHistory(inputs) {
  assertStagingPriorHistory(inputs, 173);
}

export function assertStaging0175PriorHistory(inputs) {
  assertStagingPriorHistory(inputs, 174);
}

function assertStagingSchemaReport(output, phase, inventory, migration) {
  const message = 'Unexpected staging schema report; review the private metadata before proceeding';
  requireThat(phase === 'before' || phase === 'after', message);
  const expected = new Set(['core', 'pricing',
    ...Array.from({ length: Number(migration) - 163 }, (_, i) => String(164 + i).padStart(4, '0'))]);
  const scopes = new Set();
  const summaries = new Map();
  const missingDetails = new Set();
  const preexisting = new Map();
  const replacementTriggers = new Set();
  for (const [scope, kind, objectName] of inventory) {
    requireThat(expected.has(scope), message);
    if (scope === '0174') {
      requireThat(kind === 'trigger-exact' && !replacementTriggers.has(objectName), message);
      replacementTriggers.add(objectName);
    }
    scopes.add(scope);
    const key = JSON.stringify([scope, kind]);
    summaries.set(key, (summaries.get(key) ?? 0) + 1);
    if (phase === 'before' && scope === migration) {
      if (migration === '0175' && kind === 'table' && objectName === 'manual_payment_windows') preexisting.set(key, 1);
      else missingDetails.add(JSON.stringify([kind, objectName]));
    }
  }
  requireThat(scopes.size === expected.size, message);
  for (const line of output.split('\n')) {
    const fields = line.split('\t');
    const [scope, kind, objectName, required, matched, missing, unverified] = fields;
    requireThat(fields.length === 7 && unverified === '0', message);
    const beforeMigration = scope === migration && phase === 'before';
    if (objectName !== '') {
      requireThat(beforeMigration && required === 'NULL' && matched === 'NULL' && missing === '1' &&
        missingDetails.delete(JSON.stringify([kind, objectName])), message);
      continue;
    }
    const key = JSON.stringify([scope, kind]);
    requireThat(summaries.has(key) && required === String(summaries.get(key)) &&
      (beforeMigration
        ? matched === String(preexisting.get(key) ?? 0) && missing === String(Number(required) - Number(matched))
        : matched === required && missing === '0'), message);
    summaries.delete(key);
  }
  requireThat(summaries.size === 0 && missingDetails.size === 0, message);
}

export function assertStaging0173SchemaReport(output, phase, inventory) {
  assertStagingSchemaReport(output, phase, inventory, '0173');
}

export function assertStaging0174SchemaReport(output, phase, inventory) {
  assertStagingSchemaReport(output, phase, inventory, '0174');
}

const staging0175TriggerObjects = [
  'manual_payment_allocations.manual_allocation_buyer_deadline',
  'manual_payment_replacements.manual_payment_replacement_immutable',
  'manual_payment_replacements.manual_payment_replacement_retained',
  'manual_payment_windows.manual_window_strict_cutoff_immutable',
];

export function verifyStaging0175Preflight({ maintenance, reviewer, database, approval, report }) {
  const names = staging0175TriggerObjects.map(object => object.split('.')[1]);
  for (const client of [reviewer, maintenance]) {
    const metadata = inspectSchema(client, database, names);
    requireThat(metadata.target === approval.target && metadata.schema === approval.before,
      'Staging 0175 requires both catalogs to match the approved starting fingerprint');
  }

  // The generic report cannot distinguish a hidden trigger from an absent one.
  // Only this preflight has two complete catalogs pinned to the prior journal.
  const remaining = new Set(staging0175TriggerObjects);
  const count = String(remaining.size);
  const message = 'Unexpected staging schema report for the four new 0175 triggers';
  const output = readOnTarget(reviewer, approval.target, report.sql);
  let sawSummary = false;
  const reconciled = output.split('\n').map(line => {
    const [scope, kind, object] = line.split('\t');
    if (scope !== '0175' || kind !== 'trigger-exact') return line;
    if (object === '') {
      requireThat(!sawSummary && line === [scope, kind, '', count, '0', '0', count].join('\t'), message);
      sawSummary = true;
      return [scope, kind, '', count, '0', count, '0'].join('\t');
    }
    requireThat(remaining.delete(object) && line === [scope, kind, object, 'NULL', 'NULL', '0', '1'].join('\t'), message);
    return [scope, kind, object, 'NULL', 'NULL', '1', '0'].join('\t');
  });
  requireThat(sawSummary && remaining.size === 0, message);
  assertStagingSchemaReport(reconciled.join('\n'), 'before', report.inventory, '0175');
}

function verifyStaging0173Result(client, target, { sql, inventory }) {
  assertStaging0173SchemaReport(readOnTarget(client, target, sql), 'after', inventory);
  const proof = readOnTarget(client, target, `
SELECT CONCAT_WS(':', k.CONSTRAINT_NAME,k.COLUMN_NAME,k.REFERENCED_TABLE_NAME,k.REFERENCED_COLUMN_NAME,r.DELETE_RULE,r.UPDATE_RULE)
FROM information_schema.KEY_COLUMN_USAGE k
JOIN information_schema.REFERENTIAL_CONSTRAINTS r
  ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA AND r.TABLE_NAME=k.TABLE_NAME AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME
WHERE k.TABLE_SCHEMA=DATABASE() AND k.REFERENCED_TABLE_SCHEMA=DATABASE() AND k.TABLE_NAME='fonepay_checkout_intents'
ORDER BY k.CONSTRAINT_NAME,k.ORDINAL_POSITION;
SELECT COUNT(*) FROM fonepay_checkout_intents;`);
  requireThat(proof === 'fonepay_intent_order_fk:order_id:orders:id:RESTRICT:RESTRICT\n' +
    'fonepay_intent_payment_fk:payment_id:payments:id:RESTRICT:RESTRICT\n0',
  '0173 foreign keys or initial row count differ');
}

function manualTransferData(client, target) {
  return readOnTarget(client, target, `
SELECT COUNT(*), COALESCE(SUM(o.grand_total_paisa),0), COALESCE(SUM(w.amount_paisa),0),
  COALESCE(SUM(w.issued_at),0), COALESCE(SUM(w.deadline_at),0), COALESCE(SUM(w.buffer_end_at),0)
FROM manual_payment_windows w JOIN orders o ON o.id=w.order_id;
SELECT COUNT(*), COALESCE(SUM(amount_paisa),0) FROM manual_payment_allocations;
SELECT COUNT(*), COALESCE(SUM(amount_minor),0) FROM company_money_receipts;
SELECT COUNT(*), COALESCE(SUM(p.amount_paisa),0)
FROM payments p JOIN manual_payment_windows w ON w.order_id=p.order_id;`);
}

function verifyStaging0174OriginalTriggers(client, target, { sql }, inventory) {
  const triggers = [...sql.toString().matchAll(/^CREATE OR REPLACE TRIGGER ([a-zA-Z0-9_]+)\s+\w+\s+\w+\s+ON ([a-zA-Z0-9_]+)/gm)];
  const planned = new Set(triggers.map(([, name, table]) => table + '.' + name));
  const reported = new Set(inventory.filter(([scope]) => scope === '0174').map(([, , name]) => name));
  requireThat(planned.size > 0 && planned.size === triggers.length && planned.size === reported.size &&
    [...planned].every(name => reported.has(name)), 'Staging 0174 requires exact metadata for every replacement trigger');
  const names = triggers.map(([, name]) => "'" + name + "'").join(',');
  const current = readOnTarget(client, target, `
SELECT CONCAT(EVENT_OBJECT_TABLE,'.',TRIGGER_NAME)
FROM information_schema.TRIGGERS
WHERE TRIGGER_SCHEMA=DATABASE() AND ACTION_STATEMENT IS NOT NULL AND TRIGGER_NAME IN (${names});`);
  requireThat(current.split('\n').sort().join('\n') === [...planned].sort().join('\n'),
    'Staging 0174 requires all original replacement trigger definitions to be visible');
}

function stagingContinuationInputs({ values, target, database, release, file, manifest, approval, step, maintenance }) {
  const through = Number(step.id) - 1;
  const message = 'Staging ' + step.id + ' needs reviewed prior journal hashes, target and releases';
  const prior = approval.prior;
  requireThat(prior && hex.test(prior.target) && (target === 'rehearsal' || prior.target === approval.target), message);
  const journals = {};
  const phases = { core: 'core-journal', owner: 'owner-journal', pricing: 'pricing-journal' };
  if (through >= 173) phases.owner0173 = 'owner-0173-journal';
  if (through >= 174) phases.owner0174 = 'owner-0174-journal';
  for (const [phase, option] of Object.entries(phases)) {
    const bytes = privateFile(values[option], 'Prior ' + phase + ' journal');
    requireThat(sha256(bytes) === prior[phase + 'Sha256'], message);
    journals[phase] = bytes.toString().trim().split('\n').map(line => JSON.parse(line));
  }
  requireThat(![prior.coreRelease, prior.pricingRelease, prior.owner0173Release, prior.owner0174Release].includes(release), message);
  assertStagingPriorHistory({
    ...journals, target: prior.target, before: approval.before, coreRelease: prior.coreRelease,
    pricingRelease: prior.pricingRelease, owner0173Release: prior.owner0173Release, owner0174Release: prior.owner0174Release,
    stepIds: {
      core: migrationSteps(manifest, 'core').map(step => step.id),
      owner: migrationSteps(manifest, 'owner').slice(0, 9).map(step => step.id),
      pricing: migrationSteps(manifest, 'pricing').map(step => step.id),
    },
  }, through);
  const report = schemaReport(file, true);
  const reviewer = makeClient(values['read-only-credentials'], target, database);
  if (step.id === '0175') {
    verifyStaging0175Preflight({ maintenance, reviewer, database, approval, report });
  } else {
    const metadata = inspectSchema(reviewer, database);
    requireThat(metadata.target === approval.target && metadata.schema === approval.before,
      'Read-only staging target or starting fingerprint differs');
    assertStagingSchemaReport(readOnTarget(reviewer, approval.target, report.sql), 'before', report.inventory, step.id);
    if (step.id === '0174') verifyStaging0174OriginalTriggers(reviewer, approval.target, step, report.inventory);
  }
  return { reviewer, report };
}

function run() {
  const args = process.argv.slice(2);
  const staging = args.find(arg => /^apply-staging-017[345]$/.test(arg));
  const stagingOptions = staging ? ['owner-journal', 'pricing-journal', 'read-only-credentials'] : [];
  if (staging?.endsWith('0174') || staging?.endsWith('0175')) stagingOptions.push('owner-0173-journal');
  if (staging?.endsWith('0175')) stagingOptions.push('owner-0174-journal');
  const { values, positionals: [command, ...extra] } = parseArgs({
    allowPositionals: true,
    options: Object.fromEntries(['target', 'database', 'credentials', 'package-root', 'manifest-sha256', 'owner-root', 'phase',
      'approval', 'backup-receipt', 'journal', 'core-journal', ...stagingOptions].map(name => [name, { type: 'string' }])),
  });
  const stagingId = /^apply-staging-(017[345])$/.exec(command)?.[1];
  requireThat(!extra.length && (stagingId || ['report', 'fingerprint', 'apply'].includes(command)),
    'Use report, fingerprint, apply, apply-staging-0173, apply-staging-0174 or apply-staging-0175');
  const { target, credentials } = values;
  const phase = stagingId ? 'owner-staging-' + stagingId : values.phase;
  if (stagingId) requireThat(['staging', 'rehearsal'].includes(target) && values.phase === undefined &&
    values['manifest-sha256'] && values['read-only-credentials'] && values['read-only-credentials'] !== credentials,
  'Staging ' + stagingId + ' requires a staging or rehearsal target, a reviewed manifest and separate read-only credentials');
  const database = { production: 'hastabaz_marketplace', staging: 'hastabaz_staging',
    rehearsal: values.database }[target];
  requireThat(database && (target === 'rehearsal' ? /^hb_schema_rehearsal_[a-z0-9_]{1,40}$/.test(database) :
    ['production', 'staging'].includes(target) && !values.database), 'Use an explicit approved target');

  if (command === 'fingerprint') {
    console.log(JSON.stringify(inspectSchema(makeClient(credentials, target, database), database)));
    return;
  }
  const root = values['package-root'];
  requireThat(isAbsolute(root ?? ''), 'Use an absolute package root');
  const file = join(root, manifestPath);
  requireThat(phase !== 'pricing' || values['manifest-sha256'], 'Pricing requires the exact reviewed --manifest-sha256');
  const expectedManifest = values['manifest-sha256'] ?? historicalManifestSha;
  requireThat(hex.test(expectedManifest), 'Use a reviewed SHA-256 for --manifest-sha256');
  const manifest = JSON.parse(verifiedSql(readFileSync(file), expectedManifest, 'release manifest'));
  const release = manifest.release;
  requireThat(/^hastabazaar-release-[a-z0-9][a-z0-9-]*$/.test(release) &&
    (expectedManifest !== historicalManifestSha || release === historicalRelease), 'Unexpected release manifest');
  if (command === 'report') {
    const client = makeClient(credentials, target, database);
    const approvedTarget = identity(client, database);
    if (phase === 'pricing') migrationSteps(manifest, phase);
    const sql = phase === 'pricing' ? pricingSchemaReportSql(manifest.pricingSchema) + ';' : schemaReport(file).sql;
    const output = readOnTarget(client, approvedTarget, sql);
    requireThat(output.length > 0, 'MariaDB returned an empty metadata report');
    console.log('scope\tkind\tobjectName\trequiredCount\tmatchedCount\tmissingOrDifferentCount\tunverifiedCount');
    console.log(output);
    return;
  }

  const sqlRoot = phase === 'owner' || stagingId ? values['owner-root'] : root;
  requireThat(isAbsolute(sqlRoot ?? ''), 'Use an absolute path to the reviewed SQL root');
  const phaseSteps = migrationSteps(manifest, stagingId ? 'owner' : phase);
  const selectedSteps = stagingId ? phaseSteps.filter(step => step.id === stagingId) : phaseSteps;
  if (stagingId === '0173') requireThat(selectedSteps[0].id === stagingId &&
    selectedSteps[0].sha256 === '5d63f030ed2762af1eedc46a3de7ee42089df3edee52341477f3c76d3c54afca',
  'Staging 0173 requires the reviewed owner SQL pin');
  if (stagingId) requireThat(selectedSteps.length === 1 && selectedSteps[0].id === stagingId,
    'Staging continuation requires its reviewed owner SQL pin');
  if (!stagingId && target === 'staging' && phase === 'owner') requireThat(Number(phaseSteps.at(-1).id) < 174,
    'Use the matching guarded staging owner continuation for this package');
  const steps = selectedSteps.map(step => {
    requireThat(/^deployment\/babal\/mariadb-[a-z0-9-]+\.sql$/.test(step.path), 'Invalid companion name');
    const data = verifiedSql(readFileSync(join(sqlRoot, step.path)), step.sha256, step.id);
    return { ...step, sql: step.checkpoint ? checkpointSql(data) : data };
  });

  const approval = JSON.parse(privateFile(values.approval, 'Approval'));
  requireThat(approval.release === release && approval.phase === phase && approval.environment === target &&
    approval.writersPaused === true && hex.test(approval.backupSha256) &&
    sha256(privateFile(values['backup-receipt'], 'Verified backup receipt')) === approval.backupSha256,
  'Approval must match the release, target, phase, writer pause and verified backup receipt');
  if (stagingId && Number(stagingId) >= 174) requireThat(approval.manifestSha256 === expectedManifest &&
    approval.migrationSha256 === selectedSteps[0].sha256,
  'Staging continuation approval must pin the exact manifest and migration SHA-256 values');
  if (stagingId && target === 'staging') {
    const after = approval.after?.[stagingId];
    requireThat(typeof after === 'string' && hex.test(after) && Object.keys(approval.after).length === 1 &&
      (Number(stagingId) < 174 || after !== approval.before),
    'Hosted staging ' + stagingId + ' requires the reviewed after fingerprint');
  }
  if (phase === 'owner') {
    const rows = privateFile(values['core-journal'], 'Core journal').toString().trim().split('\n').map(line => JSON.parse(line));
    const first = rows[0];
    const last = rows.at(-1);
    requireThat(first.event === 'phase' && first.release === release && first.phase === 'core' &&
      first.target === approval.target && last.event === 'complete' && last.after === approval.before,
    'The owner batch requires a completed core journal for this target and fingerprint');
  }

  const client = makeClient(credentials, target, database);
  const guard = stagingId ? stagingContinuationInputs({
    values, target, database, release, file, manifest, approval, step: steps[0], maintenance: client,
  }) : null;
  if (guard) requireThat(readOnTarget(client, approval.target, 'SELECT CURRENT_USER();') !==
    readOnTarget(guard.reviewer, approval.target, 'SELECT CURRENT_USER();'),
  'Use different MariaDB accounts for review and maintenance');
  const journal = values.journal;
  requireThat(isAbsolute(journal ?? ''), 'Use a new absolute journal path');
  const fd = openSync(journal, 'wx', 0o600);
  const record = row => {
    writeSync(fd, JSON.stringify(row) + '\n');
    fsyncSync(fd);
  };
  try {
    record({ event: 'phase', release, phase, target: approval.target });
    const after = applySchema({
      steps, approval, hosted: target !== 'rehearsal', record,
      inspect: () => inspectSchema(client, database),
      execute: (step, expectedTarget) => {
        const start = step.checkpoint ? 'START TRANSACTION READ ONLY;\n' : '';
        const end = step.checkpoint ? '\nROLLBACK;\n' : '';
        client(Buffer.concat([Buffer.from(start + guardSession(expectedTarget)), Buffer.from(step.sql),
          Buffer.from(end)]), step.id);
      },
      capture: step => step.id === '139a' ? convergenceData(client, approval.target)
        : step.id === '0175' ? manualTransferData(client, approval.target) : undefined,
      verify: (step, originalValues) => {
        if (step.id === '0175') {
          requireThat(manualTransferData(client, approval.target) === originalValues &&
            readOnTarget(client, approval.target, `
SELECT COUNT(*) FROM manual_payment_replacements;
SELECT COUNT(*) FROM manual_payment_windows WHERE strict_cutoff_at IS NOT NULL;`) === '0\n0',
          '0175 history, deadlines, money totals or initial row counts differ');
          record({ event: 'data-check', id: step.id, mismatches: 0 });
        }
        if (guard) {
          if (step.id === '0173') verifyStaging0173Result(guard.reviewer, approval.target, guard.report);
          else assertStagingSchemaReport(readOnTarget(guard.reviewer, approval.target, guard.report.sql),
            'after', guard.report.inventory, step.id);
          record({ event: step.id === '0173' ? 'data-check' : 'schema-check', id: step.id, mismatches: 0 });
        }
        if (step.id === '139a') {
          const current = convergenceData(client, approval.target);
          for (const [column, original] of Object.entries(originalValues)) {
            requireThat(current[column] === original, 'Original column values differ at ' + column);
            record({ event: 'column-check', id: step.id, column, mismatches: 0 });
          }
        }
        const sql = upgradeCheckpoints[step.id];
        if (!sql) return;
        const mismatches = readOnTarget(client, approval.target, sql);
        requireThat(mismatches === '0', 'Data checkpoint differs at ' + step.id);
        record({ event: 'data-check', id: step.id, mismatches: 0 });
      },
    });
    if (phase === 'pricing') verifyPricingSchema(client, approval.target, manifest.pricingSchema);
    record({ event: 'complete', after });
    console.log('Verified ' + phase + ' phase. Review the private journal before advancing.');
  } finally {
    closeSync(fd);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    run();
  } catch (error) {
    console.error(error instanceof SyntaxError ? 'Invalid local JSON input' :
      error?.code ? 'Could not access a required local file or command' : error.message);
    process.exitCode = 1;
  }
}
