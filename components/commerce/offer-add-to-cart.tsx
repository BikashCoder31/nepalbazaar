'use client';
import {useMemo,useState} from 'react';
import {notifyPublicCartStorage,usePublicCartStorage} from '@/hooks/use-public-cart-storage';
import {readPendingOfferCartAction,type PendingOfferCartAction} from '@/lib/cart/public-cart-reference';
import Link from 'next/link';
import { ShoppingBag } from 'lucide-react';
import {Button} from '@/components/ui/button';
import {useProductOfferSelection} from '@/components/catalog/product-offer-selection';
import {AddToCart, ProductBagLink, ProductQuantity} from './add-to-cart';
import type {OfferCartChoice} from '@/lib/cart/offer-cart';
type Pending=PendingOfferCartAction;
type OfferAddProps={productId:string;available:number;purchasable?:boolean;productPage?:boolean};
export function OfferAddToCart(props:OfferAddProps){return <ScopedOfferAddToCart key={props.productId} {...props}/>;}
function ScopedOfferAddToCart({productId,available,purchasable,productPage=false}:OfferAddProps){
 const context=useProductOfferSelection(),set=context?.set,selected=context?.selected,[quantity,setQuantity]=useState(1),[acknowledged,setAcknowledged]=useState<OfferCartChoice|null>(null),[pendingOverride,setPending]=useState<Pending|null|undefined>(undefined),[sending,setSending]=useState(false),key='hb:cart-add:'+productId;
 const raw=usePublicCartStorage(key),restored=useMemo(()=>readPendingOfferCartAction(raw,productId),[raw,productId]),pending=pendingOverride===undefined?restored:pendingOverride,hydrated=raw!==undefined;
 // A change dismisses the message permanently. Keep the receipt for Buy now and exact retries.
 const [notice, setNotice] = useState<{ choice: string; text: string } | null>(null);
 const choice = JSON.stringify([set?.versionId, set?.publicVersionId, selected?.id, selected?.pricePaisa, selected?.orderable, quantity]);
 if (notice && !pending && notice.choice !== choice) setNotice(null);
 const message = notice?.text;
 function setMessage(text: string) {
   setNotice(text ? { choice, text } : null);
 }
 function matchesChoice(input: OfferCartChoice) {
   return input.offerId === selected?.id && input.versionId === set?.versionId &&
     input.publicVersionId === set?.publicVersionId && input.pricePaisa === selected?.pricePaisa &&
     input.quantity === quantity;
 }
 function remember(action:Pending|null){setPending(action);context?.setBusy(Boolean(action));try{if(action)sessionStorage.setItem(key,JSON.stringify(action));else sessionStorage.removeItem(key);notifyPublicCartStorage(key);}catch{/* The in-memory receipt still prevents duplicate clicks. */}}
 async function submit(buyNow:boolean){if(sending)return;
  if(buyNow&&!pending&&acknowledged&&selected&&set&&matchesChoice(acknowledged)){setSending(true);context?.setBusy(true);try{const response=await fetch('/api/cart',{cache:'no-store'});if(!response.ok)throw new Error('The saved cart could not be confirmed.');const cart=await response.json() as {hasUnavailableItems:boolean;items:{offerId?:string;offerVersionId?:string;publicVersionId?:string|null;pricePaisa:number|null;quantity:number}[]};if(!cart.hasUnavailableItems&&cart.items.some(item=>item.offerId===selected.id&&item.offerVersionId===set.versionId&&item.publicVersionId===set.publicVersionId&&item.pricePaisa===selected.pricePaisa&&item.quantity>=quantity)){location.assign('/checkout');return;}setAcknowledged(null);setMessage('The saved selection changed. Review your cart before continuing.');}catch(error){setMessage(error instanceof Error?error.message:'The saved cart could not be confirmed.');}finally{setSending(false);context?.setBusy(false);}return;}
const action=pending??(selected&&set?{input:{productId,offerId:selected.id,versionId:set.versionId,publicVersionId:set.publicVersionId,pricePaisa:selected.pricePaisa,quantity,requestId:crypto.randomUUID()},buyNow,label:selected.selection.map(row=>`${row.name}: ${row.value}`).join(', ')||'Standard option'}:null);if(!action)return;remember(action);setSending(true);setMessage('');
  try{
   // Establish the anonymous identity before a possibly interrupted write response.
   const identity=await fetch('/api/cart',{cache:'no-store'});if(!identity.ok)throw new Error('The cart could not be confirmed. Your exact action is saved.');
   const response=await fetch('/api/cart',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(action.input)}),body=await response.json() as {error?:string;hasUnavailableItems?:boolean};
   if(!response.ok){if(response.status<500)remember(null);throw new Error(body.error??'The cart response could not be confirmed. Retry the saved action.');}
   remember(null);setAcknowledged(action.input);window.dispatchEvent(new Event('cart:updated'));if(action.buyNow&&!body.hasUnavailableItems){location.assign('/checkout');return;}
   setMessage(body.hasUnavailableItems ? 'Your selection is saved. Review the unavailable cart items before checkout.'
     : matchesChoice(action.input) ? 'Added to your cart.'
     : 'Your earlier choice is in the cart. Check your cart before adding more.');
  }catch(error){setMessage(error instanceof TypeError?'The response was interrupted. Retry the exact saved action.':error instanceof Error?error.message:'The response was interrupted. Retry the exact saved action.');}finally{setSending(false);}
 }
 if(!set)return purchasable?<AddToCart productId={productId} available={available} productPage={productPage}/>:productPage?null:<p className="mt-5 rounded-xl border bg-muted p-4 text-sm">This product is currently unavailable to order.</p>;
 if(!pending && !set.orderable) return <div className="mt-4 space-y-2">
   {!productPage && <p>This item can’t be ordered right now.</p>}
   <Link href="/shop" className="inline-flex min-h-11 items-center font-semibold underline">Browse other products</Link>
   {message && <output className="block text-sm">{message}</output>}
 </div>;
 const enabled=hydrated&&context?.hydrated&&selected?.orderable&&quantity<=selected.available&&quantity>=1&&quantity<=10;
 return <div data-form-id="commerce.add-to-cart" className="mt-5 space-y-3" aria-label="Purchase selected option">
  {productPage ? <div><label htmlFor="product-option-quantity" className="mb-2 block text-sm font-semibold">Quantity</label>
    <ProductQuantity id="product-option-quantity" value={quantity} maximum={Math.min(10,selected?.available??available)} disabled={sending||Boolean(pending)} onChange={setQuantity} />
  </div> : <label className="block text-sm font-medium">Quantity<input aria-label="Option quantity" type="number" min={1} max={Math.min(10,selected?.available??10)} value={quantity} onChange={event=>setQuantity(Number(event.target.value))} disabled={sending||Boolean(pending)} className="ml-3 w-20 rounded-lg border bg-background px-3 py-2"/></label>}
  {pending ? <>
    <p className="rounded-xl border bg-secondary/30 p-3 text-sm">Saved action: {pending.input.quantity} × {pending.label}. Its response may be unconfirmed.</p>
    <div data-product-mobile-add={productPage ? '' : undefined} className={productPage ? 'flex items-center gap-2' : undefined}>
      <Button className={productPage ? 'min-h-11 min-w-0 flex-1 rounded-xl bg-[#a8232e] text-white whitespace-normal hover:bg-[#8c1c27] md:h-12' : 'mt-2'} disabled={sending} onClick={()=>void submit(pending.buyNow)}>{sending?'Confirming…':'Retry exact cart action'}</Button>
      {productPage ? <ProductBagLink /> : null}
    </div>
  </> : <div className={productPage ? 'grid gap-3 md:flex md:flex-wrap' : 'flex flex-wrap gap-3'}>
    <div data-product-mobile-add={productPage && purchasable ? '' : undefined} className={productPage ? 'flex items-center gap-2 md:flex-1' : undefined}>
      <Button className={productPage ? 'min-h-11 min-w-0 flex-1 rounded-xl bg-[#a8232e] text-base text-white hover:bg-[#8c1c27] md:h-12' : undefined}
        disabled={!enabled||sending} onClick={()=>void submit(false)}>
        {productPage ? <ShoppingBag className="size-4" aria-hidden="true" /> : null}Add to cart
      </Button>
      {productPage ? <ProductBagLink /> : null}
    </div>
    <Button variant="outline" className={productPage ? 'min-h-11 rounded-xl px-4 md:h-12' : undefined} disabled={!enabled||sending} onClick={()=>void submit(true)}>Buy now</Button>
  </div>}
  {pending ? null : !selected?<p className="text-sm text-muted-foreground">Choose an available option first.</p>:!selected.orderable?<p className="text-sm">Try another option.</p>:quantity>selected.available?<p className="text-sm text-muted-foreground">The requested quantity is not currently available. Your quantity has been kept.</p>:null}
  {message?<output className="block text-sm">{message}</output>:null}
  {productPage ? null : <Link href="/cart" className="inline-flex min-h-11 items-center text-sm font-semibold text-primary underline">View cart</Link>}
 </div>;
}
