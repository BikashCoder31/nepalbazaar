'use client';
import { correctedOffers, withCover } from '@/lib/products/requested-corrections';
import Image from 'next/image';
import { sellerTaskTimestamp } from '@/lib/seller/task-presentation';
import Link from 'next/link';
import { ArrowLeft, Eye, Lightbulb, Plus, TriangleAlert, Upload } from 'lucide-react';
import { StepLine } from '@/components/ui/step-line';
import { WhoseTurn } from '@/components/ui/whose-turn';
import { calculatePriceGuidance, type PriceScenario } from '@/lib/products/price-guidance';
import { initialStockPlan, offerMoney, offerPackedWeightGrams, type OfferDraft, type OfferMatrix } from '@/lib/products/offer-contracts';
import { productPreviewPath } from '@/lib/products/preview-path';
import { sellerDate, sellerMoney } from '@/lib/seller/presentation';
import { phaseOneMarketplacePolicy } from '@/lib/marketplace/policy';
import { changeProductMode, policySummary, productMode, setPolicyChoice, syncExchangeChoices, type PolicyChoice, type ProductMode } from '@/lib/products/guided-product-options';
import { ExchangeMatches, ProductPromises, ReturnPolicy } from './product-promises';
import { ShopExchangePreview } from './shop-exchange-preview';
import { ProductReviewReadiness, productReadinessIssues, readinessChecks } from './product-review-readiness';
import { firstProductStep, flaggedPhotoNumber, groupProductStepIssues, guidedOfferControlId, isPendingCategoryPolicy, productSteps, requiredGuidedProductFields, stepForProductField } from '@/lib/products/guided-product-steps';
import { categoryProductDescriptionExample, generalProductDescriptionExample } from '@/lib/products/description-examples';
import { StartingStock, GuidedBottomBar, GuidedCheck, GuidedReadiness, GuidedStepBar, ProductFieldStatus } from './product-guided-layout';
import { GuidedProductDetails } from './guided-product-details';
import { GuidedStorefrontPreview } from './guided-storefront-preview';
import { productEntryExamples } from '@/lib/products/product-entry-examples';
import { maximumProductGiftOccasions, productGiftOccasionIds, type GiftOccasion } from '@/lib/products/gift-occasion-policy';
import { productIntakeCustomFields } from '@/lib/products/intake-form-fields';
import {ProductScopeBoundary} from '@/components/products/product-scope-boundary';
import {ProductReadAccessNotice} from '@/components/products/product-access-notice';
import {ProductLegacySource} from './product-legacy-source';
import {ProductPublicationOwner} from './product-publication-owner';
import {publicPublicationSnapshot} from '@/lib/products/publication-view';
import {ProductIntakeHistory} from './product-intake-history';
import {ProductIntakeQuestions,ProductIntakeQuestionSummary} from './product-intake-questions';
import {usePublishedFormConfig} from '@/components/forms/form-config-client';
import {fieldDisplay} from '@/components/forms/configured-fields';
import {useCallback,useEffect,useRef,useState} from 'react';
import {CategoryDetailGroups} from './category-detail-groups';
import {VariantEditor} from './variant-editor';
import {PriceProfitPreview} from './price-profit-preview';
import {ProductIntakePreview} from './product-intake-preview';
import {ProductIntakePhotoPreview} from './product-intake-photo-preview';
import {canPreviewProductVideo,ProductIntakeVideoPreview} from './product-intake-video-preview';
import {ProductGiftOccasions} from './product-gift-occasions';
import { draftOfferPrices, guidedStockCount, isPackSize, offerCount } from '@/lib/products/guided-offers';
import { optionDetailNames, renameSizeGuideEntries } from '@/lib/products/guided-product-details';
import {GuidedProductPhoto} from './guided-product-photo';
import {GuidedProductOffers} from './guided-product-offers';
import {ListingAiAssistant} from './listing-ai-assistant';
import {ProductHelpRequest} from './product-help-request';
import {useProductIntake,type ProductWorkspace} from './use-product-intake';
import {detailText,productDetailGroups,type CategoryDetailModel,type ProductDetailKey} from '@/lib/products/category-fields';
import type {IntakeSnapshot} from '@/lib/products/intake-workspace';
import {maximumProductSubmissionBytes,productFileIssue,productFileSize,productMediaLimitIssue,productUploadMessage} from '@/lib/products/intake-media-limits';
import {ProductWeightFields,productWeightIssues} from './product-weight-fields';
import type { DeliveryRates } from '@/lib/checkout/delivery-rates';

