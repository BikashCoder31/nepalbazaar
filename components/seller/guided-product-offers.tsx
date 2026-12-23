'use client';

import { useId, useState } from 'react';
import { Check, CircleHelp, Plus, X } from 'lucide-react';
import { ProductDiscount } from '@/components/catalog/product-discount';
import { maximumOfferOptionTypes, maximumStockCount, offerMoney, offerPriceErrors, type OfferAxis, type OfferDraft, type OfferMatrix } from '@/lib/products/offer-contracts';
import {
  addOfferAxis, choiceTypes, draftCustomerPrice, draftOfferPrices, isBlankOfferDetails, isPackSize, newGuidedOffer, offerCount, optionLabelKey,
  packLabel, removeOfferAxis, removeOfferValue, saleMeasures, saleMeasureUnits, setOfferChoice, updateGuidedOffer,
} from '@/lib/products/guided-offers';
import type { PriceScenario } from '@/lib/products/price-guidance';
import { colourSwatch, detailOption } from '@/lib/products/guided-product-details';
import { variantPriceAdditionDisplay } from '@/lib/products/variant-pricing';
import { guidedOfferControlId } from '@/lib/products/guided-product-steps';
import { sellerMoney } from '@/lib/seller/presentation';
import type { productEntryExamples } from '@/lib/products/product-entry-examples';
import { ProductFieldStatus } from './product-guided-layout';
import { ColourSizeChoices } from './colour-size-choices';

const fieldClass = 'min-h-11 min-w-0 w-full rounded-lg border border-[#D7C4A9] bg-white px-3 py-2 font-normal placeholder:text-muted-foreground';
const labelClass = 'grid min-w-0 content-start gap-1.5 text-sm font-semibold';
const actionClass = 'inline-flex min-h-11 items-center gap-2 rounded-lg border border-[#D7C4A9] px-3 text-sm font-semibold disabled:opacity-50';
const hasPack = (row: OfferDraft | undefined) => !!row && (row.baseUnit !== 'piece' || (offerCount(row.unitsPerOffer) ?? 0) > 1);
const isBlankChoice = (row: OfferDraft) => isBlankOfferDetails(row) && !Object.values(row.selection).some(Boolean);
const hasSavedPrice = (row: OfferDraft) => Boolean(row.price.trim() || row.compareAt.trim());
const choiceExamples = new Map([
  ['colour', 'Blue'], ['color', 'Blue'], ['size', 'Small'],
  ['finish', 'Matte'], ['material', 'Cotton'],
]);

type OfferEdit = (current: OfferMatrix) => OfferMatrix;
type Examples = ReturnType<typeof productEntryExamples>;
type PriceContext = { returnEligibility: string; launchPricing: import('../../lib/products/price-additions').PricingMode; pricing?: PriceScenario | null };

function PriceSummary({ row, context }: { row?: OfferDraft; context: PriceContext }) {
  const { yourPrice, customerPays, sellingFee, youReceive } = draftOfferPrices(row?.price ?? '', context.returnEligibility, context.launchPricing, context.pricing);
  const line = 'grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 @min-[480px]:block';
  const value = 'min-w-0 wrap-anywhere text-right font-bold tabular-nums @min-[480px]:mt-1 @min-[480px]:text-left';
  const fee = sellingFee!==null?`Estimate · ${sellerMoney(sellingFee)} current selling fee`:yourPrice===null?'Enter your price':youReceive===null?'Current fee unavailable':null;
  return <dl aria-label="Price breakdown" className="grid min-w-0 gap-2 rounded-xl border border-[#E4DACA] bg-[#F6F1E8] p-3 text-sm @min-[480px]:grid-cols-3">
    <div className={line}><dt>Your price</dt><dd className={value}>{yourPrice===null?'—':sellerMoney(yourPrice)}</dd></div>
    <div className={line}><dt>Customer pays</dt><dd className={`${value} text-[#A8232E]`}>{customerPays===null?'—':sellerMoney(customerPays)}</dd></div>
    <div className={line}><dt>You receive</dt><dd className={`${value} text-[#236548]`}>{youReceive===null?'—':sellerMoney(youReceive)}</dd>
      {fee&&<dd className="col-span-2 mt-1 wrap-anywhere text-xs text-[#46536F]">{fee}</dd>}</div>
  </dl>;
}

function ReturnPriceInfo({ context, onChange }: { context: PriceContext; onChange: () => void }) {
  const { thresholdPaisa, lowAdditionPaisa, highAdditionPaisa, nonReturnablePercent } = typeof context.launchPricing === 'object'
    ? { ...context.launchPricing, nonReturnablePercent: context.launchPricing.nonReturnableBps / 100 }
    : variantPriceAdditionDisplay;
  return <div className="flex flex-wrap items-center justify-between gap-x-3 rounded-xl border border-[#E4DACA] bg-[#F6F1E8] px-3 py-1.5 text-sm">
    <div className="min-w-0 flex-1 basis-48 py-1.5">
      <p className="font-bold">{context.returnEligibility==='yes'?'Returnable':context.returnEligibility==='no'?'Not returnable':'Return eligibility pending'}</p>
      <p className="mt-0.5 text-[#46536F]">{context.launchPricing ? `Chosen in About it. For returnable items, the customer pays ${sellerMoney(lowAdditionPaisa)} more below ${sellerMoney(thresholdPaisa)}, or ${sellerMoney(highAdditionPaisa)} more from ${sellerMoney(thresholdPaisa)}. Non-returnable items add ${nonReturnablePercent}%.` : 'Set return eligibility in About it.'}</p>
    </div>
    <button type="button" className="min-h-11 text-sm font-semibold text-[#A8232E] underline" onClick={onChange}>Change<span className="sr-only"> return eligibility</span></button>
  </div>;
}

