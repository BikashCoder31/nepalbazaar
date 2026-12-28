import Link from 'next/link';
import type { SellerCapabilities } from '@/lib/workflows/contracts';

type OrderCheck = SellerCapabilities['blockers'][number];

// Group the work for the reader. Each original check and link stays available.
function nextStep(check: OrderCheck) {
  switch (check.sourceId) {
    case 'commercial':
      return 'Hastabazaar needs to check the shop’s selling details.';
    case 'live:actual_invoice_scope':
      return 'Hastabazaar needs to check the company details and set up invoices.';
    case 'live-clearance':
    case 'live:external_clearance':
      return 'Hastabazaar needs to confirm that the business and tax review covers this shop.';
    case 'activation':
      return 'Hastabazaar needs to turn on orders once the checks are done.';
    case 'live:order_storage':
    case 'live:program':
      return 'Hastabazaar needs to finish setting up orders.';
    case 'terms':
    case 'live:current_terms':
      return check.nextActor === 'Seller'
        ? 'The seller needs to read and accept the latest terms.'
        : 'Hastabazaar needs to make the latest terms available.';
    case 'live:reviewed_product':
      return 'At least one product needs to pass review.';
    case 'application':
      return 'The shop needs approval from Hastabazaar.';
    case 'identity':
    case 'live:identity':
      return check.nextActor === 'Seller'
        ? 'The seller needs to check their documents.'
        : 'Hastabazaar needs to check the seller’s documents.';
    default:
      return check.reason;
  }
}

export function SellerOrderNextStep({checks}:{checks:readonly OrderCheck[]}) {
  if (!checks.length) return null;
  const terms = checks.find(item=>item.sourceId==='terms');
  const documents = checks.find(item=>item.sourceId==='identity' && item.nextActor==='Seller');
  const staff = checks.some(item=>['live:actual_invoice_scope','live:external_clearance','live-clearance','activation'].includes(item.sourceId));
  if (documents?.href) return <p>Check your documents first. <a className="font-semibold underline" href={documents.href}>Open documents</a></p>;
  if (terms?.nextActor==='Seller' && terms.href) return <p>Read and accept the selling terms. <a className="font-semibold underline" href={terms.href}>Open selling terms</a></p>;
  if (checks.some(item=>item.sourceId==='application')) return <p>Your shop needs approval first. Check your application for any changes we asked for.</p>;
  if (checks.some(item=>item.sourceId==='live:reviewed_product')) return <p>You need one approved product. <Link className="font-semibold underline" href="/seller/products">Check your products</Link></p>;
  if (staff) return <p>Hastabazaar still needs to finish the shop checks. A bank account is only needed for payouts.</p>;
  return null;
}

export function ProductOrderChecks({ checks, owner }: { checks: readonly OrderCheck[]; owner: boolean }) {
  if (!checks.length) return null;
  const steps = [...new Set(checks.filter(check=>check.sourceId!=='commercial' ||
    !checks.some(item=>item.sourceId==='live:actual_invoice_scope')).map(nextStep))];
  return <div className="space-y-1 text-sm">
    {owner && <SellerOrderNextStep checks={checks}/>}
    <details open={!owner}>
      <summary className="min-h-11 cursor-pointer py-3 font-medium">What’s holding up orders?</summary>
      <ul className="list-disc space-y-2 pl-5">
        {steps.map(step => <li key={step} className="wrap-anywhere">{step}</li>)}
      </ul>
      <details>
        <summary className="min-h-11 cursor-pointer py-3 underline">Full details ({checks.length})</summary>
        <ul className="space-y-3">
          {checks.map(check => <li key={check.sourceId} className="wrap-anywhere">
            <strong>{check.nextActor}</strong>
            <p>{check.reason}</p>
            {owner && check.href && <a className="inline-block py-1 underline" href={check.href}>View this step</a>}
          </li>)}
        </ul>
      </details>
    </details>
  </div>;
}
