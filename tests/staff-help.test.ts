import test from 'node:test';
import assert from 'node:assert/strict';
import {helpDestination,listStaffHelp,staffHelp} from '../lib/staff/help';
import {completeVersionFixture} from './helpers/complete-version-fixture';

void test('a restricted Admin can ask for help once without granting access or changing the order',async()=>{
  const f=await completeVersionFixture(Date.now());
  try{
    const path='/admin/orders/order-1';
    for(const url of ['//example.test','/admin/../../login','/admin/orders/..','/admin/orders/%2f',
        '/admin/ord','/admin/constructor',path+'?email=private','/admin/staff-access-denied','/admin/orders/1/extra']){
      assert.equal(helpDestination(url),null);
      await assert.rejects(staffHelp(f.db,'delegate',f.now,'denied-0001',{path:url}));
    }
    const before=f.sqlite.prepare('SELECT permissions_json FROM staff_permission_profiles WHERE user_id=?').get('delegate');
    await assert.rejects(staffHelp(f.db,'reviewer',f.now,'not-admin-1',{path}));
    await staffHelp(f.db,'delegate',f.now,'request-01',{path});
    await staffHelp(f.db,'delegate',f.now,'request-01',{path});
    await staffHelp(f.db,'delegate',f.now,'request-02',{path});
    await assert.rejects(listStaffHelp(f.db,'delegate'));
    const rows=await listStaffHelp(f.db,'reviewer');
    assert.deepEqual(rows.map(row=>row.href),[path]);
    const finish=rows[0].id;
    await assert.rejects(staffHelp(f.db,'delegate',f.now+1000,'finish-01',{finish}));
    await staffHelp(f.db,'reviewer',f.now+1000,'finish-02',{finish});
    await staffHelp(f.db,'reviewer',f.now+1000,'finish-02',{finish});
    assert.deepEqual(await listStaffHelp(f.db,'reviewer'),[]);
    await staffHelp(f.db,'delegate',f.now+2000,'request-03',{path});
    await assert.rejects(staffHelp(f.db,'reviewer',f.now+3000,'finish-03',{finish}));
    assert.equal((await listStaffHelp(f.db,'reviewer')).length,1);
    assert.deepEqual(f.sqlite.prepare('SELECT permissions_json FROM staff_permission_profiles WHERE user_id=?').get('delegate'),before);
    assert.deepEqual(f.sqlite.prepare("SELECT actor_id AS actor FROM audit_logs WHERE subject_type='staff_help' ORDER BY created_at").all().map(r=>r.actor),['delegate','reviewer','delegate']);
  }finally{f.dispose();}
});
