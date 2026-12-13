'use client';

import { useEffect, useState } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { storefrontNavigation } from '@/lib/catalog/storefront-navigation';
import {
  homepageBannerPlacements, homepageBannerProductLimit, homepageBannerTypes,
  type HomepageBannerCampaign,
} from '@/lib/homepage/banner-campaign';

export type CategoryChoice = { id: string; nameEn: string; slug?: string };
export type OccasionChoice = { nameEn: string; slug: string };
type ProductChoice = { id: string; nameEn: string; tradingName: string };
const selectClass = 'min-h-11 w-full min-w-0 rounded-lg border bg-background px-3 text-sm';

export function bannerPages(occasions: readonly OccasionChoice[]) {
  return [
    ...storefrontNavigation,
    { href: '/sell#seller-application', label: 'Seller application' },
    { href: '/#occasions', label: 'Gifts on the homepage' },
    ...occasions.map(occasion => ({ href: '/shop?occasion=' + encodeURIComponent(occasion.slug), label: occasion.nameEn })),
  ];
}

function CategoryPicker({ id, label, optional = false, categories, value, onChange }: {
  id: string; label: string; optional?: boolean; categories: readonly CategoryChoice[];
  value?: string; onChange: (id?: string) => void;
}) {
  return <div className="space-y-2">
    <Label htmlFor={id}>{label}</Label>
    <select id={id} value={value ?? ''} className={selectClass} onChange={event => onChange(event.target.value || undefined)}>
      <option value="">{optional ? 'Any category' : 'Choose a category'}</option>
      {categories.map(category => <option key={category.id} value={category.id}>{category.nameEn}</option>)}
      {value && !categories.some(category => category.id === value) ? <option value={value}>Unavailable category</option> : null}
    </select>
  </div>;
}

