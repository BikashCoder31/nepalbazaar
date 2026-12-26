import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { actionWords, describeAction } from '../lib/admin/action-words';
import type { HandlingAction } from '../lib/returns/handling';
import type { AdminReturnReviewAction, ReturnOperationsAction } from '../lib/db/repositories/returns';
import type { ComplaintAdminAction } from '../lib/db/repositories/complaints';

function checkAction(key:string){
  assert.ok(Object.hasOwn(actionWords,key), 'Missing history sentence for '+key);
  assert.match(describeAction(key),/^[A-Z][a-z]+ /,key);
}

void test('all named actions written directly into staff history have a plain description',()=>{
  const keys=new Set<string>();
  for (const root of ['app','lib']){
    for(const path of readdirSync(root,{recursive:true,encoding:'utf8'})){
      if(!/\.tsx?$/.test(path))continue;
      const source=readFileSync(join(root,path),'utf8');
      for(const match of source.matchAll(/INSERT\s+(?:OR\s+IGNORE\s+)?INTO\s+audit_logs\s*\(([^)]+)\)\s*(?:VALUES\s*\(|SELECT\s+)([^;\x60"]{0,200})/gi)){
        const slot=match[1].split(',').map(key=>key.trim()).indexOf('action');
        assert.ok(slot>=0,path);
        const value=match[2].split(',')[slot]?.trim();
        const literal=value?.match(/^'([a-zA-Z0-9_.-]+)'$/);
        if(literal)keys.add(literal[1]);
      }
      for(const match of source.matchAll(/\bauditAction:\s*'([a-zA-Z0-9_.-]+)'/g))keys.add(match[1]);
    }
  }
  assert.ok(keys.size>=120,'Staff history action sources were not found');
  for(const key of keys)checkAction(key);
});

void test('new complaint, return, and refund steps must have a history sentence',()=>{
  const groups={
    'complaint.admin':{assign_to_me:1,investigate:1,request_customer:1,escalate:1,resolve:1,close:1,reopen:1} satisfies Record<ComplaintAdminAction,1>,
    'return.admin':{approve:1,reject:1,request_changes:1} satisfies Record<AdminReturnReviewAction,1>,
    'return.operations':{mark_in_transit:1,mark_received:1,resolve_replacement:1,resolve_return_to_origin:1,close_paid_refund:1,start_refund:1,complete_refund:1,fail_refund:1} satisfies Record<ReturnOperationsAction,1>,
    'return.handling':{instructions:1,arrange:1,handoff:1,receive:1,inspect:1,waive_return:1,sufficient_evidence:1,prepare_replacement:1,dispatch_replacement:1,deliver_replacement:1,cancel_replacement:1,lost_replacement:1} satisfies Record<HandlingAction,1>,
    'refund.high_value':{approved:1,rejected:1},
  };
  for(const [name,actions] of Object.entries(groups))for(const action of Object.keys(actions))checkAction(name+'.'+action);
});
