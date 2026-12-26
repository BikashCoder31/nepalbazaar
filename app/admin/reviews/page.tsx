import { taskDuration, taskTime } from '@/lib/admin/task-time';
import Link from 'next/link';
import { AdminPageTitle } from '@/components/admin/page-help';
import { StaffFormHistoryLinks } from '@/components/admin/staff-form-history-links';
import { env } from 'cloudflare:workers';
import { ReviewModerationActions } from '@/components/admin/review-moderation-actions';
import { requireStaffPage } from '@/lib/auth/staff';
import { requireDatabase } from '@/lib/db/d1';
import { listReviewsForModeration } from '@/lib/db/repositories/customers';
import { getReviewExtras } from '@/lib/db/repositories/review-extras';
import { ReviewPhotos } from '@/components/commerce/review-attachments';
import { AnswerDetails } from '@/components/forms/answer-details';
import { listFormAnswersForSubject } from '@/lib/db/repositories/form-answers';
import { authorizeFormAnswerRead } from '@/lib/forms/access';
export const dynamic = 'force-dynamic';
const readTime = () => Date.now();
const reviewViews = [
  ['all', 'All active reviews'],
  ['pending', 'Reviews to check'],
  ['replies', 'Seller replies to check'],
  ['published', 'Published'],
] as const;
const pageSize = 40;

function reviewHref(view: string, page = 1) {
  const params = new URLSearchParams();
  if (view !== 'all') params.set('view', view);
  if (page > 1) params.set('page', String(page));
  return '/admin/reviews' + (params.size ? '?' + params.toString() : '');
}

export default async function AdminReviewsPage({ searchParams }: {
  searchParams?: Promise<{ view?: string; page?: string }>;
} = {}) {
  const now = readTime();
  function received(at: number, status: string) {
    return 'Received ' + taskTime(at) + (status === 'pending' && at <= now ? ' · Waiting ' + taskDuration(now - at) : '');
  }
  const staff = await requireStaffPage('/admin/reviews', 'product.review');
  const db = requireDatabase(env as unknown as { DB?: D1Database });
  const query = await searchParams;
  const view = reviewViews.find(([value]) => value === query?.view)?.[0] ?? 'all';
  const requested = Number(query?.page);
  const page = Number.isSafeInteger(requested * pageSize) && Number.isInteger(requested) && requested > 0 ? requested : 1;
  const records = await listReviewsForModeration(db, pageSize + 1, view, (page - 1) * pageSize);
  const reviews = records.slice(0, pageSize);
  const extras = await getReviewExtras(
    db,
    reviews.map((r) => r.id),
    true,
  );
  const answers = await Promise.all(reviews.map(async (review) =>
    (await Promise.all((await listFormAnswersForSubject(db, 'product_review', review.id))
      .filter((answer) => answer.formId === 'account.review')
      .map(async (answer) => await authorizeFormAnswerRead(db, staff, answer) ? answer : null)))
      .filter((answer) => answer !== null)));
  return (
    <div>
      <AdminPageTitle><h1 className="section-title">Customer reviews and seller replies</h1></AdminPageTitle>
      <p className="mt-3 max-w-3xl text-sm leading-6 text-muted-foreground">
        Read the text and check every photo. Treat praise and criticism the same.
        Reject or hide private details, abuse, spam and unrelated posts. We save each decision.
      </p>
      <StaffFormHistoryLinks entries={[{kind:'review-moderation',label:'Past review decisions'},
        {kind:'reply-moderation',label:'Past reply decisions'}]} />
      <nav aria-label="Filter reviews" className="mt-5 flex flex-wrap gap-2">
        {reviewViews.map(([value, label]) => (
          <Link key={value} href={reviewHref(value)} aria-current={view === value ? 'page' : undefined}
            className="inline-flex min-h-11 items-center rounded-full border bg-card px-4 text-sm font-semibold aria-[current=page]:bg-[#14213D] aria-[current=page]:text-white">
            {label}
          </Link>
        ))}
      </nav>
      <div className="mt-4 grid items-start gap-4 xl:grid-cols-2">
        {reviews.map((review, index) => {
          const reply = extras.replies.find((r) => r.reviewId === review.id);
          return (
            <article
              key={review.id}
              className="min-w-0 rounded-2xl border bg-card p-5 wrap-anywhere"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 wrap-anywhere">
                <p className="font-semibold">{review.productName}</p>
                <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-semibold capitalize">
                  {review.status === 'pending' ? 'Needs review' : review.status}
                </span>
              </div>
              <p className="mt-3 text-sm">
                {review.rating} out of 5 · Verified purchase
                <span className="mt-1 block text-xs text-muted-foreground">{received(review.createdAt, review.status)}</span>
              </p>
              {review.title ? (
                <h2 className="mt-3 font-semibold">{review.title}</h2>
              ) : null}
              <p className="mt-2 whitespace-pre-wrap wrap-anywhere text-sm leading-6 text-muted-foreground">
                {review.body}
              </p>
              {answers[index].map((answer) => <div key={answer.id} className="mt-4"><AnswerDetails answer={answer} /></div>)}
              <ReviewPhotos
                photos={extras.photos.filter((p) => p.reviewId === review.id)}
              />
              <p className="mt-3 text-xs">
                {review.customerName} · Order {review.orderNumber}
              </p>
              <ReviewModerationActions id={review.id} status={review.status} />
              {reply ? (
                <div className="mt-5 rounded-xl border bg-secondary/30 p-4">
                  <h3 className="text-sm font-semibold">
                    Seller reply · {reply.sellerName}
                  </h3>
                  <p className="mt-2 text-xs capitalize">
                    {reply.status === 'pending' ? 'Needs review' : reply.status} · Version {reply.version}
                    <span className="mt-1 block text-xs normal-case text-muted-foreground">{received(reply.createdAt, reply.status)}</span>
                  </p>
                  <p className="mt-3 whitespace-pre-wrap wrap-anywhere text-sm leading-6">
                    {reply.body}
                  </p>
                  <ReviewModerationActions
                    id={review.id}
                    status={reply.status}
                    replyVersion={reply.version}
                  />
                </div>
              ) : null}
            </article>
          );
        })}
      </div>
      {!reviews.length ? (
        <p className="mt-6 rounded-2xl border border-dashed p-10 text-center text-muted-foreground">
          No reviews in this list.
          {(view !== 'all' || page > 1) && <Link className="section-link ml-2 inline-flex min-h-11 items-center" href="/admin/reviews">See all active reviews</Link>}
        </p>
      ) : null}
      {(page > 1 || records.length > pageSize) && (
        <nav className="mt-4 flex flex-wrap items-center gap-4" aria-label="Review pages">
          {page > 1 && <Link href={reviewHref(view, page - 1)} className="section-link inline-flex min-h-11 items-center">Previous</Link>}
          Page {page}
          {records.length > pageSize && <Link href={reviewHref(view, page + 1)} className="section-link inline-flex min-h-11 items-center">Next</Link>}
        </nav>
      )}
    </div>
  );
}

export const metadata = { title: 'Reviews · Admin' };