function OfferAmountField({ field, row, first, onChange, examples, required=row?.included !== false }: {
  field: 'unitsPerOffer' | 'price' | 'stockIntent';
  row?: OfferDraft;
  first: boolean;
  onChange: (patch: Partial<OfferDraft>) => void;
  examples: Examples;
  required?: boolean;
}) {
  const pack = hasPack(row);
  const errorId = useId();
  const measure = saleMeasures[row?.baseUnit ?? 'piece'];
  const priceLabel = pack ? 'Selling price per pack (NPR)' : 'Selling price (NPR)';
  const stockLabel = pack ? 'Packs ready to sell' : 'Items ready to sell';
  const config = {
    unitsPerOffer: { label: measure.quantityLabel, id: 'studio-packQuantity', example: measure.quantityExample },
    price: { label: priceLabel, id: 'studio-offer-price', example: pack?examples.packPrice:examples.price },
    stockIntent: { label: stockLabel, id: 'studio-offer-stockIntent', example: pack?'5':'8' },
  }[field];
  const zeroStock = field === 'stockIntent' && row?.included && !row.browseOnly && offerCount(row.stockIntent) === 0;
  const error = zeroStock ? 'Enter at least 1 before sending for review.'
    : row && field === 'price' ? offerPriceErrors(row).price : undefined;
  const controlId = row ? guidedOfferControlId(row.id, field) : undefined;
  return <label className={labelClass}>
    <span>{config.label}<ProductFieldStatus required={required} /></span>
    <input id={controlId ?? (first ? config.id : undefined)} aria-label={config.label} aria-required={required}
      aria-invalid={error ? true : undefined} aria-describedby={error ? errorId : undefined}
      inputMode={field==='price'?'decimal':'numeric'} maxLength={field==='price'?200:16} className={`${fieldClass} aria-invalid:border-[#A8232E]`}
      placeholder={`e.g. ${config.example}`} value={row?.[field]??(field==='unitsPerOffer'?'1':'')}
      onChange={event=>onChange({[field]:event.target.value})} />
    {error && <span id={errorId} className="text-xs font-normal text-[#A8232E]">{error}</span>}
  </label>;
}

function OriginalPriceField({ row, first, onChange, examples }: {
  row?: OfferDraft;
  first: boolean;
  onChange: (patch: Partial<OfferDraft>) => void;
  examples: Examples;
}) {
  const errorId = useId();
  const error = row && offerPriceErrors(row).compareAt;
  return (
    <label className={labelClass}>
      <span>Price before discount (NPR)<ProductFieldStatus /></span>
      <input id={row ? guidedOfferControlId(row.id, 'compareAt') : first ? 'studio-offer-compareAt' : undefined}
        aria-label="Price before discount (NPR)" inputMode="decimal" maxLength={200} className={`${fieldClass} aria-invalid:border-[#A8232E]`}
        aria-invalid={error ? true : undefined} aria-describedby={error ? errorId : undefined}
        placeholder={'e.g. ' + (hasPack(row) ? String(Math.max(Number(examples.packPrice) + 100, Number(examples.priorPrice))) : examples.priorPrice)}
        value={row?.compareAt ?? ''} onChange={event => onChange({ compareAt: event.target.value })} />
      {error && <span id={errorId} className="text-xs font-normal text-[#A8232E]">{error}</span>}
    </label>
  );
}

function DraftDiscountPreview({ row, context }: { row?: OfferDraft; context: PriceContext }) {
  if (!row?.compareAt) return null;
  const original = offerMoney(row.compareAt);
  const selling = offerMoney(row.price);
  if (original === null || selling === null || original <= selling) return null;
  const customer = draftCustomerPrice(row.price, context.returnEligibility, context.launchPricing);
  const message = customer === null ? 'A customer price is needed to preview the discount.'
    : original <= customer ? `No discount at the customer price of ${sellerMoney(customer)}.`
    : null;

  return <div aria-live="polite" className="min-w-0 rounded-lg border border-[#E4DACA] bg-[#F7F3EC] px-3 py-2.5 text-sm">
    {message ? <p className="text-[#46536F]">{message}</p> : <>
      <p className="font-semibold">Buyer discount preview</p>
      <ProductDiscount pricePaisa={customer} originalPaisa={original} />
      <p className="mt-1 text-xs text-[#46536F]">Shown on the product page after Hastabazaar approves the previous price.</p>
    </>}
  </div>;
}

function ChoiceValue({ axis, row, onChange, examples }: {
  axis: OfferAxis;
  row: OfferDraft;
  onChange: (label: string) => void;
  examples: Examples;
}) {
  const suggestions = useId();
  const [entry, setEntry] = useState<string | null>(null);
  const selected = axis.values.find(value => value.id === row.selection[axis.id]);
  return (
    <label className={labelClass}>
      <span>{axis.label}<ProductFieldStatus required={row.included} /></span>
      <input id={guidedOfferControlId(row.id, `option-${axis.id}`)} aria-label={axis.label} value={entry ?? selected?.label ?? ''} className={fieldClass}
        placeholder={`e.g. ${['colour','color'].includes(optionLabelKey(axis.label)) ? examples.colour : choiceExamples.get(optionLabelKey(axis.label)) ?? 'Standard'}`}
        list={suggestions} maxLength={160} onBlur={() => setEntry(null)}
        onChange={event => {
          setEntry(event.currentTarget.value);
          onChange(event.currentTarget.value);
        }}
        onKeyDown={event => {
          if (event.key === 'Enter') {
            event.preventDefault();
            event.currentTarget.blur();
          }
        }} />
      <datalist id={suggestions}>
        {axis.values.map(value => <option key={value.id} value={value.label}>{value.label}</option>)}
      </datalist>
    </label>
  );
}

