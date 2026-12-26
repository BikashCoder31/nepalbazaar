import {validateAdminPermissions} from '../marketplace/permissions';
import {staffMutationGuard} from '../db/repositories/staff-mutation-guard';

export class HomepageOutcomeError extends Error{constructor(message:string,readonly status:number){super(message);}}
export type HomepageVisibilityOutcome={actorId:string;productId:string;requestId:string;status:'unconfirmed'}|{actorId:string;productId:string;requestId:string;status:'recorded';record:{hidden:boolean;version:number;recordedAt:number}};
type Actor={id:string;authSubject:string};
type Audit={id:string;action:string;reason:string;previousJson:string;nextJson:string;recordedAt:number};
type Answer={id:string;versionId:string;answersJson:string;version:number};
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const reference=(value:string)=>/^[A-Za-z0-9:_-]{8,191}$/.test(value);
const identity=(value:string)=>/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,190}$/.test(value);
export async function assertHomepageVisibilityActor(db:D1Database,actor:Actor){
 class AuthorityError extends HomepageOutcomeError{constructor(message:string){super(message,403);}}
 const {role}=await staffMutationGuard(db,actor.id,'job.catalog',AuthorityError);
 const row=await db.prepare(`SELECT users.auth_subject subject,profile.permissions_json profile
   FROM users JOIN user_roles r ON r.user_id=users.id AND HEX(r.user_id)=HEX(users.id)
   LEFT JOIN staff_permission_profiles profile ON profile.user_id=users.id AND HEX(profile.user_id)=HEX(users.id)
   WHERE users.id=? AND HEX(users.id)=HEX(?) AND HEX(users.status)=HEX('active') AND HEX(r.role)=HEX(?)`)
   .bind(actor.id,actor.id,role).first<{subject:string|null;profile:string|null}>();
 if(!row||row.subject!==actor.authSubject)throw new AuthorityError('Current signed-in homepage access is required.');
 if(role==='admin'){
  let allowed=false;
  try{allowed=!!row.profile && validateAdminPermissions(JSON.parse(row.profile)).includes('job.catalog');}catch{/* deny invalid profiles */}
  if(!allowed)throw new AuthorityError('Your homepage access changed. Reopen this page.');
 }
 return {role, profile:row.profile};
}

