import {sellerJobGuard} from '../staff/seller-job';
import { digestFormRequest } from '../forms/submission';
import { operationalBusinessNotificationStatements } from '../operations/business-notifications';
import { parseSellerPhone, sellerPhoneCountries } from '../sellers/contact-phone';
import { PublicProfileAuthorityError, PublicProfileError, type ProfileCommand } from '../sellers/public-profile-types';
import { profileWorkflowInternals as workflow } from '../sellers/public-profile-workflow';
import { hasLocalDetail } from '../sellers/registration-address';
import { normalizeSellerRegistrationEmail } from '../sellers/registration-email';
import { publicProfileTaskInsert, routeNewReviewTask } from '../workflows/review-tasks';

const eventName = 'staff_saved_seller_request';
const keys = ['email','phone','pickupAddress','returnAddress','description','publicName','publicCity'] as const;
type Field = typeof keys[number];
type Values = Record<Field,string>;
type Diff = { field:Field; before:string; after:string };
type Profile = {
  owner:string; ownerEmail:string; active:string; updated:number; status:string; municipality:string;
  email:string; phone:string; description:string|null; version:number; about:string; publicName:string; publicCity:string;
  intakeVersion:number|null; intakeAt:number|null; answers:string|null;
};
type Place = {
  id:string; purpose:'pickup'|'returns'; province:string; district:string; municipality:string;
  ward:string|null; locality:string; updated:number;
};
type ChangeInput = ProfileCommand & { expectedRevision:string; changes:unknown; reason:string; confirmed:boolean };
type EventPayload = { changes:Diff[]; reason:string; intakeVersion:number|null; source:{version:number;at:number}|null };

function checkAccess(db:D1Database, actorId:string,id:string) {
  return sellerJobGuard(db,actorId,id,['job.seller_details'],PublicProfileAuthorityError);
}

// An admin edit must not sever the link to the original owner's form answers.
export async function registrationAnswerSource(db:D1Database,id:string,version:number,at:number) {
  if(version>1) {
    const entry=await db.prepare(`SELECT payload_json AS payload FROM seller_public_profile_events
      WHERE seller_id=? AND action=? AND created_at=? ORDER BY id DESC LIMIT 1`)
      .bind(id,eventName,at).first<{payload:string}>();
    if(entry) {
      const payload=JSON.parse(entry.payload) as EventPayload;
      if(payload.intakeVersion===version && payload.source) return payload.source;
    }
  }
  return {version,at};
}

async function current(db:D1Database,id:string,actorId:string) {
  const [shop,places]=await Promise.all([
    db.prepare(`SELECT s.user_id AS owner,u.email AS ownerEmail,u.status AS active,s.updated_at AS updated,s.status,s.municipality,
      s.support_email AS email,s.support_phone AS phone,s.business_description AS description,
      COALESCE(NULLIF(p.display_name,''),NULLIF(s.trading_name,''),s.legal_name,'') AS publicName,
      COALESCE(NULLIF(p.public_city,''),s.municipality,'') AS publicCity,
      p.version,p.about,r.version AS intakeVersion,r.updated_at AS intakeAt,r.answers_json AS answers
      FROM seller_profiles s JOIN users u ON u.id=s.user_id
      JOIN seller_public_profile_states p ON p.seller_id=s.id
      LEFT JOIN seller_registration_intakes r ON r.seller_id=s.id AND r.user_id=s.user_id WHERE s.id=?`)
      .bind(id).first<Profile>(),
    db.prepare(`SELECT id,purpose,province,district,municipality,ward,locality,updated_at AS updated
      FROM seller_operational_addresses WHERE seller_id=? AND purpose IN ('pickup','returns') ORDER BY purpose`)
      .bind(id).all<Place>(),
  ]);
  if(!shop) throw new PublicProfileError('Reopen this shop to check its profile.',404);
  const answers:Record<string,string[]>=JSON.parse(shop.answers??'{}');
  function address(purpose:Place['purpose']) {
    const row=places.results.find(p=>p.purpose===purpose);
    return row?[row.locality,row.ward?'Ward '+row.ward:'',row.municipality,row.district,row.province].filter(Boolean).join(', '):
      answers[purpose==='pickup'?'pickupAddress':'returnAddress']?.[0]??'';
  }
  const values:Values={email:shop.email,phone:shop.phone,pickupAddress:address('pickup'),returnAddress:address('returns'),
    publicName:shop.publicName,publicCity:shop.publicCity,description:shop.about || shop.description || ''};
  const revision=await digestFormRequest({id,actorId,shop,places:places.results});
  return {shop,places:places.results,answers,values,revision};
}