function NamedChoiceEntry({ axes, matrix, examples, atChoiceLimit, onChange }: {
  axes: readonly OfferAxis[];
  matrix: OfferMatrix;
  examples: Examples;
  atChoiceLimit: boolean;
  onChange: (edit: OfferEdit) => void;
}) {
  const [entries, setEntries] = useState<Record<string, string>>({});
  const [pack, setPack] = useState<Pick<OfferDraft, 'baseUnit' | 'unitsPerOffer'>>({baseUnit:'piece',unitsPerOffer:''});
  const [status, setStatus] = useState('');
  const id = useId();
  const colourAxis = detailOption(axes, 'colour');
  const sizeAxis = detailOption(axes, 'size');
  const packAxis = axes.find(isPackSize);
  const packInput = {...pack,unitsPerOffer:pack.unitsPerOffer.trim()};
  const packName = packLabel(packInput);
  const single = axes.length === 1;
  const kind = single ? (packAxis?'pack size':colourAxis?'colour':sizeAxis?'size':'choice') : 'combination';
  const title = single ? (packAxis?'Pack sizes':colourAxis?'Product colours':sizeAxis?'Product sizes':'Product choices') : 'Add a combination';
  const values = axes.map(axis => {
    const label = isPackSize(axis)?packName:(entries[axis.id] ?? '').trim();
    const normalized = optionLabelKey(label);
    const matchingIds = new Set(axis.values.filter(value => optionLabelKey(value.label) === normalized).map(value => value.id));
    return { axis, label, normalized, matchingIds };
  });
  const complete = values.every(value => value.label);
  const duplicate = complete && matrix.offers.some(row => values.every(({axis, matchingIds}) => matchingIds.has(row.selection[axis.id])));
  const reusable = matrix.offers.find(row => row.included
    && values.some(({axis}) => !row.selection[axis.id])
    && values.every(({axis, matchingIds}) => !row.selection[axis.id] || matchingIds.has(row.selection[axis.id])));
  const atLimit = (atChoiceLimit && !reusable) || values.some(({axis, label, matchingIds}) => label && !matchingIds.size && axis.values.length >= 200);
  const canAdd = complete && !duplicate && !atLimit;

  function enter(axisId: string, label: string) {
    setEntries(current => ({ ...current, [axisId]: label }));
    setStatus('');
  }

  function addChoice() {
    if (!canAdd) return;
    onChange(current => {
      const offer = reusable ?? newGuidedOffer();
      const draft = reusable ? current : { ...current, offers: [...current.offers, offer] };
      const withPack = packAxis ? updateGuidedOffer(draft,offer,packInput) : draft;
      return values.reduce((next, {axis, label}) => isPackSize(axis)?next:setOfferChoice(next, offer.id, axis.id, label), withPack);
    });
    setEntries({});
    setPack(current=>({...current,unitsPerOffer:''}));
    setStatus(`${values.map(value => value.label).join(' · ')} added.`);
  }

  function removeValue(axis: OfferAxis, value: OfferAxis['values'][number]) {
    const inUse = matrix.offers.some(row=>row.included&&row.selection[axis.id]===value.id);
    onChange(current=>removeOfferValue(current,axis.id,value.id));
    if (isPackSize(axis) && optionLabelKey(packName)===optionLabelKey(value.label)) {
      setPack(current=>({...current,unitsPerOffer:''}));
    } else if (optionLabelKey(entries[axis.id]??'')===optionLabelKey(value.label)) {
      setEntries(current=>({...current,[axis.id]:''}));
    }
    setStatus(inUse?`${value.label} removed. Affected choices are excluded and their details are kept.`:`${value.label} removed.`);
  }

  return <section aria-labelledby={`${id}-title`} className="min-w-0 space-y-2.5 rounded-xl border border-[#E4DACA] bg-[#FAF7F1] p-3">
    <h3 id={`${id}-title`} className="text-sm font-bold">{title}</h3>
    {!single&&<p className="text-xs text-muted-foreground">Pick or type a value for each option to add a choice you sell.</p>}
    <form data-form-id="seller.product-options" className="space-y-3" onSubmit={event=>{event.preventDefault();addChoice();}}>
      <div className={`grid gap-3 ${single?'':'@min-[480px]:grid-cols-2'}`}>
        {values.map(({axis, normalized}) => {
          const isColour = axis.id === colourAxis?.id;
          const isSize = axis.id === sizeAxis?.id;
          const isPack = isPackSize(axis);
          const inputLabel = isColour || isSize ? `${axis.label} name` : axis.label;
          const example = isColour ? examples.colour : isSize ? 'Small' : choiceExamples.get(optionLabelKey(axis.label)) ?? 'Standard';
          return <div key={axis.id} className={`min-w-0 space-y-1.5 ${isPack?'@min-[480px]:col-span-full':''}`}>
            {isPack?<div className="grid gap-3 @min-[480px]:grid-cols-2">
              <label className={labelClass}>Pack measured by
                <select className={fieldClass} value={pack.baseUnit} onChange={event=>{
                  const baseUnit=event.target.value as OfferDraft['baseUnit'];
                  setPack(current=>({...current,baseUnit}));
                  setStatus('');
                }}>
                  {saleMeasureUnits.map(unit=><option key={unit} value={unit}>{saleMeasures[unit].label}</option>)}
                </select>
              </label>
              <label className={labelClass}>{saleMeasures[pack.baseUnit].quantityLabel}
                <input className={fieldClass} inputMode="numeric" maxLength={16} placeholder={`e.g. ${saleMeasures[pack.baseUnit].quantityExample}`}
                  value={pack.unitsPerOffer} aria-invalid={Boolean(pack.unitsPerOffer.trim()&&!packName)||duplicate||undefined}
                  aria-describedby={`${id}-help`} onChange={event=>{
                    const unitsPerOffer=event.target.value;
                    setPack(current=>({...current,unitsPerOffer}));
                    setStatus('');
                  }} />
              </label>
            </div>:<label className={labelClass}>{inputLabel}
              <input className={fieldClass} placeholder={`e.g. ${example}`} maxLength={160} value={entries[axis.id]??''}
                aria-invalid={duplicate||undefined} aria-describedby={`${id}-help`} onChange={event=>enter(axis.id,event.target.value)} />
            </label>}
            {axis.values.length>0&&<ul aria-label={`${axis.label} choices`} className="flex flex-wrap gap-1.5">
              {axis.values.map(value=>{
                const savedPack=isPack?matrix.offers.find(row=>row.selection[axis.id]===value.id):undefined;
                return <li key={value.id} className="flex min-w-0 max-w-full items-stretch rounded-full border border-[#E4DACA] bg-white">
                <button type="button" aria-pressed={normalized===optionLabelKey(value.label)} disabled={isPack&&!savedPack}
                  onClick={()=>{
                    if (savedPack) {
                      setPack({baseUnit:savedPack.baseUnit,unitsPerOffer:savedPack.unitsPerOffer});
                      setStatus('');
                    } else enter(axis.id,value.label);
                  }}
                  className="inline-flex min-h-11 min-w-0 items-center gap-1.5 rounded-s-full px-3 py-1.5 text-sm aria-pressed:bg-[#F4EFE6]">
                  {isColour&&<span aria-hidden="true" className="size-3.5 shrink-0 rounded-full border border-[#D7C4A9]" style={{backgroundColor:colourSwatch(value.label)}} />}
                  <span className="min-w-0 wrap-anywhere text-left">{value.label}</span>
                </button>
                <button type="button" aria-label={`Remove ${value.label} from ${axis.label}`} title={`Remove ${value.label}`}
                  onClick={()=>removeValue(axis,value)} className="inline-flex size-11 shrink-0 items-center justify-center rounded-e-full border-s border-[#E4DACA] hover:bg-[#F6F1E8]">
                  <X className="size-4" aria-hidden="true" />
                </button>
              </li>;})}
            </ul>}
          </div>;
        })}
      </div>
      <button type="submit" className={actionClass} disabled={!canAdd}><Plus className="size-4" aria-hidden="true" />Add {kind}</button>
    </form>
    <p id={`${id}-help`} className="text-xs text-muted-foreground">
      {duplicate?`That ${kind} already has a choice.`:atLimit?'You’ve reached the choice limit.':packInput.unitsPerOffer&&!packName?
        'Enter a positive whole number for the pack amount.': 'Set the price, stock and photo in each choice card below.'}
    </p>
    {status&&<output className="block text-xs font-semibold text-[#236548]">{status}</output>}
  </section>;
}

