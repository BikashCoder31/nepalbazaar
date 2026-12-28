import { useState } from 'react';
import { sellerMoney } from '@/lib/seller/presentation';
import { draftCustomerPrice } from '@/lib/products/guided-offers';
import type { OfferMatrix } from '@/lib/products/offer-contracts';
import type { PricingMode } from '@/lib/products/price-additions';

type Match = {label:string; available:number};

export function ShopExchangePreview({ matrix, pricing, returnEligibility, productId, actorId }: {
  matrix: OfferMatrix; pricing: PricingMode; returnEligibility: string; productId?: string; actorId?: string;
}) {
  const [selected,setSelected] = useState<number>();
  const prices = new Map<number,string[]>();
  for (const offer of matrix.offers) {
    if (!offer.included || offer.browseOnly) continue;
    const price = draftCustomerPrice(offer.price,returnEligibility,pricing);
    if (!price) continue;
    const name = matrix.axes.map(axis=>axis.values.find(value=>value.id===offer.selection[axis.id])?.label).filter(Boolean).join(' / ');
    if (!prices.has(price)) prices.set(price,[]);
    if (name) prices.get(price)!.push(name);
  }
  const price = selected && prices.has(selected) ? selected : prices.keys().next().value ?? null;
  return <div className="min-w-0 space-y-2 rounded-lg bg-[#F8F5EE] p-3 text-sm">
    <p className="font-semibold">Exchanges in your shop</p>
    {prices.size>1 && <label className="grid min-w-0 gap-1">Check matches for
      <select aria-label="Check matches for" className="min-h-11 w-full min-w-0 rounded-lg border bg-white px-3 text-base"
        value={price??''} onChange={event=>setSelected(Number(event.target.value))}>
        {[...prices.keys()].map(amount=><option key={amount} value={amount}>{sellerMoney(amount)}</option>)}
      </select>
    </label>}
    {prices.size>1 && price && <p className="wrap-anywhere">{prices.get(price)?.join(', ')}</p>}
    <ShopMatches key={JSON.stringify([price,productId,actorId])} price={price} productId={productId} actorId={actorId}/>
  </div>;
}

// Changes to the price, listing or seller discard any previous result.
function ShopMatches({ price, productId, actorId }: {
  price: number | null; productId?: string; actorId?: string;
}) {
  const [result,setResult] = useState<Match[] | 'checking' | 'error' | null>(null);
  async function check() {
    if (!price) return;
    setResult('checking');
    const query = new URLSearchParams({exchangePrice:String(price)});
    if (productId) query.set('excludeProduct',productId);
    try {
      const response = await fetch('/api/seller/product-intakes/workspace?' + query, {
        cache:'no-store', headers:actorId ? {'X-Hastabazaar-Actor':actorId} : {},
      });
      if (!response.ok) throw new Error();
      const body = await response.json() as { matches?: Match[] };
      if (!Array.isArray(body.matches) || !body.matches.every(item =>
        typeof item.label === 'string' && Number.isSafeInteger(item.available) && item.available > 0)) throw new Error();
      setResult(body.matches);
    } catch {
      setResult('error');
    }
  }
  return <>
    <p>{price ? 'Buyers can swap this for another product priced at ' + sellerMoney(price) + '. We check stock again when they ask.'
      : 'Enter a price to check which products buyers can choose.'}</p>
    {price && <button type="button" className="min-h-11 font-semibold text-[#A8232E] underline"
      disabled={result==='checking'} onClick={check}>{result==='checking' ? 'Checking…' : 'Check matching products'}</button>}
    <div aria-live="polite">
      {result==='error' && <p>We couldn’t check your shop. Try again.</p>}
      {Array.isArray(result) && (result.length ? <ul className="list-disc space-y-1 pl-5">
        {result.map(({label,available},i)=><li className="wrap-anywhere" key={i}>{label} · {available} in stock</li>)}
      </ul> : <p>No match in stock right now. You can still offer exchanges if a match becomes available later.</p>)}
    </div>
  </>;
}
