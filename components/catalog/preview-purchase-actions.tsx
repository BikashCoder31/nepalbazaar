'use client';

import { useId } from 'react';
import { Heart } from 'lucide-react';
import { ProductActions, ProductQuantity } from '@/components/commerce/add-to-cart';
import { Button } from '@/components/ui/button';
import { useProductOfferSelection } from './product-offer-selection';

export function PreviewPurchaseActions() {
  const id = useId();
  const context = useProductOfferSelection();
  if (!context) return null;
  const maximum = Math.min(10, context.selected?.available ?? 1);
  return <div className="mt-5 space-y-3" aria-label="Preview purchase controls">
    <label htmlFor={id} className="block text-sm font-semibold">Quantity</label>
    <ProductQuantity id={id} value={context.quantity} maximum={maximum} onChange={context.setQuantity} />
    <ProductActions productPage={false} quantity={context.quantity} pending={null}
      blocked={context.guidance ?? 'Preview only. Orders are off here.'} onAction={() => {}} />
    <Button type="button" disabled variant="outline" className="min-h-11"><Heart className="size-4" aria-hidden="true" /> Save to wishlist</Button>
  </div>;
}
