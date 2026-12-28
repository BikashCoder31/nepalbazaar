'use client';

import { useEffect, useRef, useState } from 'react';
import { detailText, type ProductDetailAnswers, type ProductDetailKey } from '@/lib/products/category-fields';
import { productMode, setPolicyChoice } from '@/lib/products/guided-product-options';
import { productGiftOccasionIds } from '@/lib/products/gift-occasion-policy';
import { binaryDetails, correctedOffers, correctionIssue, policyKeys, separateDetails, type Correction, type OfferEdit } from '@/lib/products/requested-corrections';
import type { getProductIntakeReview } from '@/lib/products/intake-assistance';
import { ReturnPolicy } from '@/components/seller/product-promises';

type Review = Awaited<ReturnType<typeof getProductIntakeReview>>;
type Field = {
 id:string; label:string; group:string; value:string; key?:ProductDetailKey; offer?:{id:string;key:'price'|'sku'};
};
type Value = string | readonly string[];
const input='block min-h-11 w-full min-w-0 rounded-lg border border-[#c7b9a6] bg-white px-3 py-2 text-base';
const check='size-5 shrink-0 accent-[#14213d]';
const common=new Set(['nameEn','descriptionEn','materials','countryOfOrigin','policy','category','preparationDays']);
const policyFields=new Set<ProductDetailKey>(policyKeys);
const plain=(v:string)=>v==='yes'?'Yes':v==='no'?'No':v==='all'?'All':v;
const show=(value:Value|undefined)=>typeof value==='string'?plain(value):value?.join(', ')??'';

