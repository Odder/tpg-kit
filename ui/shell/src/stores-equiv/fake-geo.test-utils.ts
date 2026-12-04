// The geocoder and the land check, as the settings cases see them: what @tpg-kit/geocoder gives the
// settings store (geocode, geocoderReady and landVersion as Readables, landAt), over a world the
// steps set. As in
// the real ones, geocode answers null until the map is in, and a change to land bumps the version.
import { createReadable, type Readable } from '@tpg-kit/base';

export interface GeoPlace {
  code: string;
  claims: string[];
  name: string;
}

const places = new Map<string, GeoPlace | null>();
const land = new Map<string, boolean | null>();
const ready = createReadable(false);
const version = createReadable(0);
const key = (lat: number, lng: number) => `${lat},${lng}`;

export const geocoderReady: Readable<boolean> = ready;
export const landVersion: Readable<number> = version;
export function geocode(lat: number, lng: number): GeoPlace | null {
  if (!ready.get()) return null;
  return places.get(key(lat, lng)) ?? null;
}
export function landAt(lat: number, lng: number): boolean | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return land.get(key(lat, lng)) ?? null;
}

export const control = {
  /** The country map is in, with these places (lat,lng → place; missing is sea). */
  ready(at: Record<string, GeoPlace | null>) {
    for (const [k, v] of Object.entries(at)) places.set(k, v);
    ready.set(true);
  },
  /** Land answers arrive (lat,lng → on land, or null while unknown); the version moves. */
  land(at: Record<string, boolean | null>) {
    for (const [k, v] of Object.entries(at)) land.set(k, v);
    version.set(version.get() + 1);
  },
};
