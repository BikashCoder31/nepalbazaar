'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { notifyPublicCartStorage, usePublicCartStorage } from '@/hooks/use-public-cart-storage';
import { readPendingOfferCartAction, type PendingOfferCartAction } from '@/lib/cart/public-cart-reference';
import { HttpResponseError, sendJson } from '@/lib/http/client-request';
import { Button } from '@/components/ui/button';
import { useProductOfferSelection } from '@/components/catalog/product-offer-selection';
import { AddToCart, ProductActions, ProductBagLink, ProductQuantity, requestBuyNow } from './add-to-cart';
import type { OfferCartChoice } from '@/lib/cart/offer-cart';

type OfferAddProps = {
  productId: string;
  available: number;
  pricePaisa?: number | null;
  purchasable?: boolean;
  productPage?: boolean;
};

export function OfferAddToCart(props: OfferAddProps) {
  return <ScopedOfferAddToCart key={props.productId} {...props} />;
}

function ScopedOfferAddToCart({ productId, available, pricePaisa, purchasable, productPage = false }: OfferAddProps) {
  const context = useProductOfferSelection();
  const set = context?.set;
  const selected = context?.selected;
  const quantity = context?.quantity ?? 1;
  const setQuantity = (value: number) => context?.setQuantity(value);
  const [pendingOverride, setPending] = useState<PendingOfferCartAction | null>();
  const [sending, setSending] = useState(false);
  const key = 'hb:cart-add:' + productId;
  const raw = usePublicCartStorage(key);
  const restored = useMemo(() => readPendingOfferCartAction(raw, productId), [raw, productId]);
  const pending = pendingOverride === undefined ? restored : pendingOverride;
  const [notice, setNotice] = useState<{ choice: string; text: string } | null>(null);
  const choice = JSON.stringify([set?.versionId, set?.publicVersionId, selected?.id, selected?.pricePaisa, selected?.orderable, quantity]);
  if (notice && !pending && notice.choice !== choice) setNotice(null);
  const message = notice ? <output className="block text-sm">{notice.text}</output> : null;
  const label = selected?.selection.map(row => row.value).join(' · ');

  function matchesChoice(input: OfferCartChoice) {
    return input.offerId === selected?.id && input.versionId === set?.versionId &&
      input.publicVersionId === set?.publicVersionId && input.pricePaisa === selected?.pricePaisa &&
      input.quantity === quantity;
  }

  function remember(action: PendingOfferCartAction | null) {
    setPending(action);
    context?.setBusy(Boolean(action));
    try {
      if (action) sessionStorage.setItem(key, JSON.stringify(action));
      else sessionStorage.removeItem(key);
      notifyPublicCartStorage(key);
    } catch { /* The in-memory receipt still prevents duplicate clicks. */ }
  }

  async function submit(buyNow: boolean) {
    if (sending) return;
    const action = pending ?? (selected && set ? {
      input: { productId, offerId: selected.id, versionId: set.versionId,
        publicVersionId: set.publicVersionId, pricePaisa: selected.pricePaisa, quantity, requestId: crypto.randomUUID() },
      buyNow, label: label || 'Standard option',
    } : null);
    if (!action) return;
    remember(action);
    setSending(true);
    setNotice(null);
    try {
      if (action.buyNow) {
        const path = await requestBuyNow(action.input, action.input.requestId);
        remember(null);
        location.assign(path);
        return;
      }
      // Establish the anonymous identity before a possibly interrupted cart increment.
      const identity = await fetch('/api/cart', { cache: 'no-store' });
      if (!identity.ok) throw new Error('We couldn’t check your cart. Try again.');
      const body = await sendJson('/api/cart', 'POST', action.input, 'The response was interrupted. Retry the exact saved action.');
      remember(null);
      window.dispatchEvent(new Event('cart:updated'));
      setNotice({ choice, text: body.hasUnavailableItems ? 'Your selection is saved. Review the unavailable cart items before checkout.'
        : matchesChoice(action.input) ? 'Added to your cart.'
        : 'Your earlier choice is in the cart. Check your cart before adding more.' });
    } catch (error) {
      const rejected = error instanceof HttpResponseError && error.status < 500;
      if (rejected) remember(null);
      setNotice({ choice, text: rejected ? error.message : 'The response was interrupted. Retry the exact saved action.' });
    } finally {
      setSending(false);
    }
  }

  if (!pending && !set) {
    if (context?.missing || context && !context.hydrated) return null;
    if (purchasable) return <AddToCart productId={productId} available={available} selection={context ?? undefined} pricePaisa={pricePaisa} productPage={productPage} />;
    return productPage ? null : <p className="mt-5 rounded-xl border bg-muted p-4 text-sm">This product is currently unavailable to order.</p>;
  }
  if (!pending && !set?.orderable) return <div className="mt-4 space-y-2">
    {!productPage && <p>This item can’t be ordered right now.</p>}
    <Link href="/shop" className="inline-flex min-h-11 items-center font-semibold underline">Browse other products</Link>
    {message}
  </div>;

  const maximum = Math.min(10, selected?.available ?? available);
  const needsChoice = productPage && raw !== undefined && context?.hydrated && context.nextAxis;
  const guidance = needsChoice ? 'Choose ' + needsChoice.label.toLowerCase() + ' first. Tap either button to find it.' : null;
  const blocked = raw === undefined || !context?.hydrated ? 'Checking your choice…'
    : context.guidance ?? (!selected?.orderable ? 'Choose an available option first.'
      : quantity > maximum ? 'Only ' + maximum + ' available. Choose a smaller quantity.'
      : !Number.isInteger(quantity) || quantity < 1 ? 'Choose a whole number from 1 to ' + maximum + '.' : null);
  return <div data-form-id="commerce.add-to-cart" className="mt-5 space-y-3" aria-label="Purchase selected option">
    {productPage ? <div>
      <label htmlFor="product-option-quantity" className="mb-2 block text-sm font-semibold">Quantity</label>
      <ProductQuantity id="product-option-quantity" value={quantity} maximum={maximum} disabled={!selected?.orderable || sending || Boolean(pending)} onChange={setQuantity} />
    </div> : <label className="block text-sm font-medium">Quantity
      <input aria-label="Option quantity" type="number" min={1} max={maximum} value={quantity}
        onChange={event => setQuantity(Number(event.target.value))} disabled={!selected?.orderable || sending || Boolean(pending)}
        className="ml-3 w-20 rounded-lg border bg-background px-3 py-2" />
    </label>}
    {pending ? <div data-product-mobile-add={productPage ? '' : undefined} className="grid gap-2">
      <div data-product-action-summary className="col-span-full text-sm">
        <p>{pending.buyNow ? 'Buy now' : 'Add to cart'} · {pending.input.quantity} × {pending.label}</p>
        {message}
      </div>
      <Button data-product-retry className="col-span-full min-h-11 min-w-0 whitespace-normal"
        disabled={sending} onClick={() => void submit(pending.buyNow)}>
        {sending ? 'Confirming…' : pending.buyNow ? 'Retry Buy now' : 'Retry exact cart action'}
      </Button>
    </div> : <ProductActions productPage={productPage} quantity={quantity} label={label} pricePaisa={selected?.pricePaisa}
      blocked={needsChoice ? null : blocked} guidance={guidance} notice={message} pending={null}
      onAction={action => {
        if (needsChoice) context.focusNext();
        else if (!blocked) void submit(action === 'buy_now');
      }} />}
    <ProductBagLink />
  </div>;
}
