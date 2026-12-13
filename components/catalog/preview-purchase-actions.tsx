'use client';

import { useId, useState } from 'react';
import { Heart, ShoppingBag } from 'lucide-react';
import { ProductQuantity } from '@/components/commerce/add-to-cart';
import { Button } from '@/components/ui/button';
import { useProductOfferSelection } from './product-offer-selection';

export function PreviewPurchaseActions() {
  const id=useId();
  const context=useProductOfferSelection();
  const maximum=Math.min(10,context?.selected?.available??1);
  const [quantity,setQuantity]=useState(1);
  return <div className="mt-5 space-y-3" aria-label="Preview purchase controls">
    <label htmlFor={id} className="block text-sm font-semibold">Quantity</label>
    <ProductQuantity id={id} value={Math.min(quantity,Math.max(1,maximum))} maximum={maximum} onChange={setQuantity} />
    <div className="flex flex-wrap gap-2">
      <Button type="button" disabled className="min-h-11 bg-[#A8232E] text-white"><ShoppingBag className="size-4" aria-hidden="true" /> Add to bag</Button>
      <Button type="button" disabled variant="outline" className="min-h-11"><Heart className="size-4" aria-hidden="true" /> Save to wishlist</Button>
    </div>
  </div>;
}
