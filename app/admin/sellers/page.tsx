import { can } from '@/lib/marketplace/permissions';
import { SellerDetails } from './seller-details';
import { AdminPageTitle } from '@/components/admin/page-help';
import { SellerApplicationQueue } from '@/components/admin/seller-application-queue';
import {SharedReviewQueue} from '@/components/admin/shared-review-queue';
import {listReviewTasks} from '@/lib/workflows/review-tasks';
import {getSellerReadiness} from '@/lib/sellers/readiness';
import { AdminQueueFields } from '@/components/admin/admin-queue-fields';
import { Button } from '@/components/ui/button';
import { loadQueryPresentationConfig, queryFieldPresentation } from '@/lib/catalog/shop-query';
import {
  normalizeQueueFilters,
  sellerQueueStatuses,
  queuePageHref,
} from '@/lib/admin/queue-filters';
import { env } from 'cloudflare:workers';
import Link from 'next/link';
import {redirect,notFound} from 'next/navigation';
import {resolveManagedLiveNotice} from '@/lib/managed-commerce/live-commands';
import {ManagedLiveError} from '@/lib/managed-commerce/live-activation-support';
import { ArrowLeft, ArrowRight, Inbox } from 'lucide-react';

import { ShopDirectoryRow } from '@/components/admin/shop-directory-row';

import { requireStaffPage } from '@/lib/auth/staff';
import { requireDatabase } from '@/lib/db/d1';
import {
  getSellerRegistryCounts,
  listSellerApplicationsForReview,
  listSellerRegistry,
} from '@/lib/db/repositories/seller-applications';

export const dynamic = 'force-dynamic';

const pageSize = 20;
export const metadata = { title: 'Sellers' };

const overviewHref = '/admin/sellers?workspace=overview';


function normalizedPage(value: string | undefined): number {
  const parsed = Number(value ?? '1');
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 1;
}

