'use client';

import {StaffHelp} from './staff-help';
import { SellerChecklistRequest } from './seller-checklist-request';
import { WorkStatus } from '@/components/ui/work-progress';
import { ActivityLine } from './activity-controls';
import { ArrowRight, CalendarDays, ChevronDown, ChevronRight, CircleAlert, ClipboardList, Clock3, FileText, ListFilter, Package, Store, Undo2, UserRound, UserRoundPlus, Wallet } from 'lucide-react';
import Link from 'next/link';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AdminPageTitle } from './page-help';
import { RecordedDateRangeFields } from './recorded-date-range-fields';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { withAdminReturnTo } from '@/lib/admin/return-context';
import { nepalGreeting, taskTime, taskDuration } from '@/lib/admin/task-time';
import type { MaintenanceWindow } from '@/lib/operations/runtime-controls';
import { mediaFrameClass, mediaObjectClass } from '@/lib/media/responsive-media';
import {
  emptyTodayFilters, oldestAvailableTodayTask, readTodayFilters, todayQueue, todayTaskOverdue, todayViews,
  type TaskAssignment, type TodayFilters, type TodayTask, type TodayView,
} from './overview-today-model';
import { postReviewTaskAssignment, type ReviewTaskAssignment } from './review-task-assignment';
import { FirstCodConfirmation } from './first-cod-confirmation';
import { AdminOrderFulfillmentActions } from './order-fulfillment-actions';

const todayDate = new Intl.DateTimeFormat('en-GB', {
  weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kathmandu',
});
const icons = { Today: ClipboardList, Orders: Package, Care: Undo2, Sellers: Store, Catalog: FileText, Money: Wallet, Growth: FileText, Settings: CircleAlert };
const sectionLabels = { Today: 'Today', Orders: 'Orders & delivery', Care: 'Customer support', Sellers: 'Sellers', Catalog: 'Products & homepage', Money: 'Payments', Growth: 'Offers & rewards', Settings: 'Settings' };
const summaries = [
  ['overdue', 'Late', Clock3],
  ['unowned', 'Nobody has it yet', UserRound],
  ['open', 'All jobs', ClipboardList],
] as const;
const countFormat = new Intl.NumberFormat('en-NP');
const pageSize = 10;
const dateFields = { from: { label: 'Opened from' }, to: { label: 'Opened through' } };
const filterKeys = { sort:'todaySort', section: 'todaySection', type: 'todayType', from: 'todayFrom', to: 'todayTo' } as const;

function readTodayLimit(params: URLSearchParams) {
  const value = Number(params.get('todayRows'));
  return Number.isSafeInteger(value) && value > pageSize ? value : pageSize;
}

function todayReturnTo(original: string, view: TodayView, filters: TodayFilters, anchor: string, visibleRows = pageSize) {
  const url = new URL(original, 'https://hastabazaar.invalid');
  url.searchParams.set('todayView', view);
  for (const key of Object.keys(filterKeys) as (keyof TodayFilters)[]) {
    if (filters[key]) url.searchParams.set(filterKeys[key], filters[key]);
    else url.searchParams.delete(filterKeys[key]);
  }
  if (visibleRows > pageSize) url.searchParams.set('todayRows', String(visibleRows));
  else url.searchParams.delete('todayRows');
  return url.pathname + url.search + (anchor ? '#' + anchor : '');
}

