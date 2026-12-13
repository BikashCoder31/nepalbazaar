import { DISTRICTS_BY_PROVINCE, districtBelongsToProvince, normalizeDistrict, normalizeProvince } from '../checkout/nepal-address';
import centers from './pickup-map-areas.json';

type AreaFields = { province: string; district: string; municipality: string };
export type RegistrationMapAddress = AreaFields | string;

type Center = [number, number];
type DistrictCenter = { center: number[]; municipalities: Record<string, number[]> };

// Approximate centroids derived from Open Knowledge Nepal's LocalBoundaries
// district and local-level GeoJSON, licensed CC BY 4.0. These only position the map.
// https://localboundries.oknp.org/download/ · https://creativecommons.org/licenses/by/4.0/
const districts: Record<string, DistrictCenter> = centers;
const municipalityAliases: Record<string, string> = { pokharalekhnath: 'pokhara', janakpurdham: 'janakpur' };

function municipalityKey(name: string) {
  const key = name.normalize('NFKC').trim().toLowerCase()
    .replace(/\s+(?:(?:rural|metropolitan|sub[- ]?metropolitan)\s+)?(?:municipality|city)$|\s+(?:gaunpalika|nagarpalika|mahanagarpalika|upamahanagarpalika)$/u, '')
    .replace(/[^\p{L}\p{M}\p{N}]/gu, '');
  return Object.hasOwn(municipalityAliases, key) ? municipalityAliases[key] : key;
}

function lookupMapArea(address: AreaFields): { center: Center; zoom: number } {
  const district = normalizeDistrict(address.district);
  const province = normalizeProvince(address.province);
  const candidates = district ? [district] : province ? DISTRICTS_BY_PROVINCE[province] : Object.keys(districts);
  const municipality = municipalityKey(address.municipality);

  if (municipality) {
    const matches = candidates.flatMap(name => Object.entries(districts[name].municipalities)
      .filter(([label]) => municipalityKey(label) === municipality)
      .map(([, center]) => center));
    if (matches.length === 1) {
      const [latitude, longitude] = matches[0];
      return { center: [latitude, longitude], zoom: 13 };
    }
  }

  if (district) {
    const [latitude, longitude] = districts[district].center;
    return { center: [latitude, longitude], zoom: 10 };
  }

  return { center: [28.2, 84.1], zoom: 7 };
}

export function registrationMapArea(address: RegistrationMapAddress) {
  if (typeof address !== 'string') return lookupMapArea(address);

  const parts = address.split(/[,;\n]/).map(part => part.trim()).filter(Boolean).reverse();
  const province = parts.map(part => normalizeProvince(part.replace(/\s+province$/i, ''))).find(Boolean) ?? '';
  const district = parts.map(part => normalizeDistrict(part.replace(/\s+district$/i, '')))
    .find(name => name && (!province || districtBelongsToProvince(name, province))) ?? '';

  for (const municipality of parts) {
    const area = lookupMapArea({ province, district, municipality });
    if (area.zoom === 13) return area;
  }
  return lookupMapArea({ province, district, municipality: '' });
}

let municipalityIndex: Map<string, Set<string>> | undefined;
export function municipalityDistricts(name: string) {
  if (!municipalityIndex) {
    municipalityIndex = new Map();
    for (const [district, area] of Object.entries(districts)) {
      for (const label of Object.keys(area.municipalities)) {
        const key = municipalityKey(label);
        const matches = municipalityIndex.get(key) ?? new Set<string>();
        matches.add(district);
        municipalityIndex.set(key, matches);
      }
    }
  }
  return municipalityIndex.get(municipalityKey(name));
}
