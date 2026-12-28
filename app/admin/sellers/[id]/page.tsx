import { RecordHistory } from '@/components/admin/record-history';
import { ApplicationReview } from './application-review';
import { readSellerApplicationSubmission } from '@/lib/admin/seller-application-review';
import { AdminPageTitle } from '@/components/admin/page-help';
import { readRecordMessages, RecordMessages } from '@/components/admin/record-messages';
import { sellerDocumentLabel } from '@/components/admin/seller-document-label';
import { StepLine, type StepLineStep } from '@/components/ui/step-line';
import {registrationEvidenceKinds} from '@/lib/sellers/document-policy';
import { AcceptedAgreementSnapshot } from '@/components/admin/accepted-agreement-snapshot';
import { AccountRecoveryAssistance } from '@/components/admin/account-recovery-assistance';
import { getManagedMakerDetailsForReview, getManagedMakerApplicationTerms, ManagedMakerAuthorityError, managedAgreementVersionForSeller } from '@/lib/db/repositories/managed-maker-details';
import { governmentIdLabel, MANAGED_SUPPLIER_AGREEMENT_VERSION } from '@/lib/sellers/managed-identity';
import { CompanySellingIdentity } from '@/components/seller/managed-maker-identity-fields';
import { StaffFormHistoryLinks } from '@/components/admin/staff-form-history-links';
import {safeAdminReturnTo,withAdminReturnTo} from '@/lib/admin/return-context';
import {ReviewBackLink} from '@/components/admin/review-back-link';
import { env } from 'cloudflare:workers';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  ExternalLink,
  FileCheck2,
  History,
  MapPin,
  ShieldCheck,
  UserRound,
} from 'lucide-react';

import { SellerReviewActions } from '@/components/admin/seller-review-actions';
import { ManagedMakerActivationForm } from '@/components/admin/managed-maker-activation-form';
import {ManagedLiveActivationPanel} from '@/components/admin/managed-live-activation-panel';
import { getAcceptedManagedTerms } from '@/lib/managed-commerce/accepted-terms';
import { ManagedProgramReview } from '@/components/admin/managed-program-review';
import { StatusBadge } from '@/components/admin/status-badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { requireStaffPage } from '@/lib/auth/staff';
import { requireDatabase } from '@/lib/db/d1';
import { getSellerApplicationForReview, type SellerApplicationDetail } from '@/lib/db/repositories/seller-applications';
import { getSellerGovernance, restrictionIsActive } from '@/lib/db/repositories/seller-governance';
import { can } from '@/lib/marketplace/permissions';

import { isPendingPayoutReference } from '@/lib/sellers/onboarding';
import { getManagedProgramWorkspace } from '@/lib/managed-commerce/program-workspace';
import {bankReviewSummary,bankReviewOptions} from '@/lib/sellers/bank-details';
import {BankReveal} from '@/components/admin/bank-reveal';
import {PublicProfileReview} from '@/components/admin/public-profile-review';
import {getPublicProfileWorkspace} from '@/lib/sellers/public-profile';
import {getSellerReadiness} from '@/lib/sellers/readiness';
import {SellerReadinessSummary} from '@/components/seller/readiness-summary';
import {SellerOnboardingChecklist} from '@/components/seller/onboarding-checklist';
import {getSellerOnboardingChecklist} from '@/lib/sellers/onboarding-checklist';

import {SharedReviewQueue} from '@/components/admin/shared-review-queue';
import {listReviewTasks} from '@/lib/workflows/review-tasks';
import { reviewTaskHref } from '@/lib/admin/review-task-links';
import { reviewDueAt, reviewTaskLabel, reviewTaskOpen } from '@/lib/admin/review-queue-view';
import { getReviewedPublicProfileExtras } from '@/lib/sellers/public-profile-media';
import { SellerRecord } from './seller-record';
import { SellerRequestedChanges } from './seller-requested-changes';
import { readSellerRequestedChanges } from '@/lib/admin/seller-requested-changes';
import { SellerOverview } from './seller-overview';
import { readOverviewData } from './overview-data';
import { ShopStatus } from '@/components/admin/shop-status';
import { sellerReviewLink } from '@/components/admin/seller-review-links';
import { taskTime } from '@/lib/admin/task-time';
import {
  approvalWork, readPaidPayoutHistory, readSellerMoney, readSellerOpenWork, readSellerOrders, readSellerProducts, readSellerStanding,
  sellerRecordDate, sellerRecordTabs, type RecordListItem, type SellerRecordTab,
} from './seller-record-data';
import { SellerBankReview } from '@/components/admin/seller-bank-review';
import { SellerDocumentReview } from '@/components/admin/seller-document-review';
import { StaffReviewAccessBoundary } from '@/components/admin/staff-review-access-boundary';
import { cancellationCauseSchemaAvailable } from '@/lib/cancellation/attribution';
import { listSellerStaffNotes } from '@/lib/admin/seller-notes';
import { SellerNotesCard } from './seller-notes-card';
import { readApplicationDocumentProblems, readSellerPayoutFixes } from '@/lib/sellers/payout-fixes';
import { AdminShopChecklist } from '@/components/seller/shop-checklist';
import { getSellerChecklist } from '@/lib/sellers/shop-checklist';
import { AdminSellerPayoutFixes } from '@/components/admin/seller-payout-fixes';

export const dynamic = 'force-dynamic';

function readAcceptedManagedTerms(database: D1Database, sellerId: string) {
  return getAcceptedManagedTerms(database, sellerId, Date.now());
}

async function readManagedApplicationTerms(database: D1Database, sellerId: string) {
  const version = await managedAgreementVersionForSeller(database, sellerId);
  return getManagedMakerApplicationTerms(database, Date.now(), version);
}