type Choice={id:string;nameEn:string};
type UploadJob={requestId:string;file:File;cover:boolean;draftId:string|null;state:'waiting'|'uploading'|'ready'|'failed'|'invalid';message:string;mediaId?:string;replaces?:string;kind?:'photo'|'video'};
const inputClass='min-h-11 min-w-0 w-full rounded-lg border border-[#D7C4A9] bg-white px-3 py-2';
const buttonClass='min-h-11 rounded-lg border border-[#D7C4A9] px-4 py-2 text-sm font-semibold disabled:opacity-50';
const panelClass='min-w-0 space-y-4 rounded-[0.9rem] border border-[#E4DACA] bg-white p-4 sm:p-5';
const isPhoto = (file: { mimeType: string }) => file.mimeType.startsWith('image/');
function removeOrReplaceMedia(draft: IntakeSnapshot, id: string, replacement: string | null): IntakeSnapshot {
  const attached = draft.mediaIds.includes(id);
  return {
    ...draft,
    mediaIds: draft.mediaIds.flatMap(mediaId => mediaId === id ? replacement ? [replacement] : [] : [mediaId]),
    removedMediaIds: [...new Set([...(draft.removedMediaIds ?? []), id])],
    offers: { ...draft.offers, offers: draft.offers.offers.map(offer =>
      offer.mediaId === id ? { ...offer, mediaId: attached ? replacement : null } : offer) },
  };
}
function photoCount(snapshot: IntakeSnapshot, files: ProductWorkspace['uploads']) {
  return files.filter(file=>file.state==='ready'&&isPhoto(file)&&snapshot.mediaIds.includes(file.id)).length;
}
function initialProductStep(initial: ProductWorkspace | null, category: CategoryDetailModel, guided: boolean) {
  if (!guided || !initial) return 0;
  if (initial.case) return productSteps.length - 1;
  return firstProductStep(groupProductStepIssues(productReadinessIssues(initial, category, initial, true),
    photoCount(initial, initial.uploads), initial.offers,
    { categoryStatus: category.status, returnEligibility: detailText(initial.answers, 'returnEligible'),
      delivery:{mode:detailText(initial.answers,'madeToOrder'),days:detailText(initial.answers,'preparationDays')} }));
}
const hiddenProductDetails = ['nameNe', 'descriptionNe', 'condition'] as const;
const primaryDetailInputs: Readonly<Record<string, string>> = {
  category: 'intake-categoryId',
  nameNe: 'intake-nameEn',
  descriptionNe: 'intake-descriptionEn',
};
const studioProductFacts = [...hiddenProductDetails, 'returnEligible', 'exchangeEligible', 'exchangeShopProduct', 'exchangeColours', 'exchangeSizes'] as const;
function syncGuidedPackQuantity(snapshot: IntakeSnapshot): IntakeSnapshot {
 const first=snapshot.offers.offers.find(row=>row.included);
 if(!first)return snapshot;
 const current=detailText(snapshot.answers,'packQuantity');
 const packQuantity=first.baseUnit==='piece'?first.unitsPerOffer:current||'1';
 return current===packQuantity?snapshot:{...snapshot,answers:{...snapshot.answers,packQuantity}};
}
function display(value:unknown){if(value===undefined||value===null||value==='')return 'Not provided';return typeof value==='string'?value:JSON.stringify(value,null,2);}
function SnapshotComparison({before,after,categories=[],uploads=[],proposed=false}:{before:IntakeSnapshot;after:IntakeSnapshot;categories?:readonly Choice[];uploads?:readonly {id:string;originalName:string}[];proposed?:boolean}){
 const entries=[...new Set([...Object.keys(before.answers),...Object.keys(after.answers)])].filter(key=>JSON.stringify(before.answers[key as ProductDetailKey])!==JSON.stringify(after.answers[key as ProductDetailKey]));
 const label=(key:string)=>productDetailGroups.flatMap(group=>group.fields).find(field=>field.key===key)?.label??'Product detail',heading=proposed?'Proposed changes':'Your entries';
 const offers=(value:IntakeSnapshot)=>value.offers.offers.map((row,index)=><li key={row.id} className="space-y-1 rounded border p-2"><p className="font-medium">Offer {index+1} · {value.offers.axes.map(axis=>axis.values.find(choice=>choice.id===row.selection[axis.id])?.label??'Choice not provided').join(' · ')||'No options'}</p><p>Entered selling price: {row.price||'Not provided'} · Original price: {row.compareAt||'Not provided'}</p><p>Physical amount: {row.unitsPerOffer||'Not provided'} {row.baseUnit} · Draft quantity: {row.stockIntent||'Not provided'}</p><p>Packed weight · {offerPackedWeightGrams(row,value.packedWeightGrams)??"—"} g{row.packedWeightGrams==null?" (shared)":""}</p><p>Seller stock code: {row.sku||'Not provided'} · {row.included?'Included':'Excluded'}{row.browseOnly?' · Browse only':''}</p></li>);
 return <div className="space-y-3 text-sm">{before.packedWeightGrams!==after.packedWeightGrams&&<p>Shared packed weight · {before.packedWeightGrams??"—"} g → {after.packedWeightGrams??"—"} g</p>}{before.categoryId!==after.categoryId&&<p>Category: {categories.find(item=>item.id===before.categoryId)?.nameEn??'Not established'} → {categories.find(item=>item.id===after.categoryId)?.nameEn??'Not established'}</p>}{entries.map(key=><div key={key} className="grid gap-2 rounded border p-3 sm:grid-cols-2"><div><p className="font-medium">{proposed?'Current draft':'Saved'} · {label(key)}</p><p className="whitespace-pre-wrap break-words">{display(before.answers[key as ProductDetailKey])}</p></div><div><p className="font-medium">{heading} · {label(key)}</p><p className="whitespace-pre-wrap break-words">{display(after.answers[key as ProductDetailKey])}</p></div></div>)}{JSON.stringify(before.offers)!==JSON.stringify(after.offers)&&<details className="rounded border p-3"><summary>Compare offers and prices</summary><div className="mt-3 grid gap-3 sm:grid-cols-2"><div><p className="mb-2 font-medium">{proposed?'Current draft':'Saved'}</p><ul className="space-y-2">{offers(before)}</ul></div><div><p className="mb-2 font-medium">{heading}</p><ul className="space-y-2">{offers(after)}</ul></div></div></details>}{JSON.stringify(before.mediaIds)!==JSON.stringify(after.mediaIds)&&<div className="rounded border p-3"><p>Saved attachments: {before.mediaIds.map(id=>uploads.find(file=>file.id===id)?.originalName??'Earlier uploaded file').join(', ')||'None'}</p><p>{heading}: {after.mediaIds.map(id=>uploads.find(file=>file.id===id)?.originalName??'Uploaded file').join(', ')||'None'}</p></div>}{JSON.stringify(before.formContext)!==JSON.stringify(after.formContext)&&<div className="space-y-2 rounded border p-3"><p>Saved additional answers</p><ProductIntakeQuestionSummary context={before.formContext}/><p>{heading}</p><ProductIntakeQuestionSummary context={after.formContext}/></div>}{(['originEvidenceReference','licenceReference','note'] as const).filter(key=>before.privateReview[key]!==after.privateReview[key]).map(key=><div key={key} className="rounded border p-3"><p className="font-medium">{key==='originEvidenceReference'?'Origin evidence reference':key==='licenceReference'?'Product licence reference':'Product-review note'}</p><p className="whitespace-pre-wrap break-words">Saved: {before.privateReview[key]||'Not provided'}</p><p className="whitespace-pre-wrap break-words">{heading}: {after.privateReview[key]||'Not provided'}</p></div>)}</div>;
}
export function ProductIntakeWorkspace(props:Parameters<typeof ProductIntakeWorkspaceBody>[0]){return <ProductScopeBoundary workspace="seller" key={JSON.stringify([props.actorId??props.initial?.actorId??'current',props.initial?.id??'new'])} actorId={props.actorId??props.initial?.actorId??null}><ProductIntakeWorkspaceBody {...props}/></ProductScopeBoundary>;}
function ProductIntakeWorkspaceBody({categories:initialCategories,occasions,materialSuggestions=[],initial=null,initialCategoryModel,initialOfferId,actorId,studio=false,pricing,launchPricing=false,profitHelperEnabled=false,listingAiEnabled=false,tradingName,sellerId,deliveryRates=null,packedWeightAvailable=false,maxPackedWeightGrams,guided=false,returnWindowDays=phaseOneMarketplacePolicy.value.returns.generalRequestWindowDays,returnPolicyEnabled=phaseOneMarketplacePolicy.value.returns.changeOfMindEnabled}:{categories:readonly Choice[];occasions:readonly Choice[];materialSuggestions?:readonly string[];initial?:ProductWorkspace|null;initialCategoryModel:CategoryDetailModel;initialOfferId?:string;actorId?:string;studio?:boolean;pricing?:PriceScenario|null;launchPricing?:import('../../lib/products/price-additions').PricingMode;profitHelperEnabled?:boolean;listingAiEnabled?:boolean;tradingName?:string|null;sellerId?:string;deliveryRates?:DeliveryRates|null;packedWeightAvailable?:boolean;maxPackedWeightGrams?:number|null;guided?:boolean;returnWindowDays?:number;returnPolicyEnabled?:boolean}){
 const publishedForm=usePublishedFormConfig('seller.product-submission'),nameDisplay=fieldDisplay(publishedForm.config,'nameEn'),descriptionDisplay=fieldDisplay(publishedForm.config,'descriptionEn');
 const actor=actorId??initial?.actorId,actorHeaders:Record<string,string>=actor?{'X-Hastabazaar-Actor':actor}:{};
 const [refreshedCategories,setRefreshedCategories]=useState<readonly Choice[] | null>(null);
 const categories=refreshedCategories??initialCategories;
 const categoryListRequest=useRef<AbortController|null>(null);
 const editor=useProductIntake(initial,actorId??initial?.actorId,guided),[step,setStep]=useState(()=>initialProductStep(initial,initialCategoryModel,guided)),[requestedField,setRequestedField]=useState<{key:ProductDetailKey;token:number}|null>(null),[category,setCategory]=useState(initialCategoryModel),[categoryMessage,setCategoryMessage]=useState(''),[selectedOffer,setSelectedOffer]=useState(initialOfferId??initial?.offers.offers[0]?.id??''),[photoOffer,setPhotoOffer]=useState<string|null>(null),[uploads,setUploads]=useState<UploadJob[]>([]),[help,setHelp]=useState<ProductWorkspace|null>(null),[message,setMessage]=useState(''),[operating,setOperating]=useState(false),[pendingAction,setPendingAction]=useState<Record<string,unknown>|null>(null);
 const [skippedPhotos,setSkippedPhotos]=useState<string[]>([]);
 const [choosingOther,setChoosingOther]=useState(false);
 const [modeWarning,setModeWarning]=useState('');
 const [stepError,setStepError]=useState<string|null>(null);
 const [addedOccasions,setAddedOccasions]=useState<GiftOccasion[]>([]);
 const guidedHeading=useRef<HTMLHeadingElement>(null);
 const guidedPhotoInput=useRef<HTMLInputElement>(null);
 const replacementPhotoInput=useRef<HTMLInputElement>(null);
 const replacementTarget=useRef<string|null>(null);
 const coverIntent=useRef<string|null>(null),uploading=useRef(new Set<string>()),actionFlight=useRef(false),helpSection=useRef<HTMLDivElement>(null),photosSection=useRef<HTMLElement>(null),offersSection=useRef<HTMLDivElement>(null);
 const savedMode=productMode(editor.draft.offers);
 const mode=choosingOther&&savedMode==='fixed'?'other':savedMode;
 const draft=editor.draft,offer=draft.offers.offers.find(row=>row.id===selectedOffer)??draft.offers.offers.find(row=>row.included)??draft.offers.offers[0];
 // A confirmed upload may arrive before the refreshed list. Keep that video visible in the meantime.
 const serverUploads=[...(editor.saved?.uploads??[])];
 for(const job of uploads){
  if(job.kind==='video'&&job.state==='ready'&&job.mediaId&&draft.mediaIds.includes(job.mediaId)&&!serverUploads.some(file=>file.id===job.mediaId)){
   serverUploads.push({id:job.mediaId,mimeType:job.file.type,sizeBytes:job.file.size,originalName:job.file.name,
    requestId:job.requestId,state:'ready',completedAt:null});
  }
 }
 const selectedCategory=categories.find(choice=>choice.id===draft.categoryId);
 const examples=productEntryExamples(selectedCategory?.nameEn);
 const descriptionExample=categoryProductDescriptionExample(selectedCategory?.nameEn)
  ?? (descriptionDisplay?.placeholder?.trim() || generalProductDescriptionExample);
 const categoryModel=category.categoryId===draft.categoryId?category:{...category,categoryId:draft.categoryId,status:'unknown' as const,contract:null,groups:productDetailGroups.map(group=>({...group,recommended:false}))};
 const draftCategoryStatus=categoryModel.status==='unknown'&&selectedCategory
  ? 'unmapped' : categoryModel.status;
 const weightIssues=packedWeightAvailable?productWeightIssues(draft,maxPackedWeightGrams):[];
 const invalidWeight=!!draft.invalidPackedWeight||!!draft.invalidChoiceWeights;
 const weightIssue=weightIssues.find(issue=>issue.offerId&&draft.invalidChoiceWeights?.[issue.offerId])??weightIssues[0];
 const packedWeightField=packedWeightAvailable?<ProductWeightFields draft={draft}
  maxGrams={maxPackedWeightGrams} highlightMissing={stepError===weightIssue?.reason}
  example={'e.g. '+examples.weight} onChange={edit=>{setStepError(null);editor.change(edit);}}/>:null;
 const checks=readinessChecks(draft,categoryModel,editor.saved,!editor.dirty);
 const photos=photoCount(draft,serverUploads);
 const uploadingPhotos=uploads.some(job=>job.file.type.startsWith('image/')&&['waiting','uploading'].includes(job.state));
 const removedMedia=new Set(draft.removedMediaIds);
 const attachedFiles=serverUploads.filter(file=>file.state==='ready'&&draft.mediaIds.includes(file.id));
 const attachedBytes=attachedFiles.reduce((total,file)=>total+file.sizeBytes,0);
 const attachedVideos=attachedFiles.filter(file=>file.mimeType==='video/mp4').length;
 const videoPending=uploads.some(job=>job.kind==='video'&&['waiting','uploading'].includes(job.state));
 const pendingUpload=uploads.some(job=>job.state==='waiting'||job.state==='uploading');
 const waitForUpload='Wait for your photos and video to finish uploading before you send or leave.';
 const activeJobs=uploads.filter(job=>(!job.replaces||!removedMedia.has(job.replaces))&&!serverUploads.some(file=>file.requestId===job.requestId&&removedMedia.has(file.id)));
 const failedUpload=activeJobs.find(job=>job.state==='failed');
 const videoRetry=uploads.some(job=>job.kind==='video'&&job.state==='failed'&&(!job.replaces||!removedMedia.has(job.replaces)));
 const uploadProblems=uploads.filter(job=>job.state==='invalid'&&(!job.replaces||!removedMedia.has(job.replaces)));
 const firstInvalid=uploadProblems[0];
 const mediaProblem=editor.mediaError??(firstInvalid?`${firstInvalid.file.name} — ${firstInvalid.message}`:
  failedUpload?`${failedUpload.file.name} — Retry this file or leave it out.`:null);
 const videoError=uploadProblems.find(job=>job.kind==='video');
 const photoFiles=new Map(uploads.flatMap(job=>job.mediaId&&job.state==='ready'?[[job.mediaId,job.file] as const]:[]));

 const stepIssues=guided?groupProductStepIssues(productReadinessIssues(draft,categoryModel,editor.saved,!editor.dirty),photos,draft.offers,
  { categoryStatus: draftCategoryStatus, returnEligibility: detailText(draft.answers, 'returnEligible'),
    delivery:{mode:detailText(draft.answers,'madeToOrder'),days:detailText(draft.answers,'preparationDays')} }):[];
 if(guided){
  stepIssues[3].unshift(...weightIssues);
  if(mediaProblem)stepIssues[0].unshift({field:'coverImage',code:'invalid',reason:mediaProblem});
  else if(pendingUpload)stepIssues[0].unshift({field:'coverImage',code:'missing',reason:waitForUpload});
  if(stepIssues[2].some(issue=>issue.field==='price'&&issue.offerId)){
   stepIssues[2]=stepIssues[2].filter(issue=>issue.field!=='price'||issue.offerId||!['missing','invalid'].includes(issue.code));
  }
 }
 const requiredFields=requiredGuidedProductFields(categoryModel,draft.answers);
 const readyToSend=stepIssues.every(issues=>issues.length===0);
 const sellingPaisa=offer?offerMoney(offer.price):null;
 const redesigned=guided&&step>=2;
 const returnEligibility=detailText(draft.answers,'returnEligible');
 const guidedPrices=redesigned&&offer?.included?draftOfferPrices(offer.price,returnEligibility,launchPricing,pricing):null;
 const customerPrice=guidedPrices?.customerPays??null;
 const draftStock=offerCount(offer?.stockIntent??'');
 const estimate=sellingPaisa&&pricing?calculatePriceGuidance({sellingPaisa,scenario:pricing,costPaisa:null,targetPaisa:null,deductions:[]}):null;
 const latestReview=editor.saved?.case?.state==='waiting_seller'?editor.saved.activity.find(event=>event.note&&event.kind!=='received'):undefined;
 const observed=editor.saved?.legacy?.observed;
 const legacyNote=!editor.saved?.case&&observed&&['needs_changes','rejected'].includes(String(observed.status))&&typeof observed.review_note==='string'?observed.review_note:null;
 const changeNote=editor.saved?.proposal?.sourceNote||latestReview?.note||legacyNote;
 const changeDate=editor.saved?.proposal?.createdAt??latestReview?.createdAt??(legacyNote&&typeof observed?.updated_at==='number'?observed.updated_at:null);
 const targetField=changeNote?productDetailGroups.flatMap(group=>group.fields).find(field=>changeNote.toLocaleLowerCase().includes(field.label.toLocaleLowerCase()))?.key:undefined;
 const photoCorrection=flaggedPhotoNumber(changeNote??'');
 const flaggedPhoto=photoCorrection?editor.saved?.submitted?.snapshot.mediaIds.filter(id=>serverUploads.some(file=>file.id===id&&isPhoto(file)))[photoCorrection-1]:undefined;
 const caseState=editor.saved?.case?.state;
 const inReview=caseState==='submitted'||(caseState==='in_review'&&editor.saved?.case?.firstCompleteAt!=null)||caseState==='ready_for_decision';
 const reviewedVersionInShop=!!editor.saved?.publication?.currentVersionId&&caseState==='resolved'&&!editor.dirty;
 // A seller may ask for help with this same draft before sending it for approval.
 // Only a saved review request tells us the team has the product for review.
 const awaitingResponse=caseState==='details_needed'||(caseState==='in_review'&&!inReview);
 const awaitingCategoryReview=awaitingResponse&&editor.saved?.categoryReviewPending===true;
 const helpRequested=awaitingResponse&&!awaitingCategoryReview;
 const helpReply=helpRequested&&editor.saved?.activity[0]?.kind==='triaged'?editor.saved.activity[0].note:undefined;
 const sent=(inReview||awaitingCategoryReview)&&!editor.dirty&&editor.saved?.case?.versionId===editor.saved?.versionId;
 // The combined action confirms only the exact saved counts shown on Check & send.
 const firstProduct=guided&&!editor.saved?.legacy&&!editor.saved?.publication;
 const firstCounts=firstProduct&&!sent&&step===4&&readyToSend&&editor.saved?.versionId&&!editor.dirty
  &&(editor.saved.guidance.reviewReady||editor.saved.category.status==='unmapped')
  ?initialStockPlan(editor.saved.offers):null;
 const stockWasConfirmed=sent&&editor.saved?.activity.some(event=>event.confirmedInitialStock);
 const offerId=offer?.id;useEffect(()=>{if(!offerId)return;const url=new URL(window.location.href);url.searchParams.set('offer',offerId);window.history.replaceState(window.history.state,'',url);},[offerId]);
 const updateAnswer=(key:ProductDetailKey,value:string|readonly string[])=>{
  if(guided)setStepError(null);
  editor.change(old=>({...old,answers:{...old.answers,[key]:value}}));
 };
 const updatePolicy=(value:PolicyChoice)=>{
  setStepError(null);
  editor.change(old=>({...old,answers:setPolicyChoice(old.answers,old.offers,value)}));
 };
 async function addGiftOccasion(name:string,requestId:string){
  const response=await fetch('/api/seller/product-intakes/workspace',{method:'POST',headers:{'Content-Type':'application/json',...actorHeaders},
   body:JSON.stringify({action:'add_gift_occasion',name,requestId,expectedRevision:null})});
  const result=await response.json() as GiftOccasion&{error?:string};
  if(response.status===401||response.status===403)editor.denyAccess();
  if(!response.ok||typeof result.id!=='string'||typeof result.nameEn!=='string'){
   throw new Error(result.error??'The gift occasion could not be saved. Try again.');
  }
  setAddedOccasions(old=>[...old.filter(row=>row.id!==result.id),result]);
  editor.change(old=>{
   const ids=productGiftOccasionIds(old.answers.occasionIds);
   if(ids.length>=maximumProductGiftOccasions||ids.includes(result.id))return old;
   return {...old,answers:{...old.answers,occasionIds:[...ids,result.id]}};
  });
  return {...result,selected:productGiftOccasionIds(editor.getCurrent().draft.answers.occasionIds).includes(result.id)};
 }
 function updateOffer(key: 'price'|'compareAt'|'stockIntent', value: string) {
  if(guided)setStepError(null);
  editor.change(old=>{
   if(offer)return {...old,offers:{...old.offers,offers:old.offers.offers.map(row=>row.id===offer.id?{...row,[key]:value}:row)}};
   const first:OfferDraft={id:crypto.randomUUID(),selection:{},price:'',compareAt:'',sku:'',mediaId:null,stockFamilyKey:crypto.randomUUID(),
     baseUnit:'piece',unitsPerOffer:'1',included:true,browseOnly:false,stockIntent:'',[key]:value};
   return {...old,offers:{...old.offers,offers:[first]}};
  });
 }
 function chooseProductMode(nextMode:ProductMode) {
  setStepError(null);
  setModeWarning('');
  if(nextMode==='other'){
   if(draft.offers.axes.length)moveGuided(2);
   else setChoosingOther(true);
   return;
  }
  const next=changeProductMode(editor.getCurrent().draft.offers,nextMode);
  if(!next){
   setModeWarning('Your prices and stock are unchanged. In Step 3, use Remove choice on the extra versions first.');
   return;
  }
  setChoosingOther(false);
  updateGuidedOffers(()=>next);
 }
 function editOptions(){moveGuided(1,{field:'productMode',reason:''});}
 function updateGuidedOffers(edit:(current:OfferMatrix)=>OfferMatrix) {
  setModeWarning('');
  setStepError(null);
  editor.change(old=>{
   const offers=edit(old.offers);
   const facts=syncExchangeChoices(old.answers,offers);
   const stock=guidedStockCount(offers);
   if(stock!==guidedStockCount(old.offers))facts.inventoryQuantity=stock===null?'':String(stock);
   for(const key of ['colour','size'] as const){
    const saved=detailText(old.answers,key);
    const next=optionDetailNames(old.offers.axes,offers.axes,key,saved);
    if(next!==saved)facts[key]=next;
   }
   const guide=detailText(old.answers,'sizeGuide');
   const renamedGuide=renameSizeGuideEntries(old.offers.axes,offers.axes,guide);
   if(renamedGuide!==guide)facts.sizeGuide=renamedGuide;
   return syncGuidedPackQuantity({...old,offers,answers:facts});
  });
 }
 useEffect(()=>{let alive=true;const controller=new AbortController();async function load(){try{const response=await fetch('/api/seller/product-intakes/workspace?categoryId='+encodeURIComponent(draft.categoryId??''),{cache:'no-store',signal:controller.signal}),data=await response.json() as CategoryDetailModel&{error?:string};if(!response.ok)throw new Error(data.error??'Category guidance is unavailable.');if(alive){setCategory(data);setCategoryMessage('');}}catch(error){if(alive&&!(error instanceof Error&&error.name==='AbortError'))setCategoryMessage('Category guidance is unavailable. Your details remain intact; you can still ask for help.');}}void load();const refresh=()=>void load();window.addEventListener('focus',refresh);return()=>{alive=false;controller.abort();window.removeEventListener('focus',refresh);};},[draft.categoryId]);
 const refreshCategories=useCallback(async()=>{
  if(!studio)return;
  categoryListRequest.current?.abort();
  const controller=new AbortController();
  categoryListRequest.current=controller;
  try {
   const response=await fetch('/api/seller/product-intakes/workspace?categories=active',{
    cache:'no-store',signal:controller.signal,headers:actor?{'X-Hastabazaar-Actor':actor}:{},
   });
   if(!response.ok)return;
   const body=await response.json() as {categories?:Choice[]};
   if(!controller.signal.aborted&&Array.isArray(body.categories))setRefreshedCategories(body.categories);
  } catch { /* Keep the last confirmed category list. */ }
 },[actor,studio]);
 useEffect(()=>{
  if(!studio)return;
  window.addEventListener('focus',refreshCategories);
  return ()=>{categoryListRequest.current?.abort();window.removeEventListener('focus',refreshCategories);};
 },[refreshCategories,studio]);
 function showPhotos(offerId?:string){setPhotoOffer(offerId??null);if(guided)moveGuided(0);else setStep(1);requestAnimationFrame(()=>photosSection.current?.scrollIntoView({block:'start'}));}
 function openCorrection(){
  if(!photoCorrection)return showDetail(targetField??checks.find(check=>check.issue)?.issue?.field??'descriptionEn');
  showPhotos();
  if(flaggedPhoto)requestAnimationFrame(()=>{
   const button=document.getElementById('studio-photo-'+flaggedPhoto);
   button?.focus({preventScroll:true});button?.scrollIntoView({block:'center'});
  });
 }
 function showOffers(){if(guided){moveGuided(2,{field:'price',reason:'',offerId:photoOffer??undefined});return;}setStep(0);requestAnimationFrame(()=>{
  const field=studio?document.getElementById('studio-offer-price'):null;
  if(field){field.scrollIntoView({block:'center'});field.focus({preventScroll:true});}
  else offersSection.current?.scrollIntoView({block:'start',behavior:'smooth'});
 });}
 async function openPreview(){
  const work=await editor.flush();
  if(work?.versionId)window.location.assign(productPreviewPath(work.id,'draft',offer?.included?offer.id:undefined));
 }
 async function openHelp(){
  if(pendingAction){setMessage('Retry or reconcile the existing action before preparing another request.');return;}
  const work=await editor.flush();if(!work)return;
  setHelp(work);if(!guided)setStep(2);setMessage('');requestAnimationFrame(()=>helpSection.current?.scrollIntoView({block:'start'}));
 }
 function showDetail(field:string){
  if(studio&&!guided&&field.startsWith('exchange')){
   const input=document.getElementById('studio-'+field)??document.getElementById('studio-returnEligible');
   input?.scrollIntoView({block:'center'});
   input?.focus({preventScroll:true});
   return;
  }
  if(field==='packedWeightGrams'){
   if(guided)moveGuided(3,weightIssue??{field,reason:''});
   else {
    const input=document.getElementById(weightIssue?.offerId?guidedOfferControlId(weightIssue.offerId,field):'intake-packedWeightGrams');
    const details=input?.closest('details');
    if(details)details.open=true;
    input?.focus();
   }
   return;
  }
  if(field==='publicBase'){document.querySelector('[aria-label="Publication and price requests"]')?.scrollIntoView({block:'start'});return;}if(guided){moveGuided(stepForProductField(field),{field,reason:''});return;}if(field==='coverImage'){showPhotos();return;}if(['offers','price','compareAtPrice','inventoryQuantity','sellerSku','offerPhoto','fixedPhoto'].includes(field)){showOffers();return;}if(['category','categoryId','nameEn','nameNe','descriptionEn','descriptionNe','condition'].includes(field)){setStep(0);requestAnimationFrame(()=>document.getElementById(primaryDetailInputs[field]??'intake-'+field)?.focus());return;}if(studio&&['materials','countryOfOrigin','size','careInstructions','preparationDays','returnEligible','packageSize','unitContents','packQuantity'].includes(field)){
   setStep(1);requestAnimationFrame(()=>{const input=document.getElementById('studio-'+field);input?.scrollIntoView({block:'center'});input?.focus({preventScroll:true});});return;
  }if(productDetailGroups.some(group=>group.fields.some(item=>item.key===field))){setStep(1);setRequestedField(old=>({key:field as ProductDetailKey,token:(old?.token??0)+1}));}else void openHelp();}
 async function runAction(payload:Record<string,unknown>,replaceDraft=false){
  if(actionFlight.current)return;actionFlight.current=true;setOperating(true);setPendingAction(payload);const starting=editor.getCurrent();
  try{const response=await fetch('/api/seller/product-intakes/workspace',{method:'POST',headers:{'Content-Type':'application/json',...actorHeaders},body:JSON.stringify(payload)}),result=await response.json() as {error?:string;state?:string};if(!response.ok){if([401,403].includes(response.status))editor.denyAccess();if(response.status===409||response.status===400){setPendingAction(null);if(response.status===409){setHelp(null);await editor.refresh();}}throw new Error(result.error??'The action is not confirmed. Retry this same request.');}
   setPendingAction(null);setHelp(null);const work=await editor.refresh();if(replaceDraft&&work&&editor.getCurrent().generation===starting.generation)editor.applyConfirmed(work);
   if(guided&&payload.action==='send'&&work?.case&&work.case.versionId===payload.versionId){
    const needsDetails=work.case.state==='details_needed'&&!work.categoryReviewPending;
    setMessage(payload.intent==='review'&&needsDetails?'Review could not start. Check the missing details and send again.':'');
    moveGuided(productSteps.length-1);
    return;
   }
   setMessage(payload.action==='proposal'?payload.decision==='accept'?'The proposed changes are saved in your private draft. Review and explicitly send it when you are ready.':'Your response is recorded for the team.':result.state==='details_needed'?'Your information was received for assistance. Keep this reference while the team helps with the missing details.':'Your saved candidate was received for review. Further private edits will not change it.');
  }catch(error){setMessage(error instanceof Error?error.message:'The action is not confirmed. Your draft is retained.');}
  finally{actionFlight.current=false;setOperating(false);}
 }
 async function sendSaved(work: ProductWorkspace, intent:'help'|'review', note: string, confirmInitialStock=false) {
  if(intent==='review'&&uploading.current.size){setMessage(waitForUpload);return;}
  const current=editor.getCurrent();
  if(current.dirty||current.saved?.versionId!==work.versionId){setMessage('Your draft changed. Save and check the latest version before sending.');return;}
  await runAction({action:'send',requestId:crypto.randomUUID(),expectedRevision:String(work.revision),draftId:work.id,versionId:work.versionId,intent,note,...(confirmInitialStock?{confirmInitialStock:true}:{}),...(work.case?{expectedCaseRevision:String(work.case.revision),expectedCaseId:work.case.caseId}:{}),...(work.case&&(work.case.state==='resolved'||work.case.versionId!==work.versionId)?{replaceVersionId:work.case.versionId}:{})});
 }
 async function sendForReview(deferStock=false) {
  if(pendingUpload||failedUpload)return;
  if(weightIssue)return showDetail(weightIssue.field);
  if(operating||pendingAction||sent||(guided&&!readyToSend))return;
  const work=await editor.flush();
  if(!work)return;
  if(!work.guidance.reviewReady) {
   const issue=work.guidance.publication.find(problem=>problem.code!=='eligibility'&&(!guided||!isPendingCategoryPolicy(problem,work.category.status)));
   if(!guided||issue||work.category.status!=='unmapped'){
    if(guided&&issue)moveGuided(stepForProductField(issue.field),issue);
    else setMessage(issue?.reason??'Check the saved product requirements before sending for review.');
    return;
   }
  }
  if(firstProduct&&work.versionId!==editor.saved?.versionId){
   setStepError('Your draft changed. Check the latest counts before sending.');
   return;
  }
  await sendSaved(work,'review','',!!firstCounts&&!deferStock);
 }
 function moveGuided(next: number, issue?: { field: string; reason: string; offerId?: string; optionId?: string }) {
  setStep(next);
  const waiting=next===0&&pendingUpload&&issue?.reason===waitForUpload;
  const fixMedia=waiting||next===0&&!!mediaProblem&&issue?.reason===mediaProblem;
  setStepError(fixMedia?null:issue?.reason??null);
  const field=issue?.field;
  requestAnimationFrame(()=>{
   const controls: Record<string,string>={...primaryDetailInputs,
    coverImage:waiting?'guided-media-wait':fixMedia?'guided-media-error':'guided-add-photos',
    price:'studio-offer-price',compareAtPrice:'studio-offer-compareAt',inventoryQuantity:'studio-offer-stockIntent',
    packedWeightGrams:'intake-packedWeightGrams'};
   const option=draft.offers.axes.find(axis=>axis.id===issue?.optionId);
   const rowParts: Record<string,string>={price:'price',compareAtPrice:'compareAt',inventoryQuantity:'stockIntent',
    sellerSku:'sku',packQuantity:'unitsPerOffer',offerPhoto:'mediaId'};
   const part=field&&rowParts[field];
   const offerId=issue?.offerId??(part?draft.offers.offers.find(row=>row.included)?.id:undefined);
   const ids:string[]=[];
   if(field){
    if(offerId&&field!=='fixedPhoto'){
     const rowField=part||(field==='packedWeightGrams'?field:option?isPackSize(option)?'unitsPerOffer':'option-'+option.id:'card');
     ids.push(guidedOfferControlId(offerId,rowField),guidedOfferControlId(offerId,'card'));
    }
    if(field.startsWith('exchange')&&mode==='fixed'&&draft.answers.exchangeShopProduct!=='yes')ids.push('studio-productMode');
    if(controls[field])ids.push(controls[field]);
    ids.push('studio-'+field,'intake-'+field);
    if(field.startsWith('exchange'))ids.push('studio-returnEligible','studio-productMode');
    if(field==='size')ids.push('studio-sizeGuide');
    if(next===2)ids.push('studio-offers');
   }
   const control=ids.map(id=>document.getElementById(id)).find(node=>node&&!node.closest('[hidden]')&&!node.matches(':disabled'));
   const target=control??(next===4?document.getElementById('product-check-title'):guidedHeading.current);
   if(!target)return;
   for(let parent=target.parentElement;parent;parent=parent.parentElement){
    if(parent instanceof HTMLDetailsElement)parent.open=true;
   }
   if(issue?.reason&&control){
    control.dataset.reviewTarget='true';
    control.addEventListener('blur',()=>delete control.dataset.reviewTarget,{once:true});
   }
   target.focus({preventScroll:true});
   target.scrollIntoView({block:'center'});
  });
 }
 function nextGuided() {
  if(step===productSteps.length-1){void sendForReview();return;}
  if(step===2){
   const current=editor.getCurrent().draft;
   const updated=syncGuidedPackQuantity(current);
   if(current!==updated)editor.change(updated);
  }
  if(step>=2)void editor.flush();
  moveGuided(step+1);
 }
 async function finishLater() {
  if(invalidWeight)return showDetail('packedWeightGrams');
  if (await editor.flush()) window.location.assign('/seller/products?status=draft');
 }
 async function proposalDecision(decision:'accept'|'decline'){
  const proposal=editor.saved?.proposal,caseRevision=editor.saved?.case?.revision;if(!proposal||pendingAction)return;const work=await editor.flush();if(!work||!work.case||work.proposal?.id!==proposal.id||work.case.revision!==caseRevision){setMessage('The proposal changed. Compare the current proposal before choosing.');return;}
  await runAction({action:'proposal',requestId:crypto.randomUUID(),expectedRevision:String(work.case.revision),caseId:work.case.caseId,proposalId:proposal.id,expectedDraftRevision:String(work.revision),decision},decision==='accept');
 }
 async function upload(job:UploadJob){
  if(job.kind){
   const proposed=job.replaces&&job.kind==='video'
    ?productMediaLimitIssue([...attachedFiles.filter(file=>file.id!==job.replaces),{sizeBytes:job.file.size,mimeType:job.file.type}])
    :null;
   const issue=productFileIssue(job.file,job.kind)??(proposed?'With this replacement, '+proposed.message.charAt(0).toLowerCase()+proposed.message.slice(1):null);
   if(issue){setUploads(rows=>rows.map(row=>row.requestId===job.requestId?{...row,state:'invalid',message:issue}:row));return;}
  }
  if(uploading.current.has(job.requestId))return;uploading.current.add(job.requestId);setUploads(rows=>rows.map(row=>row.requestId===job.requestId?{...row,state:'uploading',message:'Uploading…'}:row));
  try{
   if(job.kind==='video'&&!await canPreviewProductVideo(job.file)){
    setUploads(rows=>rows.map(row=>row.requestId===job.requestId?{...row,state:'invalid',message:'This device could not play the video. Choose a playable MP4.'}:row));
    return;
   }
   const work=job.draftId?editor.getCurrent().saved:await editor.flush();if(!work)throw new Error('Save the draft first. Your file is still here for retry.');const draftId=job.draftId??work.id;setUploads(rows=>rows.map(row=>row.requestId===job.requestId?{...row,draftId}:row));
   const body=new FormData();body.set('draftId',draftId);body.set('requestId',job.requestId);body.set('file',job.file);
   const response=await fetch('/api/seller/product-intakes/media',{method:'POST',body});
   const result=await response.json().catch(()=>null) as {id?:string;error?:string}|null;
   if(!response.ok||!result?.id){
    if([401,403].includes(response.status))editor.denyAccess();
    const reason=result?.error??'We could not confirm this upload. Retry the same file.';
    const help=productUploadMessage(reason);
    if(job.kind&&response.status===400&&help!==reason){
     setUploads(rows=>rows.map(row=>row.requestId===job.requestId?{...row,state:'invalid',message:help}:row));
     return;
    }
    throw new Error(help);
   }
   const mediaId=result.id;
   editor.change(old=>job.replaces
    ? removeOrReplaceMedia(old,job.replaces,mediaId)
    : {...old,mediaIds:coverIntent.current===job.requestId?[mediaId,...old.mediaIds.filter(id=>id!==mediaId)]:[...old.mediaIds.filter(id=>id!==mediaId),mediaId]});
   await editor.refresh();
   setUploads(rows=>rows.map(row=>row.requestId===job.requestId?{...row,mediaId:result.id,state:'ready',message:'Uploaded; saving its draft attachment.'}:row));
  }catch(error){setUploads(rows=>rows.map(row=>row.requestId===job.requestId?{...row,state:'failed',message:error instanceof Error?error.message:'Upload not confirmed. The selected file is retained.'}:row));}
  finally{uploading.current.delete(job.requestId);}
 }
 function selectFiles(files:FileList|null,cover:boolean,photosOnly=false){
  if(!files?.length||photosOnly&&uploadingPhotos)return;
  if(guided)setStepError(null);
  const selected=Array.from(files);
  const remaining=Math.max(0,8-photos);
  const chosen:File[]=[],invalid:UploadJob[]=[],skipped:string[]=[];
  for(const file of selected){
   const message=photosOnly?productFileIssue(file,'photo'):null;
   if(message)invalid.push({requestId:crypto.randomUUID(),file,cover:false,draftId:editor.saved?.id??null,kind:'photo',state:'invalid',message});
   else if(photosOnly&&chosen.length>=remaining)skipped.push(file.name);
   else chosen.push(file);
  }
  if(photosOnly)setSkippedPhotos(skipped);
  if(skipped.length)setStepError(remaining?'Only the first '+remaining+' selected photos will be added. You can attach up to 8.':'You have 8 photos. Replace or remove a photo to add another.');
  if(invalid.length)setUploads(rows=>[...rows,...invalid]);
  if(!chosen.length)return;
  const jobs=chosen.map((file,index):UploadJob=>({requestId:crypto.randomUUID(),file,cover:cover&&index===0,draftId:editor.saved?.id??null,kind:guided?photosOnly?'photo':'video':undefined,state:'waiting',message:'Selected; not uploaded yet'}));
  if(cover)coverIntent.current=jobs[0].requestId;
  setUploads(old=>[...old,...jobs]);
  void (async()=>{for(const job of jobs)await upload(job);})();
 }
 function correctFile(job:UploadJob,file?:File){
  if(!file||job.state!=='invalid'||(job.replaces&&!editor.getCurrent().draft.mediaIds.includes(job.replaces)&&job.kind==='video'))return;
  if(job.kind==='video'?(videoPending||!job.replaces&&attachedVideos>0):(!job.replaces&&(photos>=8||uploadingPhotos)))return;
  const next:UploadJob={...job,file,requestId:crypto.randomUUID(),state:'waiting',message:'Checking file…'};
  if(coverIntent.current===job.requestId)coverIntent.current=next.requestId;
  setUploads(rows=>rows.map(row=>row.requestId===job.requestId?next:row));
  void upload(next);
 }
 function replaceFile(id:string,file:File|undefined,kind:'photo'|'video'){
  if(!file||!editor.saved)return;
  if(guided)setStepError(null);
  const job:UploadJob={requestId:crypto.randomUUID(),file,cover:false,draftId:editor.saved.id,
    replaces:id,kind:guided?kind:undefined,state:'waiting',message:'Selected; not uploaded yet'};
  setUploads(rows=>[...rows,job]);
  void upload(job);
 }
 async function backToStart() {
  const current=editor.getCurrent();
  if(current.dirty||editor.pendingSave) {
   if(!await editor.flush())return;
  }
  window.location.assign('/seller/products/new');
 }
 function movePhoto(id:string, direction:number) {
  coverIntent.current=null;
  editor.change(old=>{
   const images=old.mediaIds.filter(mediaId=>serverUploads.some(file=>file.id===mediaId&&isPhoto(file)));
   const index=images.indexOf(id);
   const other=images[index+direction];
   if(index<0||!other)return old;
   const mediaIds=old.mediaIds.map(mediaId=>mediaId===id?other:mediaId===other?id:mediaId);
   return {...old,mediaIds};
  });
 }
 const proposal=editor.saved?.proposal,proposed=proposal?{...draft,...proposal.patch,
  offers:proposal.patch.offers??correctedOffers(draft.offers,proposal.patch.offerEdits),
  mediaIds:proposal.patch.mediaIds??withCover(draft.mediaIds,proposal.patch.coverId),answers:{...draft.answers,...proposal.patch.answers}}:null;
 const preparation=detailText(draft.answers,'preparationDays');
 const selectedOccasions=productGiftOccasionIds(draft.answers.occasionIds);
 const merchandiseOccasions=[...occasions,...addedOccasions.filter(added=>!occasions.some(item=>item.id===added.id))];
 const occasionNames=merchandiseOccasions.filter(item=>selectedOccasions.includes(item.id)).map(item=>item.nameEn);
 const summaryPrice=redesigned?customerPrice:sellingPaisa;
 const choiceCount=draft.offers.offers.filter(row=>row.included).length;
 const summaryReceives=redesigned?guidedPrices?.youReceive:estimate?.state==='estimated'?estimate.afterFeePaisa:null;
 const summaries=[
  (photos ? `${photos} ${photos===1?'photo':'photos'} attached` : 'No photos added')+(attachedVideos?` · ${attachedVideos} ${attachedVideos===1?'video':'videos'}`:''),
  [detailText(draft.answers,'nameEn'),selectedCategory?.nameEn,...occasionNames].filter(Boolean).join(' · ')||'Product name, category and description',
  choiceCount>1?`${choiceCount} choices · Each has its own price and stock details`:[summaryPrice!==null?sellerMoney(summaryPrice):null,offer?.stockIntent?`${offer.stockIntent} in this draft`:null,
    summaryReceives!=null?`you receive ${sellerMoney(summaryReceives)} per sale`:null].filter(Boolean).join(' · ')||'Price and stock still to add',
  [detailText(draft.answers,'materials'),detailText(draft.answers,'size'),detailText(draft.answers,'countryOfOrigin'),
   preparation?`${preparation} ${preparation==='1'?'day':'days'} to send`:null].filter(Boolean).join(' · ')||'Materials, size and delivery',
 ];
 const completeSteps=stepIssues.filter(issues=>!issues.length).length;
 const checkSummaries=[
  summaries[0],
  [summaries[1],policySummary(draft.answers)].join(' · '),
  choiceCount>1?summaries[2]:[guidedPrices?.yourPrice!=null?`Your price ${sellerMoney(guidedPrices.yourPrice)}`:null,
   guidedPrices?.customerPays!=null?`Customer pays ${sellerMoney(guidedPrices.customerPays)}`:null,
   guidedPrices?.youReceive!=null?`You receive ${sellerMoney(guidedPrices.youReceive)}`:null,
   draftStock!==null?`${draftStock} in this draft`:null].filter(Boolean).join(' · ')||summaries[2],
  [detailText(draft.answers,'unitContents'),detailText(draft.answers,'madeToOrder')==='yes'?'Made to order':null,
   draft.offers.offers.some(row=>row.included&&row.packedWeightGrams!=null)?'See packed weights by choice':
    draft.packedWeightGrams!=null?`Packed weight ${draft.packedWeightGrams/1000} kg (${draft.packedWeightGrams} g)`:null,
   summaries[3]].filter(Boolean).join(' · '),
 ];
 const occasionFields=<ProductGiftOccasions occasions={merchandiseOccasions} selectedIds={selectedOccasions}
  example={examples.occasion} required={guided&&requiredFields.has('occasionIds')}
  onAdd={guided&&actor?addGiftOccasion:undefined} onChange={ids=>updateAnswer('occasionIds',ids)}/>;
 const photoExamples=<ul aria-label="Example product photos" className="grid grid-cols-3 gap-2">
   {['Cover photo','Close-up','Show the size'].map((label,index)=><li key={label} className="overflow-hidden rounded-lg border border-[#E4DACA] text-xs sm:text-sm">
     {examples.photoGuide&&<div aria-hidden="true" data-media-frame="cover" className="relative aspect-[4/3] w-full overflow-hidden bg-[#F4EFE6]">
       <Image src={examples.photoGuide} unoptimized alt="" fill sizes="(max-width: 640px) 30vw, 12rem"
         data-media-mode="cover" className="object-cover" style={{objectPosition:`${index*50}% center`}}/>
     </div>}
     <div className="space-y-1 p-2"><p className="font-semibold">{label}</p><p className="text-muted-foreground">{examples.photos[index]}</p></div>
   </li>)}
 </ul>;
 const offerEditor=<div ref={offersSection} className="scroll-mt-24"><VariantEditor value={draft.offers} onChange={value=>{if(value.offers.length>draft.offers.offers.length)setSelectedOffer(value.offers.at(-1)!.id);editor.change(old=>({...old,offers:value,answers:studio?syncExchangeChoices(old.answers,value):old.answers}));}} onHelp={guided?undefined:()=>void openHelp()} onPhoto={showPhotos} studio={studio}/></div>;
 const visibleUploads=serverUploads.filter(file=>!removedMedia.has(file.id));
 const files = guided ? visibleUploads.sort((a,b)=>{
   const aOrder=draft.mediaIds.indexOf(a.id),bOrder=draft.mediaIds.indexOf(b.id);
   return (aOrder<0?Number.MAX_SAFE_INTEGER:aOrder)-(bOrder<0?Number.MAX_SAFE_INTEGER:bOrder);
 }) : visibleUploads;
 const attachedPhotos=draft.mediaIds.filter(id=>serverUploads.some(file=>file.id===id&&isPhoto(file)));
 const offerPhotos=attachedPhotos.map((id,index)=>({id,label:index===0?'Photo 1 · cover':`Photo ${index+1}`}));
 const offerPricingContext={returnEligibility,policy:policySummary(draft.answers),launchPricing,pricing};
 const policyProps={mode,answers:draft.answers,matrix:draft.offers,update:updateAnswer,onPolicy:updatePolicy,onOffers:showOffers};
 const PriceHelperFrame=guided?'details':'div';
 const offerPreviewLabel=profitHelperEnabled?'Offer for preview and price helper':'Offer to preview';
 const guidedPhotoControl=guided?<>
   <button type="button" id="guided-add-photos" disabled={uploadingPhotos} onClick={()=>guidedPhotoInput.current?.click()}
    onDragOver={event=>event.preventDefault()} onDrop={event=>{event.preventDefault();selectFiles(event.dataTransfer.files,photos===0,true);}}
    className="flex min-h-28 cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[#D7C4A9] bg-[#FAF7F1] px-2 py-3 text-center text-sm font-semibold focus-visible:ring-2 focus-visible:ring-[#14213D] disabled:opacity-60">
    <Plus className="size-5 text-[#A8232E]" aria-hidden="true" /> Add photos
    <span className="text-xs font-normal text-[#46536F]">or drop them here</span>
   </button>
   <input ref={guidedPhotoInput} type="file" multiple aria-label="Product photo files" accept="image/jpeg,image/png,image/webp" hidden
    onChange={event=>{selectFiles(event.target.files,photos===0,true);event.target.value='';}} />
 </>:null;
 const privateReferences=<details className="rounded-xl border bg-card p-5"><summary className={guided?'min-h-11 cursor-pointer py-2 font-medium':'cursor-pointer font-medium'}>{guided?'Private references for Hastabazaar reviewers':'Private product-review references'}</summary><p className="my-3 text-sm text-muted-foreground">For permitted product reviewers. Keep bank, identity documents and private cost calculations in their separate account controls.</p>{([['originEvidenceReference','Product origin evidence reference'],['licenceReference','Applicable product licence reference'],['note','Product-review note']] as const).map(([key,label])=><label key={key} className="my-3 grid gap-2 text-sm">{label}<textarea value={draft.privateReview[key]??''} maxLength={4000} rows={2} className={inputClass} onChange={event=>editor.change(old=>({...old,privateReview:{...old.privateReview,[key]:event.target.value}}))}/></label>)}</details>;
 const productQuestions=<ProductIntakeQuestions published={publishedForm} context={draft.formContext} onChange={formContext=>editor.change(old=>({...old,formContext}))}/>;
 const guidedQuestions=Boolean(draft.formContext?.fields.length||publishedForm.config&&productIntakeCustomFields(publishedForm.config).length);
 if(editor.accessDenied)return <ProductReadAccessNotice status={editor.status||message} busy={editor.busy||operating} onCheck={editor.checkAccess}/>;
 return <div className={'min-w-0 space-y-5 text-[#14213D]'+(guided&&stepError
   ?' [&_[data-review-target]:focus]:outline-2 [&_[data-review-target]:focus]:outline-offset-2 [&_[data-review-target]:focus]:outline-[#A8232E]':'')}
   aria-label="Optional product workspace">
  {studio?<header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4DACA] pb-3">
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {guided?<button type="button" aria-label="Back to new product choices" disabled={pendingUpload||operating||!!pendingAction}
        onClick={()=>void backToStart()} className="grid size-11 shrink-0 place-items-center rounded-lg hover:bg-[#EBE2D0] disabled:opacity-50"><ArrowLeft className="size-5" aria-hidden="true" /></button>:
        <Link href="/seller/products" aria-label="Back to products" className="grid size-11 shrink-0 place-items-center rounded-lg hover:bg-[#EBE2D0]"><ArrowLeft className="size-5" aria-hidden="true" /></Link>}
      <h1 className="min-w-0 break-words font-heading text-[1.65rem] font-semibold">{guided?'New product':detailText(draft.answers,'nameEn')||'Add product'}</h1>
      {!guided?<WhoseTurn status={changeNote||!inReview&&!reviewedVersionInShop?'your-turn':inReview?'with-hastabazaar':'done'} label={changeNote?'Needs changes':inReview?'In review':reviewedVersionInShop?'Published':'Private draft'} />:null}
      {guided&&editor.saved&&!editor.dirty&&!sent&&!pendingUpload?<span className="text-sm font-medium text-[#236548]">Draft saved</span>:null}
    </div>
    {!guided?<div className="flex min-w-0 flex-wrap items-center gap-2"><span className="text-sm text-[#46536F]">{editor.saved&&!editor.dirty?'Saved as you type':editor.status}</span><button type="button" onClick={()=>void openPreview()} disabled={editor.busy||operating||!!pendingAction} className={buttonClass+' inline-flex items-center gap-2'}><Eye className="size-4" aria-hidden="true" /> Preview</button></div>:null}
    {redesigned && !sent && <div className="flex flex-wrap items-center gap-2">
      {step!==4&&<button type="button" className={buttonClass} disabled={editor.busy||operating||!!pendingAction} onClick={()=>void openHelp()}>Get help with this product</button>}
      <button type="button" className={buttonClass} disabled={pendingUpload||editor.busy||operating||!!pendingAction} onClick={()=>void finishLater()}>Save and finish later</button>
    </div>}
  </header>:null}
  {guided?<GuidedStepBar step={step} complete={stepIssues.map(issues=>issues.length===0)} summaries={summaries} onChange={moveGuided}/>:null}
  <div className={studio?'grid min-w-0 items-start gap-5 xl:grid-cols-[minmax(0,1.9fr)_minmax(17.5rem,1fr)]':''}>
  <div className="min-w-0 space-y-5">
  {changeNote?<section className="flex flex-wrap items-center gap-3 rounded-[0.9rem] bg-[#F7DFDE] p-4 text-[#791C23]" aria-label="Requested product change">
    <TriangleAlert className="size-5 shrink-0" aria-hidden="true" />
    <div className="min-w-0 flex-1 basis-48"><h2 className="font-bold text-[#14213D]">Hastabazaar asked for changes</h2><p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{changeNote}{changeDate?' · '+sellerDate(changeDate):''}</p></div>
    <button type="button" className="min-h-11 rounded-lg bg-white px-4 py-2 text-sm font-bold" onClick={openCorrection}>Go to the field</button>
  </section>:null}
  {editor.saved?.legacy&&<ProductLegacySource work={editor.saved} mediaIds={draft.mediaIds} onAttach={async id=>{editor.change(old=>({...old,mediaIds:[...old.mediaIds.filter(value=>value!==id),id]}));if(!await editor.flush())throw new Error('The verified copy is retained. Resolve the saved-draft comparison before retrying its attachment.');await editor.refresh();}} onRecorded={async()=>{await editor.refresh();}}/>}
  {!guided||editor.pendingSave&&!editor.busy||editor.comparison?<div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4"><div><output className="block font-medium">{editor.status}</output>{editor.saved?.savedAt!==null&&editor.saved?.savedAt!==undefined&&<p className="text-xs text-muted-foreground">Last confirmed save <time dateTime={new Date(editor.saved.savedAt).toISOString()}>{sellerTaskTimestamp(editor.saved.savedAt)}</time></p>}{editor.saved?<p className="break-all text-xs text-muted-foreground">Saved reference {editor.saved.id}</p>:<p className="text-sm text-muted-foreground">Start with whatever information you have.</p>}</div><div className="flex flex-wrap gap-2"><button type="button" className={buttonClass} disabled={editor.busy||operating} onClick={()=>void editor.flush()}>{editor.pendingSave?'Retry same save':'Save progress'}</button>{editor.saved&&<button type="button" className={buttonClass} disabled={editor.busy||operating} onClick={()=>void editor.compare()}>Compare saved version</button>}</div></div>:null}
  {editor.comparison&&<section className="space-y-4 rounded-xl border border-amber-400 bg-amber-50/50 p-5" aria-label="Compare saved draft"><h2 className="font-semibold">Your entries are retained</h2><SnapshotComparison before={editor.comparison} after={draft} categories={categories} uploads={serverUploads}/><p className="text-sm">Keeping your entries replaces the saved version with this tab’s answers. Using saved details drops unsaved changes in this tab.</p><div className="flex flex-wrap gap-3"><button type="button" className={buttonClass} disabled={editor.busy} onClick={()=>editor.resolveComparison(true)}>Keep my entries on the current version</button><button type="button" className={buttonClass} disabled={editor.busy} onClick={()=>editor.resolveComparison(false)}>Use saved details</button></div></section>}
  {!guided&&editor.saved?.case&&<section className="space-y-2 rounded-xl border bg-card p-4" aria-label="Assistance progress"><p className="font-medium">{editor.saved.case.state==='waiting_seller'?'The team is waiting for your response':editor.saved.case.state==='details_needed'?'Product assistance is open':editor.saved.case.state.replaceAll('_',' ')}</p><p className="text-sm">First assistance response due {sellerTaskTimestamp(editor.saved.case.triageDueAt)}{editor.saved.case.triagedAt?' · First response recorded':''}</p>{editor.saved.case.reviewDueAt!==null&&<p className="text-sm">First complete-candidate review due {sellerTaskTimestamp(editor.saved.case.reviewDueAt)}</p>}{editor.saved.activity[0]?.note&&<p className="whitespace-pre-wrap text-sm">{editor.saved.activity[0].note}</p>}<details className="text-sm"><summary>Activity on this reference</summary><ol className="mt-3 space-y-2">{editor.saved.activity.map(event=><li key={event.id}>{sellerTaskTimestamp(event.createdAt)} · {event.kind.replaceAll('_',' ')}{event.note?': '+event.note:''}</li>)}</ol></details></section>}
  {proposal&&proposed&&<section aria-label="Proposed product changes" className="space-y-4 rounded-xl border border-primary/40 bg-card p-5"><h2 className="font-heading text-2xl">The team has proposed changes</h2><p className="text-sm">{proposal.sourceNote}</p><SnapshotComparison before={draft} after={proposed} categories={categories} uploads={serverUploads} proposed/><p className="text-sm">Using these changes updates your private draft. You will still review and send the candidate separately.</p><div className="flex flex-wrap gap-3"><button type="button" className={buttonClass} disabled={operating||!!pendingAction} onClick={()=>void proposalDecision('accept')}>Use proposed changes in my draft</button><button type="button" className={buttonClass} disabled={operating||!!pendingAction} onClick={()=>void proposalDecision('decline')}>Decline proposed changes</button></div></section>}
  {!guided&&editor.saved?.publication&&<ProductPublicationOwner work={editor.saved} blocked={operating||!!pendingAction||editor.pendingSave} onRefresh={editor.refresh} onFlush={editor.flush} comparison={editor.saved.publication.current?<SnapshotComparison before={publicPublicationSnapshot(editor.saved.publication.current)} after={draft} categories={categories} uploads={serverUploads}/>:null}/>}
  <nav aria-label="Product entry steps" hidden={studio} className="grid grid-cols-3 gap-2">{['Basics','Photos & details','Review'].map((label,index)=><button key={label} type="button" aria-current={step===index?'step':undefined} onClick={()=>setStep(index)} className={`min-h-12 rounded-lg border px-2 py-3 text-sm ${step===index?'border-primary bg-primary text-primary-foreground':'bg-card'}`}>{index+1}. {label}</button>)}</nav>
  {!studio?<p className="text-sm text-muted-foreground">Every intake field is optional. Save or ask for help at any stage. Publication and ordering depend on separately confirmed product facts.</p>:null}
  <fieldset disabled={operating} className="flex min-w-0 flex-col gap-5">
  <section hidden={guided?step!==1:!studio&&step!==0} aria-label={guided?"About it":"Product basics"} className={(studio?panelClass+' order-2':'space-y-5')}><h2 ref={guided&&step===1?guidedHeading:undefined} tabIndex={guided?-1:undefined} className="text-lg font-bold">{guided?"About it":"Basics"}</h2>
  {guided&&listingAiEnabled&&<ListingAiAssistant editor={editor} actorId={actor} categories={categories}
    coverId={attachedPhotos[0]??null} disabled={sent||operating||!!pendingAction||!!editor.comparison}/>}
  <div className="grid gap-4 sm:grid-cols-2"><label className="grid gap-2 text-sm sm:col-span-2"><span>{nameDisplay?.label??'Product name'}{guided&&<ProductFieldStatus required/>}</span><input id="intake-nameEn" aria-label={nameDisplay?.label??'Product name'} aria-required={guided||undefined} placeholder={guided?'e.g. '+examples.name:nameDisplay?.placeholder} className={inputClass+' placeholder:text-muted-foreground'} value={typeof draft.answers.nameEn==='string'?draft.answers.nameEn:''} maxLength={guided?80:12000} onChange={event=>updateAnswer('nameEn',event.target.value)}/>{guided?<span className="text-xs text-[#46536F]">{(draft.answers.nameEn??'').length} / 80</span>:null}</label>
  <label className="grid gap-2 text-sm sm:col-span-2">
   <span>Category{guided&&<ProductFieldStatus required/>}</span>
   <select id="intake-categoryId" aria-label="Category" aria-required={guided||undefined}
    aria-describedby={guided&&categoryModel.status==='unmapped'?'category-setup-note':undefined}
    className={inputClass} value={draft.categoryId??''} onFocus={()=>void refreshCategories()} onChange={event=>{
     const categoryId=event.target.value||null;
     setStepError(null);
     editor.change(old=>({...old,categoryId}));
    }}>
    <option value="" disabled hidden>Choose a category</option>
    {draft.categoryId&&!selectedCategory&&<option value={draft.categoryId}>Saved category needs review</option>}
    {categories.map(item=><option key={item.id} value={item.id}>{item.nameEn}</option>)}
   </select>
  </label>
  {guided?<ProductPromises {...policyProps} onMode={chooseProductMode} warning={modeWarning} required={requiredFields}/>:
   studio?<ReturnPolicy {...policyProps}/>:null}</div>
  {!guided&&detailText(draft.answers,'condition')&&detailText(draft.answers,'condition')!=='new'&&
    <p id="intake-condition" tabIndex={-1} className="text-sm">Hastabazaar needs to review this product before publication.</p>}
  {guided&&categoryModel.status==='unmapped'?<p id="category-setup-note" className="text-sm text-[#46536F]">
    Hastabazaar needs to set up this category. {sent?'We have your product for review.':'Keep this category if it fits. You can still send your product for review.'}
  </p>:null}
  <label className="grid gap-2 text-sm">
   <span>{descriptionDisplay?.label??'Description'}{guided&&<ProductFieldStatus required/>}</span>
   <textarea id="intake-descriptionEn" aria-label={descriptionDisplay?.label??'Description'} aria-required={guided||undefined}
    placeholder={descriptionExample}
    className={inputClass+' placeholder:text-muted-foreground'}
    value={typeof draft.answers.descriptionEn==='string'?draft.answers.descriptionEn:''}
    rows={4} maxLength={12000} onChange={event=>updateAnswer('descriptionEn',event.target.value)}/>
  </label>
  {guided?occasionFields:null}
  </section>
  <section className={studio?panelClass+' order-3':'space-y-4'} hidden={guided?step!==2:!studio&&step!==0} aria-label="Price and stock">
  {studio?<h2 ref={guided&&step===2?guidedHeading:undefined} tabIndex={guided?-1:undefined} className="text-lg font-bold">Price &amp; stock</h2>:null}
  {guided&&<p className="text-sm text-[#46536F]">{!firstProduct?'Changing a draft won’t change your available stock. Use Manage stock to update counts.':
   'Enter what you can sell. Count each item once, even if you also sell packs. Your counts go with the product for review.'}</p>}
  {guided?<><GuidedProductOffers mode={mode} onEditOptions={editOptions} onFixed={()=>chooseProductMode('fixed')} matrix={draft.offers} examples={examples}
    onChange={updateGuidedOffers} onPhoto={showPhotos}
    context={offerPricingContext} photos={offerPhotos} onReturn={()=>moveGuided(1,{field:'returnEligible',reason:''})}/>
   {step===2&&mode!=='fixed'&&<ExchangeMatches answers={draft.answers} matrix={draft.offers}/>}</>:null}
  {!guided&&studio&&offer?<div className="grid min-w-0 gap-3 sm:grid-cols-3">
    {([['price','Selling price (NPR)'],['compareAt','Price before discount (optional)']] as const).map(([key,label])=><label key={key} className="grid min-w-0 content-start gap-2 text-sm font-semibold">{label}
      <input id={'studio-offer-'+key} inputMode="decimal" maxLength={200} value={offer?.[key]??''} className={inputClass+' font-normal'} onChange={event=>updateOffer(key,event.target.value)} />
    </label>)}
    <label className="grid min-w-0 content-start gap-2 text-sm font-semibold">Draft stock
      <input id="studio-offer-stockIntent" inputMode="numeric" value={offer?.stockIntent??''} className={inputClass+' font-normal'} onChange={event=>updateOffer('stockIntent',event.target.value)} />
    </label>
  </div>:null}
  {!guided&&offerEditor}
  {studio&&(!guided||step===2)&&draft.answers.exchangeShopProduct==='yes'&&draft.answers.exchangeEligible==='yes'&&
   <ShopExchangePreview matrix={draft.offers} pricing={launchPricing} returnEligibility={returnEligibility}
     productId={editor.saved?.publication?.productId} actorId={actorId??initial?.actorId}/>}
  {offer&&(profitHelperEnabled||!guided)&&<div className="space-y-3">
    {!guided?<label className="grid gap-2 text-sm">{offerPreviewLabel}
      <select aria-label={offerPreviewLabel} className={inputClass} value={offer.id} onChange={event=>setSelectedOffer(event.target.value)}>
        {draft.offers.offers.map((row,index)=><option key={row.id} value={row.id}>Offer {index+1}{row.sku?' · '+row.sku:''}{row.included?'':' · Excluded'}</option>)}
      </select>
    </label>:null}
    {profitHelperEnabled&&(editor.saved?<PriceHelperFrame {...(guided?{open:!draft.offers.axes.length||undefined}:{})} className={guided?'rounded-xl border border-[#E4DACA] px-3':'border-t pt-4'}>
      {guided&&<summary className="min-h-11 cursor-pointer py-2.5 text-sm font-bold">Profit and pricing help <span className="font-normal text-[#46536F]">· Optional, private</span></summary>}
      <div className={guided?'pb-3':undefined}>
      {guided&&draft.offers.offers.length>1?<label className="mb-3 grid gap-2 text-sm">Choice for cost calculation
        <select aria-label="Choice for cost calculation" className={inputClass} value={offer.id} onChange={event=>setSelectedOffer(event.target.value)}>
          {draft.offers.offers.map((row,index)=>{
            const label=draft.offers.axes.map(axis=>axis.values.find(value=>value.id===row.selection[axis.id])?.label).filter(Boolean).join(' · ');
            return <option key={row.id} value={row.id}>{label||'Choice '+(index+1)}{row.included?'':' · Excluded'}</option>;
          })}
        </select>
      </label>:null}
      <PriceProfitPreview actorId={editor.saved.actorId} subject={{kind:'intake',id:editor.saved.id,offerId:offer.id}} sellingPrice={offer.price} onUsePrice={paisa=>editor.change(old=>({...old,offers:{...old.offers,offers:old.offers.offers.map(row=>row.id===offer.id?{...row,price:String(paisa/100)}:row)}}))}/>
      </div>
    </PriceHelperFrame>:<p className="text-sm text-muted-foreground">Save your draft to estimate profit for this offer.</p>)}
  </div>}
  {!guided&&studio&&!editor.saved&&estimate?.state==='estimated'&&pricing&&'basisPoints' in pricing?<div className="flex flex-wrap gap-x-4 gap-y-2 rounded-xl bg-[#F7F3EC] p-3.5 text-sm">
    <span>Customer pays <strong>{sellerMoney(sellingPaisa!)}</strong></span>
    <span>{pricing.route==='registered'?'Commission':'Platform retention'} {pricing.basisPoints/100}% <strong>− {sellerMoney(estimate.feePaisa)}</strong></span>
    <span>You receive <strong className="text-[#236548]">{sellerMoney(estimate.afterFeePaisa)}</strong> per sale</span>
  </div>:null}
  </section>
  <section hidden={guided?step!==0:!studio&&step!==1} ref={photosSection} className={panelClass+' order-1 scroll-mt-24'} aria-label="Product photos"><h2 ref={guided&&step===0?guidedHeading:undefined} tabIndex={guided?-1:undefined} className="text-lg font-bold">Photos{guided&&<ProductFieldStatus required/>}</h2><p className="text-sm text-[#665B4C]">{guided?'Add 3 to 8 photos of your product. The first photo is the cover.':'The first photo is the cover. Daylight and a plain background work best. JPG, PNG or WebP, up to 5 MB each.'}</p>
  {guided&&(photos<3?photoExamples:<details>
    <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold">See photo examples</summary>
    {photoExamples}
  </details>)}
  {guided?<p className="text-sm font-medium" aria-live="polite">{photos} of 8 photos attached</p>:null}
  {guided&&mediaProblem?<div id="guided-media-error" tabIndex={-1} role="alert" className="scroll-mt-24 rounded-xl border border-[#A8232E] bg-white p-3 text-sm text-[#A8232E]">
   <p className="font-semibold">{editor.mediaError??(failedUpload?'Retry the marked upload or leave it out.':'Check the marked files below. Choose another file or leave it out.')}</p>
   {editor.mediaError&&<p>Keep this page open until your draft is saved.</p>}
  </div>:null}
  {skippedPhotos.length>0&&<p role="alert" className="wrap-anywhere text-sm text-[#A8232E]">These files did not fit in the 8 photo limit. Replace a photo to use one of them. {skippedPhotos.join(', ')}</p>}
  {uploadProblems.map(job=>{
   const full=job.kind==='video'?(!job.replaces&&attachedVideos>0)||videoPending:!job.replaces&&(photos>=8||uploadingPhotos);
   return <div key={job.requestId} className="min-w-0 space-y-2 rounded-xl border border-[#A8232E] p-3 text-sm">
    <div role="alert" className="text-[#A8232E]"><p className="font-bold wrap-anywhere">{job.file.name} · {productFileSize(job.file.size)}</p>
     <p>{job.message}</p></div>
    {job.replaces&&<p>Your original {job.kind} is still here.</p>}
    {full?<p>{job.kind==='video'?'You can keep one video. Remove the current video to choose another.':uploadingPhotos?'Wait for the other photos to finish uploading.':'You have 8 photos. Remove a photo to make room.'}</p>:
     <label className="grid min-w-0 gap-1">Choose another file<input type="file" accept={job.kind==='video'?'video/mp4':'image/jpeg,image/png,image/webp'}
      className={inputClass} onChange={event=>{correctFile(job,event.target.files?.[0]);event.target.value='';}}/></label>}
    <button type="button" className="min-h-11 font-semibold underline" onClick={()=>setUploads(rows=>rows.filter(row=>row.requestId!==job.requestId))}>Leave out</button>
   </div>;
  })}
  {studio&&guided?null:studio?<div className="grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-3">
    <label className="flex min-h-24 cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[#D7C4A9] bg-[#FAF7F1] px-2 py-3 text-center text-sm font-semibold focus-within:ring-2 focus-within:ring-[#14213D]">
      <Upload className="size-5 text-[#A8232E]" aria-hidden="true" /> Add photos
      <input type="file" multiple aria-label="Add photos" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={event=>{selectFiles(event.target.files,!draft.mediaIds.some(id=>serverUploads.some(file=>file.id===id&&file.mimeType.startsWith('image/'))));event.target.value='';}} />
    </label>
    <p className="grid min-h-24 place-items-center rounded-xl border border-[#EEE5D5] bg-[#FAF7F1] px-2 py-3 text-center text-xs leading-relaxed text-[#665B4C]">Show the whole product and a close-up of the details.</p>
    <p className="hidden min-h-24 place-items-center rounded-xl border border-[#EEE5D5] bg-[#FAF7F1] px-2 py-3 text-center text-xs leading-relaxed text-[#665B4C] sm:grid">Photograph it next to an everyday item to show its size.</p>
    <details className="col-span-full"><summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold">Add a video</summary>
      <label className="grid gap-2 text-sm">Product video<input type="file" accept="video/mp4" className={inputClass} onChange={event=>{selectFiles(event.target.files,false);event.target.value='';}}/><span className="text-muted-foreground">One MP4, up to 20 MB and 60 seconds. Keep attached product media within 47 MB.</span></label>
    </details>
  </div>:<>
  <label className="grid gap-2 text-sm">Cover photo<input type="file" accept="image/jpeg,image/png,image/webp" className={inputClass} onChange={event=>{selectFiles(event.target.files,true);event.target.value='';}}/></label><label className="grid gap-2 text-sm">Additional product photos<input type="file" multiple accept="image/jpeg,image/png,image/webp" className={inputClass} onChange={event=>{selectFiles(event.target.files,false);event.target.value='';}}/></label><label className="grid gap-2 text-sm">Product video<input type="file" accept="video/mp4" className={inputClass} onChange={event=>{selectFiles(event.target.files,false);event.target.value='';}}/><span className="text-muted-foreground">One MP4, up to 20 MB and 60 seconds. Keep attached product media within 47 MB.</span></label>
  </>}
  {(pendingUpload||serverUploads.some(file=>file.state==='uploading'))&&<output id="guided-media-wait" tabIndex={-1} className="block text-sm">Some uploads are not confirmed yet. Saved draft entries remain available. Wait for your upload to finish before leaving.</output>}
  {activeJobs.filter(job=>job.state!=='invalid'&&(!guided||job.state!=='ready')).map(job=><div key={job.requestId} role={job.state==='failed'?'alert':undefined} className={'rounded-lg border p-3 text-sm '+(job.state==='failed'?'border-[#A8232E] text-[#A8232E]':'')}><p className="break-all font-medium">{job.file.name}</p><p>{job.state==='ready'?'Upload completed. Its attachment is saved when the workspace status says Saved.':job.message}</p>{job.state==='failed'&&<div className="mt-2 space-y-2"><button type="button" className="min-h-11 underline" onClick={()=>void upload(job)}>Retry this file</button> <button type="button" className="ml-3 min-h-11 underline" onClick={()=>setUploads(rows=>rows.filter(row=>row.requestId!==job.requestId))}>Leave out</button><label className="grid gap-2">Choose original file again<input type="file" accept="image/jpeg,image/png,image/webp,video/mp4" onChange={event=>{const file=event.target.files?.[0];if(!file)return;const retry={...job,file};setUploads(rows=>rows.map(row=>row.requestId===job.requestId?retry:row));void upload(retry);event.target.value='';}}/></label></div>}</div>)}
  <div className={guided?'grid grid-cols-2 gap-2 xl:grid-cols-4':'grid gap-3 sm:grid-cols-2'}>
   {files.filter(file=>!guided||isPhoto(file)||file.state!=='ready').map(file=>{
    const attached=draft.mediaIds.includes(file.id),cover=attachedPhotos[0]===file.id,index=attachedPhotos.indexOf(file.id);
    const photo=isPhoto(file);
    const replacing=uploads.some(job=>job.replaces===file.id&&['waiting','uploading'].includes(job.state));
    const addingBlocked=guided&&photo&&!attached&&(photos>=8||uploadingPhotos);
    const ready=file.state==='ready';
    const editingBlocked=replacing||operating||!!pendingAction;
    const replace=()=>{replacementTarget.current=file.id;replacementPhotoInput.current?.click();};
    const remove=()=>{editor.change(old=>removeOrReplaceMedia(old,file.id,null));if(guided)setStepError(null);};
    const attach=()=>editor.change(old=>({...old,mediaIds:[...old.mediaIds,file.id]}));
    const setCover=()=>{
     coverIntent.current=null;
     editor.change(old=>({...old,mediaIds:[file.id,...old.mediaIds.filter(id=>id!==file.id)]}));
    };
    const useForOffer=()=>{
     editor.change(old=>({...old,mediaIds:old.mediaIds.includes(file.id)?old.mediaIds:[...old.mediaIds,file.id],
      offers:{...old.offers,offers:old.offers.offers.map(row=>row.id===photoOffer?{...row,mediaId:file.id}:row)}}));
     setPhotoOffer(null);showOffers();
    };
    if(guided&&ready&&photo)return <GuidedProductPhoto key={file.id} id={file.id} name={file.originalName}
      sizeLabel={attached&&attachedBytes>maximumProductSubmissionBytes?productFileSize(file.sizeBytes):undefined}
      localFile={photoFiles.get(file.id)} position={index>=0?{index,count:attachedPhotos.length}:null}
      replacing={replacing} editingBlocked={editingBlocked} attachingBlocked={addingBlocked||editingBlocked}
      onMove={direction=>movePhoto(file.id,direction)} onCover={setCover} onReplace={replace} onRemove={remove}
      onAttach={attached?undefined:attach} onUseForOffer={photoOffer?useForOffer:undefined}/>;
    return <fieldset key={file.id} aria-label={(photo?'Photo: ':'Video: ')+file.originalName}
      className={guided?'relative min-w-0 space-y-1.5 rounded-lg border border-[#EEE5D5] p-1.5 text-sm':'min-w-0 space-y-2 rounded-lg border p-3 text-sm'}>
     {!ready&&!uploads.some(job=>job.requestId===file.requestId)&&<label className="grid gap-2">Retry original file: {file.originalName}
       <input type="file" accept="image/jpeg,image/png,image/webp,video/mp4" onChange={event=>{
        const selected=event.target.files?.[0];
        if(!selected||!editor.saved)return;
        const job:UploadJob={requestId:file.requestId,file:selected,cover:false,draftId:editor.saved.id,state:'waiting',message:'Original file selected for recovery.'};
        setUploads(rows=>[...rows,job]);void upload(job);event.target.value='';
       }}/>
      </label>}
     {ready&&photo?<ProductIntakePhotoPreview id={file.id} alt={file.originalName} file={photoFiles.get(file.id)}
       className={studio?'h-24 w-full rounded':'h-36 w-full rounded'}/>:null}
     {!guided||!attached?<><p className="break-all">{file.originalName}</p>
       <p>{ready?attached?cover?'Cover photo · attached':'Attached to draft':'Uploaded · not attached to this version':'Upload not yet confirmed; retry the original file'}</p>
      </>:null}
     {guided&&cover?<span className="absolute left-2 top-2 rounded-full bg-[#14213D] px-2 py-0.5 text-xs font-semibold text-white">Cover</span>:null}
     {ready&&photo?<div className="flex flex-wrap gap-1">
       <button type="button" disabled={editingBlocked} aria-label={'Replace '+file.originalName}
        className="min-h-11 rounded-md border px-2 text-xs font-semibold disabled:opacity-50"
        onClick={replace}>
        {replacing?'Replacing…':'Replace'}
       </button>
       <button type="button" disabled={editingBlocked} className="min-h-11 rounded-md border px-2 text-xs font-semibold text-[#A8232E] disabled:opacity-50"
        onClick={remove}>Remove</button>
      </div>:null}
     {ready?<details open={!guided?true:undefined} className="min-w-0">
      <summary className={guided?'min-h-11 cursor-pointer rounded-md px-1 py-2.5 text-sm font-semibold text-[#46536F]':'hidden'}>Photo options</summary>
      <div className="flex flex-wrap gap-x-3 gap-y-1">
       {attached?!photo?<button type="button" className="min-h-11 underline" onClick={()=>editor.change(old=>({
         ...old,
         mediaIds:old.mediaIds.filter(id=>id!==file.id),
         offers:{...old.offers,offers:old.offers.offers.map(offer=>offer.mediaId===file.id?{...offer,mediaId:null}:offer)},
        }))}>Remove from this draft</button>:null:
        <button type="button" disabled={editingBlocked} className="min-h-11 underline disabled:opacity-50" onClick={attach}>Add to this draft</button>}
       {photo&&!cover&&<button type="button" disabled={editingBlocked} className="min-h-11 underline disabled:opacity-50" onClick={setCover}>Use as cover</button>}
       {photoOffer&&photo&&<button type="button" disabled={editingBlocked} className="min-h-11 underline disabled:opacity-50" onClick={useForOffer}>Use for selected offer</button>}
      </div>
     </details>:null}
    </fieldset>;
   })}
   {guidedPhotoControl}
  </div>
  <input ref={replacementPhotoInput} type="file" accept="image/jpeg,image/png,image/webp" hidden
   aria-label="Replacement photo file" onChange={event=>{
    const id=replacementTarget.current;replacementTarget.current=null;
    if(id)replaceFile(id,event.currentTarget.files?.[0],'photo');event.currentTarget.value='';
   }}/>
  {guided?<><div className="flex gap-2 rounded-xl bg-[#E2E8F4] p-3.5 text-sm text-[#284779]">
    <Lightbulb className="mt-0.5 size-4 shrink-0" aria-hidden="true" /><p><strong>Photos that sell:</strong> use daylight and a plain background. Include a close-up and a photo that shows the size. JPG, PNG or WebP up to 5 MB each.</p>
  </div>
  {files.filter(file=>file.state==='ready'&&!isPhoto(file)).map(file=>{
    const attached=draft.mediaIds.includes(file.id);
    const replacing=uploads.some(job=>job.replaces===file.id&&['waiting','uploading'].includes(job.state));
    const editingBlocked=replacing||operating||!!pendingAction;
    const remove=()=>{editor.change(old=>removeOrReplaceMedia(old,file.id,null));setStepError(null);};
    const attach=()=>editor.change(old=>({...old,mediaIds:[...old.mediaIds,file.id]}));
    return <fieldset key={file.id} aria-label={'Video: '+file.originalName}
      className={'col-span-full min-w-0 space-y-2 rounded-xl border p-3 text-sm '+(attached&&attachedVideos>1?'border-[#A8232E]':'border-[#E4DACA]')}>
      <legend className="font-semibold">Product video</legend>
      {attached&&<ProductIntakeVideoPreview id={file.id} name={file.originalName} file={photoFiles.get(file.id)} />}
      {attached&&<output className="block font-semibold text-[#236548]">{replacing?'Uploading a new video…':'Video uploaded'}</output>}
      <p className="wrap-anywhere">{file.originalName} · {productFileSize(file.sizeBytes)}</p>
      {attached?<>{attachedVideos>1?<p className="text-[#A8232E]">You can keep one video. Remove the extra video.</p>:
       <p>{editor.saved?.mediaIds.includes(file.id)?'Saved with this draft.':'Wait for your draft to save before leaving.'}</p>}
       <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {attachedVideos===1&&!videoError&&!videoRetry&&<label className={buttonClass+' inline-flex cursor-pointer items-center font-semibold focus-within:ring-2 focus-within:ring-[#14213D]'}>
         Change video<input type="file" className="sr-only" accept="video/mp4" disabled={editingBlocked||videoPending}
          onChange={event=>{replaceFile(file.id,event.currentTarget.files?.[0],'video');event.currentTarget.value='';}}/>
        </label>}
        <button type="button" className="min-h-11 font-semibold text-[#A8232E] underline disabled:opacity-50" disabled={editingBlocked}
         onClick={remove}>Remove from this draft</button>
       </div>
      </>:<><p>Left out of this draft</p>
       {!attachedVideos&&!videoPending&&!videoError&&!videoRetry&&<button type="button" disabled={editingBlocked} className="min-h-11 font-semibold underline" onClick={attach}>Add to this draft</button>}</>}
    </fieldset>;
   })}
  {attachedVideos>0||videoError||videoRetry?null:videoPending?<p className="text-sm">Uploading your video…</p>:
   <details className="rounded-xl border px-3"><summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">Add a video<ProductFieldStatus /></summary>
    <label className="grid gap-2 pb-3 text-sm">Product video<input type="file" accept="video/mp4" className={inputClass} onChange={event=>{selectFiles(event.target.files,false);event.target.value='';}}/><span className="text-muted-foreground">One MP4, up to 20 MB and 60 seconds.</span></label>
   </details>}
  <p className="text-sm text-[#46536F]">Photos and video together · {productFileSize(attachedBytes)} of {productFileSize(maximumProductSubmissionBytes)}</p></>:null}
  </section>
  <section hidden={guided?step!==3:!studio&&step!==1} className={studio?panelClass+' order-4':'space-y-5'} aria-label="Product details">
  {guided?<><h2 ref={step===3?guidedHeading:undefined} tabIndex={-1} className="text-lg font-bold">Details &amp; delivery</h2>
   {categoryMessage&&<output className="block text-sm">{categoryMessage}</output>}
   <GuidedProductDetails model={categoryModel} answers={draft.answers} examples={examples} required={requiredFields}
    onChange={updateAnswer} materialSuggestions={materialSuggestions} packedWeightField={packedWeightField} photos={offerPhotos} offers={draft.offers}
    returnWindowDays={returnWindowDays} returnPolicyEnabled={returnPolicyEnabled} questions={guidedQuestions?productQuestions:undefined}
    onChoices={updateGuidedOffers} onEditOptions={editOptions} onOpenOffers={()=>moveGuided(2)} onField={showDetail}
    onReturn={()=>moveGuided(1,{field:'returnEligible',reason:''})}>
    {privateReferences}
   </GuidedProductDetails>
  </>:<>
  {occasionFields}
  {studio?<div className="space-y-3 border-t border-[#E4DACA] pt-4">
    <div><h2 className="text-lg font-bold">How it’s made</h2><p className="text-sm text-[#665B4C]">Shown on the product page under the details.</p></div>
    <div className="grid gap-3 sm:grid-cols-2">
      {([
        ['materials','Materials','e.g. Cotton, wood'],
        ['countryOfOrigin','Country of origin','e.g. Nepal'],
        ['size','Size','e.g. 20 × 15 × 5 cm'],
        ['careInstructions','Care','e.g. Wipe with a dry cloth'],
      ] as const).map(([key,label,example])=><label key={key} className="grid min-w-0 gap-2 text-sm font-semibold">
        {label}
        <input id={'studio-'+key} value={detailText(draft.answers,key)} placeholder={example}
          aria-invalid={!!(changeNote&&targetField===key&&!detailText(draft.answers,key))}
          className={inputClass+' font-normal placeholder:text-muted-foreground aria-invalid:border-[#A8232E]'}
          onChange={event=>updateAnswer(key,event.target.value)} />
      </label>)}
    </div>
  </div>:null}
  {categoryMessage&&<output className="block text-sm">{categoryMessage}</output>}
  <CategoryDetailGroups requestedField={requestedField} model={categoryModel} answers={draft.answers} onChange={updateAnswer}
    onHelp={()=>void openHelp()} onPhotos={()=>showPhotos()} onDiscovery={()=>setStep(1)} onOffers={showOffers}
    omittedFields={studio?studioProductFacts:[...hiddenProductDetails,'exchangeShopProduct']}/>
  {productQuestions}
  {materialSuggestions.length>0&&<details className="rounded-xl border p-4"><summary>Material suggestions</summary><p className="mt-2 text-sm text-muted-foreground">Use a suggestion only if it describes the actual product.</p><div className="mt-3 flex flex-wrap gap-2">{materialSuggestions.map(material=><button key={material} type="button" className={buttonClass} onClick={()=>{const current=detailText(draft.answers,'materials');updateAnswer('materials',current?current+', '+material:material);}}>{material}</button>)}</div></details>}
  {privateReferences}
  </>}
  </section>
  {studio&&!guided?<section className={panelClass+' order-5'} aria-labelledby="delivery-returns"><h2 id="delivery-returns" className="text-lg font-bold">Delivery &amp; returns</h2>
    {!guided&&<div className="grid gap-3 sm:grid-cols-2">
      <label className="grid gap-2 text-sm font-semibold">Ready to send in (days)<input id="studio-preparationDays" inputMode="numeric" value={detailText(draft.answers,'preparationDays')} onChange={event=>updateAnswer('preparationDays',event.target.value)} className={inputClass+' font-normal'} /></label>
      {packedWeightField}
      <label className="grid gap-2 text-sm font-semibold">Package size <span className="text-xs font-normal text-[#46536F]">Length × width × height with units</span>
        <input id="studio-packageSize" className={inputClass+' font-normal'} value={typeof draft.answers.packageSize==='string'?draft.answers.packageSize:''} onChange={event=>updateAnswer('packageSize',event.target.value)} />
      </label>
    </div>}
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E4DACA] px-3 py-2">
      <p className="min-w-0 flex-1 basis-44 text-sm">{returnPolicyEnabled?<>For eligible products, customers can request a change-of-mind return within <strong>{returnWindowDays} days of delivery</strong>.</>:'See the current return policy for eligible requests.'}</p>
      <Link className="section-link inline-flex min-h-11 items-center" href="/returns">Return policy</Link>
    </div>
  </section>:null}
  </fieldset>
  {guided&&step===4?<GuidedCheck
    approved={caseState==='ready_for_decision'}
    stockReview={firstCounts?<StartingStock rows={firstCounts}
      disabled={editor.busy||operating||!!pendingAction||!!editor.comparison||editor.pendingSave}
      onDefer={()=>void sendForReview(true)} />:
     sent&&stockWasConfirmed?<p className="mt-3 rounded-xl bg-[#DFECE4] p-3 text-sm text-[#236548]">
      <strong>Starting stock confirmed.</strong> You only need to update it if your counts change.
      {editor.saved?.publication&&<Link className="ml-1 inline-block font-semibold underline" href={'/seller/products/'+encodeURIComponent(editor.saved.publication.productId)+'/availability'}>Manage stock</Link>}</p>:
     sent&&editor.saved?.offers.offers.some(row=>row.included&&!row.browseOnly)?<p className="mt-3 rounded-xl bg-[#F4EFE6] p-3 text-sm">
      This submission didn’t change your stock. {editor.saved.publication
        ? <>Confirm your counts in <Link className="inline-block py-2 font-semibold underline" href={'/seller/products/'+encodeURIComponent(editor.saved.publication.productId)+'/availability'}>Manage stock</Link> before customers can order.</>
        : 'Once Hastabazaar checks your category, use Manage stock to confirm your counts before customers can order.'}</p>:null}
    categoryToSetUp={categoryModel.status==='unmapped'?selectedCategory?.nameEn||categoryModel.name||'this category':undefined}
    helpRequested={helpRequested} helpReply={helpReply}
    summaries={checkSummaries} issues={stepIssues} sent={sent} onChange={moveGuided}
    busy={editor.busy||operating||!!pendingAction||!!editor.comparison} hasSaved={!!editor.saved}
    onHelp={()=>void openHelp()} onCompare={()=>void editor.compare()}/>:null}
  {guided?<GuidedBottomBar confirmStock={!!firstCounts} step={step} busy={operating||!!pendingAction||!!editor.comparison} sent={step===4&&sent} canSend={readyToSend&&(!firstProduct||!editor.dirty&&!editor.busy&&!editor.pendingSave)} saved={!!editor.saved&&!editor.dirty&&!editor.pendingSave&&!pendingUpload}
    onFixMedia={mediaProblem?()=>moveGuided(0,{field:'coverImage',reason:mediaProblem}):undefined} mediaBlocksSave={!!editor.mediaError}
    status={pendingUpload?waitForUpload:invalidWeight&&weightIssue?weightIssue.reason:editor.status} error={stepError} missing={redesigned?(stepIssues[step]?.length??stepIssues.flat().length):undefined}
    onBack={()=>moveGuided(step-1)} onNext={nextGuided} onSave={()=>invalidWeight?showDetail('packedWeightGrams'):void editor.flush()}/>:null}
  {!studio?<div className="flex flex-wrap items-center justify-between gap-3 border-t pt-5"><button type="button" className={buttonClass} disabled={editor.busy||operating||!!pendingAction} onClick={()=>void openHelp()}>Get help with this product</button><div className="flex gap-2">{step>0&&<button type="button" className={buttonClass} onClick={()=>setStep(step-1)}>Back</button>}{step<2&&<button type="button" className={buttonClass} onClick={()=>setStep(step+1)}>Continue</button>}</div></div>:null}
  </div>
  {guided?<aside className={redesigned?'min-w-0 space-y-4':'hidden min-w-0 space-y-4 xl:block'} aria-label="Product preview and progress">
    <section hidden={step===4} className={panelClass} aria-labelledby="guided-preview-title"><h2 id="guided-preview-title" className="font-bold">How customers will see it</h2>
      <ProductIntakePreview compact snapshot={draft} offer={offer} uploads={serverUploads} photoFiles={photoFiles} tradingName={tradingName}
        customerPrice={redesigned?customerPrice:undefined}
        customerStatus={redesigned?(offer?.browseOnly?'For browsing only':draftStock===null?'Stock to add':`${draftStock} in this draft.`):undefined} />
    </section><GuidedReadiness complete={completeSteps} issues={redesigned?stepIssues:undefined} onChange={moveGuided}/>
  </aside>:<aside className="min-w-0 space-y-4" hidden={!studio&&step!==2} aria-label="Review product information">
    {pendingUpload||failedUpload?<p className="text-sm">{pendingUpload?waitForUpload:mediaProblem} <button type="button" className="min-h-11 underline" onClick={()=>showPhotos()}>Open photos and video</button></p>:null}
    <ProductReviewReadiness checks={weightIssue?[{label:'Packed weight',issue:weightIssue},...checks]:checks} busy={pendingUpload||!!failedUpload||editor.busy||operating||editor.pendingSave||!!pendingAction||!!editor.comparison} onFocus={showDetail} onReview={()=>void sendForReview()} />
    <section className={panelClass} aria-labelledby="after-you-send">
      <h2 id="after-you-send" className="font-bold">What happens after you send</h2>
      <StepLine label="Product review progress" className="grid-cols-2 xl:!grid-cols-1" steps={[
        {id:'send',label:'You send it',state:inReview||reviewedVersionInShop?'complete':'current',detail:'When all checks are done'},
        {id:'review',label:'Hastabazaar checks it',state:reviewedVersionInShop?'complete':inReview?'current':'upcoming',detail:'Photos, details and price'},
        {id:'live',label:'It goes live',state:reviewedVersionInShop?'complete':'upcoming',detail:'Or we tell you what to change'},
      ]} />
      <button id="product-help" type="button" className="min-h-11 scroll-mt-24 text-left text-sm font-semibold text-[#A8232E] underline underline-offset-4 disabled:opacity-50" disabled={editor.busy||operating||!!pendingAction} onClick={()=>void openHelp()}>Stuck? Ask Hastabazaar to help fill this in</button>
    </section>
    <section className={panelClass} aria-labelledby="customer-preview-heading">
      <h2 id="customer-preview-heading" className="font-bold">How customers will see it</h2>
      <ProductIntakePreview snapshot={draft} offer={offer} uploads={serverUploads} photoFiles={photoFiles} tradingName={tradingName} compact={studio} showProposedPricing={!studio} variantPricing={launchPricing} />
    </section>
    {editor.saved?.guidance.ordering.length?<details className={panelClass}><summary className="min-h-11 cursor-pointer">Facts to establish before ordering</summary><ul className="space-y-2 text-sm">{editor.saved.guidance.ordering.map((issue,index)=><li key={issue.field+index}>{issue.reason} <button type="button" onClick={()=>showDetail(issue.field)} className="min-h-11 underline">Open the relevant detail</button></li>)}</ul></details>:null}
  </aside>}
  </div>
  {guided&&step===4?<GuidedStorefrontPreview draft={draft} offerId={offer?.id} occasionNames={occasionNames} deliveryRates={deliveryRates}
    settings={{id:editor.saved?.id??'private-product-preview',sellerId:sellerId??'',tradingName:tradingName??'Seller shop',
      categoryName:selectedCategory?.nameEn??'',participationRoute:pricing?.route==='sale_linked'?'managed_maker':undefined,
      launchPricing:launchPricing,uploads:serverUploads}}/>:null}
  {studio&&!guided?<Link href="/seller/products/intakes" className="section-link inline-flex min-h-11 items-center">Saved product workspaces</Link>:null}
  {message&&<div className="rounded-xl border bg-card p-4 text-sm"><output className="block">{message}</output>{pendingAction&&<button type="button" disabled={operating} className="mt-3 min-h-11 underline" onClick={()=>void runAction(pendingAction,pendingAction.action==='proposal'&&pendingAction.decision==='accept')}>Retry same action</button>}</div>}
  <div ref={helpSection}>{help&&<><ProductHelpRequest workspace={help} selectedOfferId={offer?.id} busy={operating} onSend={note=>void sendSaved(help,'help',note)} onCancel={()=>setHelp(null)}/>{(editor.dirty||editor.saved?.versionId!==help.versionId)&&<button type="button" className={buttonClass} disabled={operating} onClick={()=>void openHelp()}>Refresh assistance details</button>}</>}</div>
 {editor.saved&&<ProductIntakeHistory draftId={editor.saved.id} uploads={serverUploads}/>}</div>;
}
