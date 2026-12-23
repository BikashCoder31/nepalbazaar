'use client';

import { DISTRICTS_BY_PROVINCE } from '@/lib/checkout/nepal-address';
import type { DeliveryRates } from '@/lib/checkout/delivery-rates';
import { DELIVERY_ESTIMATE_NOTICE, deliveryDistrictFeedback } from '@/lib/checkout/delivery-presentation';
import { useState } from 'react';
import { getDeliveryEstimate } from '@/lib/checkout/validation';
import { useProductOfferSelection } from '@/components/catalog/product-offer-selection';
import { packedWeightLabel } from '@/lib/shipping/packed-weight';

export function ProductDelivery({ preparationDays, madeToOrder, rates, courierRates }: { courierRates?: boolean; preparationDays: number; madeToOrder: boolean; rates: DeliveryRates }) {
  const [district, setDistrict] = useState('');
  const context = useProductOfferSelection();
  const selected = context?.selected;
  const count = context?.quantity ?? 1;
  const grams = selected?.packedWeightGrams;
  const deliveryBlocked = context?.missing || selected?.orderable === false || (selected && count > selected.available);
  const feedback = deliveryDistrictFeedback(district);
  const quote = !deliveryBlocked && feedback.status === 'valid' ? getDeliveryEstimate(feedback.district, [preparationDays], rates) : null;
  return (
    <div>
      <h3 className="font-semibold">{courierRates ? 'Estimated arrival' : 'Delivery estimate & charge'}</h3>
      <label htmlFor="product-delivery-district" className="mt-3 block text-sm font-medium">Delivery district</label>
      <input id="product-delivery-district" value={district} onChange={event => setDistrict(event.target.value)} list="product-districts" maxLength={80} autoComplete="address-level2" placeholder="e.g. Kathmandu, Dhanusha or Dolpa" aria-describedby="product-delivery-help product-delivery-feedback" aria-invalid={feedback.status === 'invalid'} className="mt-2 h-11 w-full min-w-0 rounded-lg border bg-background px-3 text-base focus-visible:outline-2 focus-visible:outline-primary" />
      <datalist id="product-districts">{Object.values(DISTRICTS_BY_PROVINCE).flat().map(name => <option key={name} value={name}>{name}</option>)}</datalist>
      <p id="product-delivery-help" className="mt-2 text-xs leading-5 text-muted-foreground">Choose or type a district. Nawalparasi and Rukum need East or West. {courierRates ? 'Enter your full address at checkout to see the fee from Nepal Can Move.' : DELIVERY_ESTIMATE_NOTICE}</p>
      <div aria-live="polite" aria-atomic="true" className="mt-3 text-sm leading-6">
        {grams && <p className="font-medium">Packed weight · {count} × {grams} g = {packedWeightLabel(count * grams)}</p>}
        <p id="product-delivery-feedback" className={feedback.status === 'invalid' ? 'font-medium text-destructive' : 'text-muted-foreground'}>{courierRates && feedback.status !== 'valid' ? 'Choose a district to see how long delivery may take.' : feedback.message}</p>
        {deliveryBlocked ? <p>{context?.guidance ?? 'Choose a smaller quantity to check delivery.'}</p> : quote ? <>
          {!courierRates && <p className="font-semibold">Delivery charge: {new Intl.NumberFormat('en-NP', { style: 'currency', currency: 'NPR' }).format(quote.chargePaisa / 100)}</p>}
          <p>Estimated arrival: <strong>{quote.estimatedMinDays}–{quote.estimatedMaxDays} days after ordering</strong>.</p>
          <p className="text-muted-foreground">{quote.preparationDays ? `${quote.preparationDays} ${quote.preparationDays === 1 ? 'day' : 'days'} to ${madeToOrder ? 'make and pack' : 'pack'} + ` : ''}{quote.transitMinDays}–{quote.transitMaxDays} days with the courier. The date may change.</p>
        </> : <p className="text-muted-foreground">{madeToOrder ? 'Made to order · ' : ''}{preparationDays === 0 ? 'Ready to dispatch.' : `${preparationDays} ${preparationDays === 1 ? 'day' : 'days'} to get ready before shipping.`}</p>}
      </div>
      <p className="mt-2 text-xs leading-5 text-muted-foreground">This estimate is for one seller. Items from the same seller share the delivery charge. Another shop sends a separate parcel with its own fee. Check the total before you order.</p>
    </div>
  );
}
