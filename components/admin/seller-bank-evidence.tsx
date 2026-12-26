import type { privateBankWorkspace } from '@/lib/sellers/bank-details';
type PrivateBank=Awaited<ReturnType<typeof privateBankWorkspace>>;
export type BankView={identityRevision:number; current:Pick<NonNullable<PrivateBank['current']>,'details'|'documentId'|'id'|'identityRevision'>|null; proposed:PrivateBank['proposed']};
export function SellerBankEvidence({workspace}:{workspace:BankView}) {
  const section=(title:string,value:{details:{payoutBeneficiary:string;bankName:string;bankBranch:string;bankAccountNumber:string};documentId:string}|null)=><div className="space-y-3 rounded-lg border p-4"><h4 className="font-semibold">{title}</h4>{value?<><dl className="space-y-2 text-sm">
    {([['Beneficiary',value.details.payoutBeneficiary],['Bank',value.details.bankName],['Branch',value.details.bankBranch],['Account',value.details.bankAccountNumber]] as const).map(([label,text])=><div key={label}><dt className="text-muted-foreground">{label}</dt><dd>{text}</dd></div>)}</dl>
    <a className="section-link" href={`/api/admin/seller-documents/${encodeURIComponent(value.documentId)}`} target="_blank" rel="noreferrer">Open private bank evidence ↗</a></>:<p className="text-sm">There is no saved proof of account ownership for this version. An older reference alone cannot verify the account owner.</p>}</div>;
  return <section className="@container min-w-0 space-y-3 rounded-xl border bg-card p-4 [overflow-wrap:anywhere]" aria-labelledby="private-bank-title"><h3 id="private-bank-title" className="font-heading text-xl">Check who owns this account</h3>
    <p className="text-sm">Compare with the current seller identity and registration. Access to these details is recorded.</p><div className="grid gap-4 @min-[34rem]:grid-cols-2">{section('Current recorded version',workspace.current)}{section('Proposed bank details',workspace.proposed)}</div>
    {workspace.current?<p className="text-sm">{workspace.current.identityRevision===workspace.identityRevision?'The owner’s ID was checked with this account.':'The identity changed after this review. Check the account owner again.'}</p>:null}</section>;
}
