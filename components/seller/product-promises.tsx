import { useId } from 'react';
import { detailText, type ProductDetailAnswers, type ProductDetailKey } from '@/lib/products/category-fields';
import type { OfferMatrix } from '@/lib/products/offer-contracts';
import { canOfferExchange, exchangeAxes, exchangeOptions, needsExchangePolicy, policyChoice, policyChoices, productModes, type PolicyChoice, type ProductMode } from '@/lib/products/guided-product-options';
import { exchangeFields, exchangePairs, exchangeValues, exchangeVariantLabel, guaranteeFields, promiseLabels, warrantyFields } from '@/lib/products/product-promises';
import { ProductFieldStatus } from './product-guided-layout';

const control = 'w-full min-w-0 min-h-11 rounded-lg border border-[#D7C4A9] bg-white px-3 py-2 font-normal placeholder:text-muted-foreground';
const grid = 'grid min-w-0 gap-3 sm:grid-cols-2';
const label = 'grid min-w-0 content-start gap-1.5 font-semibold';
const hint = 'text-sm leading-5 text-[#46536F]';

type ExchangeProps = {
  answers: ProductDetailAnswers;
  matrix: OfferMatrix;
  mode: ProductMode;
  update: (key: ProductDetailKey, value: string | readonly string[]) => void;
  onPolicy: (value: PolicyChoice) => void;
  onOffers: () => void;
};

