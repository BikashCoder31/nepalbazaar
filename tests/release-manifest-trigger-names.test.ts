import assert from 'node:assert/strict';
import { copyReleaseManifestInputs } from './helpers/copy-release-manifest-inputs';
import {execFile} from 'node:child_process';
import {mkdtemp,mkdir,readdir,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import test from 'node:test';

void test('release manifest records actual guarded trigger names for native readiness',async()=>{
 const root=await mkdtemp(join(tmpdir(),'hb-manifest-trigger-names-'));
 try{
  await copyReleaseManifestInputs(root);
  // A checked-in generated manifest may predate a newly added migration.
  // Build this isolated fixture from the available SQL sources instead.
  const sqlSources=await readdir(new URL('../deployment/babal/',import.meta.url),{recursive:true});
  for(const path of sqlSources.filter(path=>path.endsWith('.sql'))){
   const target=join(root,'deployment/babal',path);
   await mkdir(dirname(target),{recursive:true});await writeFile(target,'');
  }
  for(const file of ['mariadb-customer-service-fee-waivers.sql','mariadb-company-sale-replacement.sql']){
   await writeFile(join(root,'deployment/babal',file),await readFile(new URL('../deployment/babal/'+file,import.meta.url)));
  }
  await writeFile(join(root,'deployment/babal/mariadb-schema.sql'),
   'CREATE TABLE IF NOT EXISTS users (id BIGINT PRIMARY KEY) ENGINE=InnoDB;\n'+
   'CREATE TRIGGER IF NOT EXISTS fixture_plain BEFORE INSERT ON users FOR EACH ROW SET NEW.id=1;\n'+
   'CREATE TRIGGER IF NOT EXISTS `fixture_quoted` BEFORE UPDATE ON users FOR EACH ROW SET NEW.id=1;\n'+
   'CREATE TRIGGER fixture_standard BEFORE DELETE ON users FOR EACH ROW BEGIN SIGNAL SQLSTATE \'45000\'; END;');
  await promisify(execFile)(process.execPath,[fileURLToPath(new URL('../scripts/generate-release-manifest.mjs',import.meta.url))],
   {cwd:root,env:{...process.env,HASTABAZAAR_RELEASE_ID:'fixture-trigger-names'}});
  const result=JSON.parse(await readFile(join(root,'deployment/babal/release-manifest.json'),'utf8')) as {release:string;requiredTriggers:Record<string,string[]>};
  assert.equal(result.release,'fixture-trigger-names');
  for(const name of ['fixture_plain','fixture_quoted','fixture_standard'])assert.ok(name in result.requiredTriggers,name);
  assert.equal('IF' in result.requiredTriggers,false,'SQL IF NOT EXISTS is a modifier, not a database trigger');
 }finally{await rm(root,{recursive:true,force:true});}
});
