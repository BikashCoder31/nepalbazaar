import { AdminPageTitle } from '@/components/admin/page-help';
import { env } from 'cloudflare:workers';
import Link from 'next/link';
import { OrderItemPhoto } from './[id]/order-item-photo';
import { ArrowRight, ChevronRight, ListFilter, PackageOpen, Search, X } from 'lucide-react';
import {ActivityLine,QueueOrder} from '@/components/admin/activity-controls';
import { SharedReviewQueue } from '@/components/admin/shared-review-queue';
import { readAdminReviewTasks } from '@/components/admin/admin-review-data';
import { requireStaffPage } from '@/lib/auth/staff';
import { requireDatabase } from '@/lib/db/d1';
import { can } from '@/lib/marketplace/permissions';
import { orderQueueStatuses } from '@/lib/admin/queue-filters';
import { withAdminReturnTo } from '@/lib/admin/return-context';
import { getOperationsOrderDetail } from '@/lib/db/repositories/fulfillment';
import {
  loadQueryPresentationConfig,
  queryFieldPresentation,
} from '@/lib/catalog/shop-query';
import { OrderQueueLink, OrderQueueNavigation } from './order-queue-navigation';
import {
  orderContact,
  queueCash,
  readOrderQueue,
  type OrderQueueParams,
} from './read-order-queue';
import {
  formatOrderTime,
  orderDeadline,
  orderMoney,
  orderPaymentMode,
  orderQueueHref,
  orderStage,
  orderViews,
} from './order-queue-presentation';
import { OrderStageBadge } from './order-stage-badge';

export const dynamic = 'force-dynamic';
const filterFormId = 'staff.order-queue-filter';
const requestTime = () => Date.now();
const fieldClass =
  'min-h-11 w-full min-w-0 rounded-lg border border-[#D4C2A6] bg-card px-3 text-sm';