export function ProductPromises({ required, onMode, warning, ...props }: ExchangeProps & {
  required: ReadonlySet<string>;
  onMode: (mode: ProductMode) => void;
  warning: string;
}) {
  const { answers, mode, update, onOffers } = props;
  function choice(key: ProductDetailKey, title: string) {
    return <label className={label}>
      <span>{title}<ProductFieldStatus required={required.has(key)}/></span>
      <select id={'studio-' + key} aria-label={title} aria-required={required.has(key)} className={control}
        value={detailText(answers,key)} onChange={event => update(key,event.target.value)}>
        <option value="">Choose if offered</option>
        <option value="yes">Yes</option>
        <option value="no">No</option>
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
  return <>
  <section className="min-w-0 space-y-2 rounded-xl border border-[#E4DACA] p-4 text-sm sm:col-span-2">
    <label className={label} htmlFor="studio-productMode">What can buyers choose?</label>
    <select id="studio-productMode" aria-describedby="studio-productMode-help" className={control}
      value={mode} onChange={event => onMode(event.target.value as ProductMode)}>
      {Object.entries(productModes).map(([value, title]) => <option value={value} key={value}>{title}</option>)}
    </select>
    <p className={hint} id="studio-productMode-help">{{
      fixed: 'Add the colour and measurements in Step 4.',
      colour: 'Add colours in Step 3. Enter the fixed size in Step 4.',
      size: 'Add sizes in Step 3. Enter the fixed colour in Step 4.',
      both: 'Add the colours and sizes you sell in Step 3. Step 4 will use the same list.',
      other: 'Set up packs, designs or other choices in Step 3.',
    }[mode]}</p>
    {warning && <div role="alert" className="text-[#A8232E]">{warning}{' '}
      <button type="button" className="min-h-11 font-semibold underline" onClick={onOffers}>Go to Step 3</button>
    </div>}
  </section>
  <section aria-label="Returns, exchanges and cover" className="min-w-0 space-y-4 rounded-xl border border-[#E4DACA] p-4 text-sm sm:col-span-2">
    <div className="space-y-1">
      <h3 className="font-heading text-xl font-semibold">Returns, exchanges and cover</h3>
      <p className={hint}>Buyers can always report a wrong, damaged or faulty item.</p>
    </div>
    <ReturnPolicy {...props} guided/>
    <div className={grid}>{choice('warrantyOffered','Is a warranty offered?')}{choice('guaranteeOffered','Is a guarantee offered?')}</div>
    {answers.warrantyOffered === 'yes' && <fieldset className={grid}><legend className="mb-2 font-bold">Warranty</legend>{warrantyFields.map(text)}</fieldset>}
    {answers.guaranteeOffered === 'yes' && <fieldset className={grid}><legend className="mb-2 font-bold">Guarantee</legend>{guaranteeFields.map(text)}</fieldset>}
  </section>
  </>;
}

const policyQuestion = 'What do you allow if a buyer changes their mind?';
const shopPromise = 'Buyers can choose another product from your shop at the same price if it is in stock.';

export function ReturnPolicy({ answers, matrix, update, mode, onPolicy, onOffers, guided = false }: ExchangeProps & { guided?: boolean }) {
  const group = useId();
  const fixed = mode === 'fixed';
  const exchanges = answers.exchangeEligible === 'yes';
  const shop = answers.exchangeShopProduct === 'yes';
  const fields = exchangeAxes(matrix);
  const stale = needsExchangePolicy(answers, matrix);
  const selectedPolicy = stale ? '' : policyChoice(answers);
  const hintText = !fields.length
    ? selectedPolicy && exchanges ? shopPromise : 'If you allow exchanges, buyers can choose another product from your shop at the same price while it is in stock.'
    : 'Exchanges depend on stock. A different ' + (fields.length===1 ? (fields[0]==='exchangeSizes'?'size':'colour') : 'colour or size') + ' must have the same price and pack size.';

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
          <option value="all">All matching {title}</option>
          {values.length > 2 || subset ? <option value="pick">Choose {title}</option> : null}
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
  return <div className="min-w-0 space-y-2 text-sm sm:col-span-2">
    <div role="radiogroup" tabIndex={-1} id="studio-returnEligible" className="min-w-0 space-y-2 rounded-lg"
      aria-label={policyQuestion} aria-required={guided} aria-describedby={group + '-help'}>
      <p className="font-semibold">{policyQuestion}<ProductFieldStatus required={guided}/></p>
      <div className="grid min-w-0 grid-cols-2 gap-2">
        {Object.entries(policyChoices).map(([value, title]) => <label key={value}
          className={'flex min-h-11 min-w-0 cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-2 leading-5 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[#14213D] ' +
            (selectedPolicy === value ? 'border-[#14213D] bg-[#EEF3FA] font-semibold text-[#14213D]' : 'border-[#D7C4A9] bg-white')}>
          <input type="radio" name={group} value={value} checked={selectedPolicy === value} className="size-4 shrink-0 accent-[#14213D]"
            onChange={() => onPolicy(value as PolicyChoice)}/>
          <span className="min-w-0 wrap-anywhere">{title}</span>
        </label>)}
      </div>
    </div>
    <div className={hint} id={group + '-help'}>
      {stale && <p role="alert" className="font-semibold text-[#A8232E]">The old colour or size exchange no longer fits. Choose a policy above.</p>}
      <p>{hintText}</p>
      {!guided && <p>Changes apply to future orders. Buyers can always report a wrong, damaged or faulty item.</p>}
    </div>
    {exchanges && fields.length > 0 && <fieldset className="min-w-0 space-y-2">
      <legend className="font-semibold">Which exchanges do you allow?</legend>
      <div className={grid}>{fields.map(allowed)}</div>
      <label className="flex min-h-11 items-center gap-2 font-semibold">
        <input type="checkbox" className="size-5 shrink-0 accent-[#14213D]" id="studio-exchangeShopProduct"
          checked={shop} onChange={event => update('exchangeShopProduct',event.target.checked ? 'yes' : '')}/>
        Another product from my shop at the same price
      </label>
      {!shop && !fields.some(field => answers[field]) &&
        <p role="alert" className="text-[#A8232E]">Choose at least one exchange option or change your policy above.</p>}
      <ExchangeMatches answers={answers} matrix={matrix}/>
    </fieldset>}
    {!fixed && <button type="button" className="min-h-11 font-semibold text-[#A8232E] underline" onClick={onOffers}>
      Go to Price &amp; stock
    </button>}
  </div>;
}

export function ExchangeMatches({ answers, matrix }: Pick<ExchangeProps, 'answers' | 'matrix'>) {
  if (answers.exchangeEligible !== 'yes' || !exchangeAxes(matrix).some(field => answers[field])) return null;
  const pairs = exchangePairs(answers, matrix).filter(pair => pair.from);
  const fields = exchangeOptions(matrix);
  const simple = pairs.length === 2 && fields.length === 1 && pairs.every(pair => pair.to.length === 1);
  const matches = <ul aria-label="Exchange matches" className="space-y-1">
    {pairs.map(({ from, to }, index) => <li key={index} className="wrap-anywhere">
      <strong>{from}</strong> → {to.length ? to.join(', ') : 'No matching choice'}
    </li>)}
  </ul>;
  return <div className="min-w-0 space-y-1 rounded-lg bg-[#F8F5EE] p-3 text-sm">
    <p className="wrap-anywhere font-semibold">{simple
      ? 'Eligible ' + promiseLabels[fields[0]].toLowerCase() + ' · ' + exchangeValues(matrix, fields[0]).join(' and ')
      : 'Matching choices for a different ' + exchangeVariantLabel(answers)}</p>
    {!pairs.some(pair => pair.to.length) && <p className={hint}>{canOfferExchange(matrix)
      ? 'Choose two matching colours or sizes, or turn off colour and size exchanges.'
      : 'Add two colours or sizes with the same price and pack size, or turn off colour and size exchanges.'}</p>}
    {pairs.length > 6 ? <details><summary className="min-h-11 cursor-pointer py-3 font-semibold">Check all {pairs.length} choices</summary>{matches}</details> : matches}
  </div>;
}
