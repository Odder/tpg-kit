// E4: readable cases for each option the package takes instead of reading the app's settings.
// Every expected value was recorded with the settings store, the
// analysisLinks flag or the country list set to match (the time zone pinned to UTC and the
// default locale to en-US, as in format.golden.test.ts).

import { registerCountryAreas, type CountryArea } from '@tpg-kit/targets';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pinDefaultLocale } from './default-locale.test-utils';
import { generation, pinTimeZone } from './golden.test-utils';
import {
  DEFAULT_EXPORT_FORMAT,
  MESSAGE_VARIABLES,
  SAMPLE_EXPORT_ROWS,
  areaLabel,
  buildTargetsMapUrl,
  closestSingleDiscord,
  closestSingleTSV,
  defaultExportContext,
  distanceDiscord,
  distanceTSV,
  hostLeaderboardCustom,
  paletteOnSite,
  renderAnnouncement,
  tpgDiscord,
  type AnnouncementOptions,
} from './index';
import type { DistanceFormatOptions } from '@tpg-kit/geo';
import type { HostLeaderboardRow } from '@tpg-kit/scoring';
import type { GeneratedTarget } from '@tpg-kit/targets';

let unpin: (() => void)[] = [];
beforeAll(() => {
  unpin = [pinTimeZone(), pinDefaultLocale()];
});
afterAll(() => {
  for (const undo of unpin.reverse()) undo();
});

const row = (name: string, distanceKm: number, points: number, rank: number): HostLeaderboardRow => ({
  name,
  players: [name],
  playerIds: [name],
  coord: { lat: 0, lng: 0 },
  sourceCoords: [{ lat: 0, lng: 0 }],
  distanceKm,
  rank,
  points,
  breakdown: [],
  imageUrls: [],
});
const board = [row('player-a', 5, 5000, 1), row('player-b', 42.5, 4200, 2), row('player-c', 1200, 3100, 3)];
const lines: GeneratedTarget[] = [
  { coord: { lat: 10, lng: 20 }, lineEnd: { lat: 30, lng: 40 } },
  { coord: { lat: -5, lng: -15 }, lineEnd: { lat: 5, lng: 25 } },
];
const LINK = 't=l:gaK/$l/kQm965M87rMblgI_NUqIe3SA:RCAg';
// The public site, which the site passes (D60; it was format's default).
const SITE = 'https://tpg.odder.dev';

describe('renderAnnouncement: { unit, analysisLinks, siteUrl }', () => {
  const msg = {
    template: '{maplink} | {leaderboard} | {winner:distance} | {results:within:30mi:distance:round} | {resultCount:within:10}',
    targetLine: '',
    resultLine: '{name}',
  };
  const r = (o: Partial<AnnouncementOptions> = {}) =>
    renderAnnouncement(lines, msg, generation('line'), { rows: board, leaderboardSlug: 'cup-a' }, { siteUrl: SITE, ...o });

  it('leaves the shipped settings alone by default: km, classic links (on the site it is given)', () => {
    expect(r()).toBe(`https://tpg.odder.dev/closest/single?${LINK} | https://tpg.odder.dev/leaderboard/cup-a | 5.00 km | 5 km, 43 km | 1`);
  });

  it('reads a bare distance, and a bare band, in the unit it is given', () => {
    expect(r({ unit: 'miles' })).toBe(`https://tpg.odder.dev/closest/single?${LINK} | https://tpg.odder.dev/leaderboard/cup-a | 3.11 mi | 3 mi, 26 mi | 1`);
    expect(r({ unit: 'smoots' })).toBe(
      `https://tpg.odder.dev/closest/single?${LINK} | https://tpg.odder.dev/leaderboard/cup-a | 2938 smoots | 2938 smoots, 24974 smoots | 0`,
    );
  });

  it('opens the fallback {maplink} in Analysis with analysisLinks on', () => {
    expect(r({ analysisLinks: true })).toBe(
      `https://tpg.odder.dev/analysis/proximity?${LINK} | https://tpg.odder.dev/leaderboard/cup-a | 5.00 km | 5 km, 43 km | 1`,
    );
    expect(r({ unit: 'miles', analysisLinks: true })).toBe(
      `https://tpg.odder.dev/analysis/proximity?${LINK} | https://tpg.odder.dev/leaderboard/cup-a | 3.11 mi | 3 mi, 26 mi | 1`,
    );
  });

  it('points {maplink} and {leaderboard} at the site it is given', () => {
    expect(r({ siteUrl: 'https://example.invalid' })).toBe(
      `https://example.invalid/closest/single?${LINK} | https://example.invalid/leaderboard/cup-a | 5.00 km | 5 km, 43 km | 1`,
    );
  });

  it('prints {end} in the pinned time zone', () => {
    const out = renderAnnouncement(
      [],
      { template: '{end}|{end:relative}|{end:date}', targetLine: '' },
      generation('point'),
      { roundEnd: '2030-06-01T18:00' },
      { siteUrl: SITE },
    );
    expect(out).toBe('<t:1906567200:f>|<t:1906567200:R>|<t:1906567200:D>');
  });
});

