'use client';

import { createContext, useContext, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import { notifyPublicCartStorage, usePublicCartStorage } from '@/hooks/use-public-cart-storage';
import { readPendingOfferCartAction } from '@/lib/cart/public-cart-reference';
import {
  chooseOption, currentSelection, optionChoices, restoreSelection, selectionSummary,
  type BuyerSelection, type RequestedChoice,
} from '@/lib/products/buyer-offer-selection';
import { colourSwatch, detailOption, sizeGuideEntry } from '@/lib/products/guided-product-details';
import type { PublicOfferSet } from '@/lib/products/public-offers';
import { packedWeightLabel } from '@/lib/shipping/packed-weight';
import { formatPaisaExact } from '@/lib/marketplace/money-display';
import { ProductDiscount } from './product-discount';
import { ProductPromiseSummary } from './product-promises';
import { matchingExchange } from '@/lib/products/product-promises';

type Selection = BuyerSelection & ReturnType<typeof selectionSummary> & {
  set: PublicOfferSet | null;
  choose: (axisId: string, valueId: string) => void;
  clear: () => void;
  nextControl: (node: HTMLButtonElement | HTMLSelectElement | null) => void;
  focusNext: () => void;
  hydrated: boolean;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  quantity: number;
  setQuantity: (quantity: number) => void;
};

function ProductOptionField({ set, axis, context, showStock }: {
  set: PublicOfferSet;
  axis: PublicOfferSet['axes'][number];
  context: Selection;
  showStock: boolean;
}) {
  const choice = context.choices[axis.id];
  const guide = context.nextAxis?.id === axis.id ? context.nextControl : undefined;
  const options = optionChoices(set, axis, context.choices, showStock);
  const available = options.filter(value => value.fits && value.available);
  const unavailable = options.filter(value => value.fits && !value.available);
  const alternatives = options.filter(value => !value.fits && !value.disabled);
  const notOffered = options.filter(value => value.disabled);
  const retained = choice && !options.some(value => value.id === choice.valueId);
  const hintId = useId();
  const showHint = !choice && available.length > 0 && available.length <= 4 && available.length < options.length;
  const label = axis.label.toLowerCase();
  const swatches = Boolean(detailOption([axis], 'colour'));
  const sizes = Boolean(detailOption([axis], 'size')) && set.axes.length <= 2 && options.length <= 8;

  if (swatches || sizes) {
    return (
      <fieldset className={guide ? 'min-w-0 space-y-2 rounded-lg focus-within:outline-2 focus-within:outline-offset-4 focus-within:outline-primary' : 'min-w-0 space-y-2'}>
        <legend className="text-sm font-semibold">{axis.label}</legend>
        <div className="flex flex-wrap gap-2">
          {options.map(value => {
            const pressed = choice?.valueId === value.id;
            return (
              <button
                key={value.id}
                ref={value.id === available[0]?.id ? guide : undefined}
                type="button"
                aria-pressed={pressed}
                disabled={value.disabled || (sizes && !value.available)}
                onClick={() => context.choose(axis.id, value.id)}
                className="inline-flex min-h-11 min-w-16 max-w-full items-center justify-center gap-2 rounded-lg border border-[#cfbea7] bg-[#fffdf9] px-3 py-1 text-left text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:border-dashed disabled:bg-muted disabled:text-muted-foreground aria-pressed:border-[#14213D] aria-pressed:bg-[#edf4fb] aria-pressed:ring-1 aria-pressed:ring-[#14213D]"
              >
                {swatches && <span className="size-4 shrink-0 rounded-full border border-[#D7C4A9]" aria-hidden="true" style={{ background: colourSwatch(value.label) }} />}
                <span className="wrap-anywhere">
                  <span className="font-semibold">{value.label}</span>
                  {value.note && <span className="block text-xs">{value.note}</span>}
                </span>
                {pressed && <Check aria-hidden="true" className="size-4 shrink-0" />}
              </button>
            );
          })}
        </div>
        {retained ? <p className="text-sm text-muted-foreground">{choice.value} is no longer offered.</p> : null}
      </fieldset>
    );
  }

  const renderOption = (value: (typeof options)[number]) => (
    <option key={value.id} value={value.id} disabled={value.disabled}>{value.label}{value.note ? ' · ' + value.note : ''}</option>
  );

  return (
    <label className="block min-w-0 text-sm font-medium">
      {axis.label}
      <select
        ref={guide}
        aria-label={axis.label}
        aria-describedby={showHint ? hintId : undefined}
        value={choice?.valueId ?? ''}
        onChange={event => context.choose(axis.id, event.target.value)}
        className="mt-1 block min-h-11 w-full rounded-lg border bg-background px-3"
      >
        <option value="">Choose {label}</option>
        {retained ? <option value={choice.valueId} disabled>{choice.value} · No longer offered</option> : null}
        {alternatives.length || notOffered.length ? (
          <>
            {available.length ? <optgroup label="Available with your choices">{available.map(renderOption)}</optgroup> : null}
            {unavailable.length ? <optgroup label="Currently unavailable">{unavailable.map(renderOption)}</optgroup> : null}
            {alternatives.length ? <optgroup label="Changes your other choices">{alternatives.map(renderOption)}</optgroup> : null}
            {notOffered.map(renderOption)}
          </>
        ) : options.map(renderOption)}
      </select>
      {showHint ? <span id={hintId} className="mt-1 block font-normal text-muted-foreground">Available with your choices · {available.map(value => value.label).join(', ')}</span> : null}
    </label>
  );
}

const OfferContext = createContext<Selection | null>(null);
export function useProductOfferSelection() { return useContext(OfferContext); }

/** A different price or pack elsewhere on this listing must never promise a swap. */
export function ProductOfferPromises(props: Omit<React.ComponentProps<typeof ProductPromiseSummary>, 'alternatives'>) {
  const selection = useProductOfferSelection();
  const { terms } = props;
  const from = selection?.selected;
  const alternatives = from && terms?.exchangeEligible === 'yes' && (terms.exchangeSizes || terms.exchangeColours)
    ? selection?.set?.offers.filter(to => to.availability !== 'unavailable_to_order' && matchingExchange(terms, from, to))
      .map(to => to.selection.map(option => option.value).join(' / ') + (to.availability === 'out_of_stock' ? ' (sold out)' : ''))
    : undefined;
  return <ProductPromiseSummary {...props} alternatives={alternatives}/>;
}

const money = (value: number) => formatPaisaExact(value).replace(/\.00$/, '');

type ProviderProps = {
  productId: string;
  offerSet: PublicOfferSet | null | undefined;
  children: ReactNode;
  preview?: boolean;
  initialOfferId?: string;
  initialColourId?: string;
  phonePreview?: boolean;
};
const subscribeQuery = (changed: () => void) => {
  window.addEventListener('popstate', changed);
  return () => window.removeEventListener('popstate', changed);
};
const querySnapshot = () => window.location.search;
const serverQuerySnapshot = (): undefined => undefined;

export function ProductOfferProvider(props: ProviderProps) {
  const search = useSyncExternalStore(subscribeQuery, querySnapshot, serverQuerySnapshot);
  const query = !props.preview && search !== undefined ? new URLSearchParams(search) : null;
  const offer = query ? query.get('offer') ?? undefined : props.initialOfferId;
  const colour = query ? query.get('colour') ?? undefined : props.initialColourId;
  // Reset in-page edits when the buyer follows a different cart link to this same product.
  return <ScopedProductOfferProvider key={JSON.stringify([props.productId, offer, colour])} {...props} offer={offer} colour={colour} />;
}

function ScopedProductOfferProvider({ productId, offerSet, children, preview = false, offer, colour, phonePreview = false }: ProviderProps & RequestedChoice) {
  const [edited, setEdited] = useState<BuyerSelection | null>(null);
  const [sending, setBusy] = useState(false);
  const nextInput = useRef<HTMLButtonElement | HTMLSelectElement | null>(null);
  function nextControl(node: HTMLButtonElement | HTMLSelectElement | null) {
    nextInput.current = node;
  }
  function focusNext() {
    const node = nextInput.current;
    if (!node) return;
    node.scrollIntoView({ block: 'center', inline: 'nearest' });
    node.focus({ preventScroll: true });
  }
  const [quantities, setQuantities] = useState(() => new Map<string, number>());
  const key = 'hb:product-choice:' + productId;
  const raw = usePublicCartStorage(preview ? null : key);
  const pendingRaw = usePublicCartStorage(preview ? null : 'hb:cart-add:' + productId);
  const restored = useMemo(() => restoreSelection(offerSet, { offer, colour }, preview ? null : raw), [offerSet, offer, colour, preview, raw]);
  const state = edited ?? restored;
  const hydrated = preview || (raw !== undefined && pendingRaw !== undefined);
  const pending = useMemo(() => preview ? null : readPendingOfferCartAction(pendingRaw, productId), [preview, pendingRaw, productId]);
  const summary = useMemo(() => selectionSummary(offerSet, state), [offerSet, state]);
  // Two of one size should not make the next choice start at two.
  const quantityKey = summary.selected?.id ?? '';
  const quantity = quantities.get(quantityKey) ?? 1;
  function setQuantity(value: number) {
    setQuantities(previous => new Map(previous).set(quantityKey, value));
  }

  function save(next: BuyerSelection) {
    setEdited(next);
    if (preview) return;
    try {
      sessionStorage.setItem(key, JSON.stringify({ choices: next.choices, offerId: next.retainedOfferId }));
      notifyPublicCartStorage(key);
    } catch { /* The visible choice still works when session storage is unavailable. */ }
  }

  function choose(axisId: string, valueId: string) {
    if (offerSet) save(chooseOption(offerSet, summary.missing ? {} : state.choices, axisId, valueId));
  }

  function clear() {
    save(offerSet ? currentSelection(offerSet, {}) : { choices: {}, retainedOfferId: null });
  }

  return (
    <OfferContext.Provider value={{ set: offerSet ?? null, ...state, ...summary,
      nextAxis: preview ? undefined : summary.nextAxis, nextControl, focusNext, choose, clear, hydrated, busy: sending || Boolean(pending), setBusy, quantity, setQuantity }}>
      <div className={'mt-5 grid min-w-0 items-start gap-6 ' + (phonePreview ? '' : 'md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] md:gap-8 xl:gap-x-16')}>
        {children}
      </div>
    </OfferContext.Provider>
  );
}

export function PhoneProductSummary({ name, pricePaisa, from, purchasable }: {
  name: string; pricePaisa: number | null; from?: boolean; purchasable: boolean;
}) {
  const context = useProductOfferSelection();
  const price = context?.set || context?.missing ? context.display.pricePaisa : pricePaisa;
  return <div className="mb-3 space-y-1 lg:hidden">
    <h1 className="wrap-anywhere font-heading text-2xl font-semibold">{name}</h1>
    {price !== null && <p className="text-xl font-bold">{(context?.set ? context.display.from : from) ? 'From ' : ''}{money(price)}</p>}
    <p className="text-sm font-medium">{context?.guidance ?? (purchasable ? 'Available to order' : 'This item can’t be ordered right now.')}</p>
  </div>;
}

export function ProductOfferPrice({ pricePaisa, compareAtPricePaisa, priceFrom, purchasable, inventoryQuantity, preview = false, draftPreview = false }: {
  pricePaisa: number | null;
  compareAtPricePaisa: number | null;
  priceFrom?: boolean;
  purchasable?: boolean;
  inventoryQuantity: number;
  preview?: boolean;
  draftPreview?: boolean;
}) {
  const context = useProductOfferSelection();
  const set = context?.set;
  const selected = context?.selected;
  const display = set || context?.missing ? context?.display : null;
  const price = display ? display.pricePaisa : pricePaisa;
  const comparison = display ? display.compareAtPricePaisa : compareAtPricePaisa;
  const browsing = !preview && set && !set.orderable;
  const status = context?.guidance ?? (selected ? `${selected.available} available for this option`
    : purchasable && inventoryQuantity > 0 ? `${inventoryQuantity} available` : 'Currently unavailable to order');
  const size = set && detailOption(set.axes, 'size');
  const sizeName = size && context?.choices[size.id]?.value;
  const measures = !context?.missing && sizeName && typeof set?.details?.sizeGuide === 'string'
    ? sizeGuideEntry(set.details.sizeGuide, sizeName) : '';
  const showFields = Boolean(set?.axes.length || context?.missing);

  return <div className="mt-4 min-w-0 border-y border-[#e2d6c2] py-4" aria-label="Product options and price">
    {showFields && context && (
      <fieldset disabled={context.busy || !context.hydrated} className="min-w-0 space-y-3">
        <legend className="sr-only">{browsing ? 'View options' : 'Choose your options'}</legend>
        {set?.axes.map(axis => (
          <ProductOptionField key={axis.id} set={set} axis={axis} context={context} showStock={!preview || draftPreview} />
        ))}
        {Object.entries(context.choices).filter(([id]) => !set?.axes.some(axis => axis.id === id)).map(([id, choice]) => (
          <p key={id} className="text-sm">Previously selected {choice.name} · {choice.value}. This choice is no longer offered.</p>
        ))}
        {Object.keys(context.choices).length || context.missing ? (
          <button type="button" className="min-h-11 text-sm font-medium text-primary underline" onClick={context.clear}>
            {context.missing && !set?.axes.length ? 'View the current item' : 'Clear choices'}
          </button>
        ) : null}
      </fieldset>
    )}
    <div className="mt-2 space-y-2 text-sm" aria-live="polite" aria-atomic="true">
      {price !== null ? (
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <p className="wrap-break-word text-3xl font-bold tracking-tight text-[#14213d] sm:text-4xl" data-public-offer-price>{(display ? display.from : priceFrom) ? 'From ' : ''}{money(price)}</p>
          <ProductDiscount pricePaisa={price} originalPaisa={comparison} />
        </div>
      ) : !context?.missing ? <p className="text-muted-foreground">{preview ? 'Price not provided.' : 'No current offer price is available.'}</p> : null}
      {measures && <p className="wrap-anywhere"><strong>{sizeName}</strong> · {measures}</p>}
      {selected && (!preview || selected.unitsPerOffer > 0) && <p className="text-muted-foreground">Each purchase includes {selected.unitsPerOffer} {selected.baseUnit}{selected.unitsPerOffer === 1 ? '' : 's'}.</p>}
      {selected?.packedWeightGrams && <p className="text-muted-foreground">Packed weight for one {selected.unitsPerOffer > 1 ? 'pack' : 'item'} · {selected.packedWeightGrams} g ({packedWeightLabel(selected.packedWeightGrams)})</p>}
      {(!preview || draftPreview) && <p className={selected?.orderable ? 'font-medium text-[#1f664b]' : 'font-medium'}>{status}</p>}
    </div>
  </div>;
}
