// Two stand-ins the tabs' cases put in, kept apart from the world (boards.world.test-utils.ts)
// because the tests mock the packages they stand in for (@tpg-kit/import, @tpg-kit/geocoder), and a
// mock factory that loaded the world would wait on the world's own imports of those packages. This module
// imports nothing at run time; the world hands it the case's log (install(), setPlacesLog). The cases'
// landmarks live here for the same reason, and the world re-exports them.
import type { LocationInfo } from '@tpg-kit/import';
import type { Log } from '../../../tooling/vitest/equiv.test-utils';

export const PARIS = { lat: 48.8584, lng: 2.2945 };
export const ROME = { lat: 41.8902, lng: 12.4922 };
export const LONDON = { lat: 51.5007, lng: -0.1246 };

let log: Log | null = null;
/** The case's log (null between cases). */
export function setPlacesLog(next: Log | null): void {
  log = next;
}
const say = (line: string) => {
  if (!log) throw new Error('no case is running');
  log(line);
};

/** The countries a 5K can land in, around the cases' landmarks: within two degrees of one, else open water. */
const PLACES: { at: { lat: number; lng: number }; code: string; flag: string; country: string; region: string }[] = [
  { at: PARIS, code: 'FR', flag: '🇫🇷', country: 'France', region: 'Île-de-France' },
  { at: ROME, code: 'IT', flag: '🇮🇹', country: 'Italy', region: 'Lazio' },
  { at: LONDON, code: 'GB', flag: '🇬🇧', country: 'United Kingdom', region: 'England' },
];

/**
 * @tpg-kit/import's identifyLocationsBatch (pinned by its own goldens over the real geocoder): what the
 * 5K tracker asks, answered from PLACES, keyed as the real one keys (each point's lat and lng to four
 * places).
 */
export async function identifyLocationsBatch(coords: { lat: number; lng: number }[]): Promise<Map<string, LocationInfo | null>> {
  say(`identifyLocationsBatch ${coords.length} points`);
  const out = new Map<string, LocationInfo | null>();
  for (const c of coords) {
    const p = PLACES.find((x) => Math.abs(x.at.lat - c.lat) < 2 && Math.abs(x.at.lng - c.lng) < 2);
    out.set(
      `${c.lat.toFixed(4)},${c.lng.toFixed(4)}`,
      p
        ? {
            countryCode: p.code,
            claims: [p.code],
            countryName: p.country,
            regionName: p.region,
            flag: p.flag,
            formatted: `${p.flag} ${p.country}, ${p.region}`,
          }
        : null,
    );
  }
  return out;
}

/** @tpg-kit/geocoder's loadGeocoder: asked for, never loaded (the geocoder is pinned in its own package). */
export async function loadGeocoder(): Promise<boolean> {
  say('loadGeocoder');
  return false;
}
