// Line TPGs Line Heat knows without a host context: generators rebuilt from
// what a public board shows, for games this browser doesn't host.
//
// A board publishes its scoring rules exactly but not its generator, so a
// preset's settings are reconstructed from the published lines and say so.

import { defaultGeneration } from '@tpg-kit/targets';
import type { Coordinate } from '@tpg-kit/base';
import type { GenerationSettings } from '@tpg-kit/targets';

/** One TPG the page can simulate. */
export interface LineTpg {
  id: string;
  name: string;
  /** Where the settings come from, one line. */
  source: string;
  settings: GenerationSettings;
  /** Lines in a round (a gauntlet's count can follow the field). */
  lines: number;
  /** How a round is scored, in words. */
  scoring: string;
  /** Published board whose real rounds can be overlaid. */
  boardSlug?: string;
  /** Rounds of that board drawn under other settings, left out of the overlay. */
  skipRounds?: number[];
  /** What was fitted rather than read, for the "how this was built" note. */
  fitted?: string[];
  /** The real rounds, when the page already has them (host contexts). */
  rounds?: { coord: Coordinate; lineEnd: Coordinate }[][];
}

// The boundaries dataset's continent = Europe, plus the two transcontinental
// countries whose European parts the board draws in.
const EUROPE = [
  'FR',
  'UA',
  'BY',
  'LT',
  'RU',
  'CZ',
  'DE',
  'EE',
  'LV',
  'NO',
  'SE',
  'FI',
  'LU',
  'BE',
  'MK',
  'AL',
  'XK',
  'ES',
  'DK',
  'RO',
  'HU',
  'SK',
  'PL',
  'IE',
  'GB',
  'GR',
  'AT',
  'IT',
  'CH',
  'NL',
  'LI',
  'RS',
  'HR',
  'SI',
  'BG',
  'SM',
  'MC',
  'AD',
  'ME',
  'BA',
  'PT',
  'MD',
  'GI',
  'VA',
  'IS',
  'MT',
  'JE',
  'GG',
  'IM',
  'AX',
  'FO',
  'KZ',
  'TR',
];

const path = (pts: [number, number][]): Coordinate[] => pts.map(([lng, lat]) => ({ lat, lng }));

/**
 * European Lines (CG). Fitted to its 859 lines from rounds 2–15:
 *  - both ends uniform by area on European land: Iceland and Svalbard to the
 *    Urals (nothing east of 61.0°E), Turkey only in Thrace, no Canaries/Azores,
 *    no Russian Arctic islands (none of 1,718 ends there, ~4 expected);
 *  - Russia and Kazakhstan at 0.22× the density of everywhere else — the drop
 *    follows their borders, not a longitude (eastern Ukraine is at full density);
 *  - at least 400 km long (shortest seen: 401 km), no maximum (longest 5,063 km);
 *  - no separation between lines, crossings allowed;
 *  - one line per player still in (68 in round 2, 54 in round 15).
 * Round 1 was drawn differently (40 lines, the shortest 142 km).
 */
export function europeanLines(): LineTpg {
  const settings = defaultGeneration({
    area: 'countries',
    countryCodes: EUROPE,
    targetMode: 'line',
    targetCount: 60,
    samplingMode: 'area',
    regionWeights: [
      { key: 'RU', weight: 0.22 },
      { key: 'KZ', weight: 0.22 },
    ],
    minLineLengthKm: 400,
    lineAnchor: 'endpoints',
    exclusions: [
      {
        id: 'europe',
        kind: 'polygon',
        mode: 'include',
        enabled: true,
        name: 'West of the Urals',
        path: path([
          [-25, 34],
          [61.05, 34],
          [61.05, 84],
          [-25, 84],
        ]),
      },
      {
        // Anatolia: offshore along the Aegean, mid-channel through the
        // Dardanelles, the Sea of Marmara and the Bosphorus.
        id: 'anatolia',
        kind: 'polygon',
        mode: 'exclude',
        enabled: true,
        name: 'Anatolia',
        path: path([
          [29.8, 35.5],
          [28.45, 36.55],
          [27.35, 36.62],
          [27.2, 37.0],
          [27.15, 37.62],
          [26.25, 38.25],
          [26.25, 38.8],
          [26.68, 39.25],
          [26.05, 39.45],
          [26.05, 40.0],
          [26.24, 40.04],
          [26.395, 40.15],
          [26.7, 40.37],
          [27.5, 40.75],
          [28.5, 40.88],
          [28.98, 40.98],
          [29.04, 41.05],
          [29.065, 41.085],
          [29.075, 41.15],
          [29.12, 41.21],
          [29.14, 41.245],
          [29.5, 41.6],
          [30, 42.3],
          [45, 42.3],
          [45, 35.5],
        ]),
      },
      {
        // Novaya Zemlya and Franz Josef Land; Svalbard (Norway, west of 40°E) stays in.
        id: 'russian-arctic',
        kind: 'polygon',
        mode: 'exclude',
        enabled: true,
        name: 'Russian Arctic islands',
        path: path([
          [40, 69.5],
          [61.05, 69.5],
          [61.05, 84],
          [40, 84],
        ]),
      },
    ],
  });
  return {
    id: 'preset:european-lines',
    name: 'European Lines',
    source: 'CG — rebuilt from the board',
    settings,
    lines: 60,
    scoring: 'Metres from your submission to the nearest line, lowest wins. Gauntlet: the furthest player each round is out.',
    boardSlug: 'european-lines',
    skipRounds: [1],
    fitted: [
      'Both ends uniform by area on European land, Iceland and Svalbard to the Urals (61°E), Turkey only in Thrace, no Russian Arctic islands',
      'Russia and Kazakhstan drawn at 0.22× (fitted: 271 ends where full density would give ~1,240)',
      'At least 400 km long, no maximum, crossings allowed',
      'One line per player still in: 68 → 54 so far',
    ],
  };
}

export function presets(): LineTpg[] {
  return [europeanLines()];
}
