import { DISTRICTS_BY_PROVINCE, NEPAL_PROVINCES, type NepalProvince } from '../checkout/nepal-address';
import type { DeliveryLocation } from '../delivery/validation';
import districtData from './pickup-address-boundaries/districts.json';

export type SuggestedPickupAddress = { province: NepalProvince; district: string; municipality?: string };
export type RegistrationAddressFillMode = 'empty' | 'replace';

type Boundary = [name: string, bounds: number[], polygons: string[][]];
type Point = { x: number; y: number; metresPerX: number; metresPerY: number; marginSquared: number };

// District and local-level boundaries from Open Knowledge Nepal's LocalBoundaries (CC BY 4.0).
// WGS84 coordinates are quantized to 1e-5 degree and simplified by about 20 m.
// Each ring contains alternating longitude and latitude deltas as signed varints in base64.
// https://localboundries.oknp.org/download/ · https://creativecommons.org/licenses/by/4.0/
const districts = districtData as unknown as Boundary[];
const municipalityData = {
  Bagmati: () => import('./pickup-address-boundaries/bagmati.json'),
  Gandaki: () => import('./pickup-address-boundaries/gandaki.json'),
  Karnali: () => import('./pickup-address-boundaries/karnali.json'),
  Koshi: () => import('./pickup-address-boundaries/koshi.json'),
  Lumbini: () => import('./pickup-address-boundaries/lumbini.json'),
  Madhesh: () => import('./pickup-address-boundaries/madhesh.json'),
  Sudurpashchim: () => import('./pickup-address-boundaries/sudurpashchim.json'),
};

function decodeRing(base64: string): number[] {
  const bytes = atob(base64);
  const ring: number[] = [];
  let value = 0;
  let shift = 0;
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes.charCodeAt(i);
    value |= (byte & 127) << shift;
    if (byte & 128) {
      shift += 7;
    } else {
      const delta = (value >>> 1) ^ -(value & 1);
      ring.push((ring[ring.length - 2] ?? 0) + delta);
      value = shift = 0;
    }
  }
  return ring;
}

function confidentlyInside([, [west, south, east, north], polygons]: Boundary, point: Point): boolean {
  const { x, y, metresPerX, metresPerY, marginSquared } = point;
  if (x < west || x > east || y < south || y > north) return false;

  let inside = false;
  for (const polygon of polygons) {
    let insidePolygon = false;
    for (const encodedRing of polygon) {
      const ring = decodeRing(encodedRing);
      for (let i = 0, previous = ring.length - 2; i < ring.length; previous = i, i += 2) {
        const ax = (ring[previous] - x) * metresPerX;
        const ay = (ring[previous + 1] - y) * metresPerY;
        const bx = (ring[i] - x) * metresPerX;
        const by = (ring[i + 1] - y) * metresPerY;
        const dx = bx - ax;
        const dy = by - ay;
        const lengthSquared = dx * dx + dy * dy;
        const along = lengthSquared ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lengthSquared)) : 0;
        // The accuracy circle and boundary simplification must fit inside the area.
        if ((ax + along * dx) ** 2 + (ay + along * dy) ** 2 <= marginSquared) return false;
        if ((ay > 0) !== (by > 0) && ax - ay * dx / dy > 0) insidePolygon = !insidePolygon;
      }
    }
    inside ||= insidePolygon;
  }
  return inside;
}

export async function suggestPickupAddress(location: DeliveryLocation): Promise<SuggestedPickupAddress | undefined> {
  const { latitude, longitude, accuracy } = location;
  const point = {
    x: longitude * 100_000,
    y: latitude * 100_000,
    metresPerX: 1.1132 * Math.cos(latitude * Math.PI / 180),
    metresPerY: 1.1132,
    marginSquared: ((accuracy ?? 0) + 25) ** 2,
  };
  const districtMatches = districts.filter(boundary => confidentlyInside(boundary, point));
  if (districtMatches.length !== 1) return;

  const district = districtMatches[0][0];
  const province = NEPAL_PROVINCES.find(name => (DISTRICTS_BY_PROVINCE[name] as readonly string[]).includes(district));
  if (!province) return;

  const local = await municipalityData[province]().catch(() => undefined);
  const boundaries = local?.default as Record<string, unknown> | undefined;
  const municipalities = (boundaries?.[district] ?? []) as Boundary[];
  const matches = municipalities.filter(boundary => confidentlyInside(boundary, point));
  return { province, district, municipality: matches.length === 1 ? matches[0][0] : undefined };
}
