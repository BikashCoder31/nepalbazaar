import type { ReactNode } from 'react';
import { ArrowDown, ChevronDown, ClipboardCheck, FileCheck2, MapPin, UserRound, type LucideIcon } from 'lucide-react';
import { AcceptedAgreementSnapshot } from '@/components/admin/accepted-agreement-snapshot';
import type { SellerApplicationSubmission } from '@/lib/admin/seller-application-review';
import { taskTime } from '@/lib/admin/task-time';
import type { SellerApplicationDetail } from '@/lib/db/repositories/seller-applications';
import type { getManagedMakerDetailsForReview } from '@/lib/db/repositories/managed-maker-details';

type Identity = Awaited<ReturnType<typeof getManagedMakerDetailsForReview>>;
type Address = { purpose: string; locality: string };

function Field({ label, children }: { label: string; children?: ReactNode }) {
  return <div className="min-w-0">
    <dt className="text-[0.8125rem] font-medium text-[#57657D]">{label}</dt>
    <dd className="mt-1 whitespace-pre-line text-sm font-semibold leading-5 [overflow-wrap:anywhere]">
      {children || <span className="font-normal text-[#855516]">Not provided</span>}
    </dd>
  </div>;
}

function Group({ icon: Icon, title, children, id }: { icon: LucideIcon; title: string; children: ReactNode; id?: string }) {
  return <section id={id} className="min-w-0 scroll-mt-28 px-4 py-5 sm:px-6">
    <h3 className="mb-4 flex items-center gap-2 text-base font-bold">
      <Icon className="size-[18px] shrink-0 text-[#8A5A19]" aria-hidden="true"/>{title}
    </h3>
    {children}
  </section>;
}

const identityNames: Record<string,string> = {
  citizenship:'Citizenship number', national_id:'National ID', passport:'Passport',
  driving_licence:'Driving licence', other_government_id:'Government ID',
};