function SameForAll({ choices, describe, onChange, photos }: {
  choices: OfferDraft[];
  describe: (row: OfferDraft) => string;
  onChange: (edit: OfferEdit) => void;
  photos: readonly { id: string; label: string }[];
}) {
  const [sourceId, setSourceId] = useState(choices[0].id);
  const source = choices.find(row => row.id === sourceId) ?? choices[0];
  const [selected, setSelected] = useState<string[]>([]);
  const [confirmed, setConfirmed] = useState('');
  const [notice, setNotice] = useState('');
  const price = offerMoney(source.price);
  const previous = offerMoney(source.compareAt);
  const count = offerCount(source.stockIntent);
  const canCopyCount = count && count <= maximumStockCount && choices.every(row =>
    !row.browseOnly && row.baseUnit === source.baseUnit && row.unitsPerOffer === source.unitsPerOffer);
  const fields = {
    price: price ? 'Your price · ' + sellerMoney(price) : null,
    compareAt: previous && price && previous > price ? 'Previous price · ' + sellerMoney(previous) : null,
    mediaId: photos.find(photo => photo.id === source.mediaId)?.label,
    stockIntent: canCopyCount ? 'Stock · ' + count + ' per choice' : null,
  };
  const available = (Object.keys(fields) as (keyof typeof fields)[]).filter(key => fields[key]);
  const keys = available.filter(key => selected.includes(key));
  const stock = keys.includes('stockIntent') && count != null;
  // Consent is bound to the counts and combinations currently on screen.
  const counts = stock ? JSON.stringify(choices.map(row => [row.id, describe(row), row.unitsPerOffer, row.baseUnit, row.stockIntent])) : '';
  const reset = () => { setSelected([]); setConfirmed(''); };
  function apply() {
    if (!keys.length || (stock && confirmed !== counts)) return;
    const patch = Object.fromEntries(keys.map(key => [key, source[key]]));
    onChange(matrix => ({ ...matrix, offers: matrix.offers.map(row =>
      row.included && row.id !== source.id ? { ...row, ...patch } : row) }));
    setNotice(`Updated ${choices.length - 1} other ${choices.length === 2 ? 'choice' : 'choices'}. Check each one below.`);
    reset();
  }
  return <details className="min-w-0 rounded-xl border border-[#D7C4A9] bg-[#FAF7F1] px-3 text-sm">
    <summary className="min-h-11 cursor-pointer py-3 font-semibold">Same for all</summary>
    <div className="space-y-2 pb-3">
      <label className={labelClass}>Copy from
        <select className={fieldClass} value={source.id} onChange={event => {
          setSourceId(event.target.value); setNotice(''); reset();
        }}>
          {choices.map((row, index) => <option key={row.id} value={row.id}>{describe(row) || 'Choice ' + (index + 1)}</option>)}
        </select>
      </label>
      <p>Tick what to replace on all {choices.length} choices. You can change one choice below.</p>
      {available.map(key => <label key={key} className="flex min-h-11 items-center gap-2">
        <input type="checkbox" checked={keys.includes(key)} onChange={event => {
          setNotice('');
          if (key === 'stockIntent') setConfirmed('');
          setSelected(event.target.checked ? [...keys, key] : keys.filter(field => field !== key));
        }}/>{fields[key]}
      </label>)}
      {!available.length && <p>Add a price, photo or stock count to this choice first.</p>}
      {!!count && !canCopyCount && <p>Count each choice separately when pack sizes or ordering rules differ.</p>}
      {stock && <label className="flex min-h-11 items-start gap-2 rounded-lg bg-[#F7E8C6] p-3 text-[#784B11]">
        <input className="mt-1" type="checkbox" checked={confirmed === counts}
          onChange={event => setConfirmed(event.target.checked ? counts : '')}/>
        I counted {count * choices.length} in total, {count} for each of {choices.length} choices. I counted each item or pack once.
      </label>}
      <button className={actionClass} type="button" onClick={apply} disabled={!keys.length || (stock && confirmed !== counts)}>
        Apply to all {choices.length} choices
      </button>
      <output className="block empty:hidden">{notice}</output>
    </div>
  </details>;
}