/** Original fact only: no reason, custom answers, resubmission body or replacement action. */
export async function readHomepageVisibilityOutcome(db:D1Database,actor:Actor,productId:string,requestId:string):Promise<HomepageVisibilityOutcome>{
 if(!identity(productId)||!reference(requestId))throw new HomepageOutcomeError('Use the original product and request reference.',400);
 class AuthorityError extends HomepageOutcomeError{constructor(message:string){super(message,403);}}
 const authority=await assertHomepageVisibilityActor(db,actor);
 const audits=await db.prepare("SELECT id,action,reason,previous_json previousJson,next_json nextJson,created_at recordedAt FROM audit_logs WHERE actor_id=? AND HEX(actor_id)=HEX(?) AND subject_type='product' AND subject_id=? AND HEX(subject_id)=HEX(?) AND request_id=? AND HEX(request_id)=HEX(?) AND action IN('homepage.product.hidden','homepage.product.shown') ORDER BY id LIMIT 2").bind(actor.id,actor.id,productId,productId,requestId,requestId).all<Audit>();
 const audit=audits.results.length===1?audits.results[0]:null;
 const answer=audit?await db.prepare("SELECT a.id,a.config_version_id versionId,a.answers_json answersJson,c.version FROM form_answer_sets a JOIN form_config_versions c ON c.id=a.config_version_id WHERE a.form_id='staff.homepage-visibility' AND c.form_id=a.form_id AND a.request_id=? AND a.actor_id=? AND HEX(a.actor_id)=HEX(?) AND a.subject_type='product' AND a.subject_id=? AND HEX(a.subject_id)=HEX(?) LIMIT 1").bind(requestId,actor.id,actor.id,productId,productId).first<Answer>():null;
 let record:Extract<HomepageVisibilityOutcome,{status:'recorded'}>['record']|null=null;
 if(audit&&answer){try{const before:unknown=JSON.parse(audit.previousJson),after:unknown=JSON.parse(audit.nextJson),answers:unknown=JSON.parse(answer.answersJson);if(object(before)&&object(after)&&object(answers)&&answers.formId==='staff.homepage-visibility'&&answers.version===answer.version&&Array.isArray(answers.answers)&&typeof before.homepageHidden==='boolean'&&typeof after.homepageHidden==='boolean'&&before.homepageHidden!==after.homepageHidden&&Number.isSafeInteger(before.version)&&Number(before.version)>=0&&Number.isSafeInteger(after.version)&&after.version===Number(before.version)+1&&typeof after.catalogDigest==='string'&&/^[0-9a-f]{64}$/i.test(after.catalogDigest)&&audit.action===(after.homepageHidden?'homepage.product.hidden':'homepage.product.shown')&&Number.isSafeInteger(audit.recordedAt)&&audit.recordedAt>=0)record={hidden:after.homepageHidden,version:Number(after.version),recordedAt:audit.recordedAt};}catch{/* A retained malformed fact cannot confirm an action. */}}
 const receiptPredicate=audit&&answer?"EXISTS(SELECT 1 FROM audit_logs a JOIN form_answer_sets answer ON answer.request_id=a.request_id WHERE a.id=? AND HEX(a.request_id)=HEX(?) AND HEX(answer.request_id)=HEX(?) AND HEX(a.actor_id)=HEX(?) AND a.subject_type='product' AND HEX(a.subject_id)=HEX(?) AND HEX(a.action)=HEX(?) AND HEX(a.previous_json)=HEX(?) AND HEX(a.next_json)=HEX(?) AND HEX(a.reason)=HEX(?) AND a.created_at=? AND answer.id=? AND answer.form_id='staff.homepage-visibility' AND HEX(answer.actor_id)=HEX(?) AND answer.subject_type='product' AND HEX(answer.subject_id)=HEX(?) AND answer.config_version_id=? AND HEX(answer.answers_json)=HEX(?))":'1=1';
 const values=audit&&answer?[audit.id,requestId,requestId,actor.id,productId,audit.action,audit.previousJson,audit.nextJson,audit.reason,audit.recordedAt,answer.id,actor.id,productId,answer.versionId,answer.answersJson]:[];
 const admin=authority.role==='admin';
 const grant=admin?` AND EXISTS(SELECT 1 FROM staff_permission_profiles p WHERE p.user_id=u.id AND HEX(p.user_id)=HEX(u.id) AND HEX(p.permissions_json)=HEX(?))
   AND EXISTS(SELECT 1 FROM products item JOIN seller_profiles shop ON shop.id=item.seller_id WHERE item.id=? AND HEX(item.id)=HEX(?) AND shop.user_id<>u.id)`:'';
 const proof=await db.prepare(`SELECT CASE WHEN EXISTS(SELECT 1 FROM users u JOIN user_roles staff_role ON staff_role.user_id=u.id WHERE u.id=? AND HEX(u.id)=HEX(?) AND HEX(u.status)=HEX('active') AND HEX(u.auth_subject)=HEX(?) AND HEX(staff_role.user_id)=HEX(u.id) AND HEX(staff_role.role)=HEX(?)${grant}) THEN 1 ELSE 0 END homepage_outcome_authority,CASE WHEN EXISTS(SELECT 1 FROM products p WHERE p.id=? AND HEX(p.id)=HEX(?) AND p.status='published' AND NOT EXISTS(SELECT 1 FROM product_deletions d WHERE d.product_id=p.id)) THEN 1 ELSE 0 END current_product,CASE WHEN (${receiptPredicate}) THEN 1 ELSE 0 END original_receipt`).bind(actor.id,actor.id,actor.authSubject,authority.role,...(admin?[authority.profile,productId,productId]:[]),productId,productId,...values).first<{homepage_outcome_authority:number;current_product:number;original_receipt:number}>();
 if(!proof||Number(proof.homepage_outcome_authority)!==1)throw new AuthorityError('Homepage access changed. Reopen the intended staff account.');if(Number(proof.current_product)!==1)throw new HomepageOutcomeError('The current product is unavailable for this homepage control. Keep the original reference for Help.',409);if(Number(proof.original_receipt)!==1)throw new HomepageOutcomeError('The original receipt changed during this read. No result is assumed.',409);
 return record?{actorId:actor.id,productId,requestId,status:'recorded',record}:{actorId:actor.id,productId,requestId,status:'unconfirmed'};
}