describe('buildTargetsMapUrl: { analysisLinks }', () => {
  it('opens the classic page by default and Analysis with the option on', () => {
    expect(buildTargetsMapUrl(lines, generation('line'), SITE)).toBe(`https://tpg.odder.dev/closest/single?${LINK}`);
    expect(buildTargetsMapUrl(lines, generation('line'), SITE, { analysisLinks: true })).toBe(`https://tpg.odder.dev/analysis/proximity?${LINK}`);
    expect(buildTargetsMapUrl([{ coord: { lat: 1, lng: 2 }, radius: 300 }], generation('circle'), 'https://example.invalid', { analysisLinks: true })).toBe(
      'https://example.invalid/analysis/proximity?t=c:dg*TWO7IwD/',
    );
  });
});

describe("the announcement palette's {maplink} hint", () => {
  const hint = (siteUrl?: string) => paletteOnSite(MESSAGE_VARIABLES, siteUrl).find((v) => v.token === '{maplink}')?.hint;
  it('names the address the link goes to: the site it is given', () => {
    expect(hint(SITE)).toBe('One link that shows every target on the map (tpg.odder.dev). Auto-shortened when it covers more than one target.');
    expect(hint('https://cup.example.invalid')).toBe(
      'One link that shows every target on the map (cup.example.invalid). Auto-shortened when it covers more than one target.',
    );
  });
  it('names none without one, and the registry names none', () => {
    expect(hint()).toBe('One link that shows every target on the map. Auto-shortened when it covers more than one target.');
    expect(MESSAGE_VARIABLES.find((v) => v.token === '{maplink}')?.hint).toBe(hint());
    expect(paletteOnSite(MESSAGE_VARIABLES, SITE).filter((v) => v.token !== '{maplink}')).toEqual(MESSAGE_VARIABLES.filter((v) => v.token !== '{maplink}'));
  });
});

describe('defaultExportContext: { unit }', () => {
  it('maps the app unit onto the export unit keys, km by default', () => {
    expect(defaultExportContext()).toEqual({ defaultUnit: 'km' });
    expect(defaultExportContext({ unit: 'km' })).toEqual({ defaultUnit: 'km' });
    expect(defaultExportContext({ unit: 'miles' })).toEqual({ defaultUnit: 'mi' });
    expect(defaultExportContext({ unit: 'smoots' })).toEqual({ defaultUnit: 'smoots' });
  });

  it('renders the sample rows in the unit it is given', () => {
    const tsv = (unit?: 'miles' | 'smoots') =>
      hostLeaderboardCustom(SAMPLE_EXPORT_ROWS, DEFAULT_EXPORT_FORMAT, defaultExportContext(unit ? { unit } : undefined));
    expect(tsv()).toBe(
      'Rank\tName\tDistance (km)\tPoints\tLatitude\tLongitude\tLocation\n1\tplayer-a + player-b\t3.42\t8765\t44.77380\t-35.87500\t🌊 N. Atlantic\n2\tplayer-b\t51.8\t7012\t40.68920\t-74.04450\t🇺🇸 USA\n3\tplayer-c\t1241\t5430\t-33.85680\t151.21530\t🇦🇺 Australia',
    );
    expect(tsv('miles')).toBe(
      'Rank\tName\tDistance (mi)\tPoints\tLatitude\tLongitude\tLocation\n1\tplayer-a + player-b\t2.13\t8765\t44.77380\t-35.87500\t🌊 N. Atlantic\n2\tplayer-b\t32.2\t7012\t40.68920\t-74.04450\t🇺🇸 USA\n3\tplayer-c\t771\t5430\t-33.85680\t151.21530\t🇦🇺 Australia',
    );
    expect(tsv('smoots')).toBe(
      'Rank\tName\tDistance (smoots)\tPoints\tLatitude\tLongitude\tLocation\n1\tplayer-a + player-b\t2010\t8765\t44.77380\t-35.87500\t🌊 N. Atlantic\n2\tplayer-b\t30438\t7012\t40.68920\t-74.04450\t🇺🇸 USA\n3\tplayer-c\t728993\t5430\t-33.85680\t151.21530\t🇦🇺 Australia',
    );
  });
});

