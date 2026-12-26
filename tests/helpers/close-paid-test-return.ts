import assert from 'node:assert/strict';
import {getReturnHandling,recordReturnHandling} from '../../lib/returns/handling';
import {advanceReturnAsAdmin} from '../../lib/db/repositories/returns';
import type {DatabaseSync} from 'node:sqlite';

// Only for a fictional paid refund which still needs its physical care decision.
export async function closePaidTestReturn(f:{sqlite:DatabaseSync;db:D1Database;refundId:string},prefix:string) {
  assert.ok(f.sqlite.prepare('PRAGMA database_list').all().every(row=>row.file===''));
  const record=f.sqlite.prepare("SELECT return_request_id caseId FROM refunds WHERE id=? AND status='paid'").get(f.refundId);
  assert.ok(record?.caseId);
  const caseId=String(record.caseId),handling=await getReturnHandling(f.db,caseId);
  assert.ok(handling);
  await recordReturnHandling(f.db,{actorId:'reviewer',requestId:prefix+'-waiver',expectedRevision:String(handling.revision),now:Date.now()},
    {caseId,action:'waive_return',quantity:1,occurredAt:handling.now,publicMessage:'You do not need to send this item back.',
      privateNote:'The reviewer checked the fictional no-return basis before closing this case.',evidenceReference:'FICTIONAL-PHYSICAL-RETURN-REVIEW'});
  await advanceReturnAsAdmin(f.db,{returnRequestId:caseId,actorId:'reviewer',actorRole:'super_admin',action:'close_paid_refund',
    note:'The original refund was paid and the physical return was waived.',publicMessageEn:'Your refund is complete.',
    publicMessageNe:'Original refund complete.',requestId:prefix+'-complete',now:Date.now()});
  assert.equal(f.sqlite.prepare('SELECT status FROM return_requests WHERE id=?').get(caseId)?.status,'resolved');
}