export async function readSellerRequestedChanges(db:D1Database,id:string,actorId:string) {
  await checkAccess(db,actorId,id);
  const [{shop,values,revision},events]=await Promise.all([current(db,id,actorId),
    db.prepare(`SELECT e.id,e.created_at AS at,u.display_name AS actor,e.payload_json AS payload
      FROM seller_public_profile_events e JOIN users u ON u.id=e.actor_id
      WHERE e.seller_id=? AND e.action=? ORDER BY e.created_at DESC,e.id DESC`)
      .bind(id,eventName).all<{id:string;at:number;actor:string;payload:string}>()]);
  await checkAccess(db,actorId,id);
  const history=events.results.map(({id,at,actor,payload})=>{
    const {changes,reason}=JSON.parse(payload) as EventPayload;
    return {id,at,actor,changes,reason};
  });
  return {values,revision,history,active:shop.active==='active'};
}

function validate(input:ChangeInput, saved:Values, municipality:string) {
  const raw=input.changes;
  if(!input.confirmed || typeof input.reason!=='string' || input.reason.trim().length<10 || input.reason.length>1000
    || /\p{Cc}/u.test(input.reason.replace(/\r?\n/g,' ')))
    throw new PublicProfileError('Confirm the seller asked for this and give a reason in 10 to 1,000 characters.',400);
  if(!raw || typeof raw!=='object' || Array.isArray(raw)
    || Object.keys(raw).some(k=>!keys.includes(k as Field)))
    throw new PublicProfileError('Only shop contacts, addresses and public shop details can change here.',400);
  const changes:Diff[]=[];
  for(const field of keys) {
    if(!Object.hasOwn(raw,field)) continue;
    const value=(raw as Values)[field];
    if(typeof value!=='string'||!value.trim()||/[<>\p{Cc}]/u.test(field==='description'?value.replace(/\r?\n/g,' '):value))
      throw new PublicProfileError('Please enter the new detail in plain text.',400);
    let after=value.trim();
    if(field==='email') {
      const normalized=normalizeSellerRegistrationEmail(after);
      if(!normalized) throw new PublicProfileError('Check the shop email address.',400);
      after=normalized;
    } else if(field==='phone') {
      after=after.replace(/[ ()-]/g,'');
      if(/^\d{10}$/.test(after)) after='+977'+after;
      const country=sellerPhoneCountries.find(c=>after.startsWith('+'+c.dial));
      if(!country) throw new PublicProfileError('Start the shop phone with the country code, such as +977.',400);
      try { after=parseSellerPhone(after.slice(country.dial.length+1),country.code).phone; }
      catch { throw new PublicProfileError('Check the shop phone number and country code.',400); }
    } else if(field==='publicName'||field==='publicCity') {
      const max=field==='publicName'?160:120;
      if(after.length>max)throw new PublicProfileError('Use up to '+max+' characters for the '+(field==='publicName'?'shop name.':'town.'),400);
    } else if(field==='description') {
      if(after.length>2000) throw new PublicProfileError('Use up to 2,000 characters for the shop description.',400);
    } else if(!hasLocalDetail(after,municipality)) {
      throw new PublicProfileError('Include the street, tole or landmark in the address. Use up to 500 characters.',400);
    }
    if(after!==saved[field]) changes.push({field,before:saved[field],after});
  }
  if(!changes.length) throw new PublicProfileError('Change at least one detail before saving.',400);
  return changes;
}

