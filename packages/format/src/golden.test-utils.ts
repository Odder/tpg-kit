// The golden cases: seeded rows, targets, templates, announcements and leaderboards that the
// equivalence tests render through the package, and what they pin. The pinned digests in
// format.golden.test.ts are a recording of these same cases run through a reference
// implementation. There, the options the package takes were set where the reference read them:
// the settings store's distance unit and precision (its own distance functions, over a settable
// store), the analysisLinks flag, and the country list. The sample rows' names are synthetic. So a
// passing test says: the same inputs give the same text, byte for byte, as the recording.
//
// A digest is SHA-256 over the canonical text of everything a category produced (canon, below),
// written with the letters a-p for the hex digits 0-f. Nothing here imports the package at run
// time: a reference implementation is handed in the same shape (GoldenApi), so this file runs
// against both.
//
// The {end} timestamps read a datetime-local string as local time, and a few numbers print in the
// default locale (Number#toLocaleString with no locale), so the time zone and the default locale
// are pinned around every run (PINNED_TZ here, default-locale.test-utils.ts).
//
// Names are synthetic (player-a, player-b …) and the coordinates are random.

import { createHash } from 'node:crypto';
import type {
  ClosestPointResult,
  CombinationResult,
  DistanceFormatOptions,
  DistanceUnit,
  PlayerLeaderboardResult,
  Point,
  TeamLeaderboardResult,
} from '@tpg-kit/geo';
import type { AnnouncementTemplate, HostLeaderboardRow, ScoreTarget } from '@tpg-kit/scoring';
import type { GeneratedTarget, GenerationSettings } from '@tpg-kit/targets';
import type * as Format from './index';

export const digest = (text: string): string =>
  createHash('sha256')
    .update(text)
    .digest('hex')
    .replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[Number.parseInt(c, 16)]);

/** The time zone every golden run is pinned to. */
export const PINNED_TZ = 'UTC';

/** Set the time zone (Node applies a change of process.env.TZ at once); returns the undo. */
export function pinTimeZone(tz: string = PINNED_TZ): () => void {
  const before = process.env.TZ;
  process.env.TZ = tz;
  return () => {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  };
}

/**
 * What the cases call: the package's index, or a reference implementation in the same shape. Two
 * calls keep the recorded shape, where the public site was format's default (MAP_SITE): the
 * options and the base
 * may be left out, and then they mean SITE. The package takes the site from the site now (D60), so
 * format.golden.test.ts hands it in where a case leaves it out.
 */
export type GoldenApi = Omit<typeof Format, 'renderAnnouncement' | 'buildTargetsMapUrl'> & {
  /** The country list areaLabel names countries from (null: not loaded). */
  setCountries(list: { key: string; name: string }[] | null): void;
  renderAnnouncement(
    targets: GeneratedTarget[],
    message: Format.AnnouncementContent,
    generation: GenerationSettings,
    extras?: Format.AnnouncementExtras,
    options?: Partial<Format.AnnouncementOptions>,
  ): string;
  buildTargetsMapUrl(
    targets: GeneratedTarget[],
    generation: GenerationSettings,
    base?: string,
    options?: Parameters<typeof Format.buildTargetsMapUrl>[3],
  ): string;
};

// ─── Canonical text ──────────────────────────────────────────────────────────────────────────

/**
 * JSON-like, but exact: -0, NaN and ±Infinity print as themselves, `undefined` is kept, object
 * keys stay in insertion order, a function prints as <function>, and a thrown error is recorded
 * by its name.
 */
