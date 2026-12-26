import assert from 'node:assert/strict';
import test from 'node:test';
import { completeVersionFixture } from './helpers/complete-version-fixture';
import { notificationReads } from '../lib/operations/notification-reads';
import { listNotifications } from '../lib/db/repositories/operations';
import { catalogNotificationRequestId } from '../lib/operations/event-catalog';
import { getNotificationPanel } from '../lib/operations/notification-panel';

void test('one window checks independent sources together, preserves order, and never reuses a previous result',async()=>{
  const f=await completeVersionFixture();
  try {
    const calls:number[]=[];
    const db=new Proxy(f.db,{get(target,property){
      if(property==='batch')return (queries:D1PreparedStatement[])=>{
        calls.push(queries.length);
        return target.batch(queries);
      };
      return Reflect.get(target,property,target);
    }});
    const reads=notificationReads(db);
    const statement=reads.prepare('SELECT id FROM users WHERE id=?').bind('registered-owner');
    const [one,two,none]=await Promise.all([statement.first(),reads.prepare('SELECT 99 AS n').all(),
      reads.prepare('SELECT id FROM users WHERE 0').first()]);
    assert.deepEqual(one,{id:'registered-owner'});
    assert.deepEqual(two.results,[{n:99}]);
    assert.equal(none,null);
    assert.deepEqual(calls,[3]);
    await statement.first();
    assert.deepEqual(calls,[3,1]);
    const broken=new Proxy(f.db,{get(target,key){
      return key==='batch'?async()=>[]:Reflect.get(target,key,target);
    }});
    await assert.rejects(notificationReads(broken).prepare('SELECT 1').all(),/incomplete/);
    calls.length=0;
    const source='registered';
    const template='business.seller_application.result';
    const insert=f.sqlite.prepare(`INSERT INTO notification_messages(id,recipient_user_id,audience_role,channel,template_key,
      subject_en,subject_ne,body_en,body_ne,status,request_id,created_at,related_id,related_type)
      VALUES(?,'registered-owner','seller','in_app',?,'Test message','Test message','Test notice','Test notice','sent',?,?,?,'seller_application')`);
    for(let n=0;n<35;n++){
      insert.run('notice-'+n,template,await catalogNotificationRequestId(template,'event-'+n,'owner','seller','in_app'),n+1,source);
    }
    const update=f.sqlite.prepare('UPDATE seller_profiles SET review_request_id=? WHERE id=?');
    update.run('event-1',source);
    const visible=await listNotifications(db,'registered-owner',100,'seller');
    assert.deepEqual(visible.map(row=>row.id),['notice-1']);
    assert.deepEqual(calls,[16,16,3]);
    update.run('event-29',source);
    const panel=await getNotificationPanel(db,{userId:'registered-owner',audience:'seller'});
    assert.deepEqual(panel.items.map(row=>row.id),['notice-29']);
    assert.equal(panel.unreadCount,1);
    assert.equal((await getNotificationPanel(db,{userId:'customer',audience:'customer'})).unreadCount,0);
  } finally { f.dispose(); }
});
