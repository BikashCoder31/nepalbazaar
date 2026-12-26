import { env } from 'cloudflare:workers';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight, ImageIcon, PackageCheck } from 'lucide-react';
import { AdminPageTitle } from '@/components/admin/page-help';
import { StatusBadge } from '@/components/admin/status-badge';
import { withAdminReturnTo } from '@/lib/admin/return-context';
import { taskDuration, taskTime } from '@/lib/admin/task-time';
import { requireStaffPage } from '@/lib/auth/staff';
import { requireDatabase } from '@/lib/db/d1';
import { can } from '@/lib/marketplace/permissions';
import { formatPaisaExact } from '@/lib/marketplace/money-display';
import {
  mediaFrameClass,
  mediaObjectClass,
  mediaSizes,
} from '@/lib/media/responsive-media';
import { CatalogProductPhoto } from './intakes/catalog-product-photo';
import { readReviewList, reviewPageSize } from './review-list';

export const dynamic = 'force-dynamic';

export default async function ProductReviewQueuePage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; seller?: string; page?: string }>;
}) {
  const params = await searchParams;
  const published = params.view === 'published';
  const seller =
    typeof params.seller === 'string' ? params.seller.slice(0, 100) : undefined;
  const page =
    params.page && /^[1-9]\d{0,5}$/.test(params.page) ? Number(params.page) : 1;
  const url = (live: boolean, index = 1) => {
    const query = new URLSearchParams();
    if (live) query.set('view', 'published');
    if (seller) query.set('seller', seller);
    if (index > 1) query.set('page', String(index));
    return '/admin/products' + (query.size ? '?' + query : '');
  };
  const back = url(published, page);
  const staff = await requireStaffPage(back, 'product.review');
  const db = requireDatabase(env as unknown as { DB?: D1Database });
  const {
    rows,
    categoryReviews,
    more,
    observedAt: now,
  } = await readReviewList(db, staff.id, page, published, seller);
  const canPublish = can(staff, 'product.publish');
  const waiting = rows.filter(
    ({ product, submission }) =>
      !published &&
      (submission?.state === 'waiting_seller' ||
        (product.status === 'needs_changes' && !submission)),
  );
  const confirmed = rows.filter(
    ({ product, submission }) =>
      !published &&
      (submission?.state === 'ready_for_decision' ||
        (product.status === 'approved' && !submission)),
  );
  const closed = rows.filter(
    ({ submission }) => !published && submission?.state === 'resolved',
  );
  const groups = [
    {
      title: published ? 'Already published' : 'Waiting for your review',
      items: rows.filter(
        (item) =>
          !waiting.includes(item) &&
          !confirmed.includes(item) &&
          !closed.includes(item),
      ),
    },
    { title: 'Approved, waiting to go live', items: confirmed },
    { title: 'Sent back to the seller', items: waiting },
    { title: 'Closed reviews', items: closed },
  ];
  return (
    <div className="min-w-0 space-y-5">
      <AdminPageTitle>
        <h1 className="section-title">
          {published ? 'Already published' : 'Review products'}
        </h1>
      </AdminPageTitle>
      <nav
        aria-label="Product listings"
        className="flex flex-wrap items-center gap-2 text-sm font-semibold"
      >
        {[
          { href: url(false), label: 'Review products', current: !published },
          ...(canPublish
            ? [
                {
                  href: '/admin/products/publications',
                  label: 'Ready to publish',
                  current: false,
                },
              ]
            : []),
          { href: url(true), label: 'Already published', current: published },
          {
            href: '/admin/products/intakes',
            label: 'Help a seller',
            current: false,
          },
        ].map((item) => (
          <Link
            key={item.href}
            className="inline-flex min-h-11 items-center rounded-lg border bg-white px-4 aria-[current=page]:border-[#14213d] aria-[current=page]:bg-[#14213d] aria-[current=page]:text-white"
            href={item.href}
            aria-current={item.current ? 'page' : undefined}
          >
            {item.label}
          </Link>
        ))}
        {seller && (
          <Link
            className="admin-button"
            href={
              published ? '/admin/products?view=published' : '/admin/products'
            }
          >
            Show all shops
          </Link>
        )}
      </nav>
      {categoryReviews.length > 0 && (
        <section aria-labelledby="category-review-heading" className="min-w-0 rounded-[17px] border border-[#e6dece] bg-white">
          <header className="border-b p-4 sm:px-6">
            <h2 id="category-review-heading" className="font-heading text-2xl font-semibold">
              Category checks
            </h2>
            <p className="mt-1 text-sm text-[#46536f]">
              Sellers sent these products for review. Check the category before you approve the listing.
            </p>
          </header>
          <ul className="divide-y divide-[#eee9e0]">
            {categoryReviews.map(({caseId, title, shop, category, setup}) => (
              <li key={caseId}>
                <Link
                  className="flex flex-wrap items-center justify-between gap-3 p-4 hover:bg-[#faf8f3] sm:px-6"
                  href={withAdminReturnTo('/admin/products/intakes/' + encodeURIComponent(caseId), back)}
                >
                  <span className="grid min-w-0 gap-1 [overflow-wrap:anywhere]">
                    <strong>{title}</strong>
                    <span className="text-sm text-[#46536f]">{shop} · {category || 'Category unavailable'}</span>
                    <span className="text-sm">
                      {setup === 'ready'
                        ? 'The rules are ready. Check the submitted details.'
                        : setup === 'needed'
                          ? 'A Super Admin needs to publish the category rules.'
                          : 'This category is unavailable. Check which category fits.'}
                    </span>
                  </span>
                  <span className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-[#a62330]">
                    {setup === 'ready' ? 'Continue review' : 'Check category'}
                    <ArrowRight aria-hidden className="size-4" />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {!rows.length && !categoryReviews.length && (
        <section className="rounded-[17px] border bg-white p-8 text-center">
          <PackageCheck
            aria-hidden
            className="mx-auto size-8 text-muted-foreground"
          />
          <h2 className="mt-3 font-heading text-xl">
            {page > 1
              ? 'No further products'
              : published
                ? 'No published products'
                : 'The product queue is clear'}
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            {published
              ? 'Published products will appear here for review and unpublishing.'
              : 'No listings are waiting for review or publication.'}
          </p>
        </section>
      )}
      {groups.map(
        ({ title, items }) =>
          items.length > 0 && (
            <section
              key={title}
              className="min-w-0 rounded-[17px] border border-[#e6dece] bg-white"
            >
              <header className="flex items-center justify-between gap-2 border-b p-4 sm:px-6">
                <h2 className="font-heading text-2xl font-semibold">{title}</h2>
                <span className="rounded-full bg-[#eaf0f9] px-3 py-1 text-sm font-semibold text-[#324d78]">
                  {items.length}
                  {more || page > 1 ? ' on this page' : ''}
                </span>
              </header>
              <ul className="divide-y divide-[#eee9e0]">
                {items.map(({ product, submission }) => {
                  const detail =
                    '/admin/products/' + encodeURIComponent(product.id);
                  const resolved =
                    !published && submission?.state === 'resolved';
                  const href = withAdminReturnTo(
                    submission && (published || resolved)
                      ? '/admin/products/publications/' +
                          encodeURIComponent(submission.caseId)
                      : detail,
                    back,
                  );
                  const date =
                    submission?.at ??
                    (published ? product.updatedAt : product.submittedAt);
                  const due = submission?.dueAt;
                  const label = published
                    ? submission
                      ? 'Published'
                      : 'Updated'
                    : 'Submitted';
                  return (
                    <li
                      key={product.id}
                      className="p-4 hover:bg-[#faf8f3] sm:px-6"
                    >
                      <Link
                        href={href}
                        className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-2 md:grid-cols-[auto_minmax(0,1fr)_auto_auto]"
                      >
                        {submission?.photoId && !published ? (
                          <CatalogProductPhoto
                            caseId={submission.caseId}
                            photoId={submission.photoId}
                            large
                          />
                        ) : (
                          <span
                            data-media-frame="cover"
                            className={mediaFrameClass(
                              'cover',
                              'flex size-[72px] shrink-0 items-center justify-center rounded-xl bg-muted',
                            )}
                          >
                            {product.primaryMediaId ? (
                              <Image
                                data-media-mode="cover"
                                src={
                                  '/api/product-media/' +
                                  encodeURIComponent(product.primaryMediaId)
                                }
                                alt=""
                                width={96}
                                height={96}
                                sizes={mediaSizes.adminThumbnail}
                                unoptimized
                                className={mediaObjectClass('cover')}
                              />
                            ) : (
                              <ImageIcon
                                aria-hidden
                                className="size-7 text-muted-foreground"
                              />
                            )}
                          </span>
                        )}
                        <span className="min-w-0 space-y-0.5 text-sm text-muted-foreground [overflow-wrap:anywhere]">
                          <span className="flex flex-wrap items-center gap-2">
                            <strong className="text-base text-[#14213d]">
                              {submission?.title || product.nameEn}
                            </strong>
                            {!submission && (
                              <StatusBadge status={product.status} />
                            )}
                          </span>
                          <span className="block">
                            {submission?.shop || product.tradingName} ·{' '}
                            {submission?.category || product.categoryName}
                          </span>
                          <span className="block">
                            {submission ? (
                              <>
                                {submission.choices}{' '}
                                {submission.choices === 1
                                  ? 'choice'
                                  : 'choices'}
                                {published && ` · Stock · ${product.inventoryQuantity}`}
                                {!published &&
                                  (submission.reported === submission.choices
                                    ? ' with stock submitted'
                                    : ' · ' +
                                      submission.reported +
                                      ' with stock submitted')}
                              </>
                            ) : (
                              'Stock · ' + product.inventoryQuantity
                            )}
                          </span>
                          <span className="block">
                            {label} {taskTime(date)}
                          </span>
                          {submission?.decidedAt != null && (
                            <span className="block">
                              {resolved
                                ? 'Closed'
                                : submission.state === 'ready_for_decision'
                                  ? 'Approved'
                                  : 'Returned'}{' '}
                              {taskTime(submission.decidedAt)}
                            </span>
                          )}
                          {due != null && (
                            <span
                              className={
                                due <= now
                                  ? 'block font-semibold text-[#a62330]'
                                  : 'block'
                              }
                            >
                              Due {taskTime(due)} ·{' '}
                              {taskDuration(Math.abs(now - due))}{' '}
                              {due <= now ? 'overdue' : 'left'}
                            </span>
                          )}
                        </span>
                        <span className="col-span-full text-sm md:col-span-1 md:text-right">
                          <span className="mr-2 text-muted-foreground md:mr-0 md:block">
                            {submission
                              ? submission.range
                                ? 'Buyer prices across choices'
                                : 'Buyer price'
                              : 'Listed price'}
                          </span>
                          <strong className="tabular-nums">
                            {submission
                              ? submission.price === null
                                ? 'Unavailable'
                                : formatPaisaExact(submission.price) +
                                  (submission.range &&
                                  submission.maximum !== null
                                    ? ' – ' +
                                      formatPaisaExact(submission.maximum)
                                    : '')
                              : formatPaisaExact(product.pricePaisa)}
                          </strong>
                        </span>
                        <span className="col-span-full inline-flex min-h-11 items-center gap-1 text-sm font-semibold md:col-span-1">
                          {published
                            ? 'View product'
                            : resolved
                              ? 'Review history'
                              : 'Review listing'}{' '}
                          <ArrowRight className="size-4 text-[#a62330]" />
                        </span>
                      </Link>
                      {published && (
                        <div className="flex flex-wrap gap-x-4 text-sm font-semibold text-[#a62330] sm:pl-[88px]">
                          {staff.role === 'super_admin' && (
                            <Link
                              href={detail + '/availability'}
                              className="inline-flex min-h-11 items-center"
                            >
                              Stock, availability & weight
                            </Link>
                          )}
                          <Link
                            href={detail + '/concerns'}
                            className="inline-flex min-h-11 items-center"
                          >
                            Product concerns
                          </Link>
                          {submission && (
                            <Link
                              href={withAdminReturnTo(detail, back)}
                              className="inline-flex min-h-11 items-center"
                            >
                              Product history & updates
                            </Link>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ),
      )}
      {(more || page > 1) && (
        <nav
          aria-label="Product pages"
          className="flex flex-wrap items-center gap-3"
        >
          {page > 1 && (
            <Link className="admin-button" href={url(published, page - 1)}>
              Previous page
            </Link>
          )}
          <span className="text-sm">
            Page {page} · Up to {reviewPageSize} products per list
          </span>
          {more && (
            <Link className="admin-button" href={url(published, page + 1)}>
              Next page
            </Link>
          )}
        </nav>
      )}
    </div>
  );
}

export const metadata = { title: 'Products · Admin' };
