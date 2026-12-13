import type { StaffHistoryItem } from '@/lib/forms/staff-history';
import { businessSettingDefinitions } from '@/lib/configuration/definitions';

const settingNames = new Map<string, string>(businessSettingDefinitions.map(item => [item.key, item.label]));

export async function staffHistoryLabels(db: D1Database, rows: readonly StaffHistoryItem[]) {
  const people = [...new Set(rows.flatMap(item => item.actorId ? [item.actorId] : []))];
  const settings = [...new Set(rows.flatMap(item => item.subjectType === 'business_setting' ? [item.subjectId] : []))];
  const list = (ids: string[]) => ids.map(() => '?').join(',');
  const [staffNames, versions] = await Promise.all([
    people.length ? db.prepare(`SELECT id,display_name AS name FROM users WHERE id IN (${list(people)})`)
      .bind(...people).all<{ id: string; name: string }>() : null,
    settings.length ? db.prepare(`SELECT id,setting_key AS settingKey,version FROM business_setting_versions WHERE id IN (${list(settings)})`)
      .bind(...settings).all<{ id: string; settingKey: string; version: number }>() : null,
  ]);
  return {
    staff: new Map(staffNames?.results.map(item => [item.id, item.name])),
    settings: new Map(versions?.results.map(item => [item.id, `${settingNames.get(item.settingKey) ?? 'Business setting'} · Version ${item.version}`])),
  };
}
