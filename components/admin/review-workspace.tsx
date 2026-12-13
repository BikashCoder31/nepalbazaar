import { AdminPageTitle } from '@/components/admin/page-help';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ReviewBackLink } from './review-back-link';

const sections = [
  ['summary','Next step'], ['comparison','Compare'], ['evidence','Evidence'],
  ['dependencies','Other checks'], ['decision','Decide'], ['history','History'],
];

const panel = 'min-w-0 scroll-mt-32 space-y-3 rounded-2xl border bg-card p-4 sm:p-5';
const heading = 'font-heading text-xl';

/** Layout only. Callers supply authorized records and version-guarded domain controls. */
export function ReviewWorkspace({ record, summary, current, proposed, evidence, dependencies, decision, history, children, returnTo, actorId, shopStatus }: {
  record: { name: string; reference: string; type: string; owner: string | null; version: string; status: string; backHref: string };
  summary: ReactNode; current: ReactNode; proposed: ReactNode; evidence: ReactNode;
  dependencies: ReactNode; decision: ReactNode; history: ReactNode; children?: ReactNode;
  returnTo?: string; actorId?: string; shopStatus?: ReactNode;
}) {
  return <div className="@container min-w-0 space-y-5 [overflow-wrap:anywhere]">
    <header className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ReviewBackLink returnTo={returnTo} actorId={actorId} fallback={record.backHref}/>
        {returnTo && <Link href={record.backHref} className="section-link inline-flex min-h-11 items-center">View shop →</Link>}
      </div>
      <AdminPageTitle><h1 className="section-title">{record.name}</h1></AdminPageTitle>
      <p className="flex flex-wrap items-center gap-2 text-sm">
        <span className="rounded-full bg-[#eaf0f9] px-3 py-1 font-semibold text-[#324d78]">{record.status.replaceAll('_',' ')}</span>
        {record.type} · {record.owner ? 'Assigned to ' + record.owner : 'Unassigned'}
      </p>
      <details className="text-sm text-muted-foreground">
        <summary className="min-h-11 cursor-pointer content-center">Reference and version</summary>
        <p>{record.reference} · Version {record.version}</p>
      </details>
      <nav className="flex flex-wrap gap-x-4 border-b text-sm" aria-label="Review sections">
        {sections.map(([id,label]) => <a key={id} className="inline-flex min-h-11 items-center font-semibold text-primary hover:underline"
          href={'#review-' + id}>{label}</a>)}
      </nav>
    </header>
    {shopStatus}
    <section id="review-summary" className={panel}><h2 className={heading}>What to check next</h2>{summary}</section>
    <section id="review-comparison" className="grid scroll-mt-32 gap-4 @min-[40rem]:grid-cols-2">
      <div className={panel}><h2 className={heading}>Current effective values</h2>{current}</div>
      <div className={panel}><h2 className={heading}>Proposed changes</h2>{proposed}</div>
    </section>
    <section id="review-evidence" className={panel}><h2 className={heading}>Evidence</h2>{evidence}</section>
    <section id="review-dependencies" className={panel}><h2 className={heading}>Other checks and holds</h2>{dependencies}</section>
    <section id="review-decision" className={panel}><h2 className={heading}>Record a decision</h2>{decision}</section>
    {children}
    <details id="review-history" className={panel}>
      <summary className="min-h-11 cursor-pointer content-center font-semibold">History</summary>
      {history}
    </details>
  </div>;
}