export function GuidedProductOffers({ matrix, onChange, onPhoto, examples, context, onReturn, photos }: {
  matrix: OfferMatrix;
  onChange: (edit: OfferEdit) => void;
  onPhoto: (offerId: string) => void;
  examples: Examples;
  context: PriceContext;
  onReturn: () => void;
  photos: readonly { id: string; label: string }[];
}) {
  const [optionMode, setOptionMode] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [customLabel, setCustomLabel] = useState('');
  const [message, setMessage] = useState('');
  const [choiceNotice, setChoiceNotice] = useState('');
  const measureGroup = useId();
  const stockCodeHelpId = useId();
  const optionPickerId = useId();
  const active = matrix.offers.filter(row => row.included);
  const removed = matrix.offers.flatMap((row, index) => row.included ? [] : [{ row, index }]);
  const blankCount = matrix.offers.filter(isBlankChoice).length;
  const savedRemovedPrice = removed.find(({row})=>hasSavedPrice(row));
  const showRemovedPrices = !!savedRemovedPrice && !active.some(hasSavedPrice);
  const hasConfiguredOptions = matrix.axes.length > 0 || active.length > 1;
  const choosing = optionMode || hasConfiguredOptions;
  const fixed = active[0];
  const firstOfferId = fixed?.id ?? (showRemovedPrices ? savedRemovedPrice.row.id : undefined);
  const optionExists = (label: string) => matrix.axes.some(axis => optionLabelKey(axis.label) === optionLabelKey(label));
  const customName = customLabel.trim();
  const customNameExists = !!customName && optionExists(customName);
  const atOptionLimit = matrix.axes.length >= maximumOfferOptionTypes;
  const atChoiceLimit = active.length >= 100 || matrix.offers.length >= 500;
  const packAxis = matrix.axes.find(isPackSize);
  const colourAxis = detailOption(matrix.axes, 'colour');
  const sizeAxis = detailOption(matrix.axes, 'size');
  const piecesAllocated = packAxis && active.every(row => row.baseUnit === 'piece'
    && !!offerCount(row.unitsPerOffer) && offerCount(row.stockIntent) !== null)
    ? active.reduce((total, row) => total + Number(row.unitsPerOffer) * Number(row.stockIntent), 0) : null;

  function editRow(row: OfferDraft | undefined, patch: Partial<OfferDraft>) {
    onChange(current => updateGuidedOffer(current,
      current.offers.find(item => item.id === row?.id) ?? row ?? newGuidedOffer(), patch));
  }

  function chooseFixed() {
    if (hasConfiguredOptions) {
      setMessage(active.length > 1
        ? 'Use Remove choice on the extras until only one is left.'
        : 'Select “Keep one choice and sell it one way” below to switch.');
      return;
    }
    setMessage('');
    setOptionMode(false);
  }

  function removeOptions() {
    if (matrix.offers.length && active.length !== 1) {
      setMessage(active.length ? 'Use Remove choice on the extras until only one is left, then try again.'
        : 'Open Removed choices and select Use this choice on the one you want to sell.');
      return;
    }
    onChange(current => ({ axes: [], offers: current.offers.map(row => ({ ...row, selection: {} })) }));
    setMessage('');
    setOptionMode(false);
  }

  function addAxis(label: string) {
    onChange(current => addOfferAxis(current, label));
    setCustomOpen(false);
    setCustomLabel('');
    setMessage('');
  }

  function removeAxis(axis: OfferAxis) {
    if (removeOfferAxis(matrix, axis.id) === null) {
      setMessage('Use Remove choice on extra cards that would become identical when you remove this option.');
      return;
    }
    onChange(current => removeOfferAxis(current, axis.id) ?? current);
    setMessage('');
  }

  function stockCodeField(row: OfferDraft | undefined, showHelp = false) {
    return <div className="min-w-0 space-y-1.5">
      <label className={labelClass}>
        <span>Stock code{showHelp&&<ProductFieldStatus />}</span>
        <input id={row?guidedOfferControlId(row.id, 'sku'):undefined} className={fieldClass} placeholder="e.g. MUG-BLUE-02" value={row?.sku??''} maxLength={80}
          aria-describedby={showHelp?stockCodeHelpId:undefined} onChange={event=>editRow(row,{sku:event.target.value})} />
      </label>
      {showHelp&&<p id={stockCodeHelpId} className="text-xs text-muted-foreground">Use your own code to match this item to your stock records.</p>}
    </div>;
  }

  function settingsFields(row: OfferDraft) {
    const change = (patch: Partial<OfferDraft>) => editRow(row, patch);
    return {
      code:stockCodeField(row),
      photo:<label className={labelClass}>Photo for this choice
        <select id={guidedOfferControlId(row.id, 'mediaId')} className={fieldClass} value={row.mediaId??''}
          onChange={event=>change({mediaId:event.target.value||null})}>
          <option value="">Use cover photo</option>
          {photos.map(photo=><option key={photo.id} value={photo.id}>{photo.label}</option>)}
          {row.mediaId&&!photos.some(photo=>photo.id===row.mediaId)&&<option value={row.mediaId}>Saved photo</option>}
        </select>
      </label>,
      openPhotos:<button type="button" className="min-h-11 justify-self-start text-sm font-semibold underline underline-offset-2" onClick={()=>onPhoto(row.id)}>Open Photos</button>,
    };
  }

  const choiceFieldsClass = 'grid min-w-0 items-end gap-3 @min-[480px]:grid-cols-2';
  const choiceAxes = matrix.axes.filter(axis=>!isPackSize(axis));
  const describeChoice = (row: OfferDraft) => matrix.axes.map(axis=>axis.values.find(value=>value.id===row.selection[axis.id])?.label)
    .filter(Boolean).join(' · ');

  function removeBlankChoices() {
    onChange(current=>({...current,offers:current.offers.filter(row=>!isBlankChoice(row))}));
    setChoiceNotice(blankCount===1?'Removed one blank choice.':`Removed ${blankCount} blank choices.`);
    setMessage('');
  }

  function toggleChoice(row: OfferDraft) {
    editRow(row,{included:!row.included});
    setChoiceNotice(row.included?'Choice moved to Removed choices.':'Choice added back to the listing.');
    setMessage('');
  }

  function renderChoice(row: OfferDraft, index: number) {
    const description = describeChoice(row);
    const amountProps = { row, first:row.id===firstOfferId, onChange:(patch:Partial<OfferDraft>)=>editRow(row,patch), examples };
    const fields = settingsFields(row);
    return <fieldset key={row.id} id={guidedOfferControlId(row.id, 'card')} tabIndex={-1} aria-label={`Choice ${index + 1}`} className="min-w-0 space-y-3 rounded-xl border border-[#E4DACA] p-3 @sm:p-4">
      <legend className="wrap-break-word px-1 text-sm font-bold">{description || `Choice ${index + 1}`}</legend>
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 text-sm">
        {row.browseOnly&&<>
          <p className="font-semibold">Ordering is off</p>
          <button type="button" className="min-h-11 font-semibold underline underline-offset-2"
            onClick={()=>editRow(row,{browseOnly:false})}>Allow orders</button>
        </>}
        <button type="button" className="ms-auto min-h-11 font-semibold underline underline-offset-2" onClick={()=>toggleChoice(row)}>
          {row.included?'Remove choice':'Use this choice'}
        </button>
      </div>
      {choiceAxes.length>0&&<div className={choiceFieldsClass}>
        {choiceAxes.map(axis=>
          <ChoiceValue key={axis.id} axis={axis} row={row} examples={examples} onChange={label=>
            onChange(current=>setOfferChoice(current,row.id,axis.id,label))} />)}
      </div>}
      <label className={`${labelClass} max-w-sm`}>Measure by
        <select className={fieldClass} value={row.baseUnit} onChange={event=>editRow(row,{baseUnit:event.target.value as OfferDraft['baseUnit']})}>
          {saleMeasureUnits.map(unit=><option key={unit} value={unit}>{saleMeasures[unit].label}</option>)}
        </select>
      </label>
      <div className={choiceFieldsClass}>
        <OfferAmountField {...amountProps} field="unitsPerOffer" />
        <OfferAmountField {...amountProps} field="stockIntent" />
      </div>
      <div className={choiceFieldsClass}>
        <OfferAmountField {...amountProps} field="price" />
        <OriginalPriceField {...amountProps} />
      </div>
      <PriceSummary row={row} context={context} />
      <DraftDiscountPreview row={row} context={context} />
      <div className={`${choiceFieldsClass} border-t border-[#E4DACA] pt-3`}>
        {fields.code}
        {fields.photo}
        {fields.openPhotos}
      </div>
    </fieldset>;
  }
  const removeBlanksButton = blankCount>0&&<button type="button" className={actionClass} onClick={removeBlankChoices}>
    Remove blank choices ({blankCount})
  </button>;
  const removedChoices = removed.length>0&&<details open={showRemovedPrices||undefined} className="min-w-0 space-y-3 rounded-xl border border-[#E4DACA] px-3">
    <summary className="min-h-11 cursor-pointer py-2.5 text-sm font-semibold">Removed choices ({removed.length})</summary>
    {showRemovedPrices&&<p className="text-sm text-[#46536F]">Select Use this choice to bring its price and stock back into the listing.</p>}
    <div className="space-y-3 pb-3">{(showRemovedPrices
      ? removed.toSorted((a,b)=>Number(hasSavedPrice(b.row))-Number(hasSavedPrice(a.row)))
      : removed).map(({row,index})=>renderChoice(row,index))}</div>
  </details>;
  const optionExamples = {
    Colour: `e.g. ${examples.colour} or cream`,
    Size: 'e.g. Small or Large',
    'Pack size': 'e.g. Single item or pack of 2',
    'Custom option': 'e.g. Finish or material',
  } satisfies Record<(typeof choiceTypes)[number], string>;
  function editChoices(edit: OfferEdit) {
    onChange(edit);
    setChoiceNotice('');
    setMessage('');
  }

  return (
    <div className="@container space-y-4">
      <fieldset className="grid min-w-0 gap-2 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-bold">Can buyers choose a colour, size or pack?<ProductFieldStatus required /></legend>
        <button type="button" aria-pressed={!choosing} onClick={chooseFixed}
          className="grid min-h-14 gap-0.5 rounded-xl border border-[#E4DACA] px-3 py-2.5 text-left aria-pressed:border-[#14213D] aria-pressed:bg-[#F4EFE6]">
          <strong className="text-sm">No, I sell it one way</strong>
          <span className="text-xs text-muted-foreground">Each purchase comes with the same item or set. For example, {examples.details.unitContents ?? '1 item'}.</span>
        </button>
        <button type="button" aria-pressed={choosing} onClick={() => { setOptionMode(true); setMessage(''); }}
          className="grid min-h-14 gap-0.5 rounded-xl border border-[#E4DACA] px-3 py-2.5 text-left aria-pressed:border-[#14213D] aria-pressed:bg-[#F4EFE6]">
          <strong className="text-sm">Yes, buyers choose from my list</strong>
          <span className="text-xs text-muted-foreground">For example, choose {examples.colour.toLowerCase()} or cream, or a pack of 2 or 4.</span>
        </button>
      </fieldset>
      <ReturnPriceInfo context={context} onChange={onReturn} />
      {message && <p role="alert" className="text-sm text-[#A8232E]">{message}</p>}

      <div className="grid min-w-0 gap-4">
        <div className="min-w-0 space-y-4 @container">
          {choosing ? <>
            <div className="space-y-2">
              <p className="text-sm text-[#46536F]">Choose what buyers can pick below. Each choice has its own quantity, stock and prices.</p>
              {active.length>0&&<a href={`#${optionPickerId}-choices`}
                className="inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-2">
                Go to prices and stock for your choices
              </a>}
              <fieldset className="grid min-w-0 grid-cols-2 gap-2 @min-[640px]:grid-cols-4">
                <legend className="mb-2 text-sm font-bold">What can buyers choose?</legend>
                {choiceTypes.map((type,index)=>{
                  const custom = type === 'Custom option';
                  const added = !custom && optionExists(type);
                  const unavailable = added || (!custom && atOptionLimit);
                  const hintId = `${optionPickerId}-hint-${index}`;
                  const Icon = added ? Check : custom && atOptionLimit ? CircleHelp : Plus;
                  return <button key={type} type="button" aria-label={custom?type:`Add ${type}`} aria-describedby={hintId}
                    aria-disabled={unavailable||undefined} aria-expanded={custom?customOpen:undefined}
                    aria-controls={custom&&customOpen?`${optionPickerId}-custom`:undefined}
                    className="flex min-h-16 min-w-0 items-start gap-2 rounded-xl border border-[#E4DACA] bg-white p-2.5 text-left hover:border-[#14213D] aria-expanded:border-[#14213D] aria-expanded:bg-[#F4EFE6] aria-disabled:cursor-default aria-disabled:bg-[#F7F3EC] aria-disabled:hover:border-[#E4DACA]"
                    onClick={()=>{if(unavailable)return;if(custom)setCustomOpen(open=>!open);else addAxis(type);}}>
                    <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold">{type}</span>
                      <span id={hintId} className="mt-0.5 block text-xs text-muted-foreground">
                        {added ? 'Added' : custom && atOptionLimit ? 'Why can’t I add another?' : optionExamples[type]}
                      </span>
                    </span>
                  </button>;
                })}
              </fieldset>
              {atOptionLimit&&!customOpen&&<p className="text-sm text-muted-foreground">This product already uses all {maximumOfferOptionTypes} kinds of choices.</p>}
              {customOpen&&atOptionLimit&&<section id={`${optionPickerId}-custom`} aria-labelledby={`${optionPickerId}-custom-limit`}
                className="space-y-2 rounded-xl border border-[#E4DACA] bg-[#FAF7F1] p-3 text-sm">
                <h3 id={`${optionPickerId}-custom-limit`} className="font-bold">You can add up to {maximumOfferOptionTypes} ways for buyers to choose</h3>
                <p>This product already uses {new Intl.ListFormat('en').format(matrix.axes.map(axis => axis.label || 'an unnamed choice'))}.</p>
                <p>To let buyers choose something else, use a Remove button below. If removing it would make two items the same, use Remove choice on the extra item first. You can find its price and stock under Removed choices.</p>
                <p>If the finish or material applies to every item, add it in Details &amp; delivery.</p>
              </section>}
              {customOpen&&!atOptionLimit&&<form data-form-id="seller.product-options" id={`${optionPickerId}-custom`} className="space-y-2 rounded-xl border border-[#E4DACA] bg-[#FAF7F1] p-3"
                onSubmit={event=>{event.preventDefault();if(customName&&!customNameExists)addAxis(customName);}}>
                <p id={`${optionPickerId}-custom-help`} className="text-sm text-muted-foreground">Name what buyers will pick, such as Finish. You can add choices like Matte or Glossy next.</p>
                <div className="flex min-w-0 flex-wrap items-end gap-2">
                  <label className={`${labelClass} flex-1 basis-48`}>Option name
                    <input className={fieldClass} placeholder="e.g. Finish" value={customLabel} maxLength={160}
                      aria-invalid={customNameExists||undefined}
                      aria-describedby={`${optionPickerId}-custom-help${customNameExists?` ${optionPickerId}-duplicate`:''}`}
                      onChange={event=>setCustomLabel(event.target.value)} />
                  </label>
                  <button type="submit" className={actionClass} disabled={!customName||customNameExists}>Add custom option</button>
                </div>
                {customNameExists&&<p id={`${optionPickerId}-duplicate`} className="text-sm text-muted-foreground">That option is already included.</p>}
              </form>}
              {matrix.axes.length > 0 && <div className="flex flex-wrap gap-2">
                {matrix.axes.map(axis => <button key={axis.id} type="button" className={actionClass}
                  onClick={() => removeAxis(axis)}>Remove {axis.label}</button>)}
                <button type="button" className={actionClass} onClick={removeOptions}>Keep one choice and sell it one way</button>
              </div>}
              {matrix.axes.length === (packAxis ? 3 : 2) && colourAxis && sizeAxis && colourAxis.id !== sizeAxis.id
                ? <ColourSizeChoices key={`${colourAxis.id}:${sizeAxis.id}`} matrix={matrix} colour={colourAxis} size={sizeAxis}
                    packAxis={packAxis} onChange={editChoices} />
                : matrix.axes.length > 0 && <NamedChoiceEntry key={matrix.axes.map(axis=>axis.id).join(':')} axes={matrix.axes} matrix={matrix}
                    examples={examples} atChoiceLimit={atChoiceLimit} onChange={editChoices} />}
            </div>
            {(matrix.offers.length>0||choiceNotice)&&<section aria-labelledby={`${optionPickerId}-choices`} className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 id={`${optionPickerId}-choices`} tabIndex={-1} className="scroll-mt-24 text-sm font-bold">Price and stock for each choice ({active.length})</h3>
                {removeBlanksButton}
              </div>
              <output className="block text-sm text-[#46536F] empty:hidden">{choiceNotice}</output>
              {active.length > 1 && <SameForAll choices={active} describe={describeChoice} photos={photos} onChange={editChoices}/>}
              {showRemovedPrices&&removedChoices}
              {matrix.offers.map((row,index)=>row.included?renderChoice(row,index):null)}
              {!showRemovedPrices&&removedChoices}
            </section>}
            {piecesAllocated !== null && active.length > 1 && <p className="text-sm text-muted-foreground">
              These choices use {piecesAllocated} pieces in total. Count each piece in one choice.
            </p>}
          </> : <>
            {!fixed&&removeBlanksButton}
            <output className="block text-sm text-[#46536F] empty:hidden">{choiceNotice}</output>
            {showRemovedPrices&&removedChoices}
            {(fixed||!showRemovedPrices)&&<>
              <fieldset className="grid min-w-0 gap-2 @min-[520px]:grid-cols-3">
                <legend className="mb-2 text-sm font-semibold">How is one purchase measured?</legend>
                {saleMeasureUnits.map(unit=>{
                  const measure = saleMeasures[unit];
                  const labelId = `${measureGroup}-${unit}`;
                  const exampleId = `${labelId}-example`;
                  return <label key={unit} className="flex min-h-11 min-w-0 cursor-pointer items-start gap-2 rounded-xl border border-[#E4DACA] px-3 py-2.5 has-checked:border-[#14213D] has-checked:bg-[#F4EFE6] has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-[#A8232E]">
                    <input type="radio" name={measureGroup} value={unit} checked={(fixed?.baseUnit??'piece')===unit}
                      aria-labelledby={labelId} aria-describedby={exampleId} className="mt-0.5 size-4 shrink-0 accent-[#14213D]"
                      onChange={()=>editRow(fixed,{baseUnit:unit})} />
                    <span className="min-w-0">
                      <span id={labelId} className="block text-sm font-semibold">{measure.label}</span>
                      <span id={exampleId} className="mt-0.5 block text-xs text-muted-foreground">{measure.example}</span>
                    </span>
                  </label>;
                })}
              </fieldset>
              <div className="grid min-w-0 gap-3 @sm:grid-cols-2">
                <OfferAmountField row={fixed} first onChange={patch=>editRow(fixed,patch)} examples={examples} field="unitsPerOffer" />
                <OfferAmountField row={fixed} first onChange={patch=>editRow(fixed,patch)} examples={examples} field="stockIntent" />
              </div>
              <div className="grid min-w-0 gap-3 @sm:grid-cols-2">
                <OfferAmountField row={fixed} first required onChange={patch=>editRow(fixed,patch)} examples={examples} field="price" />
                <OriginalPriceField row={fixed} first onChange={patch => editRow(fixed, patch)} examples={examples} />
              </div>
              <DraftDiscountPreview row={fixed} context={context} />
              <PriceSummary row={fixed} context={context} />
              <div className="max-w-sm">{stockCodeField(fixed,true)}</div>
            </>}
            {!showRemovedPrices&&removedChoices}
          </>}
        </div>
      </div>
    </div>
  );
}
