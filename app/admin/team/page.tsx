import { env } from 'cloudflare:workers';
import { SettingsFinder } from '@/components/admin/settings-finder';
import { adminNavigation } from '@/lib/admin/navigation';
import { taskTime } from '@/lib/admin/task-time';
import { readAdminMessages } from '@/lib/operations/admin-message-history';
import { readMaintenanceWindow } from '@/lib/operations/runtime-controls';
import { supportAiConfig, supportAiStatus } from '@/lib/support/ai-replies';
import { TeamPeople } from '@/components/admin/team-people';
import { TeamWorkspace } from '@/components/admin/team-workspace';
import { safeAdminReturnTo } from '@/lib/admin/return-context';
import { requireStaffPage } from '@/lib/auth/staff';
import { requireDatabase } from '@/lib/db/d1';
import { listStaffAccessHistory } from '@/lib/db/repositories/staff-access-history';
import { getStaffPermissionProfile, listStaffPermissionChanges } from '@/lib/db/repositories/staff-permissions';
import { getTeamWorkspace } from '@/lib/operations/team-governance';
import { teamReadFence } from '@/lib/operations/team-read-fence';

export const dynamic = 'force-dynamic';

type TeamQuery = Record<string, string | string[] | undefined>;

async function settingsFinder(db: D1Database, actor: Awaited<ReturnType<typeof requireStaffPage>>) {
  const now = Date.now();
  const access = adminNavigation(actor.role, actor.permissions).map(item => item.href);
  const pause = access.includes('/admin/runtime-controls') ? await readMaintenanceWindow(db).catch(() => null) : null;
  const ai = access.includes('/admin/business-settings') ? await supportAiStatus(db, supportAiConfig(), now).catch(() => null) : null;
  const mail = access.includes('/admin/business-emails')
    ? await readAdminMessages(db, actor.id, { view: 'waiting', limit: 1, now }).then(r => r.summary).catch(() => null) : null;
  const aiStatus = { ready: 'On', off: 'Off', setup_needed: 'Setup needed', limited: 'Paused' };
  return <SettingsFinder access={access} status={{
    ai: ai ? aiStatus[ai] : 'Status unavailable',
    maintenance: !pause ? 'Status unavailable' : !pause.value || pause.value.endsAt <= now ? 'Open' :
      pause.value.startsAt > now ? 'Starts ' + taskTime(pause.value.startsAt) : 'Reopens ' + taskTime(pause.value.endsAt),
    email: mail ? mail.waiting + ' waiting · ' + mail.failures + ' failed' : 'Status unavailable',
  }} />;
}

export default async function TeamAccessPage({ searchParams }: { searchParams?: Promise<TeamQuery> } = {}) {
  const actor = await requireStaffPage('/admin/team');
  const db = requireDatabase(env as unknown as { DB?: D1Database });
  const query = await (searchParams ?? Promise.resolve({} as TeamQuery));
  const value = (key: string) => typeof query[key] === 'string' ? query[key] : undefined;
  const returnTo = safeAdminReturnTo(query.returnTo);
  const pageFence = await teamReadFence(db, actor.id);
  const model = await getTeamWorkspace(db, actor.id);
  if (model.mode === 'own') {
    return <TeamWorkspace model={model} actorId={actor.id} returnTo={returnTo} />;
  }

  const requestedTab = value('tab');
  const tab = requestedTab && ['people', 'coverage', 'calendar', 'identity', 'policies'].includes(requestedTab)
    ? requestedTab : 'people';
  const filters = { department: value('department'), status: value('status'), permission: value('permission') };

  if (tab !== 'people') {
    await pageFence();
    return <TeamWorkspace model={model} actorId={actor.id} tab={tab} returnTo={returnTo} filters={filters} />;
  }

  const editableMembers = model.people.filter((member) => member.staffRole === 'admin' && member.accountStatus === 'active');
  const [changes, history, permissionMembers] = await Promise.all([
    listStaffPermissionChanges(db),
    listStaffAccessHistory(db, actor.id),
    Promise.all(editableMembers.map(async (member) => ({
      ...await getStaffPermissionProfile(db, member.id),
      displayName: member.displayName,
      email: member.email,
    }))),
  ]);
  const pendingInvitations = model.invitations.filter((invitation) => invitation.status === 'pending')
    .map((invitation) => ({ id: String(invitation.id), email: String(invitation.email) }));
  const finder = actor.role === 'super_admin' && !Object.keys(query).length ? await settingsFinder(db, actor) : null;
  await pageFence();

  return (
    <TeamWorkspace
      model={model}
      actorId={actor.id}
      returnTo={returnTo}
      filters={filters}
      finder={finder}
      renderPeople={(people, href) => (
        <TeamPeople
          actorId={actor.id}
          people={people}
          permissionMembers={permissionMembers}
          pendingInvitations={pendingInvitations}
          selectedId={value('staff')}
          showHistory={value('view') === 'history'}
          staffNames={Object.fromEntries(model.people.map((member) => [member.id, member.displayName]))}
          history={history}
          href={href}
          {...changes}
        />
      )}
    />
  );
}

export const metadata = { title: 'Add or remove staff · Admin' };
