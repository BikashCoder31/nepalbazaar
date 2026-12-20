export const registrationStructures = [
  { value: 'individual', label: 'Sole proprietor / individual business' },
  { value: 'company', label: 'Company / organisation' },
  { value: 'partnership', label: 'Partnership' },
  { value: 'public_limited', label: 'Public Limited' },
  { value: 'private_limited', label: 'Private Limited' },
] as const;

export type RegistrationStructure = typeof registrationStructures[number]['value'];

export function registrationStructure(value: unknown): RegistrationStructure | null {
  return registrationStructures.find(choice => choice.value === value)?.value ?? null;
}

export function registrationStructureLabel(value: unknown): string | null {
  return registrationStructures.find(choice => choice.value === value)?.label ?? null;
}

export function registrationStructureIssue(answers: Record<string, string[]>): string | null {
  const values = answers.applicantType;
  if (!values) return null;
  if (values.length !== 1 || (values[0] && !registrationStructure(values[0])))
    return 'Choose one organization structure under Your business.';
  if (values[0] && values[0] !== 'individual' && answers.hasBusinessTaxRegistration?.[0] !== 'yes')
    return 'Choose Registered business seller before selecting an organization structure.';
  return null;
}

/** Keep the exact answer in the private intake. Bank and evidence checks use these two profile types. */
export function registrationApplicantType(value: RegistrationStructure): 'company' | 'individual' {
  return value === 'individual' ? 'individual' : 'company';
}
