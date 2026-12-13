import { parseLocation } from '../delivery/validation';

export const registrationMapPinFields = ['pickupMapPin', 'returnMapPin'] as const;
export type RegistrationPinPurpose = 'pickup' | 'return';

export function parseRegistrationMapPin(value?: string) {
  if (!value) return undefined;
  try {
    if (value.length > 200) throw new Error();
    const point: unknown = JSON.parse(value);
    if (!point || typeof point !== 'object' || Object.keys(point).some(key => !['latitude', 'longitude', 'accuracy'].includes(key))) throw new Error();
    return parseLocation(point);
  } catch {
    throw new Error('Select a valid map pin or remove it.');
  }
}
