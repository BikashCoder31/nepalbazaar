import { cache } from 'react';
import { financeQueueItem } from '@/lib/admin/review-queue-view';
import { readFinanceWorkItems } from '@/lib/admin/finance-work-items';
import { getAdminWorkSummary } from '@/lib/db/repositories/admin-workspace';
import { staffMutationGuard } from '@/lib/db/repositories/staff-mutation-guard';
import { can } from '@/lib/marketplace/permissions';
import { resolveRuntimeEnvironment } from '@/lib/staging/environment';
import { listReviewTasks, ReviewTaskConflict } from '@/lib/workflows/review-tasks';
import type { AdminNavigationCounts } from './admin-navigation';
import type { AdminStaffAccess } from './admin-sections';
import { readTodaySources } from './overview-today-data';
import type { TodayTask } from './overview-today-model';

export const readAdminReviewTasks = cache((database: D1Database, actorId: string) =>
  listReviewTasks(database, actorId).catch(() => null),
);

export function countTodayJobs(rows: readonly TodayTask[]): AdminNavigationCounts {
  const open = rows.filter(row => row.state !== 'done');
  const counts: AdminNavigationCounts = { today: {value: open.length, label: 'open jobs'} };
  const sections = [
    ['Orders', 'orders', 'order and delivery jobs'], ['Care','care','customer support jobs'],
    ['Sellers','sellers','seller jobs'], ['Catalog','catalog','product jobs'],
    ['Money','money','payment jobs'], ['Growth','growth','offer jobs'],
  ] as const;
  for(const [section,key,label] of sections) counts[key] = { value: open.filter(job => job.section === section).length, label };
  return counts;
}

async function readJobs (db:D1Database, id:string, role:AdminStaffAccess['role'], returnTo:string,
  runtimeEnvironment?:string, nodeEnvironment?:string, appOrigin?:string) {
  const reader = await staffMutationGuard(db, id, 'account.self.manage', ReviewTaskConflict, role);
  const actor = {id, role:reader.role, permissions:reader.permissions};
  const now = Date.now();
  const stats = await getAdminWorkSummary(db, actor.role, actor.permissions, id).catch(()=>null);
  const reviewTasks = await readAdminReviewTasks(db,id);
  const financeAllowed = can(actor,'payout.prepare') || can(actor,'refund.approve.standard');
  const finance = financeAllowed ? await (async () => readFinanceWorkItems(db,id,
    resolveRuntimeEnvironment({runtimeEnvironment,nodeEnvironment,appOrigin}),{returnTo,limit:100}))().catch(()=>null) : undefined;
  const workItems = [...(reviewTasks ?? []), ...(finance?.items ?? []).map(financeQueueItem)];
  const today = await readTodaySources({db,actor,now,returnTo,tasks:workItems,financeDecisions:finance?.recentDecisions ?? []});
  await db.batch(reader.statements);
  return {now,stats,reviewTasks,finance,workItems,today};
}

// The layout and page may render in separate React cache scopes. Use the identity
// of this request's Headers object, never a header value or a reusable session ID.
// Both callers authenticate first. Another request always performs a fresh read.
const snapshots = new WeakMap<Headers, {
  db:D1Database; key:string; jobs:ReturnType<typeof readJobs>;
}>();

type Bindings = { HASTABAZAAR_RUNTIME_ENV?:string; NODE_ENV?:string; APP_ORIGIN?:string };
export function readAdminJobs(db:D1Database,staff:AdminStaffAccess & {id:string},returnTo:string,bindings:Bindings,request?:Headers) {
  const args = [staff.id,staff.role,returnTo,bindings.HASTABAZAAR_RUNTIME_ENV,bindings.NODE_ENV,bindings.APP_ORIGIN] as const;
  const key = JSON.stringify([...args,staff.permissions]);
  const previous = request && snapshots.get(request);
  if (previous?.db === db && previous.key === key) return previous.jobs;
  const jobs = readJobs(db,...args);
  if (request) snapshots.set(request,{db,key,jobs});
  return jobs;
}

export async function readAdminSidebarCounts(database: D1Database, staff: AdminStaffAccess & { id: string },
  returnTo='/admin', bindings:Bindings={}, request?:Headers): Promise<AdminNavigationCounts> {
  const {today,finance,reviewTasks} = await readAdminJobs(database,staff,returnTo,bindings,request);
  const counts = countTodayJobs(today.rows);
  if(today.bankTransfers != null) counts.bankTransfers=today.bankTransfers;
  if (reviewTasks === null) return {};
  if (finance === null || today.bankTransfers === null) delete counts.money;
  return counts;
}
