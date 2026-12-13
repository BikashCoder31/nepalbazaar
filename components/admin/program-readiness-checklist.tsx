export interface ProgramReadinessItem { id: string; title: string; ready: boolean; detail: string; href: string; owner: string }
export function programReadinessItems(input: { companyReady: boolean; simulation: boolean; activation: boolean;
  makers: number; approvedProducts: number; publishedProducts: number; payablePaisa: number | null; partialPayments?: boolean }): readonly ProgramReadinessItem[] {
  const hasEarnings = input.payablePaisa !== null && input.payablePaisa > 0;
  const paymentDetail = input.payablePaisa === null
    ? 'Payment details are unavailable. Reload the page and check the balances before preparing a payment.'
    : (input.partialPayments ? 'Only the makers shown in this payment list are included. ' : '') +
      (hasEarnings
        ? 'Some earnings are ready to review. Check the balance, any open cases and the bank details before preparing payment.'
        : 'Earnings become payable after a paid sale and its delivery hold. Check any open cases below.');
  return [
    { id: 'company', title: 'Company identity and selling terms', ready: input.companyReady,
      detail: input.companyReady ? 'Company details are available. Each maker must accept the exact selling terms.' : 'Review the company account details first.', href: '#program-settings', owner: 'Super Admin and maker' },
    { id: 'program', title: 'Program activation', ready: input.activation,
      detail: input.activation ? 'The sale-linked programme is enabled. Review each maker separately.' : 'Select the sale-linked percentage model and enable activation in the programme settings.', href: '#program-settings', owner: 'Super Admin' },
    { id: 'maker', title: 'Maker application and private evidence', ready: input.makers > 0,
      detail: input.makers ? `${input.makers} maker application(s). Review each maker’s evidence, accepted terms and activation separately.` : 'No maker applications yet. Applicants use their own account and private government ID.', href: '#maker-applications', owner: 'Maker, then Super Admin' },
    { id: 'products', title: 'Product approval and publication', ready: input.publishedProducts > 0,
      detail: `${input.approvedProducts} approved · ${input.publishedProducts} published. Each product needs review before publication.`, href: '#program-products', owner: 'Maker, then Super Admin' },
    { id: 'payments', title: 'Completed sales and maker payments', ready: hasEarnings, detail: paymentDetail, href: '#maker-payments', owner: 'Super Admin' },
  ];
}
export function ProgramReadinessChecklist(props: Parameters<typeof programReadinessItems>[0]) {
  return <section className="space-y-4 rounded-2xl border bg-card p-6" aria-labelledby="company-store-checklist">
    <h2 id="company-store-checklist" className="font-heading text-2xl">Company-store setup checklist</h2>
    <p className="text-sm text-muted-foreground">{props.simulation?'Local payments are simulated. ':''}Check the programme, each maker and their products before taking orders. Verify the maker’s bank account before paying earnings.</p>
    <ul className="divide-y">{programReadinessItems(props).map(item => <li key={item.id} className="grid gap-2 py-4 md:grid-cols-[1fr_auto]">
      <div><h3 className="flex flex-wrap items-center gap-2 font-semibold">
        {item.title}
        <span className={`rounded-full px-2.5 py-1 text-xs ${item.ready ? 'bg-[#e3f2e9] text-[#176046]' : 'bg-[#fcf0d2] text-[#8a5111]'}`}>
          {item.ready ? 'Ready to review' : item.id === 'payments' && props.payablePaisa === null ? 'Details unavailable' : 'Check next step'}
        </span>
      </h3><p className="mt-1 text-sm">{item.detail}</p><p className="mt-1 text-xs text-muted-foreground">Responsible: {item.owner}</p></div>
      <a className="section-link inline-flex min-h-11 items-center self-start" href={item.href}>{item.ready ? 'Review' : 'Open next step'}</a>
    </li>)}</ul>
  </section>;
}
