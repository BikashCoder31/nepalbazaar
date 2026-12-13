import type { DraftAnswers } from './draft-contract';
import { registrationAddressIssue } from './registration-address';

export const registrationSteps = [
  ['How you’ll sell', '', 'How do you want to sell?'],
  ['Your business', 'Name, type, PAN', 'Your business'],
  ['Contact & pickup', 'Verify your email', 'Contact & pickup'],
  ['Documents', 'Optional now', 'Documents'],
  ['Agree & submit', '', 'Agree & submit'],
] as const;
export const contactStep = 2;

// A bookmark only. The wizard and submission API still enforce their own checks.
export function registrationResumeStep(answers: DraftAnswers, emailVerified: boolean) {
  if (!['yes', 'no'].includes(answers.hasBusinessTaxRegistration?.[0] ?? '')) return 0;
  const saved = answers.registrationStep?.[0];
  const contactReady = emailVerified && !registrationAddressIssue(key => answers[key]?.[0] ?? '');
  if (saved !== undefined && /^[0-4]$/.test(saved)) {
    return contactReady ? Number(saved) : Math.min(Number(saved), contactStep);
  }
  // Older drafts have no bookmark. Suggest the first unfinished part.
  if (!answers.legalName?.[0]?.trim()) return 1;
  return contactReady ? 3 : contactStep;
}
