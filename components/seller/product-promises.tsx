import { detailText, type ProductDetailAnswers, type ProductDetailKey } from '@/lib/products/category-fields';
import type { OfferMatrix } from '@/lib/products/offer-contracts';
import { exchangeFields, exchangeValues, guaranteeFields, promiseLabels, warrantyFields } from '@/lib/products/product-promises';
import { ProductFieldStatus } from './product-guided-layout';

const control = 'w-full min-w-0 min-h-11 rounded-lg border border-[#D7C4A9] bg-white px-3 py-2 font-normal placeholder:text-muted-foreground';
const grid = 'grid min-w-0 gap-3 sm:grid-cols-2';
const label = 'grid min-w-0 content-start gap-1.5 font-semibold';
const hint = 'text-sm leading-5 text-[#46536F]';

export function ProductPromises({ answers, matrix, required, update }: {
  answers: ProductDetailAnswers; matrix: OfferMatrix; required: ReadonlySet<string>;
  update: (key: ProductDetailKey, value: string | readonly string[]) => void;
}) {
  function choice(key: ProductDetailKey, title: string) {
    const returns = key === 'returnEligible';
    return <label className={label}>
      <span>{title}<ProductFieldStatus required={required.has(key)}/></span>
      <select id={'studio-' + key} aria-label={title} aria-required={required.has(key)} className={control}
        value={detailText(answers,key)} onChange={event => update(key,event.target.value)}>
        <option value="" disabled={returns}>{returns ? 'Select return eligibility' : 'Choose if offered'}</option>
        <option value="yes">{returns ? 'Yes, returnable' : 'Yes'}</option>
        <option value="no">{returns ? 'No, not returnable' : 'No'}</option>
      </select>
    </label>;
  }
  function text(key: typeof warrantyFields[number] | typeof guaranteeFields[number]) {
    const example = {
      warrantyProvider:'Your shop name', warrantyDuration:'6 months', warrantyCoverage:'Loose stitching on the handles',
      warrantyTerms:'Contact Hastabazaar support with your order number', guaranteeDuration:'30 days',
      guaranteePromise:'We will replace the bag if a handle comes loose',
    }[key];
    const props = {id:'studio-' + key, 'aria-label':promiseLabels[key], 'aria-required':true, className:control,
      placeholder:'e.g. ' + example, value:String(answers[key] ?? ''),
      onChange:(event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => update(key,event.target.value)};
    return <label className={label} key={key}>
      <span>{promiseLabels[key]}<ProductFieldStatus required/></span>
      {key.endsWith('Duration') || key === 'warrantyProvider' ? <input {...props} maxLength={120}/> :
        <textarea {...props} maxLength={1500} rows={3}/>}
    </label>;
  }
  function allowed(key: typeof exchangeFields[number]) {
    const values = exchangeValues(matrix,key);
    const selected = answers[key];
    const subset: readonly string[] | null = Array.isArray(selected) ? selected : null;
    const title = promiseLabels[key].toLowerCase();
    return <div className="min-w-0 space-y-2" key={key}>
      <label className={label}>Eligible {title}
        <select id={'studio-'+key} className={control} value={subset ? 'pick' : selected ? 'all' : ''}
          onChange={event => update(key,event.target.value === 'pick' ? values : event.target.value)}>
          <option value="">No {title}</option>
          <option value="all">All {title}</option>
          {values.length > 1 || subset ? <option value="pick">Choose {title}</option> : null}
        </select>
      </label>
      {subset && <fieldset className="flex min-w-0 flex-wrap gap-2">
        <legend className={hint}>Pick at least two {title}.</legend>
        {values.map(value => <label key={value} className="flex min-h-11 min-w-0 items-center gap-2 rounded-lg border bg-white px-3">
          <input type="checkbox" className="size-4 shrink-0 accent-[#14213D]" checked={subset.includes(value)}
            onChange={event => update(key, event.target.checked ? [...subset, value] : subset.filter(v => v !== value))}/>
          <span className="wrap-anywhere">{value}</span>
        </label>)}
        {subset.some(value => !values.includes(value)) && <button type="button" className="min-h-11 text-[#A8232E] underline"
          onClick={() => update(key,subset.filter(value => values.includes(value)))}>Remove choices no longer sold</button>}
      </fieldset>}
    </div>;
  }
  return <section aria-label="Returns, exchanges and cover" className="min-w-0 space-y-4 rounded-xl border border-[#E4DACA] p-4 text-sm sm:col-span-2">
    <div className="space-y-1">
      <h3 className="font-heading text-xl font-semibold">Returns, exchanges and cover</h3>
      <p className={hint}>These choices help buyers decide. They can always report a wrong, damaged or faulty item.</p>
    </div>
    <div className={grid}>{choice('returnEligible','Return eligibility')}{choice('exchangeEligible','Allow exchanges?')}</div>
    {answers.exchangeEligible === 'yes' && <div className="space-y-2 rounded-lg bg-[#F8F5EE] p-3">
      <p className={hint}>Buyers can swap the same item at the same price. Add colours and sizes in Step 3. Come back here to limit which ones can be exchanged.</p>
      <div className={grid}>{exchangeFields.map(allowed)}</div>
    </div>}
    <div className={grid}>{choice('warrantyOffered','Is a warranty offered?')}{choice('guaranteeOffered','Is a guarantee offered?')}</div>
    {answers.warrantyOffered === 'yes' && <fieldset className={grid}><legend className="mb-2 font-bold">Warranty</legend>{warrantyFields.map(text)}</fieldset>}
    {answers.guaranteeOffered === 'yes' && <fieldset className={grid}><legend className="mb-2 font-bold">Guarantee</legend>{guaranteeFields.map(text)}</fieldset>}
  </section>;
}
