import {productPublicationFixture,publicationSnapshot} from './product-publication-fixture';
import {readyRegisteredSeller} from './ready-registered-seller';
import {getProductPublicationReview,reviewProductPublication} from '../../lib/products/publication';
import {confirmOfferStock} from '../../lib/products/offer-inventory';
export async function publishedOfferFixture({ packSizes = false, colours = false, exchange = false } = {}){const matrix=publicationSnapshot().offers;matrix.axes=[{id:'size',label:'Size',values:[{id:'small',label:'Small'},{id:'medium',label:'Medium'},{id:'large',label:'Large'}]}];matrix.offers=['small','medium','large'].map((id,index)=>({...matrix.offers[0],id,selection:{size:id},price:String(exchange ? 800 : 600+index*200),stockFamilyKey:id,mediaId:id==='small'?'photo':id+'-photo',browseOnly:false}));if(packSizes){
 matrix.axes.push({id:'pack',label:'Pack size',values:[{id:'single',label:'Single item'},{id:'pair',label:'Pack of 2'}]});
 matrix.offers=matrix.offers.map(row=>({...row,selection:{...row.selection,pack:row.id==='medium'?'pair':'single'},unitsPerOffer:row.id==='medium'?'2':'1'}));
}
if (colours) {
 matrix.axes.unshift({id:'colour',label:'Colour',values:[{id:'brick-red',label:'Brick Red'},{id:'indigo',label:'Indigo'}]});
 matrix.offers=matrix.offers.map(row=>({...row,selection:{...row.selection,colour:row.id==='medium'?'indigo':'brick-red'}}));
}
const f=await productPublicationFixture('',Date.now()-60_000,true,matrix,['medium-photo','large-photo'],exchange?{
 returnEligible:'no',exchangeEligible:'yes',exchangeSizes:'all',warrantyOffered:'yes',warrantyProvider:'Fictional studio',
 warrantyDuration:'6 months',warrantyCoverage:'Loose handles',warrantyTerms:'Show your order number to support.',
 guaranteeOffered:'yes',guaranteeDuration:'30 days',guaranteePromise:'We will replace a loose handle.',
}:undefined);try{await readyRegisteredSeller(f,true);const review=await getProductPublicationReview(f.db,'reviewer',f.sent.caseId);const approved=await reviewProductPublication(f.db,{actorId:'reviewer',requestId:'public-offers-publish',expectedRevision:String(review.revision),now:f.now+8},{caseId:f.sent.caseId,versionId:review.candidate.versionId,expectedCaseRevision:String(review.caseRevision),action:'approve_and_publish',reason:'Review the actual fictional cup sizes and their exact independent physical meanings.',checks:{sameItem:true,accurateCover:true,eligibilityEvidence:[]}});for(const [id,available]of [['small',0],['medium',5],['large',2]] as const)await confirmOfferStock(f.db,{actorId:'registered-owner',requestId:'public-stock-'+id,expectedRevision:null,now:f.now+9},{offerId:id,available,reason:'Count the independent fictional size without sharing another offer allocation.',independentStockConfirmed:true});const product=f.sqlite.prepare('SELECT slug FROM products WHERE id=?').get(review.productId)!;return {...f,approved,productId:review.productId,slug:String(product.slug)};}catch(error){f.dispose();throw error;}}