const buttonClass =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-[#D4C2A6] px-3 text-sm font-semibold hover:bg-[#EEE5D5]';

export default async function AdminOrdersPage({
  searchParams,
}: {
  searchParams?: Promise<OrderQueueParams>;
}) {
  const staff = await requireStaffPage('/admin/orders', 'order.manage');
  const database = requireDatabase(env as unknown as { DB?: D1Database });
  const params = (await searchParams) ?? {};
  if (params.workspace === 'answers') {
    const tasks = await readAdminReviewTasks(database, staff.id);
    return (
      <div className="space-y-5">
        <AdminPageTitle>
          <h1 className="section-title">Seller replies about orders</h1>
        </AdminPageTitle>
        <SharedReviewQueue
          tasks={
            tasks?.filter((task) => task.sourceType === 'order_response') ?? []
          }
          actorId={staff.id}
          unavailable={tasks === null}
        />
      </div>
    );
  }
  const now = requestTime();
  const [
    { filters, orders, total, page, pageCount, offset, viewCounts },
    presentation,
  ] = await Promise.all([
    readOrderQueue(database, params, {
      now,
      isSuperAdmin: staff.role === 'super_admin',
      canViewFinanceFollowups: can(staff, 'payout.prepare'),
    }),
    loadQueryPresentationConfig(database, filterFormId),
  ]);
  const searched = queryFieldPresentation(
    filterFormId,
    presentation.config,
    'q',
    {
      label: 'Find an order',
      placeholder: 'Order, customer, seller or phone',
      helpText: 'Search by order number, customer, seller, email or phone.',
    },
  );
  const statusField = queryFieldPresentation(
    filterFormId,
    presentation.config,
    'status',
    { label: 'Stage' },
  );
  const selection =
    orders.find((order) => order.id === params.order) ?? orders[0];
  const selected = selection
    ? await getOperationsOrderDetail(database, selection.id)
    : null;
  const recentHistory = selected
    ? [
        ...selected.history.map((event) => ({
          id: event.id,
          status: event.toStatus,
          time: event.createdAt,
        })),
        ...(selected.deliveredAt &&
        !selected.history.some((event) => event.toStatus === 'delivered')
          ? [
              {
                id: 'recorded-delivery',
                status: 'delivered',
                time: selected.deliveredAt,
              },
            ]
          : []),
      ]
        .sort((left, right) => right.time - left.time)
        .slice(0, 3)
        .reverse()
    : [];
  const selectedSellers = selected
    ? [...new Set(selected.items.map((item) => item.sellerName))]
    : [];
  const returnTo = orderQueueHref(filters, page, selection?.id);
  const detailHref = selected
    ? withAdminReturnTo(
        '/admin/orders/' + encodeURIComponent(selected.id),
        returnTo,
      )
    : '';
  const records = orders.map((order) => {
    const contact = orderContact(order.addressJson);
    const status = order.parcelProblem ? 'delivery_failed' : order.status;
    return {
      ...order,
      status,
      contact,
      customer:
        contact?.recipientName || order.customerPhone || order.customerEmail,
      location: [contact?.locality, contact?.municipality || contact?.district]
        .filter(Boolean)
        .join(', '),
      seller:
        order.sellerCount > 1
          ? order.sellerName + ' +' + (order.sellerCount - 1)
          : order.sellerName,
      cash: queueCash(order),
      due: [
        order.customerUnavailable ? 'Couldn’t reach customer' : order.parcelProblem ? 'Parcel problem' : null,
        orderDeadline(order.dueAt, now),
        order.pickupAt !== null ? 'Pickup from ' + formatOrderTime(order.pickupAt) : null,
      ].filter(Boolean).join(' · ') || (order.status === 'delivered' ? 'Done' : '—'),
      urgent: Boolean(order.parcelProblem || (order.dueAt !== null && order.dueAt <= now)),
      href: orderQueueHref(filters, page, order.id) + '#order-preview',
    };
  });
  const activeFilters = [
    { key: 'q' as const, label: 'Search', value: filters.q },
    {
      key: 'status' as const,
      label: 'Stage',
      value: filters.status ? orderStage(filters.status) : '',
    },
    { key: 'seller' as const, label: 'Seller', value: filters.seller },
  ].filter((filter) => filter.value);

  return (
    <div className="min-w-0 space-y-4">
      <AdminPageTitle>
        <h1 className="section-title">Orders &amp; delivery</h1>
      </AdminPageTitle>
      <div
        className={
          selected
            ? 'grid min-w-0 gap-6 xl:grid-cols-[minmax(0,1fr)_17rem] 2xl:grid-cols-[minmax(0,1fr)_19rem]'
            : 'min-w-0'
        }
      >
        <OrderQueueNavigation
          formId={filterFormId}
          updatedAt={now}
          exportRows={[
            [
              'Order',
              'Placed (Nepal time)',
              'Customer',
              'Seller',
              'Stage',
              'Cash',
              'Total (NPR)',
              'Due',
            ],
            ...records.map((row) => [
              row.orderNumber,
              formatOrderTime(row.placedAt),
              row.customer,
              row.seller,
              orderStage(row.status),
              row.cash,
              row.grandTotalPaisa / 100,
              row.due,
            ]),
          ]}
          toolbar={
            <form
              key={orderQueueHref(filters)}
              data-form-id="staff.order-queue-filter"
              method="GET"
              action="/admin/orders"
              className="contents sm:grid sm:min-w-0 sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-2"
            >
              {filters.sort?<input type="hidden" name="sort" value={filters.sort}/>:null}
              {filters.view && filters.view !== 'all' ? (
                <input type="hidden" name="view" value={filters.view} />
              ) : null}
              <div className="relative col-span-3 min-w-0 sm:col-span-1">
                <label htmlFor="order-search" className="sr-only">
                  {searched.label}
                </label>
                <input
                  id="order-search"
                  name="q"
                  type="search"
                  maxLength={120}
                  defaultValue={filters.q}
                  placeholder={searched.placeholder}
                  className={fieldClass + ' pl-11'}
                  aria-describedby={
                    searched.helpText ? 'order-search-help' : undefined
                  }
                />
                {searched.helpText ? (
                  <p id="order-search-help" className="sr-only">
                    {searched.helpText}
                  </p>
                ) : null}
                <button
                  type="submit"
                  className="absolute left-0 top-0 grid size-11 place-items-center rounded-l-lg text-muted-foreground"
                  aria-label="Search orders"
                >
                  <Search className="size-4" aria-hidden="true" />
                </button>
              </div>
              <details className="relative sm:static">
                <summary
                  className={
                    buttonClass +
                    ' cursor-pointer list-none [&::-webkit-details-marker]:hidden'
                  }
                >
                  <ListFilter className="size-4" aria-hidden="true" /> Filters
                </summary>
                <div className="absolute left-0 top-full z-20 mt-2 w-[min(19rem,calc(100vw-2rem))] space-y-3 rounded-xl border bg-card p-4 shadow-lg sm:left-auto sm:right-0 sm:w-80">
                  <label className="block space-y-1 text-sm font-semibold">
                    {statusField.label}
                    <select
                      name="status"
                      defaultValue={filters.status || ''}
                      className={fieldClass}
                    >
                      <option value="">All stages</option>
                      {orderQueueStatuses.map((status) => (
                        <option value={status} key={status}>
                          {orderStage(status)}
                        </option>
                      ))}
                    </select>
                  </label>
                  {statusField.helpText ? (
                    <p className="text-sm text-muted-foreground">
                      {statusField.helpText}
                    </p>
                  ) : null}
                  <label className="block space-y-1 text-sm font-semibold">
                    Seller
                    <input
                      name="seller"
                      maxLength={160}
                      defaultValue={filters.seller}
                      placeholder="Seller name"
                      className={fieldClass}
                    />
                  </label>
                  <button
                    className={
                      buttonClass +
                      ' w-full bg-[#14213D] text-white hover:bg-[#26324C]'
                    }
                    type="submit"
                  >
                    Apply filters
                  </button>
                </div>
              </details>
            </form>
          }
        >
          <nav
            aria-label="Order views and filters"
            className="flex min-w-0 flex-wrap items-center gap-1.5"
          >
            {orderViews.map(([value, label]) => (
              <OrderQueueLink
                key={value}
                href={orderQueueHref({ ...filters, view: value })}
                className={
                  'inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3 text-sm whitespace-nowrap ' +
                  (filters.view === value
                    ? 'border-[#14213D] bg-[#14213D] text-white'
                    : 'border-[#D4C2A6] bg-card hover:bg-[#EEE5D5]')
                }
                aria-current={filters.view === value ? 'page' : undefined}
              >
                {label} <span className="opacity-80">{viewCounts[value]}</span>
              </OrderQueueLink>
            ))}
            {activeFilters.map(({ key, label, value }) => (
              <OrderQueueLink
                key={key}
                href={orderQueueHref({ ...filters, [key]: '' })}
                className="inline-flex min-h-11 min-w-0 max-w-full items-center gap-2 rounded-full bg-[#EEE5D5] px-3 text-sm font-semibold"
                aria-label={
                  'Remove ' + label.toLowerCase() + ' filter ' + value
                }
              >
                <span className="break-all">
                  {label} · {value}
                </span>
                <X className="size-4 shrink-0" aria-hidden="true" />
              </OrderQueueLink>
            ))}
            {activeFilters.length || filters.view !== 'all' ? (
              <OrderQueueLink
                href="/admin/orders"
                className="inline-flex min-h-11 items-center px-2 text-sm text-[#46536F] underline underline-offset-4"
              >
                Clear all
              </OrderQueueLink>
            ) : null}
          </nav>
          {filters.view === 'pickup' && total > 0 && (
            <Link className="section-link inline-flex min-h-11 items-center gap-2" href="/admin/orders/dispatch?lane=ready">
              Check which parcels still need a booking <ArrowRight aria-hidden="true" className="size-4" />
            </Link>
          )}
          {presentation.unavailable ? (
            <p className="text-sm text-muted-foreground">
              Filter labels could not load. Standard filters are available.
            </p>
          ) : null}
          {!records.length ? (
            <div className="rounded-xl border bg-card p-8 text-center">
              <PackageOpen
                className="mx-auto mb-2 size-6 text-muted-foreground"
                aria-hidden="true"
              />
              <h2 className="font-semibold">
                {activeFilters.length || filters.view !== 'all'
                  ? 'No matching orders'
                  : 'No orders yet'}
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {activeFilters.length || filters.view !== 'all'
                  ? 'Try another search or clear the filters.'
                  : 'New orders will appear here after they are placed.'}
              </p>
            </div>
          ) : (
            <section className="min-w-0 rounded-2xl border bg-card" aria-labelledby="order-results">
              <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 sm:px-5">
                <h2 id="order-results" className="font-heading text-xl">
                {orderViews.find(([value]) => value === filters.view)?.[1]} ({total})
                </h2>
                <QueueOrder oldest={filters.sort === 'oldest'} latestHref={orderQueueHref({ ...filters, sort: undefined })} oldestHref={orderQueueHref({ ...filters, sort: 'oldest' })} />
              </header>
              <ul className="divide-y" aria-label="Orders">
                {records.map((row) => (
                  <li key={row.id} className="min-w-0">
                    <OrderQueueLink
                      href={row.href}
                      selection
                      aria-current={selection?.id === row.id ? 'true' : undefined}
                      className="flex min-w-0 items-start gap-3 px-3 py-4 hover:bg-[#faf8f3] focus-visible:-outline-offset-2 aria-[current=true]:bg-[#fdf8ed] sm:items-center sm:gap-4 sm:px-5"
                    >
                      <OrderItemPhoto key={row.mediaId} mediaId={row.mediaId} compact />
                      <span className="grid min-w-0 flex-1 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(7rem,32%)] sm:items-center">
                        <span className="grid min-w-0 gap-1 wrap-anywhere">
                          <strong>{row.orderNumber} · {row.customer}</strong>
                          <span className="text-sm text-muted-foreground">
                            {[row.seller, row.location].filter(Boolean).join(' · ')}
                          </span>
                          <ActivityLine actorId={staff.id} selected={params.order === row.id} overdue={row.dueAt !== null && row.dueAt <= now}
                            activity={{ key: 'order:' + row.id, at: row.activityAt, updated: row.placedAt !== null && row.activityAt > row.placedAt, label: row.activityLabel }} />
                          {row.placedAt !== null && row.activityAt > row.placedAt && (
                            <span className="text-xs text-muted-foreground">Placed {formatOrderTime(row.placedAt)}</span>
                          )}
                          {row.due !== '—' && row.due !== 'Done' && (
                            <span className={row.urgent ? 'text-sm font-semibold text-red-800' : 'text-sm text-muted-foreground'}>
                              {row.due}
                            </span>
                          )}
                        </span>
                        <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 wrap-anywhere sm:flex-col sm:items-end sm:text-right">
                          <OrderStageBadge status={row.status} />
                          <strong className="tabular-nums">{orderMoney(row.grandTotalPaisa)}</strong>
                          <span className="text-xs text-muted-foreground">
                            {orderPaymentMode(row.paymentMode)} · {row.cash}
                          </span>
                        </span>
                      </span>
                      <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                    </OrderQueueLink>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <nav
            aria-label="Order queue pages"
            className="flex flex-wrap items-center justify-between gap-2"
          >
            <p className="text-sm text-[#46536F]">
              {records.length
                ? `Showing ${offset + 1}–${offset + records.length} of ${total}`
                : 'Showing 0 orders'}
            </p>
            {pageCount > 1 ? (
              <div className="flex gap-2">
                {page > 1 ? (
                  <OrderQueueLink
                    className={buttonClass}
                    href={orderQueueHref(filters, page - 1)}
                  >
                    Previous
                  </OrderQueueLink>
                ) : null}
                {page < pageCount ? (
                  <OrderQueueLink
                    className={buttonClass}
                    href={orderQueueHref(filters, page + 1)}
                  >
                    Next
                  </OrderQueueLink>
                ) : null}
              </div>
            ) : null}
          </nav>
        </OrderQueueNavigation>
        {selected && selection ? (
          <aside
            id="order-preview"
            aria-labelledby="order-preview-title"
            className="flex min-w-0 scroll-mt-20 flex-col gap-4 rounded-xl border bg-[#FCF9F4] p-4"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h2
                  id="order-preview-title"
                  className="break-words font-semibold"
                >
                  {selected.orderNumber}
                </h2>
                <p className="text-sm text-[#46536F]">
                  Placed {formatOrderTime(selected.placedAt)} ·{' '}
                  {orderPaymentMode(selected.paymentMode)}
                </p>
              </div>
              <OrderStageBadge
                status={
                  records.find((row) => row.id === selected.id)?.status ??
                  selection.status
                }
              />
            </div>
            <div className="grid gap-2 2xl:grid-cols-2">
              <div className="min-w-0 rounded-xl border bg-card p-3">
                <p className="text-xs text-[#675B4E]">Customer</p>
                <p className="wrap-anywhere text-sm font-semibold">
                  {selected.address.recipientName || selected.customerPhone}
                </p>
                <p className="wrap-anywhere text-xs text-[#46536F]">
                  {[selected.address.locality, selected.address.municipality]
                    .filter(Boolean)
                    .join(', ')}
                </p>
              </div>
              <div className="min-w-0 rounded-xl border bg-card p-3">
                <p className="text-xs text-[#675B4E]">
                  {selectedSellers.length === 1 ? 'Seller' : 'Sellers'}
                </p>
                <p className="wrap-anywhere text-sm font-semibold">
                  {selectedSellers.join(', ')}
                </p>
              </div>
            </div>
            <section>
              <h3 className="text-sm font-semibold">Timeline</h3>
              <ol className="mt-2 space-y-2 text-sm">
                <li className="flex gap-2">
                  <span
                    className="mt-1.5 size-2 shrink-0 rounded-full bg-[#296648]"
                    aria-hidden="true"
                  />
                  <span>
                    <strong>Placed</strong> ·{' '}
                    {formatOrderTime(selected.placedAt)}
                  </span>
                </li>
                {recentHistory.map((event) => (
                  <li key={event.id} className="flex gap-2">
                    <span
                      className="mt-1.5 size-2 shrink-0 rounded-full bg-[#296648]"
                      aria-hidden="true"
                    />
                    <span className="min-w-0 break-words">
                      <strong>{orderStage(event.status)}</strong> ·{' '}
                      {formatOrderTime(event.time)}
                    </span>
                  </li>
                ))}
              </ol>
            </section>
            <div className="mt-auto grid gap-2">
              <Link
                href={detailHref}
                className={
                  buttonClass +
                  ' border-[#14213D] bg-[#14213D] text-white hover:bg-[#26324C]'
                }
              >
                Open full order{' '}
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
              <Link href={detailHref + '#seller'} className={buttonClass}>
                Contact seller
              </Link>
              <Link href={detailHref + '#parcel-cash'} className={buttonClass}>
                Parcel &amp; cash
              </Link>
              <Link href={detailHref + '#money'} className={buttonClass}>
                Order statement
              </Link>
            </div>
          </aside>
        ) : null}
      </div>
    </div>
  );
}

export const metadata = { title: 'Orders · Admin' };
