'use client';

import Link from 'next/link';
import { useId, useLayoutEffect, type ReactNode } from 'react';
import { detailText, productDateOrderMessage, productDateRange, type CategoryDetailModel, type ProductDetailAnswers, type ProductDetailKey } from '@/lib/products/category-fields';
import {
  buyerPreparationLabel, colourSwatch, colourWithoutHandmadeNote, detailOption, handmadeColourNote, measuringGuideLabel,
  readSizeMeasurements, sizeGuideEntry, updateSizeGuide, withHandmadeColourNote, writeSizeMeasurements,
} from '@/lib/products/guided-product-details';
import { offerCount } from '@/lib/products/guided-offers';
import type { OfferMatrix } from '@/lib/products/offer-contracts';
import { productDetailExample, type productEntryExamples } from '@/lib/products/product-entry-examples';
import { PackedProductWeightInput } from './packed-weight-input';
import { ProductFieldStatus } from './product-guided-layout';
import { SizeMeasurements } from './size-measurements';

const inputClass = 'min-h-11 min-w-0 w-full rounded-lg border border-[#D7C4A9] bg-white px-3 py-2 font-normal placeholder:text-muted-foreground';
const labelClass = 'grid min-w-0 content-start gap-1.5 text-sm font-semibold';
const panelClass = 'min-w-0 space-y-3 rounded-xl border border-[#E4DACA] p-3.5 sm:p-4';
const modeClass = 'min-h-14 rounded-xl border border-[#E4DACA] px-3 py-2 text-left text-sm aria-pressed:border-[#14213D] aria-pressed:bg-[#F6F1E8]';
const mutedClass = 'text-sm leading-relaxed text-[#46536F]';
const fieldGrid = 'grid min-w-0 gap-3 @md:grid-cols-2';
const yesNoFields = new Set<ProductDetailKey>(['fitDependent', 'activeDevice', 'warrantyOffered']);
const multilineFields = new Set<ProductDetailKey>(['originStory', 'returnConditions', 'safetyInformation', 'warrantyTerms']);
const warrantyDetails = [
  ['warrantyProvider', 'Who gives the warranty'],
  ['warrantyDuration', 'Warranty length'],
  ['warrantyTerms', 'How to claim it'],
] as const;

type Props = {
  model: CategoryDetailModel;
  answers: ProductDetailAnswers;
  required: ReadonlySet<string>;
  examples: ReturnType<typeof productEntryExamples>;
  requestedField: { key: ProductDetailKey; token: number } | null;
  onChange: (key: ProductDetailKey, value: string) => void;
  onChoices: (edit: (matrix: OfferMatrix) => OfferMatrix) => void;
  onOpenOffers: () => void;
  onField: (field: ProductDetailKey) => void;
  onReturn: () => void;
  offers: OfferMatrix;
  photos: readonly { id: string; label: string }[];
  packedWeight?: number | null;
  onPackedWeight?: (weight: number | null) => void;
  materialSuggestions: readonly string[];
  returnWindowDays: number;
  returnPolicyEnabled: boolean;
  questions?: ReactNode;
  children?: ReactNode;
};

function ChoiceModes({ names, active, onChange }: { names: readonly [string, string]; active: 'single' | 'choices'; onChange: (mode: 'single' | 'choices') => void }) {
  return <div className={fieldGrid}>
    <button type="button" className={modeClass} aria-pressed={active==='single'} onClick={()=>onChange('single')}>{names[0]}</button>
    <button type="button" className={modeClass} aria-pressed={active==='choices'} onClick={()=>onChange('choices')}>{names[1]}</button>
  </div>;
}

function BuyersSee({ children }: { children: ReactNode }) {
  return <p className="wrap-anywhere rounded-lg bg-[#F6F1E8] p-3 text-sm"><strong>Buyers see:</strong> {children}</p>;
}

