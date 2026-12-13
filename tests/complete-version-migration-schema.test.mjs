import { historicalSchema } from './helpers/historical-schema.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {mariaProtectedRevisionParity} from '../lib/operations/protected-revision-schema.mjs';
import {mariaLegacyProtectedTransitionSchema} from '../lib/operations/legacy-protected-transition-schema.mjs';
const source=await readFile(new URL('../drizzle/0153_complete_version_legacy_transitions.sql',import.meta.url),'utf8');
void test('153 native schema retains binary nullable snapshot proof and strict fingerprint shape',()=>{const sql=mariaLegacyProtectedTransitionSchema(source);assert.doesNotMatch(sql,/\bGLOB\b|NEW\.\w+ IS [rc]\./);assert.match(sql,/source_fingerprint NOT REGEXP BINARY '\[\^0-9a-f\]'/);assert.match(sql,/BINARY NEW\.original_operation_id<=>BINARY r\.operation_request_id/);assert.match(sql,/BINARY NEW\.observed_bank_reference<=>BINARY c\.original_bank_reference/);assert.match(sql,/source_snapshot_json LONGTEXT/);assert.match(sql,/FOR EACH ROW BEGIN/);assert.match(sql,/legacy_transition_retained/);});
void test('previously native-verified152 schema and recovery artifact remain byte-identical',async()=>{
 const {schema152,reset152}=await historicalSchema();
 assert.ok(reset152.subarray(-schema152.length).equals(schema152));
});

void test('new153 candidate preserves the entire previous schema prefix and adds only the new table/guards',async()=>{const {schema152:old,schema153:candidate}=await historicalSchema();const footer='SET FOREIGN_KEY_CHECKS = 1;\n';assert.ok(old.toString().endsWith(footer));const prefix=old.subarray(0,-Buffer.byteLength(footer));assert.ok(candidate.subarray(0,prefix.length).equals(prefix));assert.equal((candidate.toString().match(/CREATE TABLE complete_version_legacy_transitions/g)||[]).length,1);});

void test('153 task FK preserves the verified152 binary parent identity collation',()=>{assert.match(mariaLegacyProtectedTransitionSchema(source),/review_task_id VARCHAR\(191\) COLLATE utf8mb4_bin NOT NULL REFERENCES review_tasks\(id\)/);});

void test('153 observed bank snapshot retains supported legacy JSON beyond an identifier-sized column',()=>{assert.match(mariaLegacyProtectedTransitionSchema(source),/observed_bank_reference LONGTEXT/);});

void test('future native identity/bank counter conditions preserve all SQLite byte-sensitive NULL comparisons',async()=>{const authoritative=await readFile(new URL('../drizzle/0083_protected_change_holds.sql',import.meta.url),'utf8'),sql=mariaProtectedRevisionParity(authoritative);assert.match(sql,/NOT\(BINARY NEW\.legal_name<=>BINARY OLD\.legal_name\)/);assert.match(sql,/NOT\(BINARY NEW\.payout_account_reference<=>BINARY OLD\.payout_account_reference\)/);assert.equal((sql.match(/CREATE OR REPLACE TRIGGER/g)||[]).length,2);assert.equal((sql.match(/NOT\(BINARY NEW\./g)||[]).length,8);assert.doesNotMatch(sql,/SET identity_revision=\d|SET bank_revision=\d/);assert.throws(()=>mariaProtectedRevisionParity(authoritative.replace('NEW.legal_name IS NOT OLD.legal_name','NEW.legal_name = OLD.legal_name')),/Unmapped/);});

void test('paired153 appends only exact reviewed native counter replacements after the SQLite-equivalent table guards',async()=>{const old=await readFile(new URL('../drizzle/0083_protected_change_holds.sql',import.meta.url),'utf8'),paired=await readFile(new URL('../deployment/babal/mariadb-complete-version-legacy-transitions.sql',import.meta.url),'utf8');assert.equal(paired,mariaLegacyProtectedTransitionSchema(source)+'\n'+mariaProtectedRevisionParity(old));});
