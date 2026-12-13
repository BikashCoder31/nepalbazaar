import type { BusinessSettingVersion } from '@/lib/db/repositories/business-settings';
import { taskTime } from '@/lib/admin/task-time';

type VersionTime = Pick<BusinessSettingVersion,
  'createdAt' | 'submittedAt' | 'approvedAt' | 'publishedAt' | 'effectiveFrom' | 'effectiveUntil'>;

export function HomepageVersionTimes({ version }: { version: VersionTime }) {
  const times = [
    ['Saved', version.createdAt], ['Sent for approval', version.submittedAt], ['Approved', version.approvedAt],
    ['Published', version.publishedAt], ['Starts', version.effectiveFrom], ['Ends', version.effectiveUntil],
  ] as const;
  return <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
    {times.map(([label, at]) => typeof at === 'number'
      ? <span key={label}>{label} <time dateTime={new Date(at).toISOString()}>{taskTime(at)}</time></span>
      : null)}
  </div>;
}
