import { isGregorianDate } from '@/lib/dates/nepal-calendar';

export const feedbackSources = [
  ['public.contact', 'Contact page'],
  ['public.feedback', 'Feedback page'],
  ['public.footer-feedback', 'Footer feedback'],
] as const;

export type FeedbackFilter = { source: string; from: string; to: string; calendar?: 'ad' | 'bs' };

export function feedbackFilters(params: Partial<FeedbackFilter>) {
  const source = feedbackSources.find(([id]) => id === params.source)?.[0] ?? '';
  const day = (date?: string) => typeof date === 'string' && isGregorianDate(date) ? date : '';
  const from = day(params.from);
  const to = day(params.to);
  const invalid = Boolean((params.source && !source) || (params.from && !from) ||
    (params.to && !to) || (from && to && to < from));
  return {
    invalid,
    filters: { source, from, to, calendar: params.calendar === 'bs' ? 'bs' as const : 'ad' as const },
    range: {
      source: source || undefined,
      start: from ? Date.parse(from + 'T00:00:00+05:45') : undefined,
      endExclusive: to ? Date.parse(to + 'T00:00:00+05:45') + 86_400_000 : undefined,
    },
  };
}

export function feedbackHref(filters: FeedbackFilter, before?: { createdAt: number; id: string }) {
  const query = new URLSearchParams();
  if (filters.calendar === 'bs') query.set('calendar', 'bs');
  if (filters.source) query.set('source', filters.source);
  if (filters.from) query.set('from', filters.from);
  if (filters.to) query.set('to', filters.to);
  if (before) query.set('before', before.createdAt + ':' + before.id);
  return '/admin/feedback' + (query.size ? '?' + query.toString() : '');
}
