'use client';

import Link from 'next/link';
import { Check, Minus, Plus, ShoppingBag, Zap } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, type ReactNode } from 'react';
import { checkoutPath } from '@/lib/cart/checkout-scope';
import { formatPaisaExact } from '@/lib/marketplace/money-display';
import type { OfferCartChoice } from '@/lib/cart/offer-cart';

import { Button, buttonVariants } from '@/components/ui/button';
import { sendJson } from '@/lib/http/client-request';
import { cn } from '@/lib/utils';

export async function requestBuyNow(
  input: OfferCartChoice | Pick<OfferCartChoice, 'productId' | 'pricePaisa' | 'quantity'>,
  reference: string,
) {
  const message = 'We couldn’t open checkout. Please try again.';
  const send = () => sendJson('/api/cart', 'POST', { ...input, buyNow: reference }, message);
  const first = await send();
  const result = first.confirmCookie === true ? await send() : first;
  if (result.confirmCookie === true) throw new Error('Allow cookies for this shop and try again.');
  if (result.buyNow !== reference) throw new Error(message);
  return checkoutPath('/checkout', reference);
}

export function ProductActions({ productPage, quantity, pricePaisa, label, blocked, guidance, pending, added, notice, onAction }: {
  productPage: boolean;
  quantity: number;
  pricePaisa?: number | null;
  label?: string;
  blocked?: string | null;
  guidance?: string | null;
  pending: 'add_to_cart' | 'buy_now' | null;
  added?: boolean;
  notice?: ReactNode;
  onAction: (action: 'add_to_cart' | 'buy_now') => void;
}) {
  const summary = useId();
  return <div data-product-mobile-add={productPage ? '' : undefined} className="grid grid-cols-2 gap-2">
    <div data-product-action-summary id={summary} aria-live="polite" className="col-span-2 wrap-anywhere text-sm">
      <p>{blocked || guidance || [label, 'Qty ' + quantity,
        pricePaisa != null && Number.isSafeInteger(pricePaisa * quantity)
          ? formatPaisaExact(pricePaisa * quantity).replace(/\.00$/, '') : null].filter(Boolean).join(' · ')}</p>
      {notice}
    </div>
    <Button type="button" variant="workspace-decision" size="workspace"
      className="min-w-0 rounded-xl px-2 md:h-12 md:text-base"
      disabled={Boolean(blocked || pending)} aria-describedby={summary} onClick={() => onAction('add_to_cart')}>
      {added ? <Check aria-hidden="true" /> : <ShoppingBag aria-hidden="true" />}
      {added ? 'Added to cart' : pending === 'add_to_cart' ? 'Adding…' : 'Add to cart'}
    </Button>
    <Button type="button" variant="workspace-outline" size="workspace"
      className="min-w-0 rounded-xl bg-white px-2 md:h-12 md:text-base"
      disabled={Boolean(blocked || pending)} aria-describedby={summary} onClick={() => onAction('buy_now')}>
      <Zap aria-hidden="true" />
      {pending === 'buy_now' ? 'Opening checkout…' : 'Buy now'}
    </Button>
  </div>;
}

