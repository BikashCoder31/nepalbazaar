import { getFormAnswerById } from '../db/repositories/form-answers';
import type { SellerApplicationDetail } from '../db/repositories/seller-applications';
import { staffMutationGuard } from '../db/repositories/staff-mutation-guard';
import { registrationAnswerSource } from './seller-requested-changes';
import { registrationAddressIssue } from '../sellers/registration-address';
import { sellerNotificationEmail } from '../sellers/registration-email';
import { parseRegistrationMapPin } from '../sellers/registration-map-pins';
import { readRegistrationProgress, type RegistrationRecord } from '../sellers/registration-store';
import { registrationApplicantType, registrationStructure, registrationStructureLabel } from '../sellers/registration-structure';

function pinLabel(value: string) {
  try {
    const point = parseRegistrationMapPin(value);
    return point ? [point.latitude.toFixed(6), point.longitude.toFixed(6)].join(', ') +
      (point.accuracy == null ? '' : ' (within ' + Math.round(point.accuracy) + ' m)') : null;
  } catch {
    return 'Check the saved map location';
  }
}

// Only project explicitly reviewed fields. Never send raw form JSON, file keys,
// agreement context tokens or the seller's private draft to the browser.
export async function readSellerApplicationSubmission(db: D1Database, application: SellerApplicationDetail, actorId: string, now: number) {
  const checkAccess = () => staffMutationGuard(db,actorId,'seller.application.review',Error,'super_admin');
  await checkAccess();
  const row = await db.prepare(`SELECT u.email AS accountEmail,r.version,r.updated_at AS updatedAt,r.answers_json AS answers,
      r.documents_json AS documents,r.review_ready AS ready
    FROM seller_registration_intakes r JOIN seller_profiles s ON s.id=r.seller_id AND s.user_id=r.user_id
    JOIN users u ON u.id=s.user_id WHERE r.seller_id=? AND r.user_id=?`).bind(application.id,application.userId)
    .first<{accountEmail:string;version:number;updatedAt:number;answers:string;documents:string;ready:number}>();
  const record: RegistrationRecord | null = row ? {
    sellerId: application.id, version: row.version, answers: JSON.parse(row.answers),
    documents: JSON.parse(row.documents), ready: Boolean(row.ready),
  } : null;
  const text = (key: string) => {
    const answer = record?.answers[key]?.[0];
    return typeof answer === 'string' ? answer.trim() : '';
  };
  const email = sellerNotificationEmail(row?.accountEmail ?? application.supportEmail,row?.answers ?? null);
  // Staff corrections advance the edit version without creating a new seller declaration.
  const source = row && await registrationAnswerSource(db,application.id,row.version,row.updatedAt);
  const [progress, snapshot] = await Promise.all([
    record ? readRegistrationProgress(db,record,email ?? '',now) : null,
    // This review only covers the owner's answers saved with this exact submission.
    db.prepare(`SELECT f.id FROM form_answer_sets f JOIN audit_logs a
        ON a.request_id=f.request_id AND a.actor_id=f.actor_id AND a.subject_type=f.subject_type
        AND a.subject_id=f.subject_id AND a.created_at=f.created_at
      WHERE f.subject_type='seller' AND f.subject_id=? AND f.actor_id=?
        AND f.form_id='seller.application' AND f.created_at=? AND a.action=?
        AND COALESCE(json_extract(a.next_json,'$.version'),1)=?
      ORDER BY f.id DESC LIMIT 1`)
      .bind(application.id, application.userId, source?.at ?? application.createdAt,
        source && source.version > 1 ? 'seller.registration.updated' : 'seller.application.submitted',
        source?.version ?? 1).first<{id:string}>(),
  ]);
  const saved = snapshot ? await getFormAnswerById(db,snapshot.id) : null;
  const extra = saved?.answers.answers.map(({label, choiceLabels, value}) => ({
    label,
    value: choiceLabels?.join(', ') || (Array.isArray(value) ? value.join(', ')
      : typeof value === 'boolean' ? (value ? 'Yes' : 'No')
      : typeof value === 'string' || typeof value === 'number' ? String(value) : ''),
  })) ?? [];
  const address = record && registrationAddressIssue(text);
  const missing = [...new Set([...(progress?.missing ?? []), ...(address ? [address.message] : [])])];
  const current = await db.prepare(`SELECT s.user_id AS ownerId,s.updated_at AS updatedAt,r.version FROM seller_profiles s
    LEFT JOIN seller_registration_intakes r ON r.seller_id=s.id AND r.user_id=s.user_id WHERE s.id=?`)
    .bind(application.id).first<{ownerId:string;updatedAt:number;version:number|null}>();
  await checkAccess();
  if (current?.ownerId !== application.userId || current.updatedAt !== application.updatedAt || current.version !== (row?.version ?? null)) {
    throw new Error('The seller updated this registration. Reload to see the latest details.');
  }
  const maker = application.participationRoute === 'managed_maker';
  // The profile groups several structures as company. Only show an exact, matching declaration.
  const declared = record?.answers.applicantType;
  const registered = record?.answers.hasBusinessTaxRegistration;
  const structure = application.participationRoute === 'registered_seller' && registered?.length === 1 &&
    registered[0] === 'yes' && declared?.length === 1 ? registrationStructure(declared[0]) : null;
  return {
    version: row?.version, updatedAt: row?.updatedAt, email, missing, extra,
    registrationTypeLabel: structure && registrationApplicantType(structure) === application.applicantType
      ? registrationStructureLabel(structure) : null,
    tradingName: text('tradingName'), phoneCountry: text('phoneCountry'), publicCity: text('publicCity'),
    pickupAddress: text('pickupAddress'), returnAddress: text('returnAddress'),
    pickupPin: pinLabel(text('pickupMapPin')), returnPin: pinLabel(text('returnMapPin')),
    governmentIdType: maker ? text('governmentIdType') : '',
    governmentId: maker ? text('governmentIdDescription') : '',
    personalPan: maker ? text('personalPan') : '',
    applicationConfirmed: text('applicationAcknowledgement') === 'yes',
    agreementAccepted: text(maker ? 'managedAgreementAccepted' : 'acceptedTerms') === 'yes',
    agreementVersion: maker ? text('managedAgreementVersion') : application.sellerAgreementVersion,
  };
}

export type SellerApplicationSubmission = Awaited<ReturnType<typeof readSellerApplicationSubmission>>;
