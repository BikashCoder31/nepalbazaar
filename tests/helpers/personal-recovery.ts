import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import type {DatabaseSync} from 'node:sqlite';
import {runRecoveryCommand,recoverRecoveryCommand} from '../../lib/payments/recovery-commands';
import {nativeFinanceClone} from './native-finance-clone';

// Run the owner's decision on its own disposable copy. The original test then
// independently checks the other reviewer, exact amounts and replay.
export async function checkPersonalRecovery(source:DatabaseSync,actor:string,body:Record<string,unknown>,
  environment?:Parameters<typeof runRecoveryCommand>[4]){
  const target=await nativeFinanceClone(source);
  try{
    const {db}=target;
    const upgrade=readFileSync('drizzle/0181_single_super_admin_reviews.sql','utf8');
    const rules=upgrade.slice(upgrade.indexOf('DROP TRIGGER recovery_retirement_original_proof;'),upgrade.indexOf('DROP TRIGGER recovery_calculation_current_reviewer;'));
    await db.batch(rules.split('--> statement-breakpoint').map(sql=>sql.trim()).filter(Boolean).map(sql=>db.prepare(sql)));
    await db.prepare("INSERT INTO user_roles(user_id,role,assigned_at) VALUES(?,'admin',1)").bind(actor).run();
    await db.prepare("INSERT INTO staff_permission_profiles(user_id,permissions_json,version,updated_by,updated_at) VALUES(?,?,1,'reviewer',1)").bind(actor,JSON.stringify(['job.payouts','job.cash'])).run();
    const act=()=>runRecoveryCommand(db,actor,body,'staff',environment);
    await assert.rejects(act(),/personal|independent|permission|super admin|interest/i);
    await db.prepare("UPDATE user_roles SET role='super_admin' WHERE user_id=? AND role='admin'").bind(actor).run();
    const result=await act();
    assert.deepEqual(await recoverRecoveryCommand(db,actor,String(body.requestId),'staff'),result);
    await db.prepare("UPDATE user_roles SET role='admin' WHERE user_id=? AND role='super_admin'").bind(actor).run();
    await assert.rejects(recoverRecoveryCommand(db,actor,String(body.requestId),'staff'),/personal|independent|permission|interest/i);
    assert.deepEqual((await db.prepare('PRAGMA foreign_key_check').all()).results,[]);
  }finally{await target.dispose();}
}