export async function saveSellerRequestedChanges(db:D1Database,input:ChangeInput, onEmailChange?:(addresses:string[])=>Promise<boolean>) {
  const {sellerId:id,actorId,now,requestId,expectedRevision}=input;
  const authority=await sellerJobGuard(db,actorId,id,['job.seller_details'],PublicProfileAuthorityError);
  const {shop,places,answers,values,revision}=await current(db,id,actorId);
  if(shop.active!=='active') throw new PublicProfileAuthorityError('This seller account is inactive.');
  const intent=await workflow.command(db,input,'staff_assistance',id,expectedRevision,
    {changes:input.changes,reason:input.reason,confirmed:input.confirmed});
  if(intent.receipt.replayed) return intent.receipt.result;
  if(revision!==expectedRevision) throw new PublicProfileError('These details changed. Reopen the shop and check the latest details.');
  const changes=validate(input,values,shop.municipality);
  const next={...values};
  for(const change of changes) next[change.field]=change.after;
  const has=(field:Field)=>changes.some(c=>c.field===field);
  const statements=[...authority.statements,...workflow.guard(db,`EXISTS(SELECT 1 FROM seller_profiles s
    JOIN users u ON u.id=s.user_id JOIN seller_public_profile_states p ON p.seller_id=s.id
    WHERE s.id=? AND s.user_id=? AND u.status='active' AND s.status=? AND s.updated_at=? AND p.version=?
      AND HEX(s.support_phone)=HEX(?) AND HEX(s.support_email)=HEX(?) AND HEX(COALESCE(s.business_description,''))=HEX(?))
    AND (SELECT COUNT(*) FROM seller_operational_addresses WHERE seller_id=? AND purpose IN ('pickup','returns'))=?`,
    [id,shop.owner,shop.status,shop.updated,shop.version,shop.phone,shop.email,shop.description??'',id,places.length])];
  for(const row of places) statements.push(...workflow.guard(db,`EXISTS(SELECT 1 FROM seller_operational_addresses
    WHERE id=? AND seller_id=? AND purpose=? AND updated_at=? AND HEX(locality)=HEX(?) AND province=? AND district=?
    AND municipality=? AND COALESCE(ward,'')=?)`,[row.id,id,row.purpose,row.updated,row.locality,row.province,row.district,row.municipality,row.ward??'']));
  if(has('phone')) {
    const country=sellerPhoneCountries.find(c=>next.phone.startsWith('+'+c.dial))!;
    answers.phoneCountry=[country.code]; answers.phone=[next.phone.slice(country.dial.length+1)];
  }
  for(const [field,purpose,pin] of [['pickupAddress','pickup','pickupMapPin'],['returnAddress','returns','returnMapPin']] as const) {
    if(!has(field)) continue;
    answers[field]=[next[field]];
    delete answers[pin];
    const row=places.find(place=>place.purpose===purpose);
    const stamp=Math.max(now,(row?.updated??0)+1);
    statements.push(row?db.prepare(`UPDATE seller_operational_addresses SET province='',district='',municipality='',ward=NULL,
      locality=?,same_as_address_id=NULL,updated_at=? WHERE seller_id=? AND id=?`).bind(next[field],stamp,id,row.id):
      db.prepare(`INSERT INTO seller_operational_addresses(id,seller_id,purpose,province,district,municipality,locality,is_public,created_at,updated_at)
        VALUES(?,?,?,'','','',?,0,?,?)`).bind(crypto.randomUUID(),id,purpose,next[field],stamp,stamp));
  }
  const publicOnly=changes.every(change=>change.field==='publicName'||change.field==='publicCity');
  const source=!publicOnly&&shop.intakeVersion!==null && shop.intakeAt!==null
    ? await registrationAnswerSource(db,id,shop.intakeVersion,shop.intakeAt):null;
  if(!publicOnly && shop.intakeVersion!==null) {
    statements.push(...workflow.guard(db,`EXISTS(SELECT 1 FROM seller_registration_intakes
      WHERE seller_id=? AND user_id=? AND version=? AND updated_at=?)`,[id,shop.owner,shop.intakeVersion,shop.intakeAt]),
      db.prepare(`UPDATE seller_registration_intakes SET version=version+1,answers_json=?,updated_at=? WHERE seller_id=? AND user_id=?`)
        .bind(JSON.stringify(answers),now,id,shop.owner));
  } else if(!publicOnly) statements.push(...workflow.guard(db,'NOT EXISTS(SELECT 1 FROM seller_registration_intakes WHERE seller_id=?)',[id]));
  if(!publicOnly) statements.push(db.prepare(`UPDATE seller_profiles SET support_email=?,support_phone=?,business_description=?,updated_at=? WHERE id=?`)
    .bind(next.email,next.phone,has('description')?next.description:shop.description,Math.max(now,shop.updated+1),id));
  if(has('email')||has('phone')) {
    statements.push(db.prepare('UPDATE seller_public_profile_states SET support_request_id=? WHERE seller_id=?').bind(requestId,id),
      ...await operationalBusinessNotificationStatements(db,{kind:'seller.support_contact',sourceId:id,eventId:requestId,actorId,now,
        detail:'A staff member updated your shop contact details at your request. Check them in Shop profile. Your sign-in details stayed the same.'}));
  }
  // Only the existing profile review can publish a change. Keep drafts, media and publication timing intact.
  const desired={
    ...(has('description')&&next.description!==shop.about?{about:next.description}:{}),
    ...(has('publicName')?{publicName:next.publicName}:{}),
    ...(has('publicCity')?{publicCity:next.publicCity}:{}),
  };
  const scope=Object.keys(desired).sort();
  const correctionId=scope.length?crypto.randomUUID():null;
  if(correctionId) {
    const profile=await workflow.state(db,id,now);
    const hash=await digestFormRequest(scope);
    if(await db.prepare(`SELECT 1 FROM seller_public_profile_corrections WHERE seller_id=? AND scope_hash=?
      AND status IN ('requested','clarification','authorized')`).bind(id,hash).first())
      throw new PublicProfileError('A change to these shop details is already waiting. Open Shop profile to finish it first.');
    statements.push(db.prepare(`INSERT INTO seller_public_profile_corrections(id,seller_id,owner_id,category,fields_json,scope_hash,
      original_base_version,original_json,base_version,desired_json,requested_by,requested_at,reason,operation_request_id)
      VALUES(?,?,?,'staff_requested',?,?,?,?,?,?,?,?,?,?)`)
      .bind(correctionId,id,shop.owner,JSON.stringify(scope),hash,shop.version,profile.json,shop.version,JSON.stringify(desired),
        actorId,now,input.reason.trim(),requestId),
      publicProfileTaskInsert(db,correctionId,now,now,true),
      ...await operationalBusinessNotificationStatements(db,{kind:'seller.profile_correction',sourceId:correctionId,eventId:requestId,actorId,now,
        status:'requested',detail:'A staff member saved your requested shop changes for review. Customers will see the new details after approval.'}));
  }
  const payload:EventPayload={changes,reason:input.reason.trim(),source,intakeVersion:publicOnly||shop.intakeVersion===null?null:shop.intakeVersion+1};
  statements.push(db.prepare(`INSERT INTO seller_public_profile_events(id,seller_id,actor_id,action,reason,payload_json,created_at)
    VALUES(?,?,?,?,?,?,?)`).bind(crypto.randomUUID(),id,actorId,eventName,'A staff member saved changes requested by the seller.',JSON.stringify(payload),now));
  const result=await intent.commit(statements,{descriptionReview:!!correctionId});
  const sent=has('email') && onEmailChange ? await onEmailChange([shop.ownerEmail,shop.email,next.email]).catch(()=>false) : true;
  if(correctionId) await routeNewReviewTask(db,{sourceType:'public_profile_correction',sourceId:correctionId},now);
  return sent ? result : {descriptionReview:!!correctionId,noticeFailed:true};
}
