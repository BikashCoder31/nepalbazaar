import { AdminPageTitle } from '@/components/admin/page-help';
import { env } from 'cloudflare:workers';
import { redirect,notFound } from 'next/navigation';
import Link from 'next/link';
import {safeAdminReturnTo} from '@/lib/admin/return-context';
import { requireStaffPage } from '@/lib/auth/staff';
import { requireDatabase } from '@/lib/db/d1';
import { listPromoCampaigns,getPromoCampaign } from '@/lib/db/repositories/promo-codes';
import { PromoCodeManager } from '@/components/admin/promo-code-manager';
import {
  IncentivePageNav,
  PromoReportOverview,
  PromoActivityReport,
  IncentiveHistoryReport,
} from '@/components/admin/incentive-reports';
import { getPromoAdminReport } from '@/lib/db/repositories/incentive-reporting';
import { getCommissionRateState } from '@/lib/db/repositories/commission-rates';
import { filtersFromParams } from '@/lib/incentives/reporting';
import { CommissionRateUnavailableError } from '@/lib/db/repositories/business-settings';

export const dynamic = 'force-dynamic';
export default async function PromoCodesPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
} = {}) {
  const staff = await requireStaffPage('/admin/promo-codes', 'job.offers');
  if (staff.role !== 'super_admin'&&!staff.permissions?.includes('job.offers')) redirect('/staff-access-denied');
  const database = requireDatabase(env as unknown as { DB?: D1Database });
  const params=(await searchParams)??{},selector=params.campaign;
  if(selector!==undefined&&(typeof selector!=='string'||!selector.trim()||selector.length>191))notFound();
  const filters = filtersFromParams(params);
  const [initialPage, result, commission] = await Promise.all([
    listPromoCampaigns(database, {
      actorId: staff.id,
      authSubject: staff.authSubject,
    }),
    getPromoAdminReport(
      database,
      { id: staff.id, authSubject: staff.authSubject },
      filters,
    )
      .then((report) => ({ report, error: '' }))
      .catch(async (error) => {
        if (!(error instanceof RangeError)) throw error;
        const report = await getPromoAdminReport(database, {
          id: staff.id,
          authSubject: staff.authSubject,
        });
        return { report, error: error.message };
      }),
    getCommissionRateState(database).catch(error => { if (error instanceof CommissionRateUnavailableError) return null; throw error; }),
  ]);
  const { report, error: filterError } = result;
  const selected=typeof selector==='string'?await getPromoCampaign(database,{actorId:staff.id,authSubject:staff.authSubject,campaignId:selector}):null;
  const focusedPage=selected?{...initialPage,campaigns:[selected,...initialPage.campaigns.filter(c=>c.campaignId!==selected.campaignId)]}:initialPage;
  return (
    <div className="grid min-w-0 gap-6">
      <Link href={safeAdminReturnTo(params.returnTo,'/admin/fees?view=discounts')} className="section-link underline">Back to previous view</Link>
      <div>
        <AdminPageTitle><h1 className="section-title">Discount codes</h1></AdminPageTitle>
        <p className="mt-3 max-w-3xl text-sm leading-7 text-muted-foreground">
          Hastabazaar pays for these discounts. Seller earnings use the original product price.
          Check who can use the code, set its budget and dates in Nepal time, then review the draft before publishing.
        </p>
      </div>
      <IncentivePageNav />
      <PromoReportOverview report={report} />
      <section id="manage" className="scroll-mt-28">
        <PromoCodeManager
          actorId={staff.id}
          role={staff.role} canManageOffers={staff.permissions?.includes('job.offers')}
          initialPage={focusedPage}
          defaultCommissionBps={commission?.current.basisPoints}
        />
      </section>
      {filterError ? (
        <p role="alert" className="text-sm text-destructive">
          {filterError} Showing unfiltered records.
        </p>
      ) : null}
      <PromoActivityReport report={report} />
      <details className="rounded-2xl border bg-card p-4" open={report.window.historyPage > 1}>
        <summary className="min-h-12 cursor-pointer py-3 font-semibold">Changes to discount codes ({report.historyCount})</summary>
        <IncentiveHistoryReport report={report} path="/admin/promo-codes" />
      </details>
    </div>
  );
}

export const metadata = { title: 'Promo codes · Admin' };