function ProductPicker({ ids, onChange, id }: { ids: readonly string[]; onChange: (ids: string[]) => void; id: string }) {
  const [query, setQuery] = useState('');
  const [opened, setOpened] = useState(false);
  const [results, setResults] = useState<ProductChoice[]>([]);
  const [known, setKnown] = useState<Record<string, string>>({});
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const selected = new URLSearchParams(ids.map(value => ['id', value])).toString();
  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    async function readSavedProducts() {
      const response = await fetch('/api/admin/homepage/banner-products?' + selected, { signal: controller.signal });
      if (!response.ok) return;
      const { products }: { products: ProductChoice[] } = await response.json();
      if (!controller.signal.aborted) setKnown(current => ({ ...current, ...Object.fromEntries(products.map(product =>
        [product.id, product.nameEn + ' · ' + product.tradingName])) }));
    }
    void readSavedProducts().catch(() => { /* A saved selection can still be removed by position. */ });
    return () => controller.abort();
  }, [selected]);
  useEffect(() => {
    if (!opened) return;
    const controller = new AbortController();
    const search = async () => {
      setState('loading');
      try {
        const response = await fetch(`/api/admin/homepage/banner-products?${new URLSearchParams({ q: query })}`, { signal: controller.signal });
        if (!response.ok) throw new Error('Product search failed.');
        const { products }: { products: ProductChoice[] } = await response.json();
        if (controller.signal.aborted) return;
        setResults(products);
        setKnown(current => ({ ...current, ...Object.fromEntries(products.map(product => [product.id, product.nameEn])) }));
        setState('ready');
      } catch {
        if (!controller.signal.aborted) setState('error');
      }
    };
    const timer = window.setTimeout(() => void search(), 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [opened, query]);
  return <div className="space-y-2">
    {ids.length ? <ul aria-label="Selected products" className="flex flex-wrap gap-2">
      {ids.map((productId, index) => <li key={productId}>
        <Button type="button" variant="workspace-outline" size="workspace" onClick={() => onChange(ids.filter(item => item !== productId))}>
          Remove {known[productId] ?? `saved product ${index + 1}`}
        </Button>
      </li>)}
    </ul> : null}
    <details className="rounded-lg border p-3" onToggle={event => setOpened(event.currentTarget.open)}>
      <summary className="min-h-11 cursor-pointer content-center text-sm font-semibold">Choose products {ids.length ? `(${ids.length} selected)` : '(optional)'}</summary>
      <div className="space-y-2">
        <Label htmlFor={`${id}-search-products`}>Find a published product</Label>
        <Input id={`${id}-search-products`} value={query} placeholder="e.g. Dhaka zip pouch" maxLength={100} onChange={event => setQuery(event.target.value)} />
        {state === 'ready' ? <div className="max-h-60 overflow-auto">
          {results.map(product => <label key={product.id} className="flex min-h-11 items-center gap-2 border-b py-2 text-sm">
            <input type="checkbox" checked={ids.includes(product.id)} disabled={!ids.includes(product.id) && ids.length >= homepageBannerProductLimit}
              onChange={event => onChange(event.target.checked ? [...ids, product.id] : ids.filter(item => item !== product.id))} />
            <span>{product.nameEn} <span className="text-muted-foreground">· {product.tradingName}</span></span>
          </label>)}
          {results.length ? null : <p className="text-sm text-muted-foreground">No published products match.</p>}
        </div> : <output className="block text-sm text-muted-foreground">{state === 'loading' ? 'Finding products…' : 'Product search is unavailable. Try searching again.'}</output>}
      </div>
    </details>
  </div>;
}

export function HomepageBannerSettings({ id, campaign, categories, onChange }: {
  id: string; campaign: HomepageBannerCampaign; categories: readonly CategoryChoice[];
  onChange: (campaign: HomepageBannerCampaign) => void;
}) {
  const [customDates, setCustomDates] = useState(Boolean(campaign.startsOn || campaign.endsOn));
  const scheduled = campaign.type === 'sponsored' || customDates || Boolean(campaign.startsOn || campaign.endsOn);
  const update = (patch: Partial<HomepageBannerCampaign>) => onChange({ ...campaign, ...patch });
  return <fieldset className="min-w-0 space-y-4 rounded-xl border bg-[#f6f1e8] p-4">
    <legend className="px-2 font-semibold">Banner settings</legend>
    <div className="grid gap-4 md:grid-cols-2">
      <div className="space-y-2">
        <Label htmlFor={`${id}-banner-type`}>Banner type</Label>
        <select id={`${id}-banner-type`} className={selectClass} value={campaign.type}
          onChange={event => update({ type: event.target.value as HomepageBannerCampaign['type'] })}>
          {Object.entries(homepageBannerTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${id}-placement`}>Show on</Label>
        <select id={`${id}-placement`} className={selectClass} value={campaign.placement}
          onChange={event => update({ placement: event.target.value as HomepageBannerCampaign['placement'] })}>
          {Object.entries(homepageBannerPlacements).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </div>
      {campaign.placement === 'category' ? <CategoryPicker id={`${id}-placement-category`} label="Category page" categories={categories}
        value={campaign.placementCategoryId} onChange={placementCategoryId => update({ placementCategoryId })} /> : null}
      <div className="space-y-2">
        <Label htmlFor={`${id}-campaign-label`}>Campaign label (optional)</Label>
        <Input id={`${id}-campaign-label`} placeholder="e.g. Festival picks" value={campaign.label ?? ''} maxLength={60}
          onChange={event => update({ label: event.target.value })} />
        <p className="text-xs text-muted-foreground">Visible in Super Admin.</p>
      </div>
    </div>
    <div className="space-y-2">
      <Label htmlFor={`${id}-duration`}>How long should it stay live?</Label>
      {campaign.type === 'sponsored' ? <p id={`${id}-duration`} className="text-sm">Paid sponsorships require dates and display Sponsored to shoppers.</p>
        : <select id={`${id}-duration`} value={scheduled ? 'dates' : 'ongoing'} className={selectClass}
          onChange={event => {
            const useDates = event.target.value === 'dates';
            setCustomDates(useDates);
            if (!useDates) update({ startsOn: undefined, endsOn: undefined });
          }}>
          <option value="ongoing">Keep live until I remove it</option>
          <option value="dates">Set start and end dates</option>
        </select>}
    </div>
    {scheduled ? <div className="grid gap-4 sm:grid-cols-2">
      <div className="space-y-2"><Label htmlFor={`${id}-starts`}>Starts on (Nepal time)</Label>
        <Input id={`${id}-starts`} type="date" value={campaign.startsOn ?? ''} max={campaign.endsOn}
          onChange={event => update({ startsOn: event.target.value || undefined })} /></div>
      <div className="space-y-2"><Label htmlFor={`${id}-ends`}>Ends on (Nepal time)</Label>
        <Input id={`${id}-ends`} type="date" value={campaign.endsOn ?? ''} min={campaign.startsOn}
          onChange={event => update({ endsOn: event.target.value || undefined })} /></div>
    </div> : null}
    <div className="space-y-3 border-t pt-3">
      <h3 className="text-sm font-semibold">Show a collection</h3>
      <p className="text-sm text-muted-foreground">Choosing a category or products replaces the button’s page. If you choose both, shoppers see only selected products in that category. Empty collections stay hidden.</p>
      <CategoryPicker id={`${id}-destination-category`} label="Collection category (optional)" optional categories={categories}
        value={campaign.destinationCategoryId} onChange={destinationCategoryId => update({ destinationCategoryId })} />
      <ProductPicker id={id} ids={campaign.productIds ?? []} onChange={productIds => update({ productIds })} />
    </div>
  </fieldset>;
}
