import type { DraftAnswers } from './draft-contract';

// Use only owner-bound submitted registration answers for checklist progress.
// This is independent of approval and never grants commercial permissions.
export function acceptedRegistrationTerms(answers:DraftAnswers, terms:{version?:string;context:string}) {
  return Boolean(terms.version && terms.context && answers.hasBusinessTaxRegistration?.[0]==='no'
    && answers.managedAgreementAccepted?.[0]==='yes' && answers.applicationAcknowledgement?.[0]==='yes'
    && answers.managedAgreementVersion?.[0]===terms.version
    && answers.managedAgreementContext?.[0]===terms.context);
}
