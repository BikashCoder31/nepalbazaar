import { detailText, type ProductDetailAnswers } from '@/lib/products/category-fields';
import { exchangeFields, exchangeVariantLabel, promiseLabels } from '@/lib/products/product-promises';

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
  const warranty = terms.warrantyOffered === 'yes';
  const guarantee = terms.guaranteeOffered === 'yes';
  const rows = [
    ['Returns', returnable === undefined ? 'Still to choose' : returnable && enabled ? 'Ask within ' + days + ' days of delivery' : 'No change-of-mind returns'],
    ['Exchanges', exchange ? exchangeText : alternatives?.length === 0 ? 'No exchange for this choice' : 'No exchange offered'],
    ['Warranty', warranty ? [detailText(terms,'warrantyDuration'), detailText(terms,'warrantyProvider')].filter(Boolean).join(' · ') :
      terms.warrantyOffered === 'no' ? 'No warranty offered' : legacyWarranty],
    ['Guarantee', guarantee ? detailText(terms,'guaranteeDuration') : terms.guaranteeOffered === 'no' ? 'No guarantee offered' : null],
  ];
  return <section aria-label="Returns, exchanges and cover" className="mt-4 min-w-0 space-y-2 rounded-xl border border-[#E2D6C2] bg-white/60 p-3 text-sm text-[#46536F]">
    <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5">
      {rows.map(([label,value]) => value ? <div key={label} className="contents">
        <dt className="font-semibold text-[#14213D]">{label}</dt>
        <dd className="whitespace-pre-line wrap-anywhere">{value}</dd>
      </div> : null)}
    </dl>
    {exchange && <p>{variants.length ? 'A different ' + exchangeVariantLabel(terms) + ' must have the same price and pack size. ' : ''}Exchanges depend on stock. Ask within {days} days of delivery. Pickup and delivery cost you NPR 0.</p>}
    {warranty && terms.warrantyCoverage ? <p className="whitespace-pre-line wrap-anywhere"><strong>Covered</strong> · {detailText(terms,'warrantyCoverage')}</p> : null}
    {warranty && terms.warrantyTerms ? <p className="whitespace-pre-line wrap-anywhere"><strong>How to claim</strong> · {detailText(terms,'warrantyTerms')}</p> : null}
    {guarantee && terms.guaranteePromise ? <p className="whitespace-pre-line wrap-anywhere"><strong>Seller’s promise</strong> · {detailText(terms,'guaranteePromise')}</p> : null}
    <p className="text-xs">You can always report a wrong, damaged or faulty item.</p>
  </section>;
}
