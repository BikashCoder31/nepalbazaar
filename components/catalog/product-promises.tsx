import { BadgeCheck, ChevronDown, ShieldCheck } from 'lucide-react';
import { detailText, type ProductDetailAnswers } from '@/lib/products/category-fields';
import { exchangeFields, exchangeVariantLabel, promiseLabels } from '@/lib/products/product-promises';

function CoverDetails({ title, duration, rows }: {
  title: 'Warranty' | 'Guarantee';
  duration: string;
  rows: [string, string][];
}) {
  const Icon = title === 'Warranty' ? ShieldCheck : BadgeCheck;
  const details = rows.filter(([, value]) => value);
  const heading = <>
    <Icon aria-hidden="true" className="size-5 shrink-0 text-[#1F664B]"/>
    <span className="min-w-0 flex-1 wrap-anywhere font-semibold text-[#14213D]">{title}</span>
    {duration && <span className="max-w-[48%] rounded-md bg-[#E8F4ED] px-2 py-1 text-center font-semibold wrap-anywhere text-[#18553D]">{duration}</span>}
  </>;
  const layout = 'flex min-h-11 items-center gap-2 py-1.5';
  if (!details.length) return <p className={layout}>{heading}</p>;
  return <details className="group/cover min-w-0">
    <summary className={layout + ' cursor-pointer list-none rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#14213D] [&::-webkit-details-marker]:hidden'}>
      {heading}
      <ChevronDown aria-hidden="true" className="size-4 shrink-0 group-open/cover:rotate-180"/>
    </summary>
    <dl className="space-y-2 pb-3 pt-1">
      {details.map(([label, value]) => <div key={label}>
        <dt className="font-semibold text-[#14213D]">{label}</dt>
        <dd className="whitespace-pre-line wrap-anywhere">{value}</dd>
      </div>)}
    </dl>
  </details>;
}

function ProductCover({ terms, legacyWarranty }: { terms: ProductDetailAnswers; legacyWarranty?: string | null }) {
  const warranty = terms.warrantyOffered === 'yes';
  const guarantee = terms.guaranteeOffered === 'yes';
  const legacy = !terms.warrantyOffered && legacyWarranty?.trim();
  const noWarranty = terms.warrantyOffered === 'no';
  const noGuarantee = terms.guaranteeOffered === 'no';
  const missing = noWarranty && noGuarantee ? 'No warranty or guarantee offered.'
    : noWarranty ? 'No warranty offered.' : noGuarantee ? 'No guarantee offered.' : null;
  if (!warranty && !guarantee && !legacy && !missing) return null;
  return <div className="divide-y divide-[#E2D6C2] border-t border-[#E2D6C2]">
    {warranty && <CoverDetails title="Warranty" duration={detailText(terms,'warrantyDuration')} rows={[
      ['Provided by', detailText(terms,'warrantyProvider')],
      ['What it covers', detailText(terms,'warrantyCoverage')],
      ['How to claim', detailText(terms,'warrantyTerms')],
    ]}/>}
    {legacy && <p className="whitespace-pre-line wrap-anywhere py-2"><strong>Warranty</strong> · {legacy}</p>}
    {guarantee && <CoverDetails title="Guarantee" duration={detailText(terms,'guaranteeDuration')} rows={[
      ['Seller’s promise', detailText(terms,'guaranteePromise')],
    ]}/>}
    {missing && <p className="pt-2">{missing}</p>}
  </div>;
}

export function ProductPromiseSummary({ terms = {}, returnable, legacyWarranty, days, enabled, alternatives }: {
  terms?: ProductDetailAnswers; returnable?: boolean; legacyWarranty?: string | null; days: number; enabled: boolean;
  alternatives?: string[];
}) {
  const shop = terms.exchangeShopProduct === 'yes';
  const exchange = terms.exchangeEligible === 'yes' && enabled && (shop || alternatives?.length !== 0);
  const choices = exchangeFields.flatMap(key => {
    const value = terms[key];
    return value === 'all' ? ['Matching ' + promiseLabels[key].toLowerCase()] :
      Array.isArray(value) && value.length ? [promiseLabels[key] + ' · ' + value.join(', ')] : [];
  });
  const variants = alternatives ?? choices;
  const exchangeText = [
    ...(variants.length ? [alternatives ? 'This product · ' + variants.join(', ') : variants.join(' · ')] : []),
    ...(shop ? ['Another product from this shop at the same price'] : []),
  ].join('\n');
  const rows = [
    ['Returns', returnable === undefined ? 'Still to choose' : returnable && enabled ? 'Ask within ' + days + ' days of delivery' : 'No change-of-mind returns'],
    ['Exchanges', exchange ? exchangeText : alternatives?.length === 0 ? 'No exchange for this choice' : 'No exchange offered'],
  ];
  return <section aria-label="Returns, exchanges and cover" className="mt-4 min-w-0 space-y-2 rounded-xl border border-[#E2D6C2] bg-white/60 p-3 text-sm text-[#46536F]">
    <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5">
      {rows.map(([label,value]) => value ? <div key={label} className="contents">
        <dt className="font-semibold text-[#14213D]">{label}</dt>
        <dd className="whitespace-pre-line wrap-anywhere">{value}</dd>
      </div> : null)}
    </dl>
    {exchange && <p>{variants.length ? 'A different ' + exchangeVariantLabel(terms) + ' must have the same price and pack size. ' : ''}Exchanges depend on stock. Ask within {days} days of delivery. Pickup and delivery cost you NPR 0.</p>}
    <ProductCover terms={terms} legacyWarranty={legacyWarranty}/>
    <p className="text-xs">You can always report a wrong, damaged or faulty item.</p>
  </section>;
}
