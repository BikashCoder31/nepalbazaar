import assert from 'node:assert/strict';
import test from 'node:test';
import { oldestAvailableTodayTask, readTodayFilters, todayQueue, type TodayTask } from '../components/admin/overview-today-model';
import { nepalGreeting, reminderTiming, taskDuration, taskTime } from '../lib/admin/task-time';
import { overviewHealthChecks } from '../components/admin/overview-health-model';
import type { SystemHealthOverview } from '../lib/operations/system-health-workspace';

const now = Date.parse('2026-11-20T09:00:00+05:45');

function task(id: string, overrides: Partial<TodayTask> = {}): TodayTask {
  return {
    id, section: 'Orders', type: 'Order follow-up', title: id, context: 'Original record',
    startedAt: now - 100, dueAt: null, state: 'action', ownerId: null, ownerName: null,
    assignment: { taskId: id, revision: 1 }, href: '/admin/orders', action: 'Open order', ...overrides,
  };
}

void test('Today opens with late work, then today, then other work while claiming the oldest eligible unowned task', () => {
  const rows = [
    task('routine oldest', { startedAt: now - 300 }),
    task('overdue newest', { dueAt: now - 50 }),
    task('overdue older', { startedAt: now - 200, dueAt: now - 10 }),
    task('assigned', { ownerId: 'staff', dueAt: now + 1 }),
    task('waiting', { state: 'waiting', dueAt: now - 500 }),
    task('done', { state: 'done', assignment: null }),
  ];
  const queue = todayQueue(rows, 'staff', now, { section: '', type: '', from: '', to: '' });
  assert.deepEqual(queue.open.map(row => row.id), ['overdue newest', 'overdue older', 'assigned', 'routine oldest', 'waiting']);
  assert.deepEqual(queue.action.map(row => row.id), ['overdue newest', 'overdue older', 'assigned', 'routine oldest']);
  assert.deepEqual(queue.overdue.map(row=>row.id),['overdue newest','overdue older']);
  assert.deepEqual(queue.mine.map(row => row.id), ['assigned']);
  assert.deepEqual(queue.unowned.map(row => row.id), ['overdue newest', 'overdue older', 'routine oldest']);
  assert.deepEqual(queue.waiting.map(row => row.id), ['waiting']);
  assert.deepEqual(queue.done.map(row => row.id), ['done']);
  assert.equal(oldestAvailableTodayTask(rows)?.id, 'routine oldest');
});

void test('Today restores an explicit view and excludes records with unknown ownership from the assignment count', () => {
  const { view, filters } = readTodayFilters(new URLSearchParams('todayView=open&todaySort=oldest'), 'overdue');
  const queue = todayQueue([
    task('courier cash', { ownerKnown: false, assignment: null, startedAt: now - 999 }),
    task('product', { dueAt: now - 1 }),
    task('mine', { ownerId: 'staff', startedAt: now - 900 }),
    task('completed', { state: 'done' }),
  ], 'staff', now, filters);
  assert.equal(view, 'open');
  assert.deepEqual(queue[view].map(row => row.id), ['courier cash', 'mine', 'product']);
  assert.deepEqual(queue.unowned.map(row => row.id), ['product']);
  assert.deepEqual(queue.decision.map(row => row.id), ['mine', 'product']);
  const restricted = todayQueue([
    task('owned elsewhere', { ownerId: 'another' }),
    task('not claimable', { assignment: null }),
    task('waiting on seller', { ownerId: 'staff', state: 'waiting' }),
  ], 'staff', now, filters);
  assert.deepEqual(restricted.decision, []);
  assert.equal(readTodayFilters(new URLSearchParams('todayView=decision')).view, 'decision');
  assert.equal(readTodayFilters(new URLSearchParams(), 'overdue').view, 'overdue');
  assert.equal(readTodayFilters(new URLSearchParams('todayView=action'), 'overdue').view, 'action');
});

void test('Nepal clock changes the greeting, date and waiting labels at local boundaries', () => {
  assert.equal(nepalGreeting(Date.parse('2026-12-11T18:15:00Z')), 'Good morning');
  assert.match(taskTime(Date.parse('2026-12-11T18:15:00Z')), /12 Dec 2026, 12:00\s?am/i);
  assert.equal(nepalGreeting(Date.parse('2026-12-12T06:15:00Z')), 'Good afternoon');
  assert.equal(nepalGreeting(Date.parse('2026-12-12T11:15:00Z')), 'Good evening');
  assert.equal(taskDuration(10), 'less than a minute');
  assert.equal(taskDuration(60_000), '1 minute');
  assert.equal(taskDuration(7_200_000), '2 hours');
  assert.equal(taskDuration(86_400_000), '1 day');
});

void test('an early reminder never becomes an overdue response deadline', () => {
  for (const milestone of ['unclaimed_midpoint', 'clarification_reminder', 'day3_response']) {
    assert.equal(reminderTiming({ milestone, dueAt: now }).deadline, null);
  }
  for (const milestone of ['binding_due', 'first_review', 'promised_update', 'acknowledge_due', 'review_due']) {
    assert.equal(reminderTiming({ milestone, dueAt: now }).deadline, now);
  }
});

void test('Today filters by its displayed section, type and inclusive Nepal calendar days', () => {
  const midnight = Date.parse('2026-11-20T00:00:00+05:45');
  const rows = [
    task('previous day', { startedAt: midnight - 1 }),
    task('matching', { startedAt: midnight }),
    task('wrong section', { section: 'Sellers', startedAt: midnight + 10 }),
    task('wrong type', { type: 'Parcel follow-up', startedAt: midnight + 10 }),
  ];
  const result = todayQueue(rows, 'staff', now, { section: 'Orders', type: 'Order follow-up', from: '2026-11-20', to: '2026-11-20' });
  assert.deepEqual(result.action.map(row => row.id), ['matching']);
});

void test('Today keeps unobserved checks visibly unknown and recognizes a missed expected heartbeat', () => {
  const overview = {
    services: [
      { serviceKey: 'database.readiness', state: 'healthy', lastObservedAt: now },
      { serviceKey: 'email.evaluator', state: 'action_needed', lastObservedAt: null },
      { serviceKey: 'files.public', state: 'healthy', lastObservedAt: now },
    ],
  } as SystemHealthOverview;
  assert.deepEqual(overviewHealthChecks(overview), [
    { label: 'Database', text: 'Working', tone: 'good' },
    { label: 'Order emails', text: 'Not checked yet', tone: 'issue' },
    { label: 'Storage', text: 'Not checked yet', tone: 'unknown' },
  ]);
});