export function canon(v: unknown): string {
  if (v === undefined) return 'undefined';
  if (v === null) return 'null';
  if (typeof v === 'number') return Object.is(v, -0) ? '-0' : String(v);
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .map((k) => `${JSON.stringify(k)}:${canon(o[k])}`)
      .join(',')}}`;
  }
  return `<${typeof v}>`;
}

/** What `f` returns, or `{ throws: <error name> }`. */
export function attempt(f: () => unknown): unknown {
  try {
    return f();
  } catch (e) {
    return { throws: e instanceof Error ? e.name : typeof e };
  }
}

// ─── Seeded randomness ───────────────────────────────────────────────────────────────────────

/** mulberry32: a small seeded stream in [0, 1). */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type Rand = () => number;
const int = (r: Rand, lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo + 1));
const pick = <T>(r: Rand, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
const times = <T>(n: number, f: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => f(i));
const maybe = <T>(r: Rand, p: number, f: () => T): T | undefined => (r() < p ? f() : undefined);
const sample = <T>(r: Rand, xs: readonly T[], n: number): T[] => times(n, () => pick(r, xs));

// ─── Inputs ──────────────────────────────────────────────────────────────────────────────────

/** Synthetic names: ASCII, Unicode (two-byte, astral, CJK, RTL, combining), tabs, sizes. */
export const NAMES: readonly string[] = [
  'player-a',
  'player-b',
  'player-c',
  'player-d',
  'Player-E',
  'Bób 🌍',
  'ÄÖÜ-ß',
  '名前',
  'اسم',
  'é-accent',
  'tab\there',
  'line\nbreak',
  '  spaced  ',
  '<tag>&"q"',
  '',
  'x'.repeat(60),
];

/** Discord tags the way the player directory holds them: ids, handles, blanks. */
const TAG_VALUES: readonly string[] = ['100000000000000001', '100000000000000002', 'handle-a', '@handle-b', '  ', '', '0000', '@'];

/** Settings the app passes: every distance unit, and one it doesn't know. */
export const UNITS = [undefined, 'km', 'miles', 'smoots', 'parsecs'] as const;
const UNIT_KEYS = ['km', 'mi', 'm', 'nmi', 'smoots'] as const;
export const SITE = 'https://tpg.odder.dev';

/** Distances that sit on the formatting boundaries, and random ones. */
const DISTANCES: readonly number[] = [
  0, 0.0004, 0.0015, 0.5, 0.9994, 0.9996, 1, 1.004, 5.555, 9.994, 9.996, 10, 42.456, 99.94, 99.96, 100, 123.5, 999.5, 1000, 1234.5678, 12345.6, 20015.08,
];
const distance = (r: Rand): number => (r() < 0.6 ? pick(r, DISTANCES) : Math.round(r() * 2e7) / 1000);
const POINTS: readonly number[] = [0, 1, 999, 1000, 1234, 12345, 99999, 1234567, -50, 12.5];

const lat = (r: Rand): number => pick(r, [() => r() * 180 - 90, () => Math.round((r() * 180 - 90) * 1e4) / 1e4, () => pick(r, [90, -90, 0, -0, 1e-7, 45.5])])();
const lng = (r: Rand): number =>
  pick(r, [() => r() * 360 - 180, () => Math.round((r() * 360 - 180) * 1e4) / 1e4, () => pick(r, [180, -180, 0, -0, 1e-7, 2.25])])();
const coord = (r: Rand) => ({ lat: lat(r), lng: lng(r) });

const LOCATIONS: readonly (string | undefined)[] = [undefined, '', '🇫🇷 France', '🌊 N. Atlantic', 'tab\tand\nline', 'Place 1'];

/** A rank-sorted leaderboard with ties (a tied row shares the place above it). */
export function rows(r: Rand, n = int(r, 0, 9)): HostLeaderboardRow[] {
  const raw = times(n, () => {
    const team = r() < 0.3;
    const players = team ? sample(r, NAMES, int(r, 2, 3)) : [pick(r, NAMES)];
    const sources = times(int(r, 0, 3), () => coord(r));
    return {
      name: team ? players.join(' + ') : players[0],
      players,
      playerIds: players.map((_, i) => `p-${i}`),
      coord: coord(r),
      sourceCoords: sources,
      distanceKm: distance(r),
      rank: 0,
      points: pick(r, POINTS),
      breakdown: [],
      imageUrls: r() < 0.3 ? ['https://example.invalid/a.png?x=1&y=<2>'] : [],
      location: pick(r, LOCATIONS),
    } as HostLeaderboardRow;
  });
  raw.sort((a, b) => a.distanceKm - b.distanceKm);
  raw.forEach((row, i) => {
    row.rank = i > 0 && (raw[i - 1].distanceKm === row.distanceKm || r() < 0.2) ? raw[i - 1].rank : i + 1;
  });
  if (r() < 0.1) for (const row of raw) row.rank = pick(r, [1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111, 112]);
  return raw;
}

// ─── Export tokens ───────────────────────────────────────────────────────────────────────────

/** The registry's aliases (export-format.ts), which the palette doesn't list. */
const ALIASES: Record<string, string[]> = {
  distance: ['dist'],
  points: ['pts'],
  lat: ['latitude'],
  lng: ['long', 'lon', 'longitude'],
  location: ['loc'],
  gmaps: ['maps', 'url'],
};

/** Args beyond the palette's: every keyword the renderers read, near misses, and junk. */
const EXTRA_ARGS: readonly string[] = [
  'ordinal',
  'ORDINAL',
  'upper',
  'lower',
  'UPPER',
  's1',
  's2',
  's3',
  'S1',
  's0',
  '0',
  '1',
  '2',
  '3',
  '4',
  '6',
  '10',
  'mi',
  'km',
  'm',
  'nmi',
  'nm',
  'smoots',
  'smoot',
  'miles',
  'nautical',
  'kilometre',
  'meter',
  'MI',
  'round',
  'rounded',
  'fixed',
  'smart',
  'raw',
  'comma',
  'commas',
  'Comma',
  'x',
  ' 2 ',
  '1.5',
  '-1',
];

const MALFORMED: readonly string[] = [
  '{',
  '}',
  '{}',
  '{1}',
  '{rank',
  'rank}',
  '{ rank }',
  '{rank:}',
  '{rank::ordinal}',
  '{bogus}',
  '{bogus:mi}',
  '{coord}',
  '{rankk}',
  '{RANK}',
  '{Distance:MI:1}',
  '{name_s1}',
  '{area}',
  '{date}',
  '\\t',
  '\\n',
  '\\\\',
  '\\x',
  '{name}\\t{rank}',
];

const token = (base: string, args: readonly string[]) => (args.length ? `{${base}:${args.join(':')}}` : `{${base}}`);

/** Every combination of a palette variable's group options (each group: one option or none). */
function groupCombos(groups: { options: { value: string }[] }[] | undefined): string[][] {
  let combos: string[][] = [[]];
  for (const g of groups ?? []) combos = combos.flatMap((c) => g.options.map((o) => (o.value ? [...c, o.value] : c)));
  return combos;
}

/** Every export token: each variable and alias with each group combination, plus random args. */
export function exportTokens(api: GoldenApi, r: Rand): string[] {
  const out: string[] = [];
  for (const v of api.exportVariables('midpoint', { announcement: true })) {
    const key = v.token.slice(1, -1);
    const combos = groupCombos(v.groups);
    for (const base of [key, ...(ALIASES[key] ?? []), key.toUpperCase()]) {
      for (const c of base === key ? combos : combos.slice(0, 3)) out.push(token(base, c));
      for (let i = 0; i < 4; i++) out.push(token(base, sample(r, EXTRA_ARGS, int(r, 1, 3))));
    }
  }
  return [...out, ...MALFORMED];
}

const SEPARATORS: readonly string[] = ['\\t', '|', ',', ' · ', ' — ', ' ', '', '\\n', ' {unit} ', ' ({unit:mi}) '];

/** A random row template: a few tokens with separators and literal text. */
const rowTemplate = (r: Rand, tokens: readonly string[]): string =>
  times(int(r, 1, 6), () => pick(r, tokens) + pick(r, SEPARATORS)).join('') + (r() < 0.2 ? ' pts' : '');

const contexts = (r: Rand): Format.ExportContext[] =>
  UNIT_KEYS.flatMap((defaultUnit) => [
    { defaultUnit },
    { defaultUnit, lineUnit: 'mi' as const },
    { defaultUnit, discordTags: Object.fromEntries(NAMES.map((n) => [n.toLowerCase(), pick(r, TAG_VALUES)])) },
  ]);

// ─── Announcements ───────────────────────────────────────────────────────────────────────────

const RESULT_KINDS = ['', 'top', 'bottom', 'place', 'places', 'within', 'beyond', 'points', 'bogus'];
const RESULT_SPECS = ['3', '1', '0', '2', '2-5', '5-2', '500m', '3mi', '2.5km', '30 mi', 'x', '', '1.5', '-1', '1-', '-', '4000', '2000-5000'];
const RESULT_FACTS = ['', 'name', 'mention', 'distance', 'points', 'coords', 'location', 'maps', 'bogus'];
const FACT_ARGS = [[], ['mi'], ['m', 'round'], ['2'], ['comma'], ['upper'], ['s1'], ['nmi', '1']];

/** A {results}/{resultCount} arg: a range, an amount, maybe a fact with its own modifiers. */
export function resultsArg(r: Rand): string {
  const parts = [pick(r, RESULT_KINDS)];
  if (parts[0] || r() < 0.3) parts.push(pick(r, RESULT_SPECS));
  const fact = pick(r, RESULT_FACTS);
  if (fact) parts.push(fact, ...pick(r, FACT_ARGS));
  return parts.join(':');
}

export const MISSING_ARGS = [
  '',
  'names',
  'list',
  'played',
  'played:1',
  'played:2',
  'played:0',
  'played:x',
  'names:played:2',
  'played:2:list',
  'list:names',
  'played:1:played:3',
  'bogus',
];
const END_ARGS = ['', 'relative', 'date', 'time', 'full', 'bogus'];
/** Round ends, as datetime-local strings and worse; two sit in a daylight-saving change. */
const END_VALUES = [
  '2030-06-01T18:00',
  '2026-03-29T02:30',
  '2026-10-25T02:30',
  '2031-12-31T23:59',
  '2030-06-01',
  '2030-06-01T18:00Z',
  '2030-06-01T18:00:30.5',
  '',
  'garbage',
  '2030-13-01T00:00',
  undefined,
];

const argToken = (base: string, arg: string) => (arg ? `{${base}:${arg}}` : `{${base}}`);

/** A message-body token from the registry, with a format or a generated arg. */
function messageToken(api: GoldenApi, r: Rand): string {
  const v = pick(r, api.MESSAGE_VARIABLES);
  const base = v.token.slice(1, -1);
  if (base === 'results' || base === 'resultCount') return argToken(base, r() < 0.3 ? pick(r, v.formats ?? [{ value: '', label: '' }]).value : resultsArg(r));
  if (base === 'winner')
    return argToken(base, r() < 0.5 ? pick(r, v.formats ?? [{ value: '', label: '' }]).value : `${pick(r, RESULT_FACTS)}${r() < 0.3 ? ':mi:2' : ''}`);
  if (base === 'missing' || base === 'missingCount') return argToken(base, pick(r, MISSING_ARGS));
  if (base === 'end') return argToken(base, pick(r, END_ARGS));
  return r() < 0.1 ? argToken(base, 'x') : v.token;
}

const TEXT = ['Round ', '**New round!** ', '\n', ' · ', '# Heading\n', '<', '>', ' ends ', '{nope}', '{area}', '{Round}', '{ROUND}', '{targets:x}', '{', '}'];

function messageTemplate(api: GoldenApi, r: Rand): string {
  return times(int(r, 1, 8), () => (r() < 0.7 ? messageToken(api, r) : pick(r, TEXT))).join(r() < 0.5 ? ' ' : '\n');
}

function targetLine(api: GoldenApi, r: Rand): string {
  return times(int(r, 0, 5), () => (r() < 0.85 ? pick(r, api.TARGET_VARIABLES).token : pick(r, ['{nope}', '{i:2}', ' <', '> ', ' → ']))).join(
    pick(r, [' ', ': ', ' | ']),
  );
}

function resultLine(r: Rand, tokens: readonly string[]): string | undefined {
  return pick(r, [undefined, '', '{medal} {name}', '{rank}. {name} — {distance} {unit}', rowTemplate(r, tokens), rowTemplate(r, tokens)]);
}

type Content = Format.AnnouncementContent;

export function announcementContent(api: GoldenApi, r: Rand, tokens: readonly string[]): Content {
  const lines = () =>
    pick<Record<string, string> | undefined>(r, [
      undefined,
      {},
      { targets: targetLine(api, r) },
      { podium: '{medal} {name}', results: rowTemplate(r, tokens) },
      { targets: '', podium: '', results: '' },
      { results: rowTemplate(r, tokens), targets: targetLine(api, r) },
    ]);
  if (r() < 0.3) return { template: messageTemplate(api, r), targetLine: targetLine(api, r) };
  const out: Partial<AnnouncementTemplate> = { template: messageTemplate(api, r), targetLine: targetLine(api, r) };
  const rl = resultLine(r, tokens);
  if (rl !== undefined) out.resultLine = rl;
  const lt = lines();
  if (lt !== undefined) out.lineTemplates = lt;
  return out as Content;
}

export function generatedTargets(r: Rand, mode: 'point' | 'line' | 'circle', n = int(r, 0, 4)): GeneratedTarget[] {
  return times(n, () => {
    const t: GeneratedTarget = { coord: { lat: Math.round(lat(r) * 1e6) / 1e6, lng: Math.round(lng(r) * 1e6) / 1e6 } };
    if (mode === 'line' && r() < 0.9) t.lineEnd = { lat: Math.round(lat(r) * 1e6) / 1e6, lng: Math.round(lng(r) * 1e6) / 1e6 };
    if (mode === 'circle' && r() < 0.8) t.radius = pick(r, [500, 100, 0, 1234.5]);
    if (r() < 0.3) t.location = pick(r, ['🇫🇷 France', 'Place 1']);
    return t;
  });
}

export function missingPlayers(r: Rand): Format.MissingPlayer[] {
  return times(int(r, 0, 6), (i) => {
    const p: Format.MissingPlayer = { name: pick(r, NAMES) };
    if (r() < 0.5) p.id = `p-${i}`;
    const ago = maybe(r, 0.7, () => int(r, 1, 4));
    if (ago !== undefined) p.lastPlayedAgo = ago;
    if (r() < 0.25) p.optedOut = true;
    return p;
  });
}

const tags = (r: Rand): Record<string, string> | undefined =>
  maybe(r, 0.6, () => Object.fromEntries(sample(r, NAMES, 6).map((n) => [n.toLowerCase(), pick(r, TAG_VALUES)])));

export function extras(r: Rand): Format.AnnouncementExtras {
  const e: Format.AnnouncementExtras = {};
  if (r() < 0.4) e.verifyUrl = pick(r, ['https://example.invalid/verify/abc', '']);
  if (r() < 0.6) e.roundNumber = pick(r, [0, 1, 7, 12]);
  if (r() < 0.5) e.leaderboardSlug = pick(r, ['cup-a', 'season-2', '']);
  if (r() < 0.6) {
    const end = pick(r, END_VALUES);
    if (end !== undefined) e.roundEnd = end;
  }
  if (r() < 0.6) e.missingPlayers = missingPlayers(r);
  if (r() < 0.7) e.rows = rows(r);
  if (r() < 0.2) e.mapLinkUrl = pick(r, ['https://example.invalid/s/abc', '']);
  const t = tags(r);
  if (t) e.discordTags = t;
  return e;
}

/** Every way the app passes its settings to an announcement (and leaving them out). */
export const ANNOUNCEMENT_OPTIONS: readonly (Partial<Format.AnnouncementOptions> | undefined)[] = [
  undefined,
  {},
  { unit: 'km' },
  { unit: 'miles' },
  { unit: 'smoots' },
  { analysisLinks: false },
  { analysisLinks: true },
  { unit: 'miles', analysisLinks: true },
  { siteUrl: SITE },
  { unit: 'parsecs' as DistanceUnit },
];

export const generation = (mode: unknown, extra: Partial<GenerationSettings> = {}): GenerationSettings =>
  ({
    area: 'world',
    countryCodes: [],
    customGeoJson: '',
    customGeoJsonName: '',
    targetMode: mode,
    targetCount: 2,
    minSeparationKm: 0,
    ...extra,
  }) as GenerationSettings;

// ─── Leaderboards ────────────────────────────────────────────────────────────────────────────

const DESCRIPTIONS: readonly (string | undefined)[] = [undefined, '', 'Place 1', '🇫🇷 France, Paris', 'tab\there', 'line\nbreak', '🇺🇸🇨🇦 two flags'];

const point = (r: Rand): Point => {
  const p: Point = coord(r);
  const d = pick(r, DESCRIPTIONS);
  if (d !== undefined) p.description = d;
  const l = pick(r, LOCATIONS);
  if (l !== undefined) p.location = l;
  return p;
};

/** A cached-location resolver: none, or one that knows some points. */
export const resolver = (r: Rand): ((c: { lat: number; lng: number }) => string | undefined) | undefined =>
  pick(r, [undefined, () => '🇯🇵 Japan', (c: { lat: number }) => (c.lat > 0 ? 'North 🇳🇴' : undefined)]);

const playerData = (r: Rand, name: string) => ({ source: pick(r, ['csv', 'user', 'community', null] as const), name, points: [] });

export const closestResults = (r: Rand): ClosestPointResult[] =>
  times(int(r, 0, 6), () => ({ point: point(r), distanceToTarget: distance(r), distanceToAntipode: distance(r), isInAntipodeZone: r() < 0.2 }));

export const playerResults = (r: Rand): PlayerLeaderboardResult[] =>
  times(int(r, 0, 6), (i) => ({
    player: { id: `p-${i}`, name: pick(r, NAMES), color: '#3b82f6', data: playerData(r, pick(r, ['', ...NAMES])) },
    closestPoint: point(r),
    distanceToTarget: distance(r),
    distanceToAntipode: distance(r),
    isInAntipodeZone: false,
  }));

export const combinations = (r: Rand): CombinationResult[] =>
  times(int(r, 0, 6), () => {
    const c: CombinationResult = { pointA: point(r), pointB: point(r), midpoint: point(r), distanceAB: distance(r) };
    if (r() < 0.9) c.distanceToTarget = distance(r);
    return c;
  });

export const teamResults = (r: Rand): TeamLeaderboardResult[] =>
  times(int(r, 0, 6), (i) => ({
    team: { id: `t-${i}`, name: pick(r, NAMES), color: '#a855f7', playerA: playerData(r, 'player-a'), playerB: playerData(r, 'player-b') },
    pointA: point(r),
    pointB: point(r),
    midpoint: point(r),
    distanceToTarget: distance(r),
    distanceAB: distance(r),
  }));

const participant = (r: Rand, i: number) => ({ id: `t-${i}`, name: pick(r, NAMES), color: '#22c55e' });
const COUNTS = [0, 1, 999, 1000, 12345, 1234567];
const pct = (r: Rand) => pick(r, [0, 100, 33.333, 66.666, 12.345, 99.95, r() * 100]);

export const tpgResults = (r: Rand): Format.TPGResult[] =>
  times(int(r, 0, 5), (i) => ({
    participant: participant(r, i),
    configurationsPlayed: pick(r, COUNTS),
    avgPosition: r() * 6,
    avgPoints: r() * 9000,
    winRate: pct(r),
    podiumRate: pct(r),
    positionDistribution: [],
  }));
export const coverageResults = (r: Rand): Format.CoverageResult[] =>
  times(int(r, 0, 5), (i) => ({
    participant: participant(r, i),
    totalWins: int(r, 0, 5000),
    landWins: int(r, 0, 5000),
    totalPercent: pct(r),
    landPercent: pct(r),
  }));
export const distanceResults = (r: Rand): Format.DistanceResult[] =>
  times(int(r, 0, 5), (i) => ({ participant: participant(r, i), avgDistance: distance(r), avgLandDistance: distance(r) }));
export const gauntletResults = (r: Rand): Format.GauntletResult[] =>
  times(int(r, 0, 5), (i) => ({
    participant: participant(r, i),
    gauntletsPlayed: pick(r, COUNTS),
    avgRank: r() * 6,
    winRate: pct(r),
    avgRoundsLasted: r() * 9,
    rankDistribution: [],
  }));

/** Every unit and precision the app passes to the leaderboards (and leaving them out). */
export const DISTANCE_OPTIONS: readonly (DistanceFormatOptions | undefined)[] = [
  undefined,
  {},
  { unit: 'km', precision: 'smart' },
  { unit: 'km', precision: 'fixed' },
  { unit: 'miles', precision: 'smart' },
  { unit: 'miles', precision: 'fixed' },
  { unit: 'smoots', precision: 'smart' },
  { unit: 'smoots', precision: 'fixed' },
  { unit: 'parsecs' as DistanceUnit },
];

// ─── The categories ──────────────────────────────────────────────────────────────────────────

interface Category {
  name: string;
  run(api: GoldenApi): unknown;
}

/** The arg probes a modifier group's `match` is asked about. */
const PROBES: readonly string[] = [...EXTRA_ARGS, 'S2', 'ROUND', 'Smoots', 'km2', ''];

const projectVariables = (vars: Format.ExportVariable[]) =>
  vars.map((v) => ({ ...v, groups: v.groups?.map((g) => ({ name: g.name, options: g.options, match: PROBES.map(g.match) })) }));

const projectDim = (d: Format.Dimension) => ({
  name: d.name,
  match: PROBES.map(d.match),
  options: (['closest', 'furthest', 'midpoint'] as const).map(d.options),
});

const SCORERS = ['closest', 'furthest', 'midpoint'] as const;

export const CATEGORIES: readonly Category[] = [
  {
    name: 'export: tokens',
    run: (api) => {
      const r = rng(1);
      const tokens = exportTokens(api, r);
      const templates = [...tokens, ...times(250, () => rowTemplate(r, tokens))];
      const rs = rows(r, 12);
      const ctxs = contexts(r);
      return templates.map((t) => rs.map((row) => ctxs.map((c) => attempt(() => api.renderRow(t, row, c)))));
    },
  },
  {
    name: 'export: headers and files',
    run: (api) => {
      const r = rng(2);
      const tokens = exportTokens(api, r);
      const headers = [
        '',
        ' ',
        'Rank\\tName\\tDistance ({unit})',
        'Distance ({unit:m})',
        '{UNIT} {unit:nautical} {unit:bogus}',
        '{rank} {name}',
        'a\\nb\\\\c',
        ...api.EXPORT_PRESETS.map((p) => p.format.header),
      ];
      const formats = [...api.EXPORT_PRESETS.map((p) => p.format), ...times(60, () => ({ header: pick(r, headers), row: rowTemplate(r, tokens) }))];
      const ctxs = [
        ...UNITS.map((u) => api.defaultExportContext(u === undefined ? undefined : { unit: u as never })),
        api.defaultExportContext({}),
        ...contexts(r),
      ];
      const rs = times(6, () => rows(r));
      return [
        ctxs,
        formats.map((f) => ctxs.map((c) => [api.renderHeader(f.header, c, f.row), api.renderHeader(f.header, c)])),
        formats.map((f) =>
          rs.map((x) => {
            const outs = [...ctxs.map((c) => api.hostLeaderboardCustom(x, f, c)), api.hostLeaderboardCustom(x, f)];
            return outs.map((o) => [o, api.exportFileMeta(o), api.detectDelimiter(o)]);
          }),
        ),
      ];
    },
  },
  {
    name: 'export: editor',
    run: (api) => {
      const r = rng(3);
      const tokens = exportTokens(api, r);
      const palette = SCORERS.flatMap((s) => [api.exportVariables(s), api.exportVariables(s, {}), api.exportVariables(s, { announcement: true })]);
      const groupOps = api.exportVariables('closest', { announcement: true }).flatMap((v) => {
        const variants = tokens.filter((t) => api.baseVariableName(t) === v.token.slice(1, -1)).slice(0, 12);
        return (v.groups ?? []).flatMap((g) =>
          variants.flatMap((t) =>
            g.options.map((o) => {
              const applied = api.applyGroupOption(t, g, o.value);
              return [t, g.name, o.value, applied, api.activeGroupValue(applied, g), api.activeGroupValue(t, g)];
            }),
          ),
        );
      });
      const words = [...tokens.map((t) => t.replace(/^\{|\}$/g, '').split(':')[0]), 'Rank', 'LONG', 'nope', '', 'mention'];
      const specs = ['5', '500m', '3 mi', '2.5km', ' 7 ', '.5', '5.', '5parsecs', '2-5', '', 'km', '1e3', '0', '5 nautical', '3MI'];
      return [
        palette.map(projectVariables),
        groupOps,
        tokens.map((t) => [api.tokenParts(t), api.baseVariableName(t), api.describeToken(t), ...SCORERS.map((s) => api.describeToken(t, s))]),
        tokens.map((t) => api.buildToken(api.tokenParts(t).base, api.tokenParts(t).args)),
        words.map((w) => [api.isKnownVariable(w), api.parseUnit(w)]),
        [...tokens, ...times(80, () => rowTemplate(r, tokens))].map((t) => api.unknownTokens(t)),
        specs.map((s) => UNIT_KEYS.map((u) => api.distanceAmountKm(s, { defaultUnit: u }))),
        times(260, (i) => api.ordinal(i - 5)),
        NAMES.map((n) => [undefined, ...TAG_VALUES, '00000', '000', '<@1>'].map((d) => api.discordMention(n, d))),
        [api.EXPORT_SEPARATORS, api.EXPORT_PRESETS, api.DEFAULT_EXPORT_FORMAT, projectDim(api.UNIT_DIM), projectDim(api.DISTANCE_FORMAT_DIM)],
      ];
    },
  },
  {
    name: 'export: samples',
    run: (api) => {
      const r = rng(4);
      const tokens = exportTokens(api, r);
      const ctxs = contexts(r);
      return [
        api.SAMPLE_EXPORT_ROWS,
        api.EXPORT_PRESETS.map((p) => ctxs.map((c) => api.hostLeaderboardCustom(api.SAMPLE_EXPORT_ROWS, p.format, c))),
        tokens.map((t) => api.SAMPLE_EXPORT_ROWS.map((row) => api.renderRow(t, row, { defaultUnit: 'km' }))),
        api.hostLeaderboardCustom(api.SAMPLE_EXPORT_ROWS, api.DEFAULT_EXPORT_FORMAT),
      ];
    },
  },
  {
    name: 'announcement: registry',
    run: (api) => {
      const r = rng(5);
      const all = [...api.MESSAGE_VARIABLES, ...api.TARGET_VARIABLES];
      const raws = [
        ...all.flatMap((v) => [v.token, ...(v.formats ?? []).map((f) => argToken(v.token.slice(1, -1), f.value)), argToken(v.token.slice(1, -1), 'bogus')]),
        ...times(60, () => messageToken(api, r)),
        '{nope}',
        '{nope:x}',
        '{end:}',
        '{}',
        '{',
        'end',
        '{End}',
        '{missingcount}',
        '{results:top:3:mention}',
      ];
      const names = [...all.map((v) => v.token.slice(1, -1)), 'nope', 'area', 'date', 'End', 'end:relative', ''];
      return [
        api.MESSAGE_VARIABLES,
        api.TARGET_VARIABLES,
        api.DISCORD_SNIPPETS,
        [api.SAMPLE_POINT_TARGETS, api.SAMPLE_LINE_TARGETS, api.SAMPLE_CIRCLE_TARGETS],
        (['point', 'line', 'circle'] as const).map((m) => api.sampleTargetsFor(m)),
        names.map((n) => api.isAnnouncementVariable(n)),
        raws.map((t) => [
          api.announcementVariableFor(t),
          api.announcementFormatValue(t),
          api.applyAnnouncementFormat(t, ''),
          api.applyAnnouncementFormat(t, 'relative'),
          api.describeAnnouncementToken(t),
        ]),
        times(120, () => api.unknownAnnouncementTokens(messageTemplate(api, r), targetLine(api, r))),
      ];
    },
  },
  {
    name: 'announcement: render',
    run: (api) => {
      const r = rng(6);
      const tokens = exportTokens(api, r);
      return times(500, () => {
        const mode = pick(r, ['point', 'line', 'circle'] as const);
        const t = generatedTargets(r, mode);
        const m = announcementContent(api, r, tokens);
        const g = generation(pick(r, [mode, mode, undefined, 'point']));
        const e = r() < 0.1 ? undefined : extras(r);
        return ANNOUNCEMENT_OPTIONS.map((o) => attempt(() => api.renderAnnouncement(t, m, g, e, o)));
      });
    },
  },
  {
    name: 'announcement: parts',
    run: (api) => {
      const r = rng(7);
      const tokens = exportTokens(api, r);
      const texts = [
        '',
        'one line',
        'a\nb',
        '\n\n',
        'x'.repeat(4000),
        ...times(30, () => times(int(r, 1, 120), () => 'y'.repeat(int(r, 0, 90))).join('\n')),
        ...times(10, () => times(int(r, 1, 8), () => 'z'.repeat(int(r, 0, 3000))).join('\n')),
      ];
      return [
        times(300, () => resultsArg(r))
          .concat(['', 'top', 'places:3', 'place:1:mention:x'])
          .map((a) => api.parseResultsArg(a)),
        api.parseResultsArg(undefined),
        times(150, (i) => {
          const m = announcementContent(api, r, tokens);
          const t = generatedTargets(r, pick(r, ['point', 'line', 'circle'] as const), 1)[0];
          return [api.renderTargetLine(t, i, m), api.lineFor(m, 'targets'), api.lineFor(m, 'podium'), api.lineFor(m, 'results')];
        }),
        times(80, () => {
          const players = missingPlayers(r);
          const tpl = pick(r, [
            '{missing}',
            'x {missing:played:2} y',
            '{missing:list}{missing:played:1}',
            'none',
            '{missingCount}',
            argToken('missing', pick(r, MISSING_ARGS)),
          ]);
          return [api.missingListedBy(tpl, players), api.missingMentions(players), api.missingMentions(players, tags(r))];
        }),
        texts.map((t) => [api.splitDiscordMessages(t), ...[1, 2, 5, 10, 50, 500, 1990].map((l) => api.splitDiscordMessages(t, l))]),
      ];
    },
  },
  {
    name: 'map links',
    run: (api) => {
      const r = rng(8);
      return times(80, () => {
        const mode = pick(r, ['point', 'line', 'circle'] as const);
        const t = generatedTargets(r, mode, int(r, 0, 6));
        const g = generation(pick(r, [mode, mode, undefined, 'point', 'circle', 'weird']));
        return [undefined, SITE, 'https://example.invalid', ''].map((base) =>
          [undefined, {}, { analysisLinks: false }, { analysisLinks: true }].map((o) => attempt(() => api.buildTargetsMapUrl(t, g, base, o))),
        );
      });
    },
  },
  {
    name: 'kml',
    run: (api) => {
      const r = rng(9);
      return times(60, () => {
        const rs = rows(r, int(r, 0, 5));
        const targets: ScoreTarget[] = times(int(r, 0, 3), () => {
          const t: ScoreTarget = { coord: coord(r) };
          const end = pick(r, [undefined, null, coord(r)]);
          if (end !== undefined) t.lineEnd = end;
          return t;
        });
        const mode = pick(r, ['point', 'line', 'circle'] as const);
        const title = pick(r, ['TPG Round', 'Round <1> & "two"', 'Runde 名前', '']);
        return [
          attempt(() => api.hostLeaderboardKML(rs, targets)),
          attempt(() => api.hostLeaderboardKML(rs, targets, mode)),
          attempt(() => api.hostLeaderboardKML(rs, targets, mode, pick(r, [undefined, 500, 0]), pick(r, SCORERS), r() < 0.5, title)),
        ];
      });
    },
  },
  {
    name: 'area labels',
    run: (api) => {
      const codes = ['AA', 'BB', 'CC', 'DD', 'EE', 'FF', 'GG', 'Region 1'];
      const gens = ['world', 'land', 'water', 'countries', 'custom'].flatMap((area) =>
        [0, 1, 2, 4, 5, 8].flatMap((n) =>
          ['', 'shape-a.geojson'].map((custom) =>
            generation('point', { area: area as GenerationSettings['area'], countryCodes: codes.slice(0, n), customGeoJsonName: custom }),
          ),
        ),
      );
      const out: unknown[] = [];
      api.setCountries(null);
      out.push(gens.map((g) => api.areaLabel(g)));
      api.setCountries([]);
      out.push(gens.map((g) => api.areaLabel(g)));
      api.setCountries([
        { key: 'AA', name: 'Country A' },
        { key: 'CC', name: 'Country C' },
        { key: 'Region 1', name: 'Region One' },
      ]);
      out.push(gens.map((g) => api.areaLabel(g)));
      api.setCountries(null);
      return out;
    },
  },
  {
    name: 'leaderboards: closest and midpoint',
    run: (api) => {
      const r = rng(10);
      return times(120, () => {
        const res = resolver(r);
        const c = closestResults(r);
        const p = playerResults(r);
        const m = combinations(r);
        const t = teamResults(r);
        return DISTANCE_OPTIONS.map((o) => [
          api.closestSingleDiscord(c, res, o),
          api.closestSingleTSV(c, res, o),
          api.closestMultiDiscord(p, res, o),
          api.closestMultiTSV(p, res, o),
          api.midpointSingleDiscord(m, res, o),
          api.midpointSingleTSV(m, res, o),
          api.midpointMultiDiscord(t, res, o),
          api.midpointMultiTSV(t, res, o),
        ]);
      });
    },
  },
  {
    name: 'leaderboards: simulations',
    run: (api) => {
      const r = rng(11);
      return times(120, () => {
        const tp = tpgResults(r);
        const cv = coverageResults(r);
        const ds = distanceResults(r);
        const ga = gauntletResults(r);
        return [
          api.tpgDiscord(tp),
          api.tpgTSV(tp),
          api.coverageDiscord(cv, pick(r, COUNTS)),
          api.coverageTSV(cv),
          DISTANCE_OPTIONS.map((o) => [api.distanceDiscord(ds, o), api.distanceTSV(ds, o)]),
          api.gauntletDiscord(ga),
          api.gauntletTSV(ga),
        ];
      });
    },
  },
];

/** Every category's digest. */
export function runGolden(api: GoldenApi): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of CATEGORIES) out[c.name] = digest(canon(c.run(api)));
  return out;
}