describe('the leaderboards: { unit, precision }', () => {
  const near = [
    { point: { lat: 1, lng: 2, description: 'Place 1' }, distanceToTarget: 0.42, distanceToAntipode: 0, isInAntipodeZone: false },
    { point: { lat: -3.5, lng: 4.25 }, distanceToTarget: 12345.6, distanceToAntipode: 0, isInAntipodeZone: false },
  ];
  const cases: [DistanceFormatOptions | undefined, string, string][] = [
    [
      undefined,
      '🥇 420 m — Place 1 (1.000000, 2.000000)\n🥈 12,346 km — -3.5000, 4.2500 (-3.500000, 4.250000)',
      'km)\tLatitude\tLongitude\tDescription\tLocation\n1\t0.420\t1\t2\tPlace 1\tPlace 1\n2\t12346\t-3.5\t4.25\t\t-3.5000, 4.2500',
    ],
    [
      { unit: 'km', precision: 'fixed' },
      '🥇 420 m — Place 1 (1.000000, 2.000000)\n🥈 12345.600 km — -3.5000, 4.2500 (-3.500000, 4.250000)',
      'km)\tLatitude\tLongitude\tDescription\tLocation\n1\t0.420\t1\t2\tPlace 1\tPlace 1\n2\t12346\t-3.5\t4.25\t\t-3.5000, 4.2500',
    ],
    [
      { unit: 'miles', precision: 'smart' },
      '🥇 1378 ft — Place 1 (1.000000, 2.000000)\n🥈 7,671 mi — -3.5000, 4.2500 (-3.500000, 4.250000)',
      'mi)\tLatitude\tLongitude\tDescription\tLocation\n1\t0.261\t1\t2\tPlace 1\tPlace 1\n2\t7671\t-3.5\t4.25\t\t-3.5000, 4.2500',
    ],
    [
      { unit: 'miles', precision: 'fixed' },
      '🥇 1378 ft — Place 1 (1.000000, 2.000000)\n🥈 7671.198 mi — -3.5000, 4.2500 (-3.500000, 4.250000)',
      'mi)\tLatitude\tLongitude\tDescription\tLocation\n1\t0.261\t1\t2\tPlace 1\tPlace 1\n2\t7671\t-3.5\t4.25\t\t-3.5000, 4.2500',
    ],
    [
      { unit: 'smoots' },
      '🥇 247 smoots — Place 1 (1.000000, 2.000000)\n🥈 7,254,436 smoots — -3.5000, 4.2500 (-3.500000, 4.250000)',
      'smoots)\tLatitude\tLongitude\tDescription\tLocation\n1\t247\t1\t2\tPlace 1\tPlace 1\n2\t7254436\t-3.5\t4.25\t\t-3.5000, 4.2500',
    ],
  ];
  for (const [o, discord, tsv] of cases) {
    it(`closest, single: ${JSON.stringify(o)}`, () => {
      expect(closestSingleDiscord(near, undefined, o)).toBe(`Closest Points\n\n${discord}`);
      expect(closestSingleTSV(near, undefined, o)).toBe(`Rank\tDistance (${tsv}`);
    });
  }

  it('the distance simulation, and a count printed in the pinned locale', () => {
    const dist = [{ participant: { id: 't-1', name: 'team-a', color: '#000' }, avgDistance: 1234.5, avgLandDistance: 0.25 }];
    expect([distanceDiscord(dist), distanceTSV(dist)]).toEqual([
      'Avg Distance Results (lower = better)\n\n🥇 team-a — Land: 250 m · Global: 1,235 km',
      'Rank\tName\tAvg Land Distance (km)\tAvg Global Distance (km)\n1\tteam-a\t0.250\t1235',
    ]);
    expect([distanceDiscord(dist, { unit: 'miles', precision: 'fixed' }), distanceTSV(dist, { unit: 'miles', precision: 'fixed' })]).toEqual([
      'Avg Distance Results (lower = better)\n\n🥇 team-a — Land: 820 ft · Global: 767.082 mi',
      'Rank\tName\tAvg Land Distance (mi)\tAvg Global Distance (mi)\n1\tteam-a\t0.155\t767',
    ]);
    const tpg = [
      {
        participant: { id: 't-1', name: 'team-a', color: '#000' },
        configurationsPlayed: 12345,
        avgPosition: 1.5,
        avgPoints: 2,
        winRate: 50,
        podiumRate: 75,
        positionDistribution: [],
      },
    ];
    expect(tpgDiscord(tpg)).toBe('TPG Results (12,345 games)\n\n🥇 team-a — Avg Pos: 1.50 · Win: 50.0% · Top 3: 75%');
  });
});

describe('areaLabel: the country list targets has loaded', () => {
  afterAll(() => registerCountryAreas(null as unknown as CountryArea[]));

  it('names countries by key until the list loads, then by name', () => {
    expect(areaLabel(generation('point', { area: 'countries', countryCodes: ['AA', 'BB', 'CC', 'DD', 'EE'] }))).toBe('AA, BB, CC +2 more');
    registerCountryAreas([{ key: 'AA', name: 'Country A' }] as unknown as CountryArea[]);
    expect(areaLabel(generation('point', { area: 'countries', countryCodes: ['AA', 'BB'] }))).toBe('Country A, BB');
  });
});