export function RequestedProductChanges({work,categories,blocked,send}:{
 work:Review;categories:readonly {id:string;nameEn:string}[];blocked:boolean;
 send:(patch:Correction,sourceNote:string)=>void;
}){
 const panel=useRef<HTMLDetailsElement>(null);
 useEffect(()=>{
  const openPanel=()=>{
   if(window.location.hash==='#product-corrections'&&panel.current){
    panel.current.open=true;
    panel.current.querySelector('summary')?.focus({preventScroll:true});
    panel.current.scrollIntoView({block:'start'});
   }
  };
  openPanel();
  window.addEventListener('hashchange',openPanel);
  return ()=>window.removeEventListener('hashchange',openPanel);
 },[]);
 const [values,setValues]=useState<Record<string,Value>>({});
 const [terms,setTerms]=useState<ProductDetailAnswers|null>(null);
 const [filter,setFilter]=useState('Common details');
 const [query,setQuery]=useState('');
 const [source,setSource]=useState('');
 const [confirmed,setConfirmed]=useState(false);
 const saved=work.snapshot;
 const model=work.categoryModel;
 const titles=new Map(model.groups.flatMap(group=>group.fields).map(f=>[f.key,f.label]));
 const photos=saved.mediaIds.flatMap(id=>work.uploads.filter(file=>file.id===id&&file.mimeType.startsWith('image/')));
 const rows:Field[]=[
  {id:'category',group:'Product',label:'Category',value:saved.categoryId??''},
  {id:'policy',group:'Returns and cover',label:'Returns and exchanges',value:''},
  ...model.groups.flatMap(group=>group.fields.filter(f=>!separateDetails.has(f.key)&&!policyFields.has(f.key)).map(f=>({
   id:f.key,key:f.key,label:f.label,group:group.id==='warranty'?'Returns and cover':group.label,value:detailText(saved.answers,f.key),
  }))),
 ];
 if(photos.length>1)rows.push({id:'cover',group:'Photos and discovery',label:'Main photo',value:photos[0].id});
 for(const [index,offer] of saved.offers.offers.entries())if(offer.included){
  const title=saved.offers.axes.map(axis=>axis.values.find(item=>item.id===offer.selection[axis.id])?.label).filter(Boolean).join(' / ')||'Option '+(index+1);
  for(const key of ['price','sku'] as const)rows.push({
   id:key+'-'+offer.id,group:'Prices and stock codes',label:(key==='price'?'Selling price in NPR':'Stock code')+' · '+title,
   value:offer[key],offer:{id:offer.id,key},
  });
 }
 const optionName=(row:Field,value:Value)=>{
  if(row.id==='category')return categories.find(item=>item.id===value)?.nameEn??(value?'Earlier category':'');
  if(row.id==='cover')return photos.find(file=>file.id===value)?.originalName??'';
  if(row.id==='occasionIds')return productGiftOccasionIds(value).map(id=>work.occasions.find(item=>item.id===id)?.nameEn??'Earlier occasion').join(', ');
  if(row.id==='policy')return [saved.answers.returnEligible?'Returns · '+show(saved.answers.returnEligible):'',
   saved.answers.exchangeEligible?'Exchanges · '+show(saved.answers.exchangeEligible):''].filter(Boolean).join(' · ');
  return show(value);
 };
 function select(row:Field,checked:boolean){
  setConfirmed(false);
  if(row.id==='policy')return setTerms(checked?saved.answers:null);
  const next={...values};
  if(checked)next[row.id]=row.key?saved.answers[row.key]??'':row.value;
  else delete next[row.id];
  setValues(next);
 }
 const isSelected=(row:Field)=>row.id==='policy'?!!terms:Object.hasOwn(values,row.id);
 const patch:Correction={},answers:ProductDetailAnswers={},edits=new Map<string,OfferEdit>();
 const changes:{row:Field;label:string;before:string;after:string}[]=[];
 const chosen=rows.filter(isSelected);
 for(const row of chosen){
  if(row.id==='policy'&&terms){
   for(const key of policyKeys){
    const before=saved.answers[key]??'',after=terms[key]??'';
    if(JSON.stringify(before)===JSON.stringify(after))continue;
    answers[key]=after;
    changes.push({row,label:key==='returnEligible'?'Allow returns?':titles.get(key)??row.label,before:show(before),after:show(after)});
   }
   continue;
  }
  const raw=values[row.id],value=typeof raw==='string'?raw.trim():raw;
  const before=row.key?saved.answers[row.key]??'':row.value;
  if(JSON.stringify(before)===JSON.stringify(value))continue;
  if(row.offer){
   const {key,id}=row.offer;
   edits.set(id,{...edits.get(id),id,[key]:String(value)});
  }else if(row.key)answers[row.key]=value;
  else if(row.id==='category')patch.categoryId=String(value);
  else if(row.id==='cover')patch.coverId=String(value);
  changes.push({row,label:row.label,before:optionName(row,before),after:optionName(row,value)});
 }
 if(Object.keys(answers).length)patch.answers=answers;
 if(edits.size)patch.offerEdits=[...edits.values()];
 const issue=changes.length?correctionIssue(saved,patch):'Choose a detail and enter the new value.';
 const blocker=issue||(source.trim().length<10?'Add a note of at least 10 characters.':!confirmed?'Check the details with the seller and tick the box.':'');
 const needle=query.trim().toLowerCase();
 const visible=rows.filter(row=>{
  if(isSelected(row))return false;
  if(needle)return (row.label+' '+row.group+' '+optionName(row,row.value)).toLowerCase().includes(needle);
  if(filter==='Common details')return common.has(row.id);
  if(filter==='Missing details')return !optionName(row,row.value);
  return filter==='All details'||filter===row.group;
 });
 function editor(row:Field){
  const value=values[row.id];
  const change=(after:Value)=>{setValues({...values,[row.id]:after});setConfirmed(false);};
  const props={'aria-label':'New '+row.label,className:input,value:showRaw(value),onChange:(e:{target:{value:string}})=>change(e.target.value)};
  if(row.id==='policy'&&terms){
   const update=(next:ProductDetailAnswers)=>{setTerms(next);setConfirmed(false);};
   return <ReturnPolicy answers={terms} matrix={correctedOffers(saved.offers,patch.offerEdits)} mode={productMode(saved.offers)}
    update={(key,v)=>update({...terms,[key]:v})} onPolicy={choice=>update(setPolicyChoice(terms,saved.offers,choice))}
    onOffers={()=>{setQuery('');setFilter('Prices and stock codes');document.getElementById('correction-fields')?.focus();}}/>;
  }
  if(row.id==='occasionIds'){
   const ids=productGiftOccasionIds(value);
   return <div className="flex flex-wrap gap-x-4">{work.occasions.map(o=><label className="flex min-h-11 items-center gap-2" key={o.id}>
    <input type="checkbox" className={check} checked={ids.includes(o.id)} onChange={e=>change(e.target.checked?[...ids,o.id]:ids.filter(id=>id!==o.id))}/>{o.nameEn}
   </label>)}{!work.occasions.length&&<p>No gift occasions are available.</p>}</div>;
  }
  const options=row.id==='category'?categories:row.id==='cover'?photos.map(file=>({id:file.id,nameEn:file.originalName})):
   row.key&&binaryDetails.has(row.key)?[{id:'yes',nameEn:'Yes'},{id:'no',nameEn:'No'}]:row.key==='condition'?[{id:'new',nameEn:'New'}]:null;
  if(options)return <select {...props}><option value="" disabled>Choose one</option>{options.map(item=><option key={item.id} value={item.id}>{item.nameEn}</option>)}</select>;
  if(row.id.startsWith('description')||row.value.length>110)return <textarea {...props} rows={4} maxLength={11990}/>;
  return <input {...props} type={['manufacturedAt','expiresAt'].includes(row.id)?'date':'text'}
   inputMode={row.offer?.key==='price'?'decimal':undefined} maxLength={row.offer?.key==='price'?16:row.offer?80:11990}/>;
 }
 function field(row:Field){
  const active=isSelected(row);
  return <div key={row.id} className={'min-w-0 rounded-lg border p-3 '+(active?'space-y-2 border-[#14213d] bg-[#f7f9fd]':'bg-white')}>
   <label className="flex min-h-11 cursor-pointer items-start gap-3">
    <input type="checkbox" className={check} aria-label={'Edit '+row.label} checked={active} onChange={e=>select(row,e.target.checked)}/>
    <span className="min-w-0"><strong className="block">{row.label}</strong>
     <span className={'text-[#46536f] '+(active?'whitespace-pre-wrap':'line-clamp-2')}>{optionName(row,row.value)||'Not added yet'}</span>
    </span>
   </label>
   {active&&editor(row)}
  </div>;
 }
 return <details ref={panel} id="product-corrections" className="min-w-0 scroll-mt-28 rounded-2xl border bg-card px-4 text-sm [overflow-wrap:anywhere] sm:px-5">
  <summary className="min-h-12 cursor-pointer py-4 text-base font-semibold">Correct product details</summary>
  <fieldset disabled={blocked} className="min-w-0 space-y-4 pb-5">
   <div><p className="font-semibold">{work.correctionShop} · {detailText(saved.answers,'nameEn')||'Product without a name'}</p>
    <p className="mt-1 text-[#46536f]">Select only the details the seller asked you to change. The seller checks them together before sending the product for review.</p></div>
   <div className="grid min-w-0 gap-3 sm:grid-cols-2">
    <label className="grid min-w-0 gap-1 font-semibold">Find a detail<input className={input+' font-normal'} type="search" placeholder="Try origin, size or price" value={query} onChange={e=>setQuery(e.target.value)}/></label>
    <label className="grid min-w-0 gap-1 font-semibold">Show details<select id="correction-fields" aria-label="Show details" value={needle?'All details':filter} className={input+' font-normal'} onChange={e=>{setQuery('');setFilter(e.target.value);}}>
     {[...new Set(['Common details','Missing details','All details',...rows.map(row=>row.group)])].map(group=><option key={group}>{group}</option>)}
    </select></label>
   </div>
   <div className={'grid min-w-0 gap-2 p-1 sm:grid-cols-2 '+(visible.length>8?'max-h-96 overflow-y-auto':'')}>{visible.map(field)}
    {!visible.length&&<p>No other details here. Try another group.</p>}</div>
   <p className="text-[#46536f]">Only the seller can add new photos and confirm stock. A price change still needs review.</p>
   {chosen.length>0&&<div className="space-y-3"><h3 className="font-semibold">Selected details</h3>{chosen.map(field)}</div>}
   {changes.length>0&&<section className="space-y-3 rounded-xl bg-[#f8f5ed] p-4">
    <h3 className="font-semibold">Check before sending</h3>
    {changes.map(({row,label,before,after})=><div key={label+row.id} className="border-t pt-2">
     <div className="flex flex-wrap items-center justify-between gap-1"><strong>{label}</strong>
      <button type="button" aria-label={'Undo '+label} className="min-h-11 underline" onClick={()=>select(row,false)}>Undo{row.id==='policy'?' policy':''}</button>
     </div>
     <div className="grid min-w-0 gap-2 sm:grid-cols-2">
      <p className="whitespace-pre-wrap"><span className="block text-[#46536f]">Saved</span>{before||'Not added yet'}</p>
      <p className="whitespace-pre-wrap"><span className="block text-[#46536f]">New</span>{after||'Remove this choice'}</p>
     </div>
    </div>)}
    <p>The listing and past orders stay as they are. Only the changes above go to the seller.</p>
   </section>}
   <label className="grid gap-1 font-semibold">What did the seller ask for?
    <textarea rows={2} className={input+' font-normal'} maxLength={1000} value={source} onChange={e=>{setSource(e.target.value);setConfirmed(false);}}/>
   </label>
   <p className="text-[#46536f]">The seller will see your note. Use at least 10 characters. Leave out private account details.</p>
   <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className={check} checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>I checked these changes with the seller.</label>
   {blocker&&<output className="block text-[#861923]">{blocker}</output>}
   <button type="button" className="min-h-11 rounded-xl bg-[#14213d] px-4 py-2 font-semibold text-white disabled:opacity-50" disabled={!!blocker}
    onClick={()=>send(patch,source.trim())}>Send corrections to seller</button>
  </fieldset>
 </details>;
}

function showRaw(value:Value|undefined){return typeof value==='string'?value:value?.join(', ')??'';}
