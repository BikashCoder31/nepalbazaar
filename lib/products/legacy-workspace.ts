export {reuseLegacyProductMedia} from './legacy-media';
import {isPackedWeightGrams} from '../shipping/packed-weight';
import {sellerSkuSql} from './stock-codes';
import {commandReceipt,type CommandContext} from '../workflows/contracts';
import {digestFormRequest} from '../forms/submission';
import {getSellerProductForRevision} from '../db/repositories/products';
import {offerAuthority,offerGuard,OfferError} from './offer-support';
import {prepareProductWorkspace,getProductWorkspace} from './intake-workspace';
import {retainOfferMatrix,type OfferMatrix} from './offer-contracts';
import type {ProductDetailAnswers} from './category-fields';
import type {LegacyObservation,LegacyRow} from './legacy-observation';
async function source(db:D1Database,productId:string):Promise<LegacyObservation>{
 const product=await db.prepare('SELECT * FROM products WHERE id=? AND NOT EXISTS(SELECT 1 FROM product_deletions WHERE product_id=products.id)').bind(productId).first<LegacyRow>();if(!product)throw new OfferError('This retained product is unavailable.',404);
 const [media,occasions,head,projection]=await Promise.all([db.prepare('SELECT * FROM product_media WHERE product_id=? ORDER BY sort_order,id').bind(productId).all<LegacyRow>(),db.prepare('SELECT * FROM product_occasions WHERE product_id=? ORDER BY occasion_id').bind(productId).all<LegacyRow>(),db.prepare('SELECT * FROM product_offer_heads WHERE product_id=?').bind(productId).first<LegacyRow>(),getSellerProductForRevision(db,String(product.seller_id),productId)]);
 const matrix=head?.current_version_id?await db.prepare('SELECT matrix_json AS matrix FROM product_offer_versions WHERE id=?').bind(head.current_version_id).first<{matrix:string}>():null;
 const offerMatrix=matrix?retainOfferMatrix(JSON.parse(matrix.matrix)):null;
 if(offerMatrix){
  const live=await db.prepare('SELECT offer_id AS id,offer_json AS offer FROM product_offer_current WHERE product_id=? AND version_id=?')
   .bind(productId,head?.current_version_id).all<{id:string;offer:string}>();
  const weights=new Map(live.results.map(row=>[row.id,JSON.parse(row.offer).packedWeightGrams]));
  for(const row of offerMatrix.offers){
   const grams=weights.get(row.id);
   if(isPackedWeightGrams(grams))row.packedWeightGrams=grams;
  }
 }
 return {product,media:media.results,occasions:occasions.results,sellerSku:projection?.sellerSku??null,offerHead:head,offerMatrix};
}
export async function inspectLegacyProduct(db:D1Database,actorId:string,productId:string){
 await offerAuthority(db,actorId,productId);const current=await source(db,productId),existing=await db.prepare('SELECT l.draft_id AS draftId,d.owner_id AS ownerId FROM product_publication_links l JOIN product_intake_drafts d ON d.id=l.draft_id WHERE l.product_id=?').bind(productId).first<{draftId:string;ownerId:string}>();
 if(existing&&existing.ownerId!==actorId)throw new OfferError('The existing workspace ownership needs authorized reconciliation.');
 await offerAuthority(db,actorId,productId);return {productId,name:String(current.product.name_en),slug:String(current.product.slug),sku:String(current.product.sku),status:String(current.product.status),sourceFingerprint:await digestFormRequest(current),existingDraftId:existing?.draftId??null,observed:current.product,media:current.media.map(file=>({id:String(file.id),originalName:String(file.original_name??file.id),mimeType:String(file.mime_type??'')}))};
}
function rowGuards(db:D1Database,table:string,row:LegacyRow,identity:string){
 if(!/^[a-z_]+$/.test(table)||!/^[a-z_]+$/.test(identity))throw new Error('Invalid internal source table.');
 const entries=Object.entries(row);
 if(entries.some(([column])=>!/^[a-z_]+$/.test(column)))throw new Error('Invalid internal source field.');
 const nullSafeEquality=(db as D1Database & { dialect?: string }).dialect==='mariadb'?'<=>':'IS';
 const statements:D1PreparedStatement[]=[];
 for(let start=0;start<entries.length;start+=30){
  const part=entries.slice(start,start+30);
  const comparisons=part.map(([column,value])=>typeof value==='string'
   ? `HEX(${column})=HEX(?)`
   : `${column} ${nullSafeEquality} ?`);
  statements.push(...offerGuard(db,`EXISTS(SELECT 1 FROM ${table} WHERE ${identity}=? AND ${comparisons.join(' AND ')})`,
   [row[identity],...part.map(([,value])=>value)]));
 }
 return statements;
}
function observedAnswers(value:LegacyObservation):ProductDetailAnswers{
 const p=value.product,answers:ProductDetailAnswers={};const text:Record<string,keyof ProductDetailAnswers>={name_en:'nameEn',name_ne:'nameNe',description_en:'descriptionEn',description_ne:'descriptionNe',producer:'producer',country_of_origin:'countryOfOrigin',materials:'materials',origin_story:'originStory',dimensions:'dimensions',size:'size',colour:'colour',variations:'variations',specifications:'specifications',care_instructions:'careInstructions',safety_information:'safetyInformation',return_conditions:'returnConditions',warranty:'warrantyTerms'};
 for(const [column,key]of Object.entries(text))if(p[column]!==null&&p[column]!==undefined)answers[key]=String(p[column]);
 answers.price=(Number(p.price_paisa)/100).toFixed(2);answers.compareAtPrice=p.compare_at_price_paisa===null?'':(Number(p.compare_at_price_paisa)/100).toFixed(2);answers.inventoryQuantity=String(p.inventory_quantity);answers.preparationDays=Number(p.preparation_days)>0?String(p.preparation_days):'';answers.sellerSku=value.sellerSku??'';answers.occasionIds=value.occasions.map(row=>String(row.occasion_id));
 if(p.made_to_order!==null)answers.madeToOrder=p.made_to_order?'yes':'no';if(p.return_eligible!==null)answers.returnEligible=p.return_eligible?'yes':'no';for(const [column,key]of [['manufactured_at','manufacturedAt'],['expires_at','expiresAt']] as const)if(typeof p[column]==='number')answers[key]=new Date(p[column]).toISOString().slice(0,10);return answers;
}
/** Copies observed facts into private work only. No historical approval, unit meaning, media approval or stock allocation is inferred. */
export async function openLegacyProductWorkspace(db:D1Database,ctx:CommandContext,input:{productId:string;sourceFingerprint:string;retainObserved:boolean}){
 if(!input||Object.keys(input).some(key=>!['productId','sourceFingerprint','retainObserved'].includes(key))||input.retainObserved!==true||!/^\w[\w-]{0,159}$/.test(input.productId)||!/^[a-f0-9]{64}$/.test(input.sourceFingerprint)||ctx.expectedRevision!==null)throw new OfferError('Compare the actual retained product and explicitly open a private workspace.',400);
 const authority=await offerAuthority(db,ctx.actorId,input.productId),event={action:'product.legacy.workspace_opened',subjectType:'product',subjectId:input.productId},receipt=await commandReceipt(db,ctx,event,input);if(receipt.replayed)return receipt.result as {id:string;revision:number;versionId:string;productId:string};
 const existing=await db.prepare('SELECT draft_id AS id FROM product_publication_links WHERE product_id=?').bind(input.productId).first<{id:string}>();if(existing){const work=await getProductWorkspace(db,ctx.actorId,existing.id);return {id:work.id,revision:work.revision,versionId:work.versionId!,productId:input.productId};}
 const observed=await source(db,input.productId);if(await digestFormRequest(observed)!==input.sourceFingerprint)throw new OfferError('The observed product changed. Refresh the source comparison before opening its private workspace.');
 const offers:OfferMatrix=observed.offerMatrix?retainOfferMatrix(structuredClone(observed.offerMatrix)):{axes:[],offers:[]};for(const offer of offers.offers){offer.mediaId=null;offer.stockIntent='';}
 const prepared=await prepareProductWorkspace(db,{...ctx,requestId:await digestFormRequest(['legacy-private-workspace',ctx.requestId])},{draftId:null,sellerId:String(observed.product.seller_id),...(isPackedWeightGrams(observed.product.packed_weight_grams)?{packedWeightGrams:observed.product.packed_weight_grams}:{}),categoryId:observed.product.category_id===null?null:String(observed.product.category_id),answers:observedAnswers(observed),offers,mediaIds:[],privateReview:{...(observed.product.origin_evidence_reference?{originEvidenceReference:String(observed.product.origin_evidence_reference)}:{}),...(observed.product.licence_reference?{licenceReference:String(observed.product.licence_reference)}:{}),...(observed.product.review_note?{note:String(observed.product.review_note)}:{})}});
 const result={...prepared.result,productId:input.productId},statements=[db.prepare('UPDATE products SET updated_at=updated_at WHERE id=?').bind(input.productId),...authority,...rowGuards(db,'products',observed.product,'id'),...offerGuard(db,`EXISTS(SELECT 1 FROM products WHERE id=? AND HEX(COALESCE(${sellerSkuSql('products',db)},''))=HEX(COALESCE(?,'')))`,[input.productId,observed.sellerSku]),...offerGuard(db,'NOT EXISTS(SELECT 1 FROM product_publication_links WHERE product_id=?) AND (SELECT COUNT(*) FROM product_media WHERE product_id=?)=? AND (SELECT COUNT(*) FROM product_occasions WHERE product_id=?)=?',[input.productId,input.productId,observed.media.length,input.productId,observed.occasions.length]),...observed.media.flatMap(row=>rowGuards(db,'product_media',row,'id')),...observed.occasions.flatMap(row=>rowGuards(db,'product_occasions',row,'occasion_id')),...(observed.offerHead?rowGuards(db,'product_offer_heads',observed.offerHead,'product_id'):offerGuard(db,'NOT EXISTS(SELECT 1 FROM product_offer_heads WHERE product_id=?)',[input.productId])),...prepared.statements,db.prepare('INSERT INTO product_publication_links(draft_id,product_id,base_version_id,revision) VALUES(?,?,NULL,0)').bind(result.id,input.productId),db.prepare('INSERT INTO product_legacy_observations(product_id,draft_id,source_fingerprint,observed_json,created_by,created_at) VALUES(?,?,?,?,?,?)').bind(input.productId,result.id,input.sourceFingerprint,JSON.stringify(observed),ctx.actorId,ctx.now),receipt.insert(result)];
 try{await db.batch(statements);}catch(error){const retry=await commandReceipt(db,ctx,event,input);if(retry.replayed)return retry.result as typeof result;throw new OfferError(/constraint|guard|conflict|legacy_/i.test(String(error))?'The source, private workspace or current owner changed. Refresh the comparison; no partial import was committed.':'Opening the workspace is uncertain. Retry this exact request.',/constraint|guard|conflict|legacy_/i.test(String(error))?409:503);}return result;
}
