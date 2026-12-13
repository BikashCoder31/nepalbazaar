'use client';
import Link from 'next/link';
import { notificationDestination, type NotificationAudience } from '@/lib/operations/notification-links';
import { useEffect, useRef, useState } from 'react';
import { taskDuration, taskTime, type reminderTiming } from '@/lib/admin/task-time';
import { Bell, Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {HttpResponseError} from '@/lib/http/client-request';
import {ACTOR_INTENT_HEADER} from '@/lib/http/actor-intent';
import {NOTIFICATION_READ_EVENT,NOTIFICATION_ACCESS_EVENT,CUSTOMER_ACCOUNT_ACCESS_EVENT,matchingNotificationScope,matchingCustomerAccountDenial,notificationAccessDenied} from '@/lib/operations/notification-client-events';
import type { NotificationRow } from '@/lib/db/repositories/operations';

interface NotificationListProps {
  initial: readonly NotificationRow[];
  workspace: NotificationAudience;
  accountId: string;
  unreadCount?: number;
  staffView?: {
    observedAt: number;
    timings: Record<string, ReturnType<typeof reminderTiming>>;
    reviews?: Record<string, { name: string | null; href: string }>;
  };
}
export function NotificationList(props:NotificationListProps){return <ScopedNotificationList key={JSON.stringify([props.accountId,props.workspace,props.initial.map(item=>item.id)])} {...props}/>;}
function ScopedNotificationList({
  initial,
  workspace,
  accountId,
  unreadCount,
  staffView,
}: NotificationListProps) {
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [readIds, setReadIds] = useState<Set<string>>(new Set());
  const [allRead, setAllRead] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [accessDenied,setAccessDenied]=useState(false),mounted=useRef(true),inFlight=useRef(false);
  useEffect(() => {
    mounted.current=true;
    const receive = (event: Event) => {
      const update = matchingNotificationScope(event,{accountId,workspace});
      if (update?.all) setAllRead(true);
      if (typeof update?.id === 'string') {
        const { id } = update;
        setReadIds(current => new Set([...current, id]));
      }
    };
    const deny=(event:Event)=>{if(matchingNotificationScope(event,{accountId,workspace})||matchingCustomerAccountDenial(event,{accountId,workspace})){setAccessDenied(true);setError('');}};
    window.addEventListener(NOTIFICATION_READ_EVENT, receive);window.addEventListener(NOTIFICATION_ACCESS_EVENT,deny);window.addEventListener(CUSTOMER_ACCOUNT_ACCESS_EVENT,deny);
    return () => {mounted.current=false;window.removeEventListener(NOTIFICATION_READ_EVENT,receive);window.removeEventListener(NOTIFICATION_ACCESS_EVENT,deny);window.removeEventListener(CUSTOMER_ACCOUNT_ACCESS_EVENT,deny);};
  }, [accountId,workspace]);
  async function markRead(id?: string) {
    if (inFlight.current || accessDenied || (!id && workspace !== 'customer')) return;
    inFlight.current=true;
    setError('');
    setBusy(id ?? 'all');
    try {
      const base = workspace === 'staff' ? '/api/admin/notifications' : '/api/notifications';
      const url = id ? base + '/' + encodeURIComponent(id) + '/read' : base;
      const response = await fetch(url, { method: 'POST', headers: { [ACTOR_INTENT_HEADER]: accountId } });
      const result=await response.json().catch(()=>null) as {ok?:boolean;error?:string}|null;
      if(!response.ok)throw new HttpResponseError(result?.error??'Notification could not be updated.',response.status);
      if (result?.ok !== true) throw new Error('Notification update was not confirmed. Try again.');
      window.dispatchEvent(new CustomEvent(NOTIFICATION_READ_EVENT, {
        detail: id ? { id, accountId, workspace } : { all: true, accountId, workspace },
      }));
    } catch (reason) {
      if(!mounted.current)return;
      if(reason instanceof HttpResponseError&&[401,403].includes(reason.status)){notificationAccessDenied({accountId,workspace});return;}
      setError(
        reason instanceof Error
          ? reason.message
          : 'Notification could not be updated.',
      );
    } finally {
      if(mounted.current){inFlight.current=false;setBusy(null);}
    }
  }
  if(accessDenied)return <div role="alert" className="rounded-xl border p-4"><p>Your signed-in account changed or notification access changed.</p><button type="button" className="mt-2 underline" onClick={()=>window.location.reload()}>Refresh workspace</button></div>;
  if (initial.length === 0)
    return (
      <div className="rounded-2xl border border-dashed bg-card p-10 text-center">
        <Bell className="mx-auto size-8 text-primary" />
        <h2 className="mt-4 font-heading text-2xl">{workspace === 'staff' ? 'No updates in this list' : 'You’re all caught up.'}</h2>
        <p className="mt-3 text-base leading-7 text-muted-foreground">
          Your updates will appear here when there’s something new.
        </p>
      </div>
    );
  const notices = initial.filter(item => item.channel === 'in_app' && item.audienceRole === workspace);
  const staffList = workspace === 'staff' && staffView;
  const unread = staffList && !allRead ? notices.filter(item => !item.readAt && !readIds.has(item.id)) : [];
  const rows = staffList && unreadOnly ? unread : notices;
  const remaining = allRead || unreadCount === undefined
    ? 0 : Math.max(0, unreadCount - notices.filter(item => !item.readAt && readIds.has(item.id)).length);
  return (
    <div className="space-y-3">
      {staffList ? <fieldset aria-label="Filter notifications" className="flex min-w-0 flex-wrap gap-2">
        <button type="button" aria-pressed={!unreadOnly} onClick={() => setUnreadOnly(false)}>All ({notices.length})</button>
        <button type="button" aria-pressed={unreadOnly} onClick={() => setUnreadOnly(true)}>Unread ({unread.length})</button>
      </fieldset> : null}
      {staffList && unreadOnly && unread.length === 0 ? <output>You’ve read every update in this list.</output> : null}
      {unreadCount !== undefined ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <output className="text-sm text-muted-foreground">{remaining ? `${remaining} unread` : 'You’re all caught up'}</output>
          {remaining ? <Button variant="outline" className="min-h-11 rounded-full" disabled={busy !== null} onClick={() => void markRead()}>
            <Check aria-hidden="true" />
            {busy === 'all' ? 'Updating…' : 'Mark all read'}
          </Button> : null}
        </div>
      ) : null}
      {error ? (
        <p
          role="alert"
          className="rounded-xl bg-destructive/10 p-4 text-sm text-destructive"
        >
          {error}
        </p>
      ) : null}
      {rows.map((item) => {
        const timing = staffList ? staffList.timings[item.id] : undefined;
        const submission = workspace === 'staff' && item.staffProductSubmission;
        const review = submission && staffList ? staffList.reviews?.[item.id] : undefined;
        const href = notificationDestination(workspace, item.audienceRole, item.relatedType, item.relatedId, {orderNumber:item.orderNumber,productStatus:item.productStatus,requiredPermission:item.requiredPermission});
        const read = allRead || Boolean(item.readAt) || readIds.has(item.id);
        return (
          <article
            key={item.id}
            className={
              'rounded-2xl border bg-card p-5 sm:p-6 ' +
              (read ? '' : 'border-primary/35')
            }
          >
            <div className="flex items-start gap-3">
              <span
                className={
                  'flex size-10 shrink-0 items-center justify-center rounded-xl ' +
                  (read
                    ? 'bg-muted text-muted-foreground'
                    : 'bg-secondary text-primary')
                }
              >
                <Bell className="size-5" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="break-words font-semibold">{submission ? 'A seller sent a product for review' : item.subjectEn}</h2>
                  {review && href ? <Link className="section-link inline-flex min-h-11 items-center" href={review.href}
                    onClick={() => { if (!read) void markRead(item.id); }}>Review product</Link> : null}
                  {href ? <Link className={workspace === 'customer' ? 'inline-flex min-h-11 items-center underline underline-offset-4' : 'mt-3 inline-block underline underline-offset-4'} href={href} onClick={() => { if (!read) void markRead(item.id); }}>{submission ? 'Open submission' : item.relatedType === 'order' && workspace === 'customer' ? 'Open related orders' : 'Open related record'}</Link> : null}
                {!read && item.channel === 'in_app' ? (
                    <span className="rounded-full bg-secondary px-2.5 py-1 text-xs font-semibold text-primary">
                      Unread
                    </span>
                  ) : null}
                </div>
                <p className="mt-2 whitespace-pre-wrap break-words text-base leading-7 text-muted-foreground">
                  {submission ? <>
                    {review?.name && <strong className="block">{review.name}</strong>}
                    {item.bodyEn.startsWith('Your full product was received.') ? 'Check the category and product details before publishing.'
                      : 'Open the submitted version to check the details. Later draft edits are separate.'}
                  </> : item.bodyEn}
                </p>
                <p className="mt-3 text-sm text-muted-foreground">
                  {staffList ? <time dateTime={new Date(item.createdAt).toISOString()} title="Nepal time">Sent {taskTime(item.createdAt)}</time>
                    : new Date(item.createdAt).toLocaleString('en-NP', { timeZone: 'Asia/Kathmandu' })}
                  {staffList && staffList.observedAt >= item.createdAt ? ' · ' + taskDuration(staffList.observedAt - item.createdAt) + ' ago' : null}
                  {item.channel !== 'in_app'
                    ? ' · ' + item.channel.toUpperCase() + ' · ' + item.status
                    : ''}
                </p>
                {staffList && timing ? <p className="mt-2 text-sm font-semibold">
                  {timing.label}
                  {timing.deadline !== null ? <> <time dateTime={new Date(timing.deadline).toISOString()}>{taskTime(timing.deadline)}</time>
                    {staffList.observedAt >= timing.deadline ? <span className="text-red-800"> · {taskDuration(staffList.observedAt - timing.deadline)} overdue</span> : null}
                  </> : null}
                </p> : null}
                {!read && item.channel === 'in_app' ? (
                  <Button
                    variant="outline"
                    className="mt-4 min-h-11 rounded-full"
                    disabled={busy !== null}
                    onClick={() => void markRead(item.id)}
                  >
                    <Check />
                    {busy === item.id ? 'Updating…' : 'Mark as read'}
                  </Button>
                ) : null}
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
}
