import assert from 'node:assert/strict';
import test from 'node:test';
import {completeVersionFixture} from './helpers/complete-version-fixture';
import {changeStaffRole} from '../lib/staff/role-change';
import {createStaffInvitation} from '../lib/db/repositories/staff';

void test('only a current Super Admin with fresh proof can promote, then restrict access without changing customer roles',async()=>{
 const f=await completeVersionFixture(Date.now());
 try{
  f.sqlite.exec(`CREATE TABLE IF NOT EXISTS user_sessions(token_hash TEXT PRIMARY KEY,user_id TEXT,expires_at INTEGER);
    CREATE TABLE IF NOT EXISTS user_credentials(user_id TEXT PRIMARY KEY,password_hash TEXT,password_salt TEXT);
    INSERT INTO user_credentials VALUES('reviewer','test-secret','salt');
    INSERT INTO user_sessions VALUES('session','delegate',9999999999999);
    INSERT INTO user_roles(user_id,role,assigned_at) VALUES('delegate','customer',1);`);
  const ctx={actorId:'reviewer',authSubject:'reviewer',now:f.now,requestId:'change-role-01'};
  const promotion={userId:'delegate',from:'admin',to:'super_admin',reason:'This person will manage the shop.',version:1} as const;
  await assert.rejects(createStaffInvitation(f.db,{email:'staff@local.hastabazaar.test',invitedBy:'reviewer',role:'super_admin',now:f.now}),/password/);
  await assert.rejects(changeStaffRole(f.db,ctx,promotion),/password/);
  const proof={hash:'test-secret',salt:'salt'};
  await assert.rejects(changeStaffRole(f.db,{...ctx,proof:{...proof,hash:'stale'}},promotion));
  await assert.rejects(changeStaffRole(f.db,{...ctx,actorId:'delegate',proof},promotion),/permission/);
  assert.equal((await changeStaffRole(f.db,{...ctx,proof},promotion)).duplicate,false);
  assert.equal((await changeStaffRole(f.db,{...ctx,proof},promotion)).duplicate,true);
  assert.equal(f.sqlite.prepare('SELECT expires_at FROM user_sessions').get()?.expires_at,f.now);
  const demotion={...promotion,from:'super_admin',to:'admin',version:2} as const;
  await changeStaffRole(f.db,{...ctx,requestId:'change-role-02'},demotion);
  assert.equal(f.sqlite.prepare("SELECT permissions_json FROM staff_permission_profiles WHERE user_id='delegate'").get()?.permissions_json,'[]');
  assert.deepEqual(f.sqlite.prepare("SELECT role FROM user_roles WHERE user_id='delegate' ORDER BY role").all().map(row=>row.role),['admin','customer']);
  await assert.rejects(changeStaffRole(f.db,{...ctx,requestId:'change-role-03'},{...demotion,userId:'reviewer'}),/last Super Admin/);
  const events=f.sqlite.prepare("SELECT * FROM audit_logs WHERE action='staff.role.changed'").all();
  assert.equal(events.length,2);
  assert.doesNotMatch(JSON.stringify(events),/test-secret/);
 }finally{f.dispose();}
});
