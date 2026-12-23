import type {FormDefinition} from '../forms/types';

function protectedOperation(id:string,route:string,keys:readonly string[],
  audience: 'staff' | 'super_admin' = 'staff', explanation?:string):FormDefinition {
  return Object.freeze({
    id,adapterId:id,route,mode:'operation',audience,
    baseFields:Object.freeze(keys.map(key=>({key,label:key,type:'existing',capability:'protected' as const,
      explanation:'Current authority, original clocks, saved versions and recovery evidence remain server controlled.'}))),
    capabilities:Object.freeze({customFieldTypes:Object.freeze([]),answerBehavior:'none',
      explanation:explanation ?? 'These controls cannot grant access through an assignment, alter business decisions or replace recovery evidence.'}),
  });
}

export const TEAM_GOVERNANCE_FORM=protectedOperation('staff.team-governance','/api/admin/team/governance',[
  'action','sourceId','expectedRevision','reason','primaryId','backupIds','startsAt','endsAt','available','toUserId',
  'title','body','userIds','nextAction','permissions','requestId','formVersion','customAnswers',
]);

export const INCIDENT_REVIEW_FORM=protectedOperation('staff.incident-review','/api/admin/system-health/incidents',[
  'action','incidentId','expectedRevision','ownerId','backupId','impactClass','impactSummary','severity','title',
  'serviceKey','failureSignature','releaseReference','configurationReference','plan','nextAction','nextUpdateAt',
  'resolutionCause','reason','sourceType','sourceId','targetIncidentId','legacyId','expectedLegacyUpdatedAt','requestId','formVersion','customAnswers',
]);

export const GOVERNANCE_FORM_CONTRACTS=Object.freeze({
  'staff.product-packed-weight': protectedOperation('staff.product-packed-weight','/api/admin/products/:id/packed-weight',
    ['grams','expectedGrams','expectedUpdatedAt','reason','requestId'], 'super_admin',
    'A Super Admin can correct the weight of a published product. The product history keeps the old weight, new weight and reason.'),
  'staff.maintenance-window': protectedOperation('staff.maintenance-window','/api/admin/runtime-controls',
    ['action','revision','startsAt','minutes'], 'super_admin', 'Only a Super Admin can schedule or end maintenance. The server checks the saved version, start time and duration.'),
  'staff.automatic-logout': protectedOperation('staff.automatic-logout','/api/admin/runtime-controls',
    ['action','revision','minutes'], 'super_admin', 'A Super Admin can change only their own inactivity limit. The server checks the saved version and allowed time range.'),
  [TEAM_GOVERNANCE_FORM.id]:TEAM_GOVERNANCE_FORM,
  [INCIDENT_REVIEW_FORM.id]:INCIDENT_REVIEW_FORM,
});