export function ApplicationReview({ application: a, submission, managed, addresses, bank, hasIntake, problemCount, documents, dueAt, observedAt, assignment }:{
  application: SellerApplicationDetail;
  submission: SellerApplicationSubmission | null;
  managed: Identity;
  addresses: readonly Address[];
  bank: { label:string; status:string; href:string } | null;
  hasIntake: boolean;
  problemCount: number;
  documents: SellerApplicationDetail['documents'];
  observedAt: number;
  dueAt: number | null;
  assignment: string | null;
}) {
  const maker = a.participationRoute === 'managed_maker';
  const route = maker ? 'Managed maker' : a.participationRoute === 'registered_seller' ? 'Registered seller' : 'Seller';
  const idType = submission?.governmentIdType || managed?.governmentIdType || '';
  const shopName = submission?.tradingName || a.tradingName;
  const email = submission?.email ?? a.supportEmail;
  const acceptedAt = maker ? managed?.agreementAcceptedAt : a.sellerAgreementAcceptedAt;
  const accepted = submission?.version ? submission.agreementAccepted : Boolean(acceptedAt);
  const version = submission?.agreementVersion || managed?.agreementVersion || a.sellerAgreementVersion;
  const pickup = addresses.find(row=>row.purpose==='pickup')?.locality || submission?.pickupAddress;
  const returns = addresses.find(row=>row.purpose==='returns')?.locality || submission?.returnAddress;
  const issues = submission?.missing ?? [];
  const verified = documents.filter(doc=>doc.status==='verified').length;
  const grid = 'grid min-w-0 gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3';
  return <section aria-labelledby="application-review-title" className="min-w-0 divide-y divide-[#E7DECF] overflow-hidden rounded-2xl border border-[#E4D7C3] bg-card text-[#17233E]">
    <header className="flex flex-wrap items-center justify-between gap-3 px-4 py-5 sm:px-6">
      <div className="min-w-0">
        <h2 id="application-review-title" className="font-heading text-2xl font-semibold">Application review</h2>
        <p className="mt-1 text-sm leading-6 text-[#52617B]">{route} · Submitted {taskTime(a.createdAt)}
          {submission?.updatedAt && submission.updatedAt !== a.createdAt ? <><br/>Updated {taskTime(submission.updatedAt)}</> : null}
          {' · Nepal time'}
        </p>
        {assignment ? <p className="flex flex-wrap gap-x-3 text-sm leading-6">
          <a className="font-semibold underline underline-offset-4" href="#seller-review-queue">{assignment}</a>
          {dueAt != null ? <span className={dueAt<=observedAt?'font-semibold text-[#A8232E]':''}>
            {dueAt<=observedAt?'Overdue since':'Review by'} {taskTime(dueAt)}
          </span> : null}
        </p> : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <a href="#seller-evidence" className="inline-flex min-h-11 items-center gap-2 rounded-xl border px-3 text-sm font-semibold hover:bg-muted">
          <FileCheck2 aria-hidden="true" className="size-4"/>Documents {documents.length ? '· '+verified+'/'+documents.length+' verified' : '· None'}
        </a>
        <a href="#seller-decision" className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#17233E] px-4 text-sm font-semibold text-white hover:bg-[#293D60]">
          {a.status==='submitted' ? 'Go to review' : a.status==='under_review' ? 'Go to decision' : 'Review status'}
          <ArrowDown aria-hidden="true" className="size-4"/>
        </a>
      </div>
    </header>
    {issues.length || problemCount || (hasIntake && !submission) ? <div className="bg-[#FFF7E6] px-4 py-4 text-sm leading-6 text-[#714610] sm:px-6">
      <h3 className="font-bold">What needs attention</h3>
      {hasIntake && !submission ? <p>A Super Admin can check the full registration and approve this application.</p> : null}
      {issues.length ? <ul className="ml-5 list-disc">{issues.map(issue=><li key={issue}>{issue}</li>)}</ul> : null}
      {problemCount ? <a className="font-semibold underline" href="#seller-evidence">Read the document notes and deadlines</a> : null}
    </div> : null}
    {a.reviewNote && a.reviewNote !== 'Review started.' ? <p className="px-4 py-3 text-sm leading-6 [overflow-wrap:anywhere] sm:px-6"><strong>Last review note</strong> · {a.reviewNote}</p> : null}
    <Group icon={UserRound} title="Applicant and shop" id="seller-registration">
      <dl className={grid}>
        <Field label={a.applicantType==='company'?'Legal business name':'Full legal name'}>{a.legalName}</Field>
        <Field label="Shop name">{shopName}</Field>
        {a.tradingName && a.tradingName!==shopName ? <Field label="Current trading name">{a.tradingName}</Field> : null}
        <Field label={submission?.registrationTypeLabel?'Registration type':'Applicant type'}>
          {submission?.registrationTypeLabel ?? (a.applicantType==='individual'?'Individual':a.applicantType==='company'?'Company':null)}
        </Field>
        {(a.representativeName && a.representativeName !== a.legalName) || a.applicantType==='company' ? <Field label="Representative">{a.representativeName}</Field> : null}
        <Field label="Registration email">{email}</Field>
        <Field label={submission?.phoneCountry ? 'Phone · '+submission.phoneCountry : 'Phone'}>{a.supportPhone}</Field>
        <Field label="City customers see">{submission?.publicCity || a.publicCity}</Field>
        {a.publicName && a.publicName!==shopName && a.publicName!==a.tradingName ? <Field label="Public shop name">{a.publicName}</Field> : null}
        {a.supportEmail && a.supportEmail!==email ? <Field label="Shop contact email">{a.supportEmail}</Field> : null}
        {a.productCategories ? <Field label="Products">{a.productCategories}</Field> : null}
        {a.businessDescription ? <Field label="Business description">{a.businessDescription}</Field> : null}
      </dl>
    </Group>
    <Group icon={ClipboardCheck} title={maker?'Identity and agreement':'Business registration and agreement'} id="seller-identity">
      <dl className={grid}>
        {maker ? <>
          <Field label={identityNames[idType] || 'Government ID'}>{submission?.governmentId || managed?.governmentIdDescription}</Field>
          <Field label="Personal PAN">{submission?.personalPan || managed?.personalPan}</Field>
        </> : <>
          <Field label="Registered with">{a.registrationAuthority}</Field>
          <Field label="Registration number">{a.registrationNumber}</Field>
          <Field label={a.taxMode==='NONE'?'PAN or VAT number':a.taxMode.replace('BOTH','PAN and VAT')+' number'}>{a.taxRegistrationNumber}</Field>
        </>}
        <Field label={maker?'Maker agreement':'Seller agreement'}>{accepted ? (acceptedAt ? 'Accepted '+taskTime(acceptedAt) : 'Agreed on the form, confirmation pending') : 'Acceptance not recorded'}</Field>
        {submission?.version ? <Field label="Application confirmed">{submission.applicationConfirmed?'Yes':'Not confirmed'}</Field> : null}
        {version && !managed ? <Field label="Agreement version">{version}</Field> : null}
        {bank ? <Field label="Payout account">{bank.status === 'missing' ? 'Not provided yet' :
          <a className="underline underline-offset-4" href={bank.href}>{bank.label} · {bank.status.replaceAll('_',' ')}</a>}</Field> : null}
      </dl>
      {managed ? <details className="mt-2">
        <summary className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm font-semibold text-primary">Read the accepted agreement <ChevronDown aria-hidden="true" className="size-4"/></summary>
        <p className="mb-2 break-all text-sm">Agreement version · {managed.agreementVersion}<br/>Account that accepted · {managed.agreementAcceptedBy}</p>
        <AcceptedAgreementSnapshot json={managed.agreementSnapshotJson}/>
      </details> : null}
    </Group>
    <Group icon={MapPin} title="Pickup and returns">
      <dl className={grid}>
        <Field label="Operating address">{[a.locality,a.ward && 'Ward '+a.ward,a.municipality,a.district,a.province].filter(Boolean).join(', ')}</Field>
        <Field label="Pickup address">{pickup || 'Not provided'}{submission?.pickupPin && pickup===submission.pickupAddress ? <span className="mt-1 block text-xs font-normal text-muted-foreground">Map pin · {submission.pickupPin}</span> : null}</Field>
        <Field label="Return address">{returns || 'Not provided'}{submission?.returnPin && returns===submission.returnAddress ? <span className="mt-1 block text-xs font-normal text-muted-foreground">Map pin · {submission.returnPin}</span> : null}</Field>
      </dl>
    </Group>
    {submission?.extra.length ? <Group icon={FileCheck2} title="Other registration answers">
      <dl className={grid}>{submission.extra.map((entry,index)=><Field key={index} label={entry.label}>{entry.value}</Field>)}</dl>
    </Group> : null}
  </section>;
}