function TodayFilterPopover({ tasks, filters, view, onApply }: {
  tasks: readonly TodayTask[]; filters: TodayFilters; view: TodayView; onApply: (view: TodayView, filters: TodayFilters) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(filters);
  const [nextView, setNextView] = useState(view);
  const sections = [...new Set(tasks.map(task => task.section))].sort();
  const types = [...new Set(tasks.filter(task => !draft.section || task.section === draft.section).map(task => task.type))].sort();
  const reversed = Boolean(draft.from && draft.to && draft.from > draft.to);
  const applied = Object.values(filters).filter(Boolean).length;
  return (
    <Popover open={open} onOpenChange={next => { if (next) { setDraft(filters); setNextView(view); } setOpen(next); }}>
      <PopoverTrigger className="today-button min-h-12!" type="button">
        <ListFilter size={16} aria-hidden="true" /> Filters{applied ? ' (' + applied + ')' : ''}
      </PopoverTrigger>
      <PopoverContent align="end" className="today-filter-popover">
        <PopoverTitle>Filter tasks</PopoverTitle>
        <div className="today-filter-fields">
          <label>Show
            <select value={nextView} onChange={event => setNextView(event.target.value as TodayView)}>
              {todayViews.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label>Sort by
            <select value={draft.sort || ''} onChange={event => setDraft({ ...draft, sort: event.target.value })}>
              <option value="">Late jobs first</option><option value="latest">Latest activity first</option><option value="oldest">Oldest waiting first</option>
            </select>
          </label>
          <div>
            <label htmlFor="today-department">Department</label>
            <select id="today-department" value={draft.section} onChange={event => setDraft({ ...draft, section: event.target.value, type: '' })}>
              <option value="">All departments</option>
              {sections.map(section => <option key={section} value={section}>{sectionLabels[section]}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="today-type">Task type</label>
            <select id="today-type" value={draft.type} onChange={event => setDraft({ ...draft, type: event.target.value })}>
              <option value="">All task types</option>
              {types.map(type => <option key={type}>{type}</option>)}
            </select>
          </div>
        </div>
        <RecordedDateRangeFields idPrefix="today" from={draft.from} to={draft.to}
          fromField={dateFields.from} toField={dateFields.to} emptyDateHelp="No date limit."
          onDateChange={(bound, value) => setDraft(previous => ({ ...previous, [bound]: value }))} />
        {reversed ? <p role="alert">Choose an end date on or after the start date.</p> : null}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="today-button" onClick={() => { onApply('open', emptyTodayFilters); setOpen(false); }}>Clear filters</button>
          <button type="button" className="today-button today-button-primary" disabled={reversed}
            onClick={() => { onApply(nextView, draft); setOpen(false); }}>Apply filters</button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

type TodayOverviewProps = {
  tasks: readonly TodayTask[];
  partialSources: readonly string[];
  paymentChecks?: readonly { href: string; label: string }[];
  actorId: string;
  firstName: string;
  observedAt: number;
  returnTo: string;
  maintenance?: MaintenanceWindow | null;
  jobSearch?: ReactNode;
  metrics: ReactNode;
  sidebar: ReactNode;
};

export function TodayOverview({ tasks, partialSources, paymentChecks, actorId, firstName, observedAt, returnTo, jobSearch, metrics, sidebar, maintenance }: TodayOverviewProps) {
  const router = useRouter();
  const initialView = 'open' as const;
  const [{ view, filters }, setView] = useState(() => readTodayFilters(new URL(returnTo, 'https://hastabazaar.invalid').searchParams, initialView));
  const [beforeMine, setBeforeMine] = useState<TodayView>(initialView);
  const [limit, setLimit] = useState(() => readTodayLimit(new URL(returnTo, 'https://hastabazaar.invalid').searchParams));
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [draft, setDraft] = useState<{ targets: readonly (TaskAssignment & { id: string; title: string })[]; oldest: boolean } | null>(null);
  const [assignmentOpen, setAssignmentOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState<ReviewTaskAssignment[]>([]);
  const [confirmed, setConfirmed] = useState<ReadonlyMap<string, number>>(new Map());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const mounted = useRef(false);
  const inFlight = useRef(false);
  useLayoutEffect(() => {
    function focusTask() {
      const hash = window.location.hash;
      if (!hash.startsWith('#today-task-')) return;
      // Only restore a task that is still visible in the current user's list.
      let id: string;
      try { id = decodeURIComponent(hash.slice(1)); } catch { return; }
      const row = document.getElementById(id);
      if (!row?.matches('.today-list .today-task')) return;
      row.querySelector<HTMLElement>('[data-review-open]')?.focus({ preventScroll: true });
      row.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
    focusTask();
    window.addEventListener('hashchange', focusTask);
    return () => window.removeEventListener('hashchange', focusTask);
  }, []);
  useLayoutEffect(() => {
    mounted.current = true;
    function restore() {
      const params = new URLSearchParams(window.location.search);
      setView(readTodayFilters(params, initialView));
      setSelected([]);
      setLimit(readTodayLimit(params));
    }
    window.addEventListener('popstate', restore);
    return () => { mounted.current = false; window.removeEventListener('popstate', restore); };
  }, [initialView]);

  const currentTasks = useMemo(() => tasks.map(task => task.assignment && confirmed.get(task.id) === task.assignment.revision
    ? { ...task, ownerId: actorId } : task), [tasks, confirmed, actorId]);
  const queue = useMemo(() => todayQueue(currentTasks, actorId, observedAt, filters), [currentTasks, actorId, observedAt, filters]);
  const shown = queue[view];
  const selectedRows = shown.filter(task => selected.includes(task.id) && task.assignment && !task.ownerId);
  const oldest = useMemo(() => oldestAvailableTodayTask(queue.unowned), [queue]);
  const viewLabel = todayViews.find(([key]) => key === view)!;

  function update(nextView: TodayView, nextFilters: TodayFilters) {
    if (nextView === 'mine' && view !== 'mine') setBeforeMine(view);
    const href = todayReturnTo(window.location.pathname + window.location.search, nextView, nextFilters, '');
    window.history.replaceState(null, '', href);
    setView({ view: nextView, filters: nextFilters });
    setSelected([]);
    setLimit(pageSize);
  }

  function startAssignment(ids: readonly string[], oldest = false) {
    if (!ids.length || busy || pending.length) return;
    const targets = currentTasks.flatMap(task => ids.includes(task.id) && task.assignment && !task.ownerId
      ? [{ id: task.id, title: task.title, ...task.assignment }] : []);
    if (!targets.length) return;
    setReason('');
    setMessage('');
    setDraft({ targets, oldest });
    setAssignmentOpen(true);
  }

  function closeAssignment() {
    if (busy) return;
    setAssignmentOpen(false);
  }

  async function assign() {
    if (!draft || inFlight.current) return;
    const commands = pending.length ? pending : draft.targets.flatMap(target => {
      if (!currentTasks.some(task => task.id === target.id && task.assignment && !task.ownerId)) return [];
      return [{
        taskId: target.taskId, ownerId: actorId, expectedRevision: String(target.revision),
        requestId: crypto.randomUUID(), reason,
      }];
    });
    if (!commands.length) {
      setDraft(null);
      setAssignmentOpen(false);
      setMessage('The selected work changed. Refreshing the available tasks.');
      router.refresh();
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setMessage('');
    const saved: ReviewTaskAssignment[] = [];
    const retry: ReviewTaskAssignment[] = [];
    const failures = !pending.length && commands.length < draft.targets.length ? ['Some selected tasks changed.'] : [];
    try {
      for (const command of commands) {
        try {
          const response = await postReviewTaskAssignment(actorId, command);
          if (!mounted.current) return;
          if (response.status === 401 || response.status === 403) {
            setPending([]);
            setReason('');
            setDraft(null);
            setAssignmentOpen(false);
            setMessage('Current task access changed. Refreshing the permitted workspace.');
            router.refresh();
            return;
          }
          if (response.status === 200 && response.result?.ok === true) saved.push(command);
          else {
            const error = response.result?.error;
            if (response.status >= 500 || response.ok || pending.length) retry.push(command);
            if (typeof error === 'string') failures.push(error);
            else if (!response.ok && response.status < 500) failures.push('Refresh the task and try again.');
          }
        } catch {
          if (!mounted.current) return;
          retry.push(command);
        }
      }
      setConfirmed(previous => new Map([...previous, ...saved.map(command => [command.taskId, Number(command.expectedRevision)] as const)]));
      setSelected(previous => previous.filter(id => !saved.some(command => command.taskId === id)));
      setPending(retry);
      const savedText = saved.length ? `${saved.length} ${saved.length === 1 ? 'task' : 'tasks'} assigned to you.` : '';
      setMessage([savedText, ...new Set(failures), retry.length ? 'Some assignments could not be confirmed. Retry the same requests.' : ''].filter(Boolean).join(' '));
      if (!retry.length) {
        if (draft.oldest && saved.length) update('mine', emptyTodayFilters);
        setDraft(null);
        setAssignmentOpen(false);
        setReason('');
        router.refresh();
      }
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  return (
    <div className="today-overview work-screen">
      <header className="today-heading">
        <AdminPageTitle><h1>{nepalGreeting(observedAt)}{firstName ? ', ' + firstName : ''}</h1></AdminPageTitle>
        <time className="today-date" dateTime={new Date(observedAt).toISOString()} title="Nepal time">
          <CalendarDays size={17} aria-hidden="true" /> {todayDate.format(observedAt)}
        </time>
      </header>
      {jobSearch}
      <p className="text-base text-[#465573]">{queue.action.length} {queue.action.length===1?'job needs':'jobs need'} attention.
        {!filters.sort && queue.overdue.length ? ' Late jobs are first.' : ''}</p>
      {maintenance && maintenance.endsAt > observedAt ? <p className="today-queue-notice">
        {maintenance.startsAt > observedAt ? 'The shop will pause at ' + taskTime(maintenance.startsAt) : 'The shop is paused'}.
        {' '}It will reopen at {taskTime(maintenance.endsAt)} Nepal time.{' '}
        <Link className="section-link" href="/admin/runtime-controls">Manage maintenance</Link>
      </p> : null}
      <fieldset aria-label="Task views" className="today-stats">
        {summaries.map(([key, label, Icon]) => (
          <button key={key} type="button" className="today-stat" data-view={key} aria-pressed={view === key}
            aria-controls="seller-review-queue" onClick={() => update(key, filters)}>
            <span className="today-stat-icon"><Icon size={24} aria-hidden="true" /></span>
            <span><strong>{countFormat.format(queue[key].length)}</strong><small>{label}</small></span>
            <ChevronRight size={18} aria-hidden="true" />
          </button>
        ))}
      </fieldset>
      <div className="today-grid">
        <section id="seller-review-queue" className="today-panel today-queue" aria-labelledby="today-tasks-heading">
          <div className="today-queue-header">
            <h2 id="today-tasks-heading" aria-live="polite">{view === 'mine' ? 'My tasks' : view === 'overdue' ? 'Late'
              : view === 'unowned' ? 'Nobody has it yet' : viewLabel[1]}</h2>
            <button type="button" className="today-link" onClick={() => update(view === 'mine' ? beforeMine : 'mine', filters)}>
              {view === 'mine' ? 'Back to list' : 'My tasks'} <ArrowRight size={15} aria-hidden="true" />
            </button>
            <TodayFilterPopover tasks={currentTasks} filters={filters} view={view} onApply={update} />
          </div>
          {queue.waiting.length > 0 && <div className="border-b px-5">
            <button type="button" className="today-link" onClick={() => update(view === 'waiting' ? 'open' : 'waiting', filters)}>
              {view === 'waiting' ? 'All jobs' : 'Waiting for others'} · {view === 'waiting' ? queue.open.length : queue.waiting.length}
            </button>
          </div>}
          {selectedRows.length ? <div className="today-selection">
            <strong>{countFormat.format(selectedRows.length)} selected</strong>
            <button type="button" className="today-button" disabled={busy || pending.length > 0}
              onClick={() => startAssignment(selectedRows.map(task => task.id))}>I’ll do it</button>
            <button type="button" className="today-button" onClick={() => setSelected([])}>Clear</button>
          </div> : null}
          {message && !assignmentOpen ? <div className="today-queue-notice">
            <output>{message}</output>
            {pending.length ? <button type="button" className="today-button ms-2" onClick={() => setAssignmentOpen(true)}>Resume assignment</button> : null}
          </div> : null}
          {partialSources.length ? <div className="today-queue-notice">
            <output>Some work could not be counted. {partialSources.join(' · ')}.</output>
            {paymentChecks?.map(check => <Link key={check.href} className="section-link ms-2 inline-block py-1 underline"
              href={withAdminReturnTo(check.href, returnTo)}>{check.label}</Link>)}
          </div> : null}
          {shown.length ? (
            <ul className="today-list">
              {shown.slice(0, limit).map(task => {
                const late = todayTaskOverdue(task, observedAt);
                const canAssign = Boolean(task.assignment && !task.ownerId && !busy && !pending.length);
                const Icon = task.section === 'Sellers' && task.type === 'Documents' ? FileText : icons[task.section];
                const anchor = 'today-task-' + encodeURIComponent(task.id);
                const href = withAdminReturnTo(task.href, todayReturnTo(returnTo, view, filters, anchor, limit));
                const ownedByMe = task.ownerId === actorId;
                const owner = ownedByMe ? 'Assigned to you' : task.ownerId ? task.ownerName ?? 'Assigned'
                  : task.ownerKnown === false ? 'See record' : 'Nobody has it yet';
                return <li key={task.id} id={'today-task-' + task.id} className="today-task" data-late={late}>
                  <span className="today-task-icon" title={sectionLabels[task.section] + ' · ' + task.type}>
                    <Icon size={25} aria-hidden="true" />
                    {task.photo ? <span key={task.photo} data-media-frame="cover" className={mediaFrameClass('cover', 'today-product-photo size-full aspect-square')}>
                      <Image unoptimized src={task.photo} width={55} height={55} alt="" loading="lazy" data-media-mode="cover"
                        className={mediaObjectClass('cover')} onError={event => { event.currentTarget.hidden = true; }} />
                    </span> : null}
                    <span className="sr-only">{sectionLabels[task.section]} · {task.type}</span>
                    {task.assignment && !task.ownerId ? <label className="today-check">
                      <input type="checkbox" aria-label={'Select ' + task.title} disabled={!canAssign}
                        className="size-[1.1rem] accent-[#14213D] disabled:opacity-40"
                        checked={selected.includes(task.id)}
                        onChange={event => {
                          const checked = event.currentTarget.checked;
                          setSelected(previous => checked ? [...previous, task.id] : previous.filter(id => id !== task.id));
                        }} />
                    </label> : null}
                  </span>
                  <div className="today-task-copy">
                    <h3>{task.title}</h3>
                    {task.state === 'waiting' && <WorkStatus state="waiting">Waiting for others</WorkStatus>}
                    <p className="today-task-context">
                      {task.context} · <span className="today-owner-pill">{owner}</span>
                    </p>
                    {task.state === 'action' && task.dueAt !== null ? <p className="today-deadline" data-overdue={late}>
                      <WorkStatus state={late ? 'late' : 'current'}>{late ? taskDuration(observedAt - task.dueAt) + ' late' : 'Due soon'}</WorkStatus>{' '}
                      Due <time dateTime={new Date(task.dueAt).toISOString()} title="Nepal time">{taskTime(task.dueAt)}</time>

                    </p> : null}
                    <div className="today-task-activity">
                      <ActivityLine actorId={task.codConfirmationOrderId ? undefined : actorId}
                        activity={task.activity ?? { key: task.id, at: task.startedAt, label: task.type }} linkSelector="[data-review-open]" />
                      {!late && task.state !== 'done' && observedAt >= task.startedAt
                        ? <span>Open for {taskDuration(observedAt - task.startedAt)}</span> : null}
                    </div>
                  </div>
                  <div className="today-task-action">
                    {task.codConfirmationOrderId ? <>
                      <FirstCodConfirmation orderId={task.codConfirmationOrderId} actorId={actorId} compact />
                      <AdminOrderFulfillmentActions orderId={task.codConfirmationOrderId} status="confirmed" codNotConfirmedActorId={actorId} />
                    </> : (
                      <Link className="today-open-task" href={href} data-review-open>{task.action} <ArrowRight size={15} aria-hidden="true" /></Link>
                    )}
                    {task.helpRequestId && <StaffHelp actorId={actorId} job={{finish:task.helpRequestId}} />}
                    {task.reminder && <SellerChecklistRequest actorId={actorId} {...task.reminder} label="Remind seller" />}
                    {task.assignment && !task.ownerId ? <button type="button" disabled={!canAssign} onClick={() => startAssignment([task.id])}>I’ll do it</button> : null}
                  </div>
                </li>;
              })}
            </ul>
          ) : <div className="today-empty" aria-live="polite">
            <h3>{partialSources.length ? 'No matching tasks in the available records' : viewLabel[2]}</h3>
            {!partialSources.length && viewLabel[3] ? <p>{viewLabel[3]}</p> : null}
          </div>}
          {shown.length > limit ? <button type="button" className="today-more today-link"
            onClick={() => {
              const next = limit + 8;
              setLimit(next);
              window.history.replaceState(null, '', todayReturnTo(window.location.href, view, filters, '', next));
            }}>Show more tasks <ChevronDown size={15} aria-hidden="true" /></button> : null}
          {oldest && view !== 'mine' ? <div className="today-assign">
            <button type="button" className="today-button" disabled={busy || pending.length > 0}
              onClick={() => startAssignment([oldest.id], true)}>
              <UserRoundPlus size={17} aria-hidden="true" /> I’ll take the oldest job
            </button>
          </div> : null}
        </section>
        <div className="today-sidebar">
          {metrics}
          {sidebar}
        </div>
      </div>
      <Dialog open={assignmentOpen} onOpenChange={next => { if (!next) closeAssignment(); }}
        onOpenChangeComplete={next => {
          if (!next && !pending.length) {
            setDraft(null);
            setReason('');
          }
        }}>
        <DialogContent className="today-assignment-dialog" showCloseButton={!busy}>
          <DialogTitle>{draft?.oldest ? 'Assign the oldest available task to me' : 'I’ll do it'}</DialogTitle>
          <DialogDescription>{draft?.targets.length === 1
            ? draft.targets[0].title
            : `Assign ${draft?.targets.length ?? 0} selected tasks to yourself.`}</DialogDescription>
          <label className="today-assignment-reason">Assignment reason
            <textarea value={reason} maxLength={1000} disabled={busy || pending.length > 0}
              onChange={event => setReason(event.target.value)} />
          </label>
          <p className="text-sm">Enter at least 10 characters. This reason is saved with the assignment.</p>
          {message ? <output className="block">{message}</output> : null}
          <DialogFooter>
            <button type="button" className="today-button" disabled={busy} onClick={closeAssignment}>{pending.length ? 'Return to tasks' : 'Cancel'}</button>
            <button type="button" className="today-button today-button-primary"
              disabled={busy || (!pending.length && reason.trim().length < 10)} onClick={() => void assign()}>
              {busy ? 'Assigning…' : pending.length ? 'Retry the same assignment' : 'I’ll do it'}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
