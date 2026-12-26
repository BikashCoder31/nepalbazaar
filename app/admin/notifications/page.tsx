import { env } from 'cloudflare:workers';
import Link from 'next/link';
import { AdminPageTitle } from '@/components/admin/page-help';
import { readAdminReviewTasks } from '@/components/admin/admin-review-data';
import { reviewTaskHref } from '@/lib/admin/review-task-links';
import { can } from '@/lib/marketplace/permissions';
import { adminSections } from '@/components/admin/admin-sections';
import { NotificationList } from '@/components/account/notification-list';
import { reminderTiming } from '@/lib/admin/task-time';
import { requireStaffPage } from '@/lib/auth/staff';
import { requireDatabase } from '@/lib/db/d1';
import { listNotifications } from '@/lib/db/repositories/operations';
import { canViewStaffNotification } from '@/lib/operations/notification-links';
import { financialNoticeTypes } from '@/lib/operations/financial-notice-links';
import { readReminderMilestones } from '@/lib/operations/reminder-notice-sources';

export const dynamic = 'force-dynamic';
const observedTime = () => Date.now();
const noticeLimit = 100;

export default async function StaffNotificationsPage({ searchParams }: { searchParams?: Promise<{ view?: string; page?:string }> } = {}) {
  const staff = await requireStaffPage('/admin/notifications');
  const params=await searchParams;
  const view = params?.view;
  const reminders = view === 'reminders';
  const payments = view === 'money-notices';
  const title = reminders ? 'Reminders' : payments ? 'Payment alerts' : 'All notifications';
  const database = requireDatabase(env as unknown as { DB?: D1Database });
  const items = await listNotifications(database, staff.id, noticeLimit + 1, 'staff').catch(() => null);
  const visible = (items ?? []).slice(0, noticeLimit).filter(item => canViewStaffNotification(staff, item.relatedType, item.requiredPermission));
  const matching = reminders ? visible.filter(item => item.relatedType === 'operational_reminder')
    : payments ? visible.filter(item => item.relatedType && Object.hasOwn(financialNoticeTypes, item.relatedType))
    : visible;

  const size=8;
  const pages=Math.max(1,Math.ceil(matching.length/size));
  const page=Math.min(pages,Math.max(1,Number.parseInt(params?.page??'1',10)||1));
  const filtered=matching.slice((page-1)*size,page*size);
  function pageLink(number:number) {
    const query=new URLSearchParams({page:String(number)});
    if((reminders||payments)&&view)query.set('view',view);
    return '/admin/notifications?'+query;
  }
  const reviews: Record<string, { name: string | null; href: string }> = {};
  const submissions = filtered.filter(item => item.staffProductSubmission);
  if (submissions.length && can(staff, 'product.review')) {
    const tasks = await readAdminReviewTasks(database, staff.id);
    for (const notice of submissions) {
      const task = tasks?.find(row => row.sourceType === 'product_intake_review' && row.sourceId === notice.relatedId &&
        (row.sourceStatus === 'submitted' || row.sourceStatus === 'in_review'));
      if (task) reviews[notice.id] = {
        name: task.recordTitle || null, href: reviewTaskHref(task, '/admin/notifications'),
      };
    }
  }

  // Only attach timings for the staff member's current, permitted reminder notices.
  const timings: Record<string, ReturnType<typeof reminderTiming>> = {};
  const milestones = await readReminderMilestones(database, filtered).catch(() => null);
  let incomplete = false;
  for (const item of filtered) {
    if (item.relatedType !== 'operational_reminder' || !item.relatedId) continue;
    const milestone = milestones?.get(item.relatedId);
    if (milestone) timings[item.id] = reminderTiming(milestone);
    else incomplete = true;
  }
  const allowed = new Set(adminSections(staff.role, staff.permissions).flatMap(section => section.tabs.map(tab => tab.href)));
  const links = [
    ['/admin/notifications', 'All notifications', !payments && !reminders],
    ['/admin/notifications?view=reminders', 'Reminders', reminders],
    ['/admin/notifications?view=money-notices', 'Payment alerts', payments],
    ['/admin/business-emails', 'Outgoing emails', false],
    ['/admin?workspace=reviews', 'Tasks to review', false],
  ] as const;

  return <div className="today-notifications space-y-5">
    <AdminPageTitle><h1 className="section-title">{title}</h1></AdminPageTitle>
    <p className="text-muted-foreground">
      {reminders ? 'Check the follow-up time and open the task to see what still needs doing.'
        : payments ? 'Open the payment record to check the amount, evidence and next step.'
        : 'Open an update to see the related record.'}
      {' '}Reading a notification leaves the task open. All times are in Nepal time.
    </p>
    <nav aria-label="Related work" className="flex flex-wrap gap-2">
      {links.filter(([href, , current]) => allowed.has(href) && !current).map(([href, label]) =>
        <Link key={href} href={href} className="admin-button">{label}</Link>)}
    </nav>
    {items && items.length > noticeLimit && <p className="text-sm">This view covers your latest {noticeLimit} work notifications.</p>}
    {incomplete && <output className="block text-sm">Some reminder times could not be loaded. Open the task to check its deadline.</output>}
    {pages>1 && <nav aria-label="Notification pages" className="flex flex-wrap items-center gap-3">
      {page>1&&<Link href={pageLink(page-1)} className="admin-button">Newer</Link>}
      <span>Page {page} of {pages}</span>
      {page<pages&&<Link href={pageLink(page+1)} className="admin-button">Older</Link>}
    </nav>}
    {items ? <NotificationList key={title+page} workspace="staff" accountId={staff.id} initial={filtered}
      staffView={{ observedAt: observedTime(), timings, reviews }} /> : <p role="alert">Couldn’t load your notifications. Refresh this page to try again.</p>}
  </div>;
}

export const metadata = { title: 'Notifications · Admin' };