export function AddToCart({
  productId,
  available,
  pricePaisa,
  selection,
  productPage = false,
}: {
  productId: string;
  available: number;
  selection?: { quantity: number; setQuantity: (value: number) => void };
  pricePaisa?: number | null;
  productPage?: boolean;
}) {
  const router = useRouter();
  const maximum = Math.min(10, available);
  const [ownQuantity, setOwnQuantity] = useState(1);
  const quantity = selection?.quantity ?? ownQuantity;
  const setQuantity = selection?.setQuantity ?? setOwnQuantity;
  const [pendingAction, setPendingAction] = useState<
    'add_to_cart' | 'buy_now' | null
  >(null);
  const [addedQuantity, setAddedQuantity] = useState<number | null>(null);
  const [error, setError] = useState('');
  const retry = useRef<{ choice: string; reference: string } | null>(null);

  async function submit(action: 'add_to_cart' | 'buy_now') {
    if (pendingAction) return;
    setPendingAction(action);
    setError('');
    let openingCheckout = false;
    try {
      if (action === 'buy_now') {
        if (pricePaisa == null) throw new Error('Reload the product to check the price.');
        const input = { productId, quantity, pricePaisa };
        const choice = JSON.stringify(input);
        if (retry.current?.choice !== choice) retry.current = { choice, reference: crypto.randomUUID() };
        const path = await requestBuyNow(input, retry.current.reference);
        router.push(path);
        openingCheckout = true;
        return;
      }
      await sendJson('/api/cart', 'POST', { productId, quantity },
        'We couldn’t add this product. Please try again.');
      window.dispatchEvent(new Event('cart:updated'));
      setAddedQuantity(quantity);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : 'Could not add this product.',
      );
    } finally {
      if (!openingCheckout) setPendingAction(null);
    }
  }

  if (available < 1) {
    return (
      <Button disabled className="mt-7 h-12 w-full rounded-full">
        Currently unavailable
      </Button>
    );
  }

  return (
    <div data-form-id="commerce.add-to-cart" className="mt-7 space-y-3">
      <div>
        <label
          className="mb-2 block text-sm font-semibold"
          htmlFor="product-quantity"
        >
          Quantity
        </label>
        {productPage ? <ProductQuantity id="product-quantity" value={quantity} maximum={maximum} disabled={pendingAction !== null}
          onChange={value => { setQuantity(value); setAddedQuantity(null); setError(''); }} /> : <select
          id="product-quantity"
          value={quantity}
          disabled={pendingAction !== null}
          onChange={(event) => {
            setQuantity(Number(event.target.value));
            setError('');
            setAddedQuantity(null);
          }}
          className="h-12 w-full rounded-full border bg-background px-4 text-base font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {Array.from({ length: maximum }, (_, index) => index + 1).map(
            (value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ),
          )}
        </select>}
      </div>
      <ProductActions productPage={productPage} quantity={quantity} pricePaisa={pricePaisa} pending={pendingAction}
        blocked={quantity > maximum ? 'Choose a smaller quantity.' : null}
        notice={error ? <p role="alert" className="font-medium text-destructive">{error}</p> : null}
        added={addedQuantity === quantity} onAction={action => void submit(action)} />
      {productPage && addedQuantity === quantity ? <ProductBagLink /> : null}
      {!productPage && addedQuantity === quantity ? (
        <div className="mt-4 rounded-xl bg-secondary p-4">
          <output className="block text-sm font-semibold text-primary">
            Your selection is in the cart.
          </output>
          <Link
            href="/cart"
            className="mt-2 inline-flex min-h-9 items-center text-sm font-semibold text-primary underline underline-offset-4"
          >
            View cart and checkout →
          </Link>
        </div>
      ) : null}
    </div>
  );
}

export function ProductBagLink() {
  return (
    <Link
      href="/cart"
      className={cn(buttonVariants({ variant: 'outline' }), 'min-h-11 rounded-xl border-primary px-4 text-primary md:h-12')}
    >
      View cart
    </Link>
  );
}

export function ProductQuantity({ id, value, maximum, disabled = false, onChange }: {
  id: string;
  value: number;
  maximum: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <div className="inline-flex max-w-full items-center rounded-xl border border-[#d9c8ae] bg-white text-[#14213d]">
      <button type="button" aria-label="Decrease quantity" disabled={disabled || value <= 1}
        onClick={() => onChange(value - 1)} className="inline-flex size-11 shrink-0 items-center justify-center rounded-l-xl focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-40">
        <Minus className="size-4" aria-hidden="true" />
      </button>
      <input id={id} type="number" min="1" max={Math.max(1, maximum)} value={value} readOnly disabled={disabled}
        className="min-h-11 w-10 appearance-none border-0 bg-transparent p-0 text-center font-semibold [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none" />
      <button type="button" aria-label="Increase quantity" disabled={disabled || value >= maximum}
        onClick={() => onChange(value + 1)} className="inline-flex size-11 shrink-0 items-center justify-center rounded-r-xl focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-40">
        <Plus className="size-4" aria-hidden="true" />
      </button>
    </div>
  );
}
