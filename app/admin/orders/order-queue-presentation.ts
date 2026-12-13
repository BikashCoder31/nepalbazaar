import { taskDuration, taskTime } from '@/lib/admin/task-time';

export const orderViews = [
  ['all', 'All orders'],
  ['pickup', 'Ready for pickup'],
  ['courier', 'With courier'],
  ['today', 'Placed today'],
  ['overdue','Overdue'],
  ['attention', 'Needs attention'],
  ['new', 'New'],
  ['transit', 'Pickup or with courier'],
  ['delivered', 'Delivered'],
] as const;

export type OrderView = (typeof orderViews)[number][0];
export type OrderFilters = {
  sort?: string;
  q?: string;
  status?: string;
  seller?: string;
  view?: OrderView;
};

const currency = new Intl.NumberFormat('en-NP', {
  style: 'currency',
  currency: 'NPR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

export const formatOrderTime = (time: number | null) => time == null ? 'Time unavailable' : taskTime(time);
export const orderMoney = (paisa: number) => currency.format(paisa / 100);
export const orderPaymentMode = (mode: string) =>
  mode === 'cod' ? 'Cash on delivery' : 'Prepaid';

export function orderStage(status: string) {
  const labels: Record<string, string> = {
    pending_payment: 'Awaiting payment',
    awaiting_cod_confirmation: 'Confirm cash order',
    ready_for_pickup: 'Ready for pickup',
    dispatched: 'With courier',
    return_in_transit: 'Returning',
    delivery_failed: 'Parcel problem',
  };
  const words = status.replaceAll('_', ' ');
  return labels[status] ?? words.charAt(0).toUpperCase() + words.slice(1);
}

export function orderQueueHref(
  filters: OrderFilters,
  page = 1,
  selection?: string,
) {
  const params = new URLSearchParams();
  if(filters.sort==='oldest')params.set('sort','oldest');
  if (filters.q) params.set('q', filters.q);
  if (filters.status) params.set('status', filters.status);
  if (filters.seller) params.set('seller', filters.seller);
  if (filters.view && filters.view !== 'all') params.set('view', filters.view);
  if (page > 1) params.set('page', String(page));
  if (selection) params.set('order', selection);
  return '/admin/orders' + (params.size ? '?' + params : '');
}

export function orderDeadline(dueAt: number | null, now: number) {
  if (dueAt === null) return null;
  const deadline = 'Due ' + formatOrderTime(dueAt);
  if (dueAt > now) return deadline;
  return deadline + (dueAt === now ? ' · due now' : ' · ' + taskDuration(now - dueAt) + ' overdue');
}