const dateTimeFormatter = new Intl.DateTimeFormat('en-NP', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Kathmandu',
});

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.ceil(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function Detail({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <dt className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
        {label}
      </dt>
      <dd className="mt-1 break-words text-sm leading-6">{children || '—'}</dd>
    </div>
  );
}

/** Capture observation clocks with the authoritative reads, before rendering the view. */
async function readSellerReviewEvidence(database:D1Database,id:string,staff:import('@/lib/auth/staff').StaffUser,correctionId?:string){
  const observedAt=Date.now();
  const [readiness,evidence] = await Promise.all([
    getSellerReadiness(database,id,observedAt).catch(()=>null),
    getSellerApplicationForReview(database,id,staff.id)
      .then(application=>({kind:'read' as const,application}))
      .catch((error:unknown)=>{if(error instanceof ManagedMakerAuthorityError)return{kind:'restricted' as const};throw error;}),
  ]);
  if(evidence.kind==='restricted')return{kind:'restricted' as const,observedAt,readiness};
  if(!evidence.application)return{kind:'missing' as const,observedAt,readiness};
  const [publicProfile, bank] = await Promise.all([
    getPublicProfileWorkspace(database,id,staff.id,'staff',observedAt,correctionId),
    (can(staff,'job.shops')||can(staff,'job.seller_details')) && (staff.role==='super_admin'||evidence.application.userId!==staff.id)
      ? bankReviewSummary(database,id,staff.id,observedAt) : null,
  ]);
  return{kind:'full' as const,observedAt,readiness,application:evidence.application,publicProfile,bank};
}

export default async function SellerApplicationPage({
  params,searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?:Promise<{returnTo?:string;tab?:string;page?:string;correction?:string;productsPage?:string;ordersPage?:string}>;
}) {
  const { id } = await params;
  const staff = await requireStaffPage(
    `/admin/sellers/${id}`,
    'seller.application.review',
  );
  const database = requireDatabase(env as unknown as { DB?: D1Database });
  const query = await searchParams;
  const overview = query?.tab === 'overview';
  const shopReview=can(staff,'job.shops');
  const detailsAccess=can(staff,'job.seller_details');
  if (overview && !shopReview && !detailsAccess) notFound();
  const backHref = safeAdminReturnTo(query?.returnTo, overview ? '/admin/sellers?workspace=overview' : '/admin/sellers');
  const recordHref = '/admin/sellers/' + encodeURIComponent(id);
  function hrefFor(tab: SellerRecordTab, page = 1) {
    const filters = new URLSearchParams();
    if (tab !== 'work') filters.set('tab', tab);
    if (page > 1) filters.set('page', String(page));
    if (query?.returnTo) filters.set('returnTo', backHref);
    return recordHref + (filters.size ? '?' + filters : '');
  }
  const [reviewTasks, evidence] = await Promise.all([
    listReviewTasks(database,staff.id,id).catch(()=>null),
    readSellerReviewEvidence(database,id,staff,query?.correction),
  ]);
  const {observedAt,readiness}=evidence;
  if (overview && evidence.kind === 'restricted') notFound();
  if(evidence.kind==='restricted'){
    const summary=await database.prepare('SELECT p.display_name AS name,s.application_reference AS reference FROM seller_profiles s JOIN seller_public_profile_states p ON p.seller_id=s.id WHERE s.id=?').bind(id).first<{name:string;reference:string|null}>();
    if(!summary)notFound();
    const publicWorkspace=await getPublicProfileWorkspace(database,id,staff.id,'staff',observedAt,query?.correction);
    return <div className="space-y-6"><ReviewBackLink actorId={staff.id} returnTo={backHref}/><header><AdminPageTitle><h1 className="section-title">{summary.name||'Seller workspace'}</h1></AdminPageTitle><p className="mt-2 text-sm text-muted-foreground">{summary.reference}</p><p>Operational summary. Government identity, protected evidence and full bank comparison require their authorized reviewer.</p></header><SellerReadinessSummary readiness={readiness} audience="staff"/><SharedReviewQueue tasks={reviewTasks??[]} actorId={staff.id} unavailable={reviewTasks===null} observedAt={observedAt} sellerDirectoryAvailable sellerRole={staff.role}/><PublicProfileReview actorId={staff.id} sellerId={id} workspace={publicWorkspace} canReview={false}/></div>;
  }
  if(evidence.kind==='missing')notFound();
  const {application,publicProfile,bank}=evidence;
  const applying = ['submitted', 'under_review', 'needs_changes'].includes(application.status);
  const sellerName = application.tradingName.trim() || application.legalName.trim() || application.applicationReference;
  const independent = application.userId !== staff.id || staff.role==='super_admin';
  const allowedOrders = independent && can(staff, 'order.manage');
  const canSeeOverview = (shopReview||detailsAccess) && independent;
  if (overview && !canSeeOverview) notFound();
  const cancellationSchema = allowedOrders ? cancellationCauseSchemaAvailable(database) : false;
  const allowedProducts = independent && can(staff, 'product.review');
  const allowedFinance = independent && can(staff, 'payout.prepare');
  const allowedRestrictions = independent && can(staff, 'seller.suspend');
  const registered = application.participationRoute !== 'managed_maker';
  const canSetDocumentDeadline = registered && shopReview && independent && application.status==='under_review';
  const tabs = sellerRecordTabs.filter(([key]) => key === 'orders' ? allowedOrders : key === 'products' ? allowedProducts : true);
  const tab = tabs.find(([key]) => key === query?.tab)?.[0] ?? 'work';
  const needsReview = applying && application.applicationStage !== 'active' && application.applicationStage !== 'approved_for_activation';
  const reviewing = !overview && needsReview && tab === 'work';
  const requestedPage = Number(query?.page);
  const page = (tab === 'orders' || tab === 'products') && Number.isSafeInteger(requestedPage) && requestedPage > 0 && requestedPage <= 100000
    ? requestedPage : 1;
  const registrationReviewed = readiness?.checks.find(check => check.id === 'application')?.status === 'ready';
  const identityReviewed = readiness?.checks.find(check => check.id === 'identity')?.status === 'ready';
  const termsAccepted = readiness?.checks.some(check => check.id === 'terms' && (check.status === 'ready' || check.sourceId === 'registration_details'));
  const applicationSteps: StepLineStep[] = [
    { id: 'registration', label: 'Registration', state: registrationReviewed ? 'complete' : 'current', detail: registrationReviewed ? 'Application approved' : 'Check the shop and contact details' },
    { id: 'documents', label: registered ? 'Documents' : 'Government ID', state: identityReviewed ? 'complete' : registrationReviewed ? 'current' : 'upcoming', detail: !registered && identityReviewed ? 'Identity checked' : application.documentCount ? application.documentCount + ' uploaded' : registered ? 'No documents yet' : 'Review the ID number' },
    { id: 'agreement', label: 'Agreement & go live', state: readiness?.newOrders ? 'complete' : registrationReviewed && identityReviewed ? 'current' : 'upcoming', detail: readiness?.newOrders ? 'Can accept new orders' : termsAccepted ? 'Agreement accepted' : 'Check the seller agreement' },
  ];
  const approvedForActivation = application.status === 'under_review' && application.applicationStage === 'approved_for_activation';
  const [
    onboarding, intake, submission, recoveryTarget, managedDetails, managedTerms,
    operationalAddresses, governance, managedProgram, acceptedManagedTerms,
    publicExtras, standing, money, extraWork, tabRows, payoutHistory, staffNotes,
    documentProblems, payoutFixes, assistance,
  ] = await Promise.all([
    staff.role === 'super_admin' ? getSellerOnboardingChecklist(database, {
      sellerId: application.id, ownerId: application.userId, stage: application.applicationStage ?? application.status,
      readiness, viewer: { kind: 'admin', actorId: staff.id },
    }) : null,
    applying && (!needsReview || (reviewing && staff.role !== 'super_admin')) ? database
      .prepare('SELECT version FROM seller_registration_intakes WHERE seller_id=? AND user_id=?')
      .bind(application.id, application.userId).first<{version:number}>() : null,
    (reviewing || overview) && shopReview && independent
      ? readSellerApplicationSubmission(database, application, staff.id, observedAt) : null,
    staff.role === 'super_admin' && independent
      ? database.prepare(`SELECT u.id,u.email,u.display_name AS displayName,CASE WHEN EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.role='admin') THEN 'admin' ELSE 'seller' END AS role FROM users u WHERE u.id=? AND u.status='active' AND EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.role IN ('seller','admin')) AND NOT EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.role='super_admin')`).bind(application.userId).first<{id:string;email:string;displayName:string;role:'admin'|'seller'}>()
      : null,
    registered || staff.role!=='super_admin' ? null : getManagedMakerDetailsForReview(database,id,staff.id),
    registered ? null : readManagedApplicationTerms(database,id),
    database.prepare(`SELECT purpose,locality FROM seller_operational_addresses WHERE seller_id=? AND purpose IN ('pickup','returns') ORDER BY purpose`)
      .bind(id).all<{purpose:string;locality:string}>(),
    getSellerGovernance(database, id),
    getManagedProgramWorkspace(database, id),
    registered ? null : readAcceptedManagedTerms(database, id),
    getReviewedPublicProfileExtras(database, id, observedAt).catch(() => null),
    readSellerStanding(database, id, staff, independent, cancellationSchema),
    allowedFinance && registered ? readSellerMoney(database, id, observedAt) : null,
    independent ? readSellerOpenWork(database, id, staff, observedAt) : null,
    tab === 'orders' ? readSellerOrders(database, id, staff.id, page, cancellationSchema) : tab === 'products' ? readSellerProducts(database, id, page) : [],
    (overview || tab === 'history') && allowedFinance && registered ? readPaidPayoutHistory(database, id) : [],
    independent ? listSellerStaffNotes(database, application.id) : null,
    canSetDocumentDeadline ? readApplicationDocumentProblems(database,id) : [],
    registered && shopReview && independent && application.status==='approved' ? readSellerPayoutFixes(database,id) : [],
    detailsAccess && independent && !overview ? readSellerRequestedChanges(database,id,staff.id) : null,
  ]);
  const checklist = staff.role === 'super_admin' ? await getSellerChecklist(database, id, {
    ownerId: application.userId, actorId: staff.id, audience: 'staff', now: observedAt, readiness, onboarding, fixes: payoutFixes,
  }) : null;
  const registrationVersion = submission?.version ?? intake?.version;
  const registrationIntake = registrationVersion !== undefined;
  const restricted = restrictionIsActive(governance.restriction, observedAt);
  const since = application.history.reduce<number | null>((approvedAt, event) => event.toStatus === 'approved'
    ? Math.min(approvedAt ?? event.createdAt, event.createdAt) : approvedAt, null);
  const publicPhoto = publicExtras?.media.find(media => media.kind === 'profile_image');
  const summary = [
    application.productCategories,
    [application.locality, application.district].filter(Boolean).join(', '),
    since ? 'Seller since ' + sellerRecordDate.format(since) : application.applicationReference,
  ].filter((part): part is string => Boolean(part));
  const status = restricted ? { label: 'New orders paused' }
    : readiness?.newOrders ? { label: 'Active', good: true }
    : { label: (approvedForActivation ? 'approved for activation' : application.status.replaceAll('_', ' ')).replace(/^./, letter => letter.toUpperCase()) };
  const work = [
    ...(extraWork?.rows ?? []),
    ...(money?.approvals.map(approval => approvalWork(approval, id, can(staff, 'payout.approve'))) ?? []),
    ...(reviewTasks ?? []).filter(task => reviewTaskOpen(task) && task.sourceType !== 'order_response' && task.sourceType !== 'return_request')
      .map((task): RecordListItem => ({
        id: 'review-' + task.id, at: task.startedAt,
        title: reviewTaskLabel(task) + (task.recordTitle ? ' · ' + task.recordTitle : ''),
        detail: task.sourceStatus.replaceAll('_', ' ') + ' · ' + taskTime(task.startedAt),
        status: task.status === 'awaiting_review' ? 'Your turn' : task.status === 'waiting_on_seller' ? 'Seller’s turn' : 'Open',
        href: sellerReviewLink(task, hrefFor('work'), staff.role === 'super_admin')?.href ?? reviewTaskHref(task, hrefFor('work')),
      })),
  ].sort((a, b) => Number(b.status === 'Late') - Number(a.status === 'Late') || b.at - a.at);
  const bankSummary = bank ? {
    label: bank.current ? 'Bank account on file' : 'Bank details',
    status: bank.status, href: '#seller-bank',
  } : null;
  const restrictionNotes = allowedRestrictions ? governance.events.flatMap(event => {
    const { id, privateReason, createdAt, actorName } = event;
    return typeof id === 'string' && typeof privateReason === 'string' && privateReason.trim()
      && typeof createdAt === 'number' && Number.isFinite(createdAt) && typeof actorName === 'string'
      ? [{ id, text: privateReason, at: createdAt, actor: actorName }] : [];
  }) : [];
  const history = overview || tab === 'history' ? application.history.map((event): RecordListItem => ({
    id: event.id, title: 'Application ' + event.toStatus.replaceAll('_', ' '),
    detail: [taskTime(event.createdAt), event.actorName].filter(Boolean).join(' · '), status: 'Record',
    href: '#seller-history', at: event.createdAt,
  })) : [];
  if ((overview || tab === 'history') && bank?.current?.verifiedAt) history.push({
    id: bank.current.id, title: 'Bank account verified', detail: taskTime(bank.current.verifiedAt),
    status: 'Record', href: '#seller-bank', at: bank.current.verifiedAt,
  });
  if (overview || tab === 'history') history.push(...payoutHistory);
  history.sort((a,b) => b.at - a.at);
  const payoutsHref = allowedFinance ? registered ? withAdminReturnTo('/admin/payouts?sellerId=' + encodeURIComponent(id), hrefFor(tab, page))
    : '#seller-managed-program' : null;
  const recoveryHref = allowedFinance && registered ? withAdminReturnTo('/admin/payments/recoveries', hrefFor(tab, page)) : null;

  const task = reviewTasks?.find(item => item.sourceType === 'seller_application' && item.sourceId === id && reviewTaskOpen(item));
  const dueAt = task?.status === 'awaiting_review' ? reviewDueAt(task) : null;
  const latestDocuments = new Map<string, SellerApplicationDetail['documents'][number]>();
  for (const doc of application.documents) {
    const prior = latestDocuments.get(doc.kind);
    if (!prior || doc.uploadedAt > prior.uploadedAt || (doc.uploadedAt === prior.uploadedAt && doc.id > prior.id)) {
      latestDocuments.set(doc.kind, doc);
    }
  }
  const displayDocuments = [...latestDocuments.values()].map(doc =>
    doc.status === 'verified' && doc.validUntil != null && doc.validUntil <= observedAt ? {...doc,status:'expired'} : doc);
  if (overview) {
    if (!allowedProducts || !allowedOrders || !allowedFinance || !checklist || !submission) notFound();
    const overviewData = await readOverviewData(database, application, staff.id, query, cancellationSchema);
    return <StaffReviewAccessBoundary actorId={staff.id} sourceId={id}>
      <SellerOverview application={application} submission={submission} managed={managedDetails}
        data={overviewData} checklist={checklist} readiness={readiness} bank={bankSummary}
        currentProfile={publicProfile.state?.current} documents={displayDocuments}
        checkedAt={observedAt} backHref={backHref} recordHref={recordHref} dueAt={dueAt}
        standing={standing} money={money} work={work} history={history} staffNotes={staffNotes}
        workUnavailable={reviewTasks === null} workLimited={Boolean(extraWork?.limited) || (money?.waitingCount ?? 0) > (money?.approvals.length ?? 0)}
        restriction={restricted ? governance.restriction : null} />
    </StaffReviewAccessBoundary>;
  }
  const messages = await readRecordMessages({ db: database, actor: staff, scope: { kind: 'seller', id } });
  const requestedChanges = assistance ? <SellerRequestedChanges key={staff.id+':'+id}
    actorId={staff.id} sellerId={id} details={assistance}/> : null;
  const reviewHistory = (
    application.history.length === 0 ? (
      <p className="text-sm text-muted-foreground">
        No staff review action has been recorded yet.
      </p>
    ) : (
      <ol className="space-y-5">
        {application.history.map((event) => (
          <li
            key={event.id}
            className="border-l-2 border-primary/25 pl-4"
          >
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={event.toStatus} />
              <span className="text-xs text-muted-foreground">
                {dateTimeFormatter.format(new Date(event.createdAt))}
              </span>
            </div>
            <p className="mt-2 text-sm leading-6">{event.reason}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              By {event.actorName} · {event.actorEmail}
            </p>
          </li>
        ))}
      </ol>
    )
  );
  const documentReview = (
          <Card id="seller-evidence" className="scroll-mt-28">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <FileCheck2 className="size-5 text-primary" /> Documents
              </CardTitle>
              <p className="text-sm text-muted-foreground">Files open in a private viewer. We record every download.</p>
            </CardHeader>
            <CardContent>
              {!application.documents.length ? <p className="text-sm text-muted-foreground">No documents yet.</p> : null}
              <div className="grid gap-3 lg:grid-cols-2">
              {application.documents.map((document) => {
                const latest = latestDocuments.get(document.kind)?.id === document.id;
                const problem = documentProblems.find(problem=>problem.documentId===document.id);
                const openFix = payoutFixes.find(fix=>fix.documentId===document.id);
                const isBank = document.kind==='bank_verification';
                const canReview = (shopReview||detailsAccess) && independent && ((registrationEvidenceKinds as readonly string[]).includes(document.kind)
                  || isBank && (canSetDocumentDeadline || Boolean(openFix)));
                return <div
                  key={document.id}
                  className="min-w-0 overflow-hidden rounded-xl border bg-card"
                >
                  <div className="space-y-2 p-3">
                  <div className="min-w-0">
                    <a href={`/api/admin/seller-documents/${document.id}`} target="_blank" rel="noreferrer"
                      aria-label={'Open ' + sellerDocumentLabel(document.kind) + ' in the private viewer'}
                      className="flex min-h-11 flex-wrap items-center gap-2 text-sm font-semibold text-primary hover:underline">
                      <FileCheck2 aria-hidden="true" className="size-5"/>{sellerDocumentLabel(document.kind)}
                      <span className="ml-auto inline-flex items-center gap-1">Open file <ExternalLink aria-hidden="true" className="size-4"/></span>
                    </a>
                    <p className="break-words text-xs text-muted-foreground">
                      {document.originalName} ·{' '}
                      {formatBytes(document.sizeBytes)} · Uploaded {taskTime(document.uploadedAt)}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {document.kind==='bank_verification' ? <a href={`/api/admin/seller-documents/${document.id}?details=payout`} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center text-sm font-semibold text-primary underline">Submitted bank details</a> : null}
                    <StatusBadge status={!latest && document.status==='pending' ? 'replaced' : document.status==='verified' && document.validUntil!=null && document.validUntil<=observedAt ? 'expired' : document.status} />
                    {document.validUntil!=null ? <span className="text-xs text-muted-foreground">
                      {document.validUntil<=observedAt?'Expired':'Valid until'} {taskTime(document.validUntil)}
                    </span> : null}
                    {!latest ? <span className="text-xs text-muted-foreground">Earlier upload</span> : null}

                  </div>
                  {staff.role === 'super_admin' && (registrationEvidenceKinds as readonly string[]).includes(document.kind) ? <Link className="section-link inline-flex min-h-11 items-center" href={withAdminReturnTo(`/admin/seller-documents/${encodeURIComponent(document.id)}/review`, hrefFor(tab,page)+'#seller-evidence')}>Document history</Link> : null}
                  {problem ? <p className="wrap-anywhere rounded-lg bg-[#F8E1DE] p-2 text-sm text-[#6E1219]">
                    <strong>Problem · {problem.neededBefore==='approval'?'Needed before approval':'Needed before first payout'}</strong><br/>{problem.note}
                  </p> : null}
                  {canReview ? <SellerDocumentReview actorId={staff.id} sellerId={id} documentId={document.id} expectedReviewId={document.reviewId??null}
                    canDecide={latest&&document.status==='pending'}
                    canSetDeadline={canSetDocumentDeadline} bankProblemOnly={isBank}
                    needsReplacement={Boolean(problem) || openFix?.waitingFor === 'seller'}
                    problemNote={problem?.note??openFix?.note} initialDeadline={problem?.neededBefore}/> : null}
                  </div>
                </div>;
              })}
              </div>
            </CardContent>
          </Card>
  );
  const numberReview = managedDetails?.agreementVersion === MANAGED_SUPPLIER_AGREEMENT_VERSION &&
    managedDetails.identityDocumentId === null && !identityReviewed && managedDetails.governmentIdDescription.trim()
    ? managedDetails : null;
  const decision = (
          <Card id="seller-decision" className="scroll-mt-28">
            <CardHeader>
              <CardTitle>Application decision</CardTitle>
            </CardHeader>
            <CardContent>
              {reviewing && application.status === 'under_review' ? (
                <p className="mb-4 text-sm leading-6 text-muted-foreground">Check the details and documents above before you decide. Going live and receiving payments have separate checks.</p>
              ) : null}
              {numberReview && !reviewing && <dl className="mb-3 break-words">
                <Detail label={governmentIdLabel(numberReview.governmentIdType)}>{numberReview.governmentIdDescription}</Detail>
              </dl>}
              {independent || staff.role === 'super_admin' ? <SellerReviewActions
                sellerId={application.id}
                status={application.status}
                participationRoute={application.participationRoute}
                applicationStage={application.applicationStage}
                registrationIntake={registrationIntake}
                registrationVersion={registrationVersion}
                managedIdentityDetailId={numberReview?.detailId}
                canApproveRegistration={shopReview&&independent}
                documentProblems={documentProblems}
                canApproveWithFixes={canSetDocumentDeadline}
              /> : <p>Reviewing your own seller application requires current Super Admin authority.</p>}
              {application.participationRoute === 'managed_maker' && application.applicationStage === 'approved_for_activation' && managedTerms?.version!==MANAGED_SUPPLIER_AGREEMENT_VERSION ? (
                <div className="mt-5"><ManagedMakerActivationForm sellerId={application.id} companyAccount={managedTerms?.account} acceptedTerms={acceptedManagedTerms ? { detailId: acceptedManagedTerms.detailId, retentionBps: acceptedManagedTerms.retentionBps, agreementVersion: acceptedManagedTerms.agreementVersion } : null}/></div>
              ) : null}
            </CardContent>
          </Card>
  );
  const bankReview = <>
          {bank?<div id={reviewing && !bank.current && !bank.proposed ? undefined : 'seller-bank'} className="scroll-mt-28">{bank.current||bank.proposed ? <BankReveal key={bank.revision} actorId={staff.id} sellerId={id} revision={bank.revision}/> : null}</div>:null}
          {bank?<SellerBankReview actorId={staff.id} sellerId={id} revision={bank.revision}
            {...bankReviewOptions(bank,payoutFixes,documentProblems)}/>:null}
  </>;
  const paymentReferences = <>
                  <Detail label={isPendingPayoutReference(application.payoutAccountReference??'') ? 'Submitted bank details — pending verification' : 'Verified receiving account reference'}>
                  {application.payoutAccountReference}
                </Detail>
                <Detail label="Written settlement terms reference">
                  {application.settlementTermsReference}
                </Detail>
  </>;
  return (
    <StaffReviewAccessBoundary actorId={staff.id} sourceId={id}><div id="seller-application" className="scroll-mt-28 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ReviewBackLink actorId={staff.id} returnTo={backHref}/>
        {detailsAccess && independent && <Link className="section-link inline-flex min-h-12 items-center" href={'/admin/sellers?seller='+encodeURIComponent(id)}>Manage seller details</Link>}
        {canSeeOverview && <Link className="section-link inline-flex min-h-11 items-center" href={withAdminReturnTo(recordHref+'?tab=overview',backHref)}>Seller overview</Link>}
      </div>
      {!reviewing && requestedChanges}
      <SellerRecord
        name={submission?.tradingName || sellerName} avatar={publicPhoto ? '/api/profile-media/' + encodeURIComponent(publicPhoto.id) : undefined}
        meta={summary} status={status} sellerId={id} phone={application.supportPhone} email={submission?.email ?? application.supportEmail}
        restriction={governance.restriction} restricted={restricted} mayManageSeller={allowedRestrictions} canCheckRetention={staff.role==='super_admin' && application.userId!==staff.id}
        tabs={tabs} tab={tab} hrefFor={hrefFor} page={page} workCount={work.length}
        workLimited={Boolean(extraWork?.limited) || (money?.waitingCount ?? 0) > (money?.approvals.length ?? 0)}
        workUnavailable={reviewTasks === null}
        rows={tab === 'work' ? work : tab === 'history' ? history : tabRows}
        standing={standing} money={money} registered={registered} payoutsHref={payoutsHref} recoveryHref={recoveryHref}
        documents={displayDocuments} bank={bankSummary} agreement={registered ? application.sellerAgreementAcceptedAt : managedDetails?.agreementAcceptedAt ?? null}
        messages={<RecordMessages record={messages} />}
        applicationReview={reviewing ? <article aria-label="Review seller registration" className="min-w-0 space-y-4">
            <ApplicationReview application={application} submission={submission} managed={managedDetails}
              addresses={operationalAddresses.results} hasIntake={registrationIntake}
              bank={bankSummary} problemCount={documentProblems.length} documents={displayDocuments}
              dueAt={dueAt} observedAt={observedAt}
              assignment={!task ? null : task.ownerId === staff.id ? 'Assigned to you' : task.ownerId ? 'Assigned to another reviewer' : 'Nobody assigned yet'}/>
            {requestedChanges}
            {documentReview}
            {bank && (bank.current || bank.proposed) ? bankReview : null}
            {application.payoutAccountReference || application.settlementTermsReference ?
              <details className="rounded-xl border bg-card px-5">
                <summary className="min-h-12 cursor-pointer content-center font-semibold">Payment and settlement references</summary>
                <dl className="grid gap-4 pb-5 sm:grid-cols-2">{paymentReferences}</dl>
              </details> : null}
            <details id="seller-history" className="scroll-mt-28 rounded-xl border bg-card px-5">
              <summary className="min-h-12 cursor-pointer content-center font-semibold">Review history · {application.history.length}</summary>
              <div className="pb-4 [overflow-wrap:anywhere]">{reviewHistory}</div>
            </details>
            {decision}
          </article> : null}
        checklist={<>
          <ShopStatus readiness={readiness} href="#seller-readiness" />
          <nav aria-label="Seller review sections" className="flex flex-wrap gap-2">
            {[
              ['seller-readiness', 'Readiness'],
              ...(application.participationRoute === 'managed_maker' ? [['seller-identity', 'Identity & terms']] : []),
              ['seller-registration', 'Registration'], ['seller-evidence', 'Documents'],
              ['seller-decision', 'Application decision'], ['seller-history', 'Review history'],
              ['public-profile', 'Shop profile'], ['seller-review-queue', 'Assignments'],
              ...(bank ? [['seller-bank', 'Bank details']] : []),
            ].map(([target, label]) => <a key={target} href={'#' + target}
              className="inline-flex min-h-11 items-center rounded-full border bg-card px-4 text-sm font-semibold hover:bg-muted">
              {label}
            </a>)}
          </nav>
          {checklist ? <details className="rounded-2xl border bg-card px-5">
            <summary className="min-h-12 cursor-pointer content-center font-semibold">
              Seller checklist · {checklist.groups.flatMap(group => group.items).filter(item => item.status !== 'ok').length} items to check
            </summary>
            <div className="pb-4"><AdminShopChecklist checklist={checklist} sellerId={id} actorId={staff.id} now={observedAt} /></div>
          </details> : null}
        </>}
        notes={<SellerNotesCard key={staff.id + ':' + application.id} actorId={staff.id} sellerId={application.id}
          staffNotes={staffNotes} restrictionNotes={restrictionNotes} />}
      />
      <AdminSellerPayoutFixes fixes={payoutFixes}/>
      <div className={applying ? 'grid min-w-0 items-start gap-6 xl:grid-cols-[minmax(13rem,15rem)_minmax(0,1fr)]' : 'min-w-0'}>
        {applying && <Link className="section-link inline-flex min-h-12 items-center" href="/admin/sellers">All seller applications</Link>}
        <article aria-label="Seller application and evidence" className="min-w-0 space-y-6">

      <details open={applying||undefined} className="min-w-0 space-y-4 rounded-xl border bg-card px-4 pb-3"><summary className="min-h-12 cursor-pointer py-3 text-base font-semibold">Application, documents and decision</summary>
      {applying && !reviewing ? <StepLine steps={applicationSteps} label="Seller review progress" className="md:max-lg:grid-cols-1" /> : null}

          {!reviewing && documentReview}
      {!reviewing ? <div className="grid min-w-0 items-start gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Shop details</CardTitle></CardHeader>
          <CardContent>
            <dl className="grid gap-3 md:grid-cols-2">
              <Detail label="Shop name">{application.tradingName}</Detail>
              <Detail label="Crafts">{application.productCategories}</Detail>
              <Detail label="Pickup area">{operationalAddresses.results.find(address => address.purpose === 'pickup')?.locality ?? application.locality}</Detail>
              <Detail label="Contact">{application.supportEmail}</Detail>
            </dl>
          </CardContent>
        </Card>
          <Card id="seller-history" className="scroll-mt-28">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <History className="size-5 text-primary" /> History
              </CardTitle>
            </CardHeader>
            <CardContent>
              {reviewHistory}
            </CardContent>
          </Card>
      </div> : null}
          {!reviewing && (needsReview ?
            <Link id="seller-decision" className="section-link inline-flex min-h-11 scroll-mt-28 items-center" href={hrefFor('work')+'#seller-application'}>
              Review the full application and make a decision
            </Link> : decision)}
      </details>
      <details id="seller-account" className="min-w-0 scroll-mt-28 space-y-4 rounded-xl border bg-card px-4 pb-3"><summary className="min-h-12 cursor-pointer py-3 text-base font-semibold">Account and history</summary>
      {recoveryTarget ? <AccountRecoveryAssistance actorId={staff.id} targetId={recoveryTarget.id} displayName={recoveryTarget.displayName} email={recoveryTarget.email} targetRole={recoveryTarget.role} /> : null}
      <RecordHistory db={database} staff={staff} type="seller" id={id}/>
      <StaffFormHistoryLinks returnTo={withAdminReturnTo('/admin/sellers/'+encodeURIComponent(id),backHref)} entries={[{kind:'seller-review-action',subjectId:id,label:'Seller review answers'},
        ...(staff.role === 'super_admin' ? [{kind:'seller-governance' as const,subjectId:id,label:'Seller governance answers'}] : [])]} />
      </details>
      <details open={needsReview||undefined} className="min-w-0 space-y-4 rounded-xl border bg-card px-4 pb-3"><summary className="min-h-12 cursor-pointer py-3 text-base font-semibold">Shop checks and tasks</summary>
      {onboarding ? <SellerOnboardingChecklist model={onboarding} /> : null}


      <div id="seller-readiness" className="scroll-mt-28"><SellerReadinessSummary readiness={readiness} audience="staff"/></div>
      {application.participationRoute==='managed_maker'&&staff.role==='super_admin'&&independent
        ? <div id="seller-live-trading" className="scroll-mt-28"><ManagedLiveActivationPanel key={id} actorId={staff.id} sellerId={id}/></div> : null}
      <SharedReviewQueue tasks={reviewTasks??[]} actorId={staff.id} unavailable={reviewTasks===null} observedAt={observedAt} sellerDirectoryAvailable sellerRole={staff.role}/>

      </details>
      <details open={reviewing||undefined} className="min-w-0 space-y-4 rounded-xl border bg-card px-4 pb-3"><summary className="min-h-12 cursor-pointer py-3 text-base font-semibold">Bank, selling terms and shop settings</summary>
        <div className="space-y-6">
          {!reviewing && bankReview}
          {reviewing && bank && !bank.current && !bank.proposed ? <details id="seller-bank" className="scroll-mt-28 rounded-xl border bg-card px-5">
            <summary className="min-h-12 cursor-pointer content-center font-semibold">Bank details · No account submitted</summary>
            <div className="pb-4">{bankReview}</div>
          </details> : null}
          {managedTerms ? <CompanySellingIdentity terms={managedTerms} forStaff/> : null}
          {!reviewing && application.participationRoute === 'managed_maker' ? <Card id="seller-identity" className="scroll-mt-28"><CardHeader><CardTitle>Private Managed Maker agreement and identity</CardTitle></CardHeader><CardContent>
            {managedDetails ? <dl className="grid gap-4 sm:grid-cols-2"><Detail label={governmentIdLabel(managedDetails.governmentIdType)}>{managedDetails.governmentIdDescription}</Detail>
              <Detail label="Personal PAN (private)">{managedDetails.personalPan ?? 'Not supplied'}</Detail><Detail label="Accepted agreement">{managedDetails.agreementVersion}</Detail>
              <Detail label="Accepted at">{dateTimeFormatter.format(new Date(managedDetails.agreementAcceptedAt))}</Detail><Detail label="Accepted by">{managedDetails.agreementAcceptedBy}</Detail>
              <div className="sm:col-span-2"><Detail label="Historical accepted terms"><AcceptedAgreementSnapshot json={managedDetails.agreementSnapshotJson} /></Detail></div></dl>
              : <p>Current government ID and Managed Maker agreement acceptance have not been supplied. Request changes before approving activation.</p>}
          </CardContent></Card> : null}
          <div id="seller-managed-program" className="scroll-mt-28">
            <ManagedProgramReview sellerId={application.id} workspace={managedProgram} canReviewPaymentTransfers={allowedFinance} canReviewPaymentHistory={can(staff, 'payout.approve') && independent} />
          </div>
          <Card>
            <CardHeader>
              <CardTitle>Recorded commercial references (private)</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-5 sm:grid-cols-2">
                <Detail label="Legal seller reference">{application.legalSellerReference ?? 'Not assigned'}</Detail>
                <Detail label="Invoice issuer reference">{application.invoiceIssuerReference ?? 'Not assigned'}</Detail>
                <Detail label="Payout beneficiary reference">{application.payoutBeneficiaryReference ?? 'Not assigned'}</Detail>
                <Detail label="Return destination">{application.returnDestinationType?.replaceAll('_', ' ') ?? 'Not configured'}</Detail>
              </dl>
            </CardContent>
          </Card>
          <PublicProfileReview actorId={staff.id} sellerId={id} workspace={publicProfile} canReview={independent && detailsAccess}/>
          <Card>
            <CardHeader>
              <CardTitle>Seller-role restrictions and deletion safety</CardTitle>
            </CardHeader>
            <CardContent className="space-y-5">
              <dl className="grid gap-4 sm:grid-cols-2">
                <Detail label="Current recorded state">
                  {governance.restriction?.mode ?? 'Active (no restriction recorded)'}
                </Detail>
                <Detail label="Existing obligations">
                  {governance.restriction?.obligationMode?.replaceAll('_', ' ') ??
                    'Normal processing'}
                </Detail>
                <Detail label="Suspension end">
                  {governance.restriction?.suspendedUntil
                    ? dateTimeFormatter.format(
                        new Date(governance.restriction.suspendedUntil),
                      )
                    : '—'}
                </Detail>
                <Detail label="Decision version">
                  {governance.restriction?.version ?? 0}
                </Detail>
              </dl>

              {allowedRestrictions ? (
                <a href="#seller-order-controls" className="section-link inline-flex min-h-11 items-center">Open seller restrictions</a>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Restriction changes and deletion preflights require Super
                  Admin authority. This review remains read-only.
                </p>
              )}

              {governance.preflights.length > 0 ? (
                <div className="space-y-3 border-t pt-4">
                  <h3 className="text-sm font-semibold">Recent deletion preflights</h3>
                  {governance.preflights.map((preflight) => (
                    <div key={preflight.id} className="rounded-lg border p-3 text-sm">
                      <p className="font-semibold">
                        {preflight.status.replaceAll('_', ' ')} ·{' '}
                        {dateTimeFormatter.format(new Date(preflight.createdAt))}
                      </p>
                      <p className="mt-1 text-xs leading-5 text-muted-foreground">
                        Retention periods remain category-specific production
                        readiness gates. A legal or dispute hold overrides
                        ordinary deletion eligibility.
                      </p>
                    </div>
                  ))}
                </div>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <FileCheck2 className="size-5 text-primary" /> Maker profile
                media
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {application.profileMedia.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No optional maker profile media was supplied.
                </p>
              ) : application.profileMedia.map((media) => (
                <div
                  key={media.id}
                  className="flex flex-col justify-between gap-3 rounded-lg border p-3 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold capitalize">
                      {media.kind.replaceAll('_', ' ')}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {media.originalName} · {formatBytes(media.sizeBytes)}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <StatusBadge status={media.moderationStatus} />
                    <a
                      href={`/api/admin/seller-profile-media/${media.id}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-primary hover:underline"
                    >
                      Open <ExternalLink className="size-4" />
                    </a>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>

          {!reviewing ? <>
          <Card id="seller-registration" className="scroll-mt-28">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ShieldCheck className="size-5 text-primary" /> Registration and
                tax
              </CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-5 sm:grid-cols-2">
                <Detail label="Legal name">{application.legalName}</Detail>
                <Detail label="Applicant type">{application.applicantType ?? 'Legacy application (not reclassified)'}</Detail>
                <Detail label="Registration authority">
                  {application.registrationAuthority}
                </Detail>
                <Detail label="Registration number">
                  {application.registrationNumber}
                </Detail>
                <Detail label="Tax mode">{application.taxMode === 'NONE' ? 'Not supplied for Managed Maker application' : application.taxMode}</Detail>
                <Detail label="PAN / VAT number">
                  {application.taxRegistrationNumber}
                </Detail>
                <Detail label="Agreement version">
                  {application.sellerAgreementVersion}
                </Detail>
                <Detail label="Agreement accepted">
                  {application.sellerAgreementAcceptedAt
                    ? dateTimeFormatter.format(
                        new Date(application.sellerAgreementAcceptedAt),
                      )
                    : '—'}
                </Detail>
                  {paymentReferences}
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <UserRound className="size-5 text-primary" /> Representative and
                business
              </CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-5 sm:grid-cols-2">
                <Detail label="Representative">
                  {application.representativeName}
                </Detail>
                <Detail label="Email">{application.supportEmail}</Detail>
                <Detail label="Phone">{application.supportPhone}</Detail>
                <Detail label="Product categories">
                  {application.productCategories}
                </Detail>
                <div className="sm:col-span-2">
                  <Detail label="Business description">
                    {application.businessDescription}
                  </Detail>
                </div>
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <MapPin className="size-5 text-primary" /> Operating address
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm leading-6">
                {application.locality}
                {application.ward ? `, Ward ${application.ward}` : ''},{' '}
                {application.municipality}, {application.district},{' '}
                {application.province}, Nepal
              </p>
              <dl className="mt-4 space-y-3">{operationalAddresses.results.map(address=><Detail key={address.purpose} label={address.purpose==='pickup'?'Private pickup address':'Private return address'}>{address.locality}</Detail>)}</dl>
            </CardContent>
          </Card>
          </> : null}
        </div>
      </details>
      </article>
    </div>
    </div></StaffReviewAccessBoundary>
  );
}

export const metadata = { title: 'Shop details · Admin' };