export default async function SellerRegistryPage({
  searchParams,
}: {
  searchParams: Promise<{ seller?:string; bank?:string; page?: string; q?: string; status?: string; workspace?:string;liveActivation?:string;reviewType?:string;appPage?:string;appSort?:string }>;
}) {
  const staff=await requireStaffPage('/admin/sellers', 'seller.application.review');
  const database = requireDatabase(env as unknown as { DB?: D1Database });
  const params = await searchParams;
  if(params.liveActivation){
    let sellerId:string;
    try{sellerId=await resolveManagedLiveNotice(database,staff.id,params.liveActivation);}catch(error){if(error instanceof ManagedLiveError&&(error.status===403||error.status===404))notFound();throw error;}
    redirect('/admin/sellers/'+encodeURIComponent(sellerId)+'#seller-readiness');
  }
  if (params.workspace==='details' || params.seller !== undefined) {
    if (!can(staff,'job.seller_details')) notFound();
    return <SellerDetails db={database} actorId={staff.id} allowOwnShop={staff.role==='super_admin'} canClose={can(staff,'seller.suspend')} query={params} />;
  }
  const overview = params.workspace === 'overview';
  if (overview && staff.role !== 'super_admin') notFound();
  const directory = overview || params.workspace === 'directory';
  const workspace = overview ? 'overview' : 'directory';
  const directoryHref = (href: string) => href + (href.includes('?') ? '&' : '?') + 'workspace=' + workspace;
  const showApplications = !directory && (!params.reviewType || params.reviewType === 'seller_application');
  const filters = normalizeQueueFilters(params, sellerQueueStatuses);
  const appPage = Math.min(1000000, normalizedPage(params.appPage));
  const oldest = params.appSort === 'oldest';
  const observedAt = new Date().getTime();
  const [counts, matchingCounts, presentation, reviewTasks, applications] = await Promise.all([
    directory ? getSellerRegistryCounts(database) : null,
    directory ? getSellerRegistryCounts(database, filters) : null,
    loadQueryPresentationConfig(database, 'staff.seller-registry-filter'),
    overview ? [] : listReviewTasks(database,staff.id).catch(()=>null),
    showApplications ? listSellerApplicationsForReview(database,20,appPage,oldest,filters.q) : [],
  ]);
  const pageCount = Math.max(1, Math.ceil((matchingCounts?.total ?? 0) / pageSize));
  const page = Math.min(normalizedPage(params.page), pageCount);
  const sellers = directory ? await listSellerRegistry(database, page, pageSize, filters) : [];
  const readiness = new Map(await Promise.all(sellers.map(async seller => [
    seller.id, await getSellerReadiness(database, seller.id, observedAt).catch(() => null),
  ] as const)));
  const returnTo = directoryHref(queuePageHref('/admin/sellers', filters, page));
  const summaries = counts ? [
    { label: 'Total registered', value: counts.total },
    { label: 'Approved', value: counts.approved },
    { label: 'Awaiting review', value: counts.submitted + counts.underReview },
    { label: 'Needs changes', value: counts.needsChanges },
    { label: 'Rejected', value: counts.rejected },
    { label: 'Suspended', value: counts.suspended },
    { label: 'Draft', value: counts.draft },
  ] : [];
  const reviewQueue = <SharedReviewQueue tasks={reviewTasks ?? []} actorId={staff.id} unavailable={reviewTasks === null}
    observedAt={observedAt} sellerDirectoryAvailable sellerRole={staff.role}/>;
  const reviewTitles: Record<string, string> = {
    seller_application: 'Seller applications', seller_document: 'Seller documents',
    document_change: 'Replacement documents', protected_change: 'Bank and owner changes',
    public_profile_correction: 'Shop profile corrections',
  };
  const appliedReviewFilter = Object.keys(params).some(key => key.startsWith('review') && key !== 'reviewType');
  const search = queryFieldPresentation('staff.seller-registry-filter', presentation.config, 'q', {
    label: 'Find a shop', placeholder: 'Shop name or application reference',
  });
  return (
    <div className="min-w-0 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <AdminPageTitle><h1 className="section-title">{overview ? 'Seller overview' : directory ? 'All shops' : reviewTitles[params.reviewType ?? ''] ?? 'Sellers'}</h1></AdminPageTitle>
        {can(staff,'job.seller_details') && <Link className="section-link inline-flex min-h-12 items-center" href="/admin/sellers?workspace=details">Manage seller details</Link>}
        {staff.role === 'super_admin' && !overview && <Link className="section-link inline-flex min-h-11 items-center" href={overviewHref}>Seller overview</Link>}
        <Link className="section-link inline-flex min-h-11 items-center" href={directory ? '/admin/sellers' : '/admin/sellers?workspace=directory#seller-directory'}>
          {directory ? 'Return to review tasks' : 'Open the seller directory'} →
        </Link>
      </div>
      {overview && <p>Choose a shop to see what’s missing, what it sells and what changed recently.</p>}
      {!directory && showApplications && <p className="text-sm">This list includes shops waiting for a seller to reply. Open a review to see whose turn it is.</p>}
      {directory || showApplications ? <section id="seller-directory" className="scroll-mt-28 rounded-2xl border bg-card p-5">
        {directory && <h2 className="mb-3 font-heading text-xl">Find a seller</h2>}
        <form data-form-id="staff.seller-registry-filter" method="GET" action="/admin/sellers"
          className={directory ? 'grid gap-3' : 'flex flex-wrap items-end gap-3'}>
          {directory ? <>
            <input type="hidden" name="workspace" value={workspace}/>
            <AdminQueueFields id="seller-registry" formId="staff.seller-registry-filter"
              filters={filters} statuses={sellerQueueStatuses} presentation={presentation.config}
              searchHelp="Seller name, application reference, owner email or phone."/>
          </> : <>
            <input type="hidden" name="reviewType" value="seller_application"/>
            {oldest && <input type="hidden" name="appSort" value="oldest"/>}
            <label className="min-w-0 flex-1 basis-60 space-y-1 text-sm font-semibold">
              {search.label}
              <input type="search" key={filters.q} name="q" maxLength={120} defaultValue={filters.q}
                placeholder={search.placeholder} className="block min-h-11 w-full rounded-lg border px-3 font-normal"/>
              {search.helpText && <span className="block text-sm font-normal text-muted-foreground">{search.helpText}</span>}
            </label>
          </>}
          <div className="flex flex-wrap justify-end gap-2">
            {filters.q || (directory && filters.status) ? (
              <Button className="flex-1 sm:flex-none" variant="outline" nativeButton={false}
                render={<Link href={overview ? overviewHref : directory ? '/admin/sellers?workspace=directory' : '/admin/sellers?reviewType=seller_application'} />}>
                Clear filters
              </Button>
            ) : null}
            <Button type="submit" className="flex-1 sm:flex-none">{directory ? 'Apply filters' : 'Find a shop'}</Button>
          </div>
        </form>
        {presentation.unavailable && <output className="mt-3 block text-sm text-muted-foreground">
          Filter labels could not load. Standard filters remain available.
        </output>}
      </section> : null}
      {showApplications && <SellerApplicationQueue actorId={staff.id} page={appPage} oldest={oldest}
        applications={applications} observedAt={observedAt} query={filters.q} />}
      {directory && counts && matchingCounts ? <>
        <section aria-labelledby="seller-list-heading" className="rounded-2xl border bg-card">
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
            <h2 id="seller-list-heading" className="font-heading text-xl">Shops ({matchingCounts.total})</h2>
            <p className="text-sm text-muted-foreground">Newest first · Showing {sellers.length} · Page {page} of {pageCount}</p>
          </div>
          {matchingCounts.total ? (
            <ul className="divide-y border-t">
              {sellers.map(seller => <ShopDirectoryRow overview={overview} key={seller.id} seller={seller} readiness={readiness.get(seller.id)} returnTo={returnTo} />)}
            </ul>
          ) : (
            <div className="flex flex-col items-center border-t px-5 py-12 text-center">
              <Inbox aria-hidden className="size-9 text-muted-foreground" />
              <h3 className="mt-4 font-heading text-xl">{counts.total ? 'No matching sellers' : 'No seller profiles registered'}</h3>
              <p className="mt-2 text-sm text-muted-foreground">
                {counts.total ? 'Try another name or status, or clear the filters.' : 'New seller applications will appear here after submission.'}
              </p>
            </div>
          )}
        </section>
      {pageCount > 1 ? (
        <nav
          aria-label="Seller registry pages"
          className="flex items-center justify-between gap-4"
        >
          {page > 1 ? (
            <Link
              href={directoryHref(queuePageHref('/admin/sellers', filters, page - 1))}
              className="inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm font-semibold hover:bg-muted"
            >
              <ArrowLeft className="size-4" /> Previous
            </Link>
          ) : (
            <span />
          )}
          {page < pageCount ? (
            <Link
              href={directoryHref(queuePageHref('/admin/sellers', filters, page + 1))}
              className="inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm font-semibold hover:bg-muted"
            >
              Next <ArrowRight className="size-4" />
            </Link>
          ) : null}
        </nav>
      ) : null}
      <details className="rounded-2xl border bg-card p-5">
        <summary className="min-h-11 cursor-pointer content-center font-semibold">Registration totals for all shops</summary>
        <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-4">
          {summaries.map(summary => (
            <div key={summary.label} className="rounded-xl bg-muted/50 p-3">
              <dt className="text-sm text-muted-foreground">{summary.label}</dt>
              <dd className="mt-1 text-xl font-semibold tabular-nums">{summary.value}</dd>
            </div>
          ))}
        </dl>
      </details>
      </> : null}
      {overview ? null : directory || showApplications && params.reviewType === 'seller_application'
        ? <details open={appliedReviewFilter || reviewTasks === null} className="rounded-2xl border bg-card p-4">
            <summary className="min-h-11 cursor-pointer content-center font-semibold">Review tasks and assignments</summary>
            {reviewQueue}
          </details> : reviewQueue}
    </div>
  );
}