export function GuidedProductDetails({
  model, answers, required, examples, requestedField, onChange, onChoices, onOpenOffers, onField,
  onReturn, offers, photos, packedWeight, onPackedWeight, materialSuggestions, returnWindowDays,
  returnPolicyEnabled, questions, children,
}: Props) {
  const timingId = useId();
  const dateRangeId = useId();
  const { madeOn, useBefore, reversed: reversedDates } = productDateRange(answers);
  const value = (key: ProductDetailKey) => typeof answers[key] === 'string' ? answers[key] : detailText(answers,key);
  const text = (key: ProductDetailKey) => detailText(answers,key);
  const condition = text('condition');
  const colourAxis = detailOption(offers.axes,'colour');
  const sizeAxis = detailOption(offers.axes,'size');
  const fixed = offers.offers.find(offer=>offer.included);
  const handmadeColour = text('colour').split('\n').includes(handmadeColourNote);
  const colourNames = colourWithoutHandmadeNote(value('colour'));
  const dimensions = readSizeMeasurements(value('dimensions'));
  const materials = text('materials').split(',').map(material=>material.trim()).filter(Boolean);
  const quickMaterials = [...new Set([...materials, ...materialSuggestions.filter(material =>
    examples.details.materials?.toLowerCase().includes(material.toLowerCase()))])].slice(0, 8);
  const preparation = offerCount(text('preparationDays'));
  const deliveryMode = text('madeToOrder');
  const returnEligibility = text('returnEligible');
  const sizeGuide = value('sizeGuide');
  const sizeValues = sizeAxis?.values.filter(choice=>choice.label.trim())??[];
  const sizeLabels = sizeValues.map(choice=>choice.label);
  const otherSizeNotes = sizeGuide.split('\n').filter(line =>
    ![...sizeLabels, measuringGuideLabel].some(label=>line.startsWith(label+': '))).join('\n');

  useLayoutEffect(() => {
    if (!requestedField) return;
    const input = document.getElementById('studio-' + requestedField.key)
      ?? (warrantyDetails.some(([key]) => key === requestedField.key) ? document.getElementById('studio-warrantyOffered') : null);
    if (!input) return;
    const disclosure = input.closest('details');
    if (disclosure) disclosure.open = true;
    input.focus({ preventScroll: true });
    input.scrollIntoView({ block: 'center' });
  }, [requestedField]);

  const labelFor = (key: ProductDetailKey, fallback: string) => model.contract?.labels[key] || fallback;

  function field(key: ProductDetailKey, label: string) {
    const stored = value(key);
    const mandatory = required.has(key);
    const fieldLabel = labelFor(key,label);
    const props = {
      id: 'studio-' + key, value: stored, 'aria-label': fieldLabel, 'aria-required': mandatory,
      className: inputClass,
      onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>)=>onChange(key,event.target.value),
    };
    if (key === 'manufacturedAt' || key === 'expiresAt') {
      const isExpiry = key === 'expiresAt';
      const calendarValue = isExpiry ? useBefore : madeOn;
      const savedEntry = calendarValue ? '' : stored.trim();
      const noteId = props.id + '-saved-entry';
      return <div key={key} className="min-w-0">
        <label className={labelClass}>
          <span>{fieldLabel}<ProductFieldStatus required={mandatory} /></span>
          <input {...props} type="date" value={calendarValue}
            min={isExpiry ? madeOn || undefined : undefined}
            max={isExpiry ? '9999-12-31' : useBefore || '9999-12-31'}
            className={inputClass + ' [&::-webkit-calendar-picker-indicator]:cursor-pointer'}
            aria-describedby={savedEntry ? `${dateRangeId} ${noteId}` : dateRangeId}
            aria-invalid={reversedDates || undefined}
            onChange={event => {
              const { validity, value } = event.currentTarget;
              if (validity.valid && (value || !savedEntry)) onChange(key, value);
            }} />
        </label>
        {savedEntry ? <div className="mt-2 text-sm">
          <p id={noteId} className={mutedClass}>Previously entered <strong className="wrap-anywhere">{savedEntry}</strong>. Pick a date to replace it.</p>
          <button type="button" className="min-h-11 underline underline-offset-4" onClick={() => onChange(key, '')}>
            Clear saved entry<span className="sr-only"> for {fieldLabel}</span>
          </button>
        </div> : null}
      </div>;
    }
    return <label key={key} className={labelClass}>
      <span>{fieldLabel}<ProductFieldStatus required={mandatory} /></span>
      {yesNoFields.has(key) ? <select {...props}>
        <option value="">Choose if it applies</option><option value="yes">Yes</option><option value="no">No</option>
        {stored && !['yes','no'].includes(stored) && <option value={stored}>Saved answer needs review</option>}
      </select> : multilineFields.has(key) ? <textarea {...props} rows={2} maxLength={12000} placeholder={productDetailExample(examples,key)} /> :
        <input {...props} maxLength={12000} placeholder={productDetailExample(examples,key)} />}
    </label>;
  }

  const rules = [
    ...(model.contract?.publicationRules??[]).map(rule=>({rule,use:'Needed before publication'})),
    ...(model.contract?.orderingRules??[]).map(rule=>({rule,use:'Needed before customers can order'})),
  ].flatMap(({rule,use})=>{
    const predicate = rule.when ? text(rule.when.field) : '';
    if(rule.when && predicate && predicate !== rule.when.equals) return [];
    const check = rule.when && !predicate ? rule.when.field : rule.field;
    const label=check==='preparationDays'?'Ready to send in (days)':model.groups.flatMap(group=>group.fields).find(candidate=>candidate.key===check)?.label??check;
    return [{field:check,label:labelFor(check,label),use,reason:rule.reason,answered:!!text(check)}];
  });
  const categoryRules = rules.filter(rule => rule.field !== 'madeToOrder' && rule.field !== 'preparationDays');
  const timingGuidance = (key: 'madeToOrder' | 'preparationDays') => {
    const checks = rules.filter(rule => rule.field === key);
    if (!checks.length) return null;
    return <ul id={`${timingId}-${key}`} className={`${mutedClass} space-y-1`}>
      {checks.map(({use,reason},index)=><li key={`${use}-${index}`} className="wrap-anywhere">{use} · {reason}</li>)}
    </ul>;
  };
  const modeGuidance = timingGuidance('madeToOrder');
  const daysGuidance = timingGuidance('preparationDays');

  function preparationField(label: string) {
    const name = labelFor('preparationDays', label);
    return <div className="min-w-0 space-y-1.5">
      <label className={labelClass}>
        <span>{name}<ProductFieldStatus required /></span>
        <input id="studio-preparationDays" className={inputClass} inputMode="numeric" maxLength={16}
          aria-label={name} aria-required="true" aria-describedby={daysGuidance ? `${timingId}-preparationDays` : undefined}
          value={value('preparationDays')} placeholder={productDetailExample(examples,'preparationDays')}
          onChange={event=>onChange('preparationDays',event.target.value)} />
      </label>
      {daysGuidance}
    </div>;
  }

  function renameColour(id: string, name: string) {
    if (!colourAxis) return;
    const values = colourAxis.values.map(choice=>choice.id===id?{...choice,label:name}:choice);
    onChoices(matrix=>({...matrix,axes:matrix.axes.map(axis=>axis.id===colourAxis.id?{...axis,values}:axis)}));
  }

  function replaceSizeNotes(notes: string) {
    const structured = [...sizeLabels,measuringGuideLabel].flatMap(label=>{
      const original = sizeGuideEntry(sizeGuide,label);
      return original ? [label+': '+original] : [];
    });
    onChange('sizeGuide',[...structured,notes].filter(Boolean).join('\n'));
  }

  return <div className="@container space-y-4">
    <section className={panelClass} aria-label="Needed for every product">
      <h3 className="font-heading text-xl font-semibold">Needed for every product</h3>
      {field('unitContents','What comes in one purchase?')}
      {condition&&condition!=='new'&&<p id="studio-condition" tabIndex={-1} className="rounded-lg bg-[#F6F1E8] p-3 text-sm">
        Hastabazaar needs to review this product before publication.
      </p>}
    </section>

    {(categoryRules.length > 0 || questions) && <section className={panelClass} aria-label="Category requirements">
      <h3 className="font-heading text-xl font-semibold">For {model.name??'your category'}</h3>
      {categoryRules.length>0&&<ul className="divide-y divide-[#E4DACA]">
        {categoryRules.map(({field,label,use,answered,reason},index)=><li key={use+field+index} className="flex flex-wrap items-center justify-between gap-x-3 py-2">
          <div className="min-w-0 flex-1 basis-48">
            <p className="text-sm font-semibold"><span className={answered?'text-[#236548]':'text-[#A8232E]'}>{answered?'✓':'!'}</span> {label}</p>
            <p className={mutedClass}>{use} · {answered?'Answered':reason}</p>
          </div>
          <button type="button" className="min-h-11 text-sm font-semibold text-[#A8232E] underline" onClick={()=>onField(field)}>{answered?'View answer':'Go to field'}<span className="sr-only"> for {label}</span></button>
        </li>)}
      </ul>}
      {questions??<p className={mutedClass}>No extra questions for this category yet.</p>}
    </section>}

    <section className={panelClass} aria-label="Delivery & returns">
      <h3 className="font-heading text-xl font-semibold">Delivery &amp; returns</h3>
      <fieldset className="min-w-0 space-y-3" aria-describedby={modeGuidance ? `${timingId}-madeToOrder` : undefined}>
        <legend className="text-sm font-bold">When is it ready?<ProductFieldStatus required /></legend>
        {modeGuidance}
        <div id="studio-madeToOrder" tabIndex={-1} className={fieldGrid}>
          {([
            ['no','Ready now: I have it made','Days to pack it and hand it to the courier.'],
            ['yes','Made to order: I make it after the order arrives','Buyers choose from your listed options. Hastabazaar handles questions, the expected date and any delays.'],
          ] as const).map(([mode,label,hint])=><div key={mode} className={panelClass}>
            <button type="button" className={modeClass+' w-full'} aria-pressed={deliveryMode===mode}
              onClick={()=>onChange('madeToOrder',mode)}>{label}</button>
            <p className={mutedClass}>{hint}</p>
            {deliveryMode===mode&&preparationField(mode==='yes'?'Making and packing time (days)':'Ready to send in (days)')}
            <BuyersSee>{deliveryMode===mode&&preparation!==null?buyerPreparationLabel(mode==='yes',preparation)+', then courier delivery.':'Your dispatch time appears here after you enter it.'}</BuyersSee>
            <p className={mutedClass}><strong>You see:</strong> {mode==='yes'?'Make and pack this item after the order is confirmed.':'Pack this item when the order is confirmed.'}</p>
          </div>)}
        </div>
        {!['yes','no'].includes(deliveryMode)&&preparationField('Ready to send in (days)')}
      </fieldset>
      <div className={fieldGrid}>
        {onPackedWeight&&<PackedProductWeightInput grams={packedWeight} onChange={onPackedWeight} example={'e.g. '+examples.weight} />}
        {field('packageSize','Package size')}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 rounded-lg bg-[#F6F1E8] p-3 text-sm">
        <div className="min-w-0 flex-1 basis-48">
          <p className="font-bold">{returnEligibility==='yes'?'Returnable':returnEligibility==='no'?'Not returnable':'Return eligibility pending'}</p>
          <p className={mutedClass}>{returnEligibility==='yes'&&returnPolicyEnabled
            ? 'Customers can ask for a change-of-mind return within '+returnWindowDays+' days of delivery.'
            : 'See the return policy. Wrong, damaged or faulty items can still be reviewed.'}</p>
        </div>
        <Link className="inline-flex min-h-11 items-center font-semibold text-[#A8232E] underline" href="/returns">Return policy</Link>
        <button type="button" className="min-h-11 font-semibold text-[#A8232E] underline" onClick={onReturn}>Change in About it</button>
      </div>
      {field('returnConditions','Additional return information')}
    </section>

    <section className={panelClass} aria-label="How it’s made">
      <h3 className="font-heading text-xl font-semibold">How it’s made <ProductFieldStatus /></h3>
      <p className={mutedClass}>Shown on the product page.</p>
      {field('materials','Materials')}
      {!!quickMaterials.length&&<div aria-label="Material suggestions" className="flex flex-wrap gap-2">
        {quickMaterials.map(material=><button key={material} type="button" aria-pressed={materials.includes(material)}
          className="min-h-11 rounded-full border border-[#D7C4A9] px-3 text-sm font-semibold aria-pressed:bg-[#14213D] aria-pressed:text-white"
          onClick={()=>onChange('materials',(materials.includes(material)?materials.filter(item=>item!==material):[...materials,material]).join(', '))}>
          {material}{materials.includes(material)?' ×':''}
        </button>)}
      </div>}
      <div className={fieldGrid}>{field('countryOfOrigin','Made in')}{field('careInstructions','Care')}</div>
    </section>

    <section className="min-w-0 space-y-3" aria-label="More details">
      <h3 className="font-heading text-xl font-semibold">More details <ProductFieldStatus /></h3>
      <div className={panelClass}>
        <h4 className="font-bold">Colour</h4>
        <ChoiceModes names={['One colour','Buyers choose a colour']} active={colourAxis?'choices':'single'}
          onChange={mode=>{if((mode==='choices')!==!!colourAxis)onOpenOffers();}} />
        {colourAxis?<div id="studio-colour" tabIndex={-1} className="space-y-2">
          {colourAxis.values.map(choice=>{
            const matching=offers.offers.filter(offer=>offer.selection[colourAxis.id]===choice.id);
            return <div key={choice.id} className="flex min-w-0 flex-wrap items-start gap-3 rounded-lg border border-[#E4DACA] p-3">
              <span className="mt-6 size-9 shrink-0 rounded-full border border-[#D7C4A9]" aria-hidden="true" style={{background:colourSwatch(choice.label)}}/>
              <label className={labelClass+' flex-1 basis-32'}>Colour name buyers see
                <input className={inputClass} maxLength={160} value={choice.label} placeholder={'e.g. '+examples.colour}
                  onChange={event=>renameColour(choice.id,event.target.value)} />
              </label>
              {matching.map(offer=><label className={labelClass+' flex-1 basis-32'} key={offer.id}>
                {matching.length>1?'Photo for '+offers.axes.filter(axis=>axis.id!==colourAxis.id).map(axis=>axis.values.find(option=>option.id===offer.selection[axis.id])?.label).filter(Boolean).join(' · '):'Photo that shows this colour'}
                <select className={inputClass} value={offer.mediaId??''} onChange={event=>{
                  const mediaId=event.target.value||null;
                  onChoices(matrix=>({...matrix,offers:matrix.offers.map(row=>row.id===offer.id?{...row,mediaId}:row)}));
                }}>
                  <option value="">Cover photo</option>
                  {photos.map(photo=><option key={photo.id} value={photo.id}>{photo.label}</option>)}
                  {offer.mediaId&&!photos.some(photo=>photo.id===offer.mediaId)&&<option value={offer.mediaId}>Saved photo</option>}
                </select>
              </label>)}
            </div>;
          })}
          {colourNames&&colourNames!==colourAxis.values.map(choice=>choice.label.trim()).filter(Boolean).join(', ')&&
            <label className={labelClass}>Saved colour details
              <textarea className={inputClass} rows={2} value={colourNames} onChange={event=>onChange('colour',withHandmadeColourNote(event.target.value,handmadeColour))} />
            </label>}
        </div>:<div className={fieldGrid}>
          <label className={labelClass}>Colour name buyers see
            <input id="studio-colour" className={inputClass} placeholder={'e.g. '+examples.colour} value={colourNames}
              onChange={event=>onChange('colour',withHandmadeColourNote(event.target.value,handmadeColour))} />
          </label>
          {fixed&&<label className={labelClass}>Photo that shows this colour
            <select className={inputClass} value={fixed.mediaId??''} onChange={event=>{
              const mediaId=event.target.value||null;
              onChoices(matrix=>({...matrix,offers:matrix.offers.map(row=>row.id===fixed.id?{...row,mediaId}:row)}));
            }}>
              <option value="">Cover photo</option>
              {photos.map(photo=><option key={photo.id} value={photo.id}>{photo.label}</option>)}
              {fixed.mediaId&&!photos.some(photo=>photo.id===fixed.mediaId)&&<option value={fixed.mediaId}>Saved photo</option>}
            </select>
          </label>}
        </div>}
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" checked={handmadeColour} onChange={event=>onChange('colour',withHandmadeColourNote(value('colour'),event.target.checked))} />
          Handmade: colour can vary slightly from the photo
        </label>
        <BuyersSee>{[colourAxis?.values.map(choice=>{
          const rows=offers.offers.filter(offer=>offer.included&&offer.selection[colourAxis.id]===choice.id);
          return choice.label + (rows.length&&rows.every(row=>offerCount(row.stockIntent)===0)?' (sold out)':'');
        }).join(', ') || colourNames, handmadeColour?handmadeColourNote:''].filter(Boolean).join(' · ') || 'Add a colour to preview it.'}</BuyersSee>
      </div>

      <div className={panelClass}>
        <h4 className="font-bold">Size</h4>
        <ChoiceModes names={['One size','Buyers choose a size']} active={sizeAxis?'choices':'single'}
          onChange={mode=>{
            if((mode==='choices')!==!!sizeAxis)onOpenOffers();
            else if(mode==='single'&&!text('size'))onChange('size','One size');
          }} />
        {field('size','Size')}
        {sizeAxis ? <div id="studio-sizeGuide" tabIndex={-1} className="min-w-0 space-y-2">
          <h5 className="text-sm font-semibold">Size chart</h5>
          {sizeValues.length ? <SizeMeasurements key={sizeAxis.id} rows={sizeValues.map(choice => ({
            id: choice.id, label: choice.label, value: sizeGuideEntry(sizeGuide, choice.label),
          }))} onChange={updates => onChange('sizeGuide', updates.reduce(
            (guide, row) => row.label ? updateSizeGuide(guide, row.label, row.value) : guide, sizeGuide,
          ))} /> : <button type="button" className="min-h-11 text-sm font-semibold underline" onClick={onOpenOffers}>
            Add sizes in Price &amp; stock
          </button>}
        </div> : null}
        <div id="studio-dimensions" tabIndex={-1} className="space-y-2">
          {!sizeAxis ? <SizeMeasurements key="one-size" rows={[{ id: 'one-size', value: value('dimensions') }]}
            onChange={([row]) => onChange('dimensions', row.value)} /> : null}
          <label className={labelClass}>Other measurements
            <textarea className={inputClass} rows={2} value={sizeAxis?value('dimensions'):dimensions.notes??''}
              placeholder={productDetailExample(examples,'dimensions')}
              onChange={event=>onChange('dimensions',sizeAxis?event.target.value:writeSizeMeasurements({...dimensions,notes:event.target.value}))} />
          </label>
        </div>
        <div id={!sizeAxis ? 'studio-sizeGuide' : undefined} tabIndex={!sizeAxis ? -1 : undefined} className="space-y-2">
          {field('fitDependent','Do buyers need to measure themselves?')}
          {text('fitDependent')==='yes'&&<label className={labelClass}>How to measure
            <input className={inputClass} placeholder="e.g. Measure around the widest part of your hand"
              value={sizeGuideEntry(sizeGuide,measuringGuideLabel)}
              onChange={event=>onChange('sizeGuide',updateSizeGuide(sizeGuide,measuringGuideLabel,event.target.value))} />
          </label>}
          <label className={labelClass}>Other size guide notes
            <textarea className={inputClass} rows={2} value={otherSizeNotes} placeholder={productDetailExample(examples,'sizeGuide')}
              onChange={event=>replaceSizeNotes(event.target.value)} />
          </label>
        </div>
        <BuyersSee><span className="whitespace-pre-line">{[text('size')||sizeLabels.join(', '),text('dimensions'),text('sizeGuide')].filter(Boolean).join('\n')||'Add a size or measurements to preview them.'}</span></BuyersSee>
      </div>

      <div className={panelClass}><h4 className="font-bold">Other specifications</h4>
        <div className={fieldGrid}>{field('variations','Other options')}{field('compatibility','Compatibility')}{field('specifications','Other specifications')}</div>
      </div>
      <div className={panelClass}><h4 className="font-bold">Power and safe use</h4>
        <div className={fieldGrid}>{field('power','Power, plug or battery')}{field('activeDevice','Is it an electronic device?')}{field('safetyInformation','Safe use')}</div>
      </div>
      <section className={panelClass} aria-label="Warranty"><h4 className="font-bold">Warranty</h4>
        <div className={fieldGrid}>
          {field('warrantyOffered','Is a warranty offered?')}
          {text('warrantyOffered') === 'yes' && warrantyDetails.map(([key, label]) => field(key, label))}
        </div>
      </section>
      <section className={panelClass} aria-label="Product dates"><h4 className="font-bold">Product dates</h4>
        <div className={fieldGrid}>
          {field('manufacturedAt','Made on')}{field('expiresAt','Use before')}
        </div>
        <p id={dateRangeId} className={reversedDates ? 'text-sm text-[#A8232E]' : mutedClass}
          role={reversedDates ? 'alert' : undefined}>{productDateOrderMessage}</p>
      </section>
      <div className={panelClass}><h4 className="font-bold">Brand and maker</h4>
        <div className={fieldGrid}>{field('brand','Brand')}{field('producer','Maker or producer')}{field('model','Model or item code')}</div>
      </div>
      <div className={panelClass}>{field('originStory','The story behind this product')}</div>
    </section>

    {children}
  </div>;
}
