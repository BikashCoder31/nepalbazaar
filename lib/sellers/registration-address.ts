import { districtBelongsToProvince, normalizeDistrict, normalizeProvince } from '../checkout/nepal-address';
import { municipalityDistricts } from './pickup-map-area';

export type AddressField = 'province' | 'district' | 'municipality' | 'pickupAddress' | 'returnAddress';
export type AddressIssue = { field: AddressField; message: string };

// Area suggestions alone cannot identify a collection or return entrance.
export function hasLocalDetail(address: string, municipality: string) {
  return address.length >= 3 && address.length <= 500 && address.split(/[,;\n]/u).some(value => {
    const part = value.trim();
    return /\p{L}/u.test(part) && !/^(?:nepal|नेपाल|ward\s*(?:no\.?\s*)?[-\d ]+)$/iu.test(part)
      && part.toLowerCase() !== municipality.toLowerCase()
      && !normalizeProvince(part) && !normalizeDistrict(part) && !municipalityDistricts(part);
  });
}

export function registrationAddressIssue(get: (key: AddressField) => string): AddressIssue | undefined {
  const province = normalizeProvince(get('province').trim());
  if (!province) return {field:'province',message:'Select the pickup province.'};
  const district = normalizeDistrict(get('district').trim());
  if (!district || !districtBelongsToProvince(district, province))
    return {field:'district',message:'Select a district in ' + province + '.'};
  const municipality = get('municipality').trim();
  if (!/\p{L}/u.test(municipality) || municipality.length > 120)
    return {field:'municipality',message:'Enter the pickup municipality.'};
  const matches = municipalityDistricts(municipality);
  if (matches && !matches.has(district))
    return {field:'municipality',message:'Choose a municipality in ' + district + ' or change the district.'};
  if (!hasLocalDetail(get('pickupAddress').trim(),municipality))
    return {field:'pickupAddress',message:'Add a street, tole or nearby landmark to the pickup address.'};
  if (!hasLocalDetail(get('returnAddress').trim(),municipality))
    return {field:'returnAddress',message:'Add a street, tole or nearby landmark to the return address, or choose the same address as pickup.'};
}
