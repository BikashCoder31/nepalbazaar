'use client';

import { useState } from 'react';
import { PreviewPurchaseActions } from '@/components/catalog/preview-purchase-actions';
import { StorefrontProductDetail } from '@/components/catalog/storefront-product-detail';
import type { DeliveryRates } from '@/lib/checkout/delivery-rates';
import { detailText } from '@/lib/products/category-fields';
import type { IntakeSnapshot } from '@/lib/products/intake-workspace';
import { sellerProductPreview } from '@/lib/products/seller-product-preview';

export function GuidedStorefrontPreview({ draft, settings, deliveryRates, offerId, occasionNames }: {
  draft: IntakeSnapshot;
  settings: Parameters<typeof sellerProductPreview>[1];
  deliveryRates: DeliveryRates | null;
  offerId?: string;
  occasionNames: readonly string[];
}) {
  const [device, setDevice] = useState<'Computer' | 'Phone'>('Computer');
  const { product, preparationRecorded } = sellerProductPreview(draft, settings);
  const returnEligibility = detailText(draft.answers, 'returnEligible');

  return <section aria-labelledby="guided-storefront-title" className="min-w-0 space-y-4 rounded-2xl border border-[#E4DACA] bg-white p-3 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 id="guided-storefront-title" className="text-lg font-bold">How customers will see your product page</h2>
      <fieldset aria-label="Preview screen size" className="flex flex-wrap gap-1.5">
        {(['Computer', 'Phone'] as const).map(size => <button key={size} type="button" aria-pressed={size === device}
          onClick={() => setDevice(size)}
          className="min-h-11 rounded-lg border border-[#D7C4A9] px-3 text-sm font-semibold aria-pressed:border-[#14213D] aria-pressed:bg-[#14213D] aria-pressed:text-white">
          {size}
        </button>)}
      </fieldset>
    </div>
    <p className="text-sm text-[#46536F]">This preview uses your draft stock and prices. Confirmed stock and approved discounts appear on the live page.</p>
    <div className={`mx-auto w-full min-w-0 rounded-xl border border-[#E4DACA] bg-[#F6F1E8] p-3 sm:p-5 ${device === 'Phone' ? 'max-w-[390px]' : ''}`}>
      <p className="wrap-anywhere text-sm text-[#675b4e]">Home / Shop all{product.categoryName && ` / ${product.categoryName}`}</p>
      <StorefrontProductDetail product={product} deliveryRates={deliveryRates} purchaseActions={<PreviewPurchaseActions />}
        preview={{ offerId, preparationRecorded, seller: { phone: device === 'Phone', occasionNames, returnKnown: returnEligibility === 'yes' || returnEligibility === 'no' } }} />
    </div>
  </section>;
}
