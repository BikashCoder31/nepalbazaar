'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type SubmitEvent } from 'react';
import { taskDuration, taskTime } from '@/lib/admin/task-time';
import { Button } from '@/components/ui/button';
import type { MaintenanceWindow, RuntimeControlAction } from '@/lib/operations/runtime-controls';

type Setting<T> = { value: T; revision: string | null };
type Feedback = { text: string; error?: boolean };
const field = 'min-h-11 w-full rounded-lg border bg-background px-3';
const readClock = () => Date.now();

function validMinutes(value: number, max: number) {
  return Number.isInteger(value) && value >= 5 && value <= max;
}

function scheduleProblem(startsAt: number | null, minutes: number, now: number) {
  if (!validMinutes(minutes, 1440)) return 'Enter 5 to 1,440 minutes in whole numbers.';
  if (startsAt !== null && (!Number.isFinite(startsAt) || startsAt <= now || startsAt > now + 90 * 86_400_000))
    return 'Choose a future start time in Nepal within the next 90 days.';
}

export function RuntimeControls({ actorId, initialWindow, initialIdle, initialNow }: {
  actorId: string;
  initialWindow: Setting<MaintenanceWindow | null>;
  initialIdle: Setting<number>;
  initialNow: number;
}) {
  const [maintenance, setMaintenance] = useState(initialWindow);
  const [idle, setIdle] = useState(initialIdle);
  const [now, setNow] = useState(initialNow);
  const [start, setStart] = useState<'now' | 'later'>('now');
  const [when, setWhen] = useState('');
  const [duration, setDuration] = useState('60');
  const [idleInput, setIdleInput] = useState(String(initialIdle.value));
  const saving = useRef(false);
  const [busy, setBusy] = useState(false);
  const [maintenanceFeedback, setMaintenanceFeedback] = useState<Feedback>();
  const [idleFeedback, setIdleFeedback] = useState<Feedback>();

  const startsAt = start === 'now' ? null : Date.parse(when + ':00+05:45');
  const problem = scheduleProblem(startsAt, Number(duration), now);
  const idleValid = validMinutes(Number(idleInput), 120);
  const window = maintenance.value;
  const scheduled = !!window && window.startsAt > now;
  const active = !!window && window.startsAt <= now && window.endsAt > now;
  useEffect(() => {
    const tick = setInterval(() => setNow(readClock()), 30_000);
    return () => clearInterval(tick);
  }, []);
  useEffect(() => {
    const boundary = scheduled ? window?.startsAt : active ? window?.endsAt : undefined;
    if (boundary === undefined) return;
    const timer = setTimeout(() => setNow(readClock()), Math.min(Math.max(0, boundary - readClock()), 2_147_483_647));
    return () => clearTimeout(timer);
  }, [window, scheduled, active, now]);

  async function save(input: RuntimeControlAction) {
    const report = input.action === 'idle' ? setIdleFeedback : setMaintenanceFeedback;
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    report(undefined);
    try {
      const response = await fetch('/api/admin/runtime-controls', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-hastabazaar-actor': actorId },
        body: JSON.stringify(input),
      });
      const data = await response.json().catch(() => null) as Partial<Setting<number | MaintenanceWindow | null>> & { error?: string } | null;
      if (!response.ok || !data || typeof data.revision !== 'string')
        throw new Error(data?.error ?? 'Could not confirm the change. Refresh to check its current value.');
      if (input.action === 'idle') {
        if (typeof data.value !== 'number' || data.value !== input.minutes) throw new Error('The saved timeout could not be confirmed. Refresh the page.');
        setIdle({ revision: data.revision, value: data.value });
        report({ text: 'Your inactivity limit was saved.' });
      } else {
        if (input.action === 'end' ? data.value !== null : !data.value || typeof data.value !== 'object' ||
          !Number.isSafeInteger(data.value.startsAt) || !Number.isSafeInteger(data.value.endsAt) ||
          (input.startsAt != null && data.value.startsAt !== input.startsAt) ||
          data.value.endsAt - data.value.startsAt !== input.minutes * 60_000)
          throw new Error('The saved maintenance window could not be confirmed. Refresh the page.');
        const saved = data.value;
        if (typeof saved === 'number' || saved === undefined) throw new Error('Refresh to check the saved pause.');
        setMaintenance({ revision: data.revision, value: saved });
        setNow(readClock());
        report({ text: input.action === 'end' ? 'The maintenance window is off.' :
          input.startsAt === null ? 'Maintenance is on.' : 'The maintenance window was scheduled.' });
      }
    } catch (error) {
      report({ text: error instanceof Error ? error.message : 'Could not save the setting.', error: true });
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  function startMaintenance(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const reason = scheduleProblem(startsAt, Number(duration), readClock());
    if (reason) {
      setMaintenanceFeedback({ text: reason, error: true });
      return;
    }
    void save({ action: 'schedule', revision: maintenance.revision, startsAt, minutes: Number(duration) });
  }

  return <div className="grid min-w-0 gap-4 lg:grid-cols-2">
    <section className="min-w-0 space-y-4 rounded-xl border bg-card p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-heading text-xl">Pause the shop</h2>
        <span className="rounded-full bg-muted px-3 py-1 text-sm font-medium">{active ? 'On now' : scheduled ? 'Scheduled' : 'Off'}</span>
      </div>
      <p className="text-sm text-muted-foreground">Pause shopping and Seller Studio during an upgrade. Staff can still sign in and open Super Admin.</p>
      {window && (active || scheduled) && <div className="space-y-2 rounded-lg border p-3 text-sm">
        <p>{active ? 'Started' : 'Starts'} {taskTime(window.startsAt)} Nepal time</p>
        <p>Reopens {taskTime(window.endsAt)} Nepal time</p>
        <p className="font-semibold">{taskDuration((scheduled ? window.startsAt : window.endsAt) - now)} until {scheduled ? 'the pause starts' : 'reopening'}</p>
        <Button type="button" variant="outline" disabled={busy} className="min-h-11"
          onClick={() => void save({ action: 'end', revision: maintenance.revision })}>
          {active ? 'End maintenance now' : 'Cancel scheduled maintenance'}
        </Button>
      </div>}
      <form data-form-id="staff.maintenance-window" onSubmit={startMaintenance} className="grid gap-3">
        <label className="grid gap-1 text-sm font-semibold">
          Start
          <select className={field} value={start} onChange={event => setStart(event.target.value === 'later' ? 'later' : 'now')} disabled={busy}>
            <option value="now">Start now</option>
            <option value="later">Schedule for later</option>
          </select>
        </label>
        {start === 'later' && <label className="grid gap-1 text-sm font-semibold">
          Start date and time in Nepal
          <input type="datetime-local" required className={field} value={when} onChange={event => setWhen(event.target.value)} disabled={busy} />
        </label>}
        <label className="grid gap-1 text-sm font-semibold">
          Duration in minutes
          <input type="number" min={5} max={1440} step={1} required className={field} value={duration} onChange={event => setDuration(event.target.value)} disabled={busy} />
        </label>
        {problem ? <p className="text-sm text-muted-foreground">{problem}</p> :
          <div className="rounded-xl bg-muted p-3 text-sm leading-6" aria-live="polite">
            <p className="font-semibold">{startsAt === null ? 'If you start now' : 'Planned pause'} · Nepal time</p>
            <p>From {taskTime(startsAt ?? now)}</p>
            <p>Reopens {taskTime((startsAt ?? now) + Number(duration) * 60_000)}</p>
            {active && startsAt != null && <p className="font-semibold text-destructive">Saving this plan reopens the shop now and pauses it again later.</p>}
          </div>}
        <Button type="submit" disabled={busy || !!problem} className="min-h-11 justify-self-start">
          {active || scheduled ? 'Replace maintenance window' : start === 'now' ? 'Start maintenance' : 'Schedule maintenance'}
        </Button>
      </form>
      {maintenanceFeedback && <p role={maintenanceFeedback.error ? 'alert' : 'status'} className={maintenanceFeedback.error ? 'text-sm text-destructive' : 'text-sm'}>{maintenanceFeedback.text}</p>}
    </section>

    <div className="min-w-0 space-y-4">
      <section id="logout" className="scroll-mt-24 space-y-4 rounded-xl border bg-card p-4 sm:p-6">
        <h2 className="font-heading text-xl">My automatic logout</h2>
        <p className="text-sm text-muted-foreground">You currently sign out after <strong>{idle.value} minutes</strong> without activity. This only changes your account. You must sign in again after 8 hours, even if you stay active.</p>
        <form data-form-id="staff.automatic-logout" className="grid gap-3" onSubmit={event => {
          event.preventDefault();
          if (!idleValid || Number(idleInput) === idle.value) return;
          void save({ action: 'idle', revision: idle.revision, minutes: Number(idleInput) });
        }}>
          <label className="grid gap-1 text-sm font-semibold">
            Minutes without activity
            <input type="number" min={5} max={120} step={1} required className={field} value={idleInput}
              onChange={event => setIdleInput(event.target.value)} disabled={busy} />
          </label>
          <p className="text-sm text-muted-foreground">Choose 5 to 120 minutes in whole numbers.</p>
          <Button type="submit" disabled={busy || !idleValid || Number(idleInput) === idle.value} className="min-h-11 justify-self-start">Save logout time</Button>
        </form>
        {idleFeedback && <p role={idleFeedback.error ? 'alert' : 'status'} className={idleFeedback.error ? 'text-sm text-destructive' : 'text-sm'}>{idleFeedback.text}</p>}
      </section>

      <section className="space-y-2 rounded-xl border bg-card p-4 sm:p-6">
        <h2 className="font-heading text-xl">My two-step verification</h2>
        <p className="text-sm text-muted-foreground">Turn verification on or off for your Super Admin account in Account security.</p>
        <Link href="/security?return_to=%2Fadmin%2Fruntime-controls" className="section-link inline-flex min-h-11 items-center">Manage two-step verification</Link>
      </section>
    </div>
  </div>;
}
