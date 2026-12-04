// The golden cases: seeded states and query strings the equivalence tests run through the link
// format, and what they pin. The pinned digests in links.golden.test.ts are these same cases'
// recorded outputs. So a passing test says: every state encodes to the same string as in the
// recording, and every string decodes to the same state.
//
// A digest is SHA-256 over the canonical text of everything a category produced (canon, below),
// written with the letters a-p for the hex digits 0-f. Nothing here imports the package at run
// time: the code under test is handed in (GoldenApi), so this file runs against any implementation
// in the same shape.
//
// Names are synthetic (player-a, player-b …) and the coordinates are random. One input is left
// out on purpose: a `t=pL` body of 42 characters or more starting with `AA` made the decoder loop
// forever before the fix lattice.test.ts pins, so `safe` steers every decoded string away from it.

import { createHash } from 'node:crypto';
import type * as Links from './index';

export const digest = (text: string): string =>
  createHash('sha256')
    .update(text)
    .digest('hex')
    .replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[Number.parseInt(c, 16)]);

type Coordinate = Links.URLPlayer['points'][number];

/** The generated-link builders, with the analysisLinks flag already applied. */
export interface LinkBuilders {
  toolPath(state: Links.URLState, shape: Links.ToolShape): string;
  roundTargetLink(target: Coordinate): string;
  roundFieldLink(target: Coordinate, field: Links.RoundFieldEntry[]): string;
  rosterLink(players: Links.URLPlayer[]): string;
  playerDatasetLink(name: string): string;
}

/** What the cases call: the package's index, or a reference implementation in the same shape. */
export interface GoldenApi {
  encodeURLState: typeof Links.encodeURLState;
  decodeURLState: typeof Links.decodeURLState;
  hasURLState: typeof Links.hasURLState;
  encodeURLPlayers: typeof Links.encodeURLPlayers;
  decodeURLPlayers: typeof Links.decodeURLPlayers;
  encodeURLPlayerNames: typeof Links.encodeURLPlayerNames;
  decodeURLPlayerNames: typeof Links.decodeURLPlayerNames;
  urlTypeToTargetMode: typeof Links.urlTypeToTargetMode;
  targetModeToUrlType: typeof Links.targetModeToUrlType;
  urlTargetsToImportEntries: typeof Links.urlTargetsToImportEntries;
  midToMyMapsUrl: typeof Links.midToMyMapsUrl;
  isUrl: typeof Links.isUrl;
  isImageUrl: typeof Links.isImageUrl;
  /** The builders with the flag off (false) or on (true). */
  builders(analysisLinks: boolean): LinkBuilders;
}

// ─── Canonical text ──────────────────────────────────────────────────────────────────────────

/**
 * JSON-like, but exact: -0, NaN and ±Infinity print as themselves, `undefined` is kept, object
 * keys stay in insertion order, and a thrown error is recorded by its name.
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

type Rand = () => number;
const int = (r: Rand, lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo + 1));
const pick = <T>(r: Rand, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
const times = <T>(n: number, f: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => f(i));

/** The packed alphabet, as url-state.ts has it. */
const ENC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.~!()*,:/@$;';
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/** Synthetic names: ASCII, Unicode (two-byte, astral, CJK, RTL, combining), escapes, sizes. */
export const NAMES: readonly string[] = [
  'player-a',
  'player-b',
  'player-c',
  'player-d',
  'Bób 🌍',
  'ÄÖÜ-ß',
  '名前',
  'اسم',
  'e\u0301-accent',
  '🚀🌍',
  'q"uote',
  'back\\slash',
  'tab\there',
  'line\nbreak',
  'amp&eq=pct%hash#plus+',
  '<tag>',
  '',
  ' ',
  '   player-e   ',
  'x'.repeat(1000),
];

const lat = (r: Rand): number =>
  pick(r, [
    () => r() * 180 - 90,
    () => r() * 180 - 90,
    () => Math.round((r() * 180 - 90) * 1e4) / 1e4,
    () => pick(r, [90, -90, 0, -0, 1e-7, -1e-7, 89.9999995, -89.9999995, 0.0000005, 45.0000005]),
    () => pick(r, [95, -100, 200]),
  ])();
const lng = (r: Rand): number =>
  pick(r, [
    () => r() * 360 - 180,
    () => r() * 360 - 180,
    () => Math.round((r() * 360 - 180) * 1e4) / 1e4,
    () => pick(r, [180, -180, 0, -0, 179.9999995, -179.9999995, 0.0000005, 2.0000005]),
    () => pick(r, [181, -360, 400]),
  ])();
const coord = (r: Rand) => ({ lat: lat(r), lng: lng(r) });

// ─── States ──────────────────────────────────────────────────────────────────────────────────

const pointEntries = (r: Rand, n: number) => times(n, () => [lat(r), lng(r)]);
const cluster = (r: Rand, n: number, la: [number, number], lo: [number, number]) =>
  times(n, () => [la[0] + r() * (la[1] - la[0]), lo[0] + r() * (lo[1] - lo[0])]);

const RADII: readonly (number | undefined)[] = [
  undefined,
  500,
  0,
  -3,
  12.4,
  12.5,
  30,
  5775,
  5776,
  1e9,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
];

/** A circle entry, with or without its radius. */
const circleEntry = (r: Rand): number[] => {
  const radius = pick(r, RADII);
  return radius === undefined ? [lat(r), lng(r)] : [lat(r), lng(r), radius];
};

/** A line entry; now and then one with too few or too many numbers. */
const lineEntry = (r: Rand): number[] => {
  const e = [lat(r), lng(r), lat(r), lng(r)];
  const k = r();
  return k < 0.08 ? e.slice(0, 2) : k < 0.12 ? [...e, 7] : e;
};

const players = (r: Rand, n: number): Links.URLPlayer[] => times(n, () => ({ name: pick(r, NAMES), points: times(int(r, 0, 4), () => coord(r)) }));

const MIDS: readonly string[] = ['mid-a', 'Mid-A1b2C3', 'a:b', 'x y', 'a&o=b', 'q#r', 'p%41', 'u+v', 'é', ''];
const WORDS: readonly string[] = ['dark', 'osm-dark', 'satellite', 'globe', 'mercator', 'a&b', 'x=y', 'é', ''];
const LAYER_IDS: readonly string[] = ['points', 'paths', 'contour', 'voronoi', 'a:b', 'c;d', ''];

/** Any of the state's fields, each present now and then. Targets stay small (cheap to encode). */
function anyState(r: Rand, maxPoints: number): Links.URLState {
  const s: Links.URLState = {};
  if (r() < 0.7) {
    const type = pick(r, ['p', 'l', 'c'] as const);
    const n = int(r, 0, type === 'p' ? maxPoints : 4);
    s.targets = { type, entries: times(n, () => (type === 'p' ? [lat(r), lng(r)] : type === 'l' ? lineEntry(r) : circleEntry(r))) };
  }
  if (r() < 0.25) s.filter = { mode: pick(r, ['i', 'o'] as const), mid: pick(r, MIDS) };
  if (r() < 0.25) s.overlay = { mid: pick(r, MIDS) };
  if (r() < 0.35) s.view = { lat: lat(r), lng: lng(r), zoom: r() * 22 };
  if (r() < 0.25) s.style = pick(r, WORDS);
  if (r() < 0.25) s.projection = pick(r, WORDS);
  if (r() < 0.25) s.layers = Object.fromEntries(times(int(r, 0, 3), (): [string, boolean] => [pick(r, LAYER_IDS), r() < 0.5]));
  if (r() < 0.3) s.players = players(r, int(r, 0, 4));
  if (r() < 0.3) s.playerNames = times(int(r, 0, 3), () => pick(r, NAMES));
  if (r() < 0.5) s.scoring = pick(r, ['closest', 'midpoint'] as const);
  return s;
}

/** The url-state bench's scenarios, seeded, plus the lattice's edges. */
function latticeSets(r: Rand): number[][][] {
  const grid: number[][] = [];
  for (let la = 50; la <= 55; la += 0.5) for (let lo = -2; lo <= 3; lo += 0.5) grid.push([la, lo]);
  const route = times(50, (i) => [51.5 + i * 0.01, -0.1 + i * 0.02]);
  const noisy = times(50, (i) => [51.5 + i * 0.01 + r() * 0.005, -0.1 + i * 0.02 + r() * 0.005]);
  const city = (n: number) => cluster(r, n, [51.3, 51.8], [-0.3, 0.2]);
  return [
    city(3),
    city(4),
    city(10),
    city(20),
    city(40),
    city(80),
    cluster(r, 10, [50, 52], [-2, 2]),
    cluster(r, 20, [50, 52], [-2, 2]),
    cluster(r, 80, [50, 52], [-2, 2]),
    cluster(r, 20, [45, 55], [-5, 5]),
    cluster(r, 20, [35, 65], [-10, 40]),
    cluster(r, 10, [-60, 70], [-180, 180]),
    cluster(r, 20, [-60, 70], [-180, 180]),
    cluster(r, 80, [-60, 70], [-180, 180]),
    [
      ...cluster(r, 5, [45, 55], [-5, 15]),
      ...cluster(r, 5, [25, 45], [-125, -70]),
      ...cluster(r, 5, [10, 40], [70, 140]),
      ...cluster(r, 5, [-40, -10], [110, 155]),
    ],
    grid,
    route,
    noisy,
    times(6, (i) => [51.5, i * 0.001]), // one dimension constant
    times(6, (i) => [51.5 + i * 0.001, 0]),
    times(5, () => [51.5, -0.1]), // all the same point
    times(8, (i) => [51.5 + (i % 2) * 0.001, -0.1]), // two points, repeated
    times(12, (i) => [10 + i * 0.25, 20 + i * 0.125]),
    times(30, (i) => [-89.9 + i * 0.001, 179.9 - i * 0.002]), // at the edges
    ...times(20, () => cluster(r, int(r, 4, 16), [51, 51 + r() * 2], [0, r() * 2])),
  ];
}

// ─── Query strings ───────────────────────────────────────────────────────────────────────────

const text = (r: Rand, alphabet: string, lo: number, hi: number) => times(int(r, lo, hi), () => alphabet[int(r, 0, alphabet.length - 1)]).join('');

/** base64url of UTF-8 text, as url-state.ts writes it, built here so both sides see one input. */
export const b64url = (s: string, std = false) => {
  let bin = '';
  for (const b of new TextEncoder().encode(s)) bin += String.fromCharCode(b);
  const b64 = btoa(bin);
  return std ? b64 : b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

/** base64url of raw bytes (a binary string), so the bytes needn't be UTF-8. */
const b64raw = (bin: string) => btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const num = (r: Rand, x: number) =>
  pick(r, [() => String(x), () => x.toFixed(3), () => 'abc', () => '', () => ` ${x.toFixed(1)} `, () => 'Infinity', () => '0x10', () => '1e1', () => '-0'])();

function simpleTarget(r: Rand): string {
  const head = pick(r, ['P', 'L', 'C']);
  const count = head === 'P' ? 2 : head === 'L' ? 4 : 3;
  const entry = () => times(count + int(r, -1, 1), (i) => num(r, i % 2 === 0 ? r() * 200 - 100 : r() * 400 - 200)).join(',');
  const body = times(int(r, 0, 4), entry).join(pick(r, [';', ';', '; ', ';;']));
  return `${head}${pick(r, [':', ':', ''])}${body}${pick(r, ['', ';', ' '])}`;
}

/** A lattice body, random or mutated from a real one. */
function latticeBody(r: Rand, real: string[]): string {
  if (real.length > 0 && r() < 0.5) {
    const s = pick(r, real);
    const k = r();
    if (k < 0.4) return s.slice(0, int(r, 0, s.length));
    const i = int(r, 0, Math.max(0, s.length - 1));
    return k < 0.8 ? s.slice(0, i) + pick(r, [...ENC]) + s.slice(i + 1) : s.slice(0, i) + s.slice(i + 1);
  }
  return text(r, ENC, 0, 80);
}

const loops = (search: string): boolean => {
  const t = new URLSearchParams(search).get('t');
  return t !== null && t.startsWith('pLAA') && t.length - 2 >= 42;
};

/** Steers clear of the input that never returns (see the header): the same string, or one near it. */
export function safe(search: string): string {
  let q = search;
  while (loops(q)) {
    const next = q.replace('pLAA', 'pLAB');
    if (next === q) return '';
    q = next;
  }
  return q;
}

const KEYS = ['t', 'f', 'o', 'v', 'm', 'pr', 'l', 'pl', 'pn', 'sc', 'zz', 'T', ''];
function anyParam(r: Rand, real: string[]): string {
  const k = pick(r, KEYS);
  const v =
    k === 't'
      ? pick(r, [
          () => simpleTarget(r),
          () => `${pick(r, ['p', 'l', 'c'])}:${text(r, `${ENC}%+ é#`, 0, 40)}`,
          () => `pL${latticeBody(r, real)}`,
          () => pick(r, ['x:abc', 'p', '', 'P', 'pL', 'P%3A1%2C2']),
        ])()
      : k === 'v'
        ? times(int(r, 0, 5), () => pick(r, ['1', '-2.5', '', 'x', 'Infinity', '1e309', ' 3', '0x1f'])).join(',')
        : k === 'l'
          ? times(int(r, 0, 4), () => `${pick(r, LAYER_IDS)}${pick(r, [':0', ':1', ':2', '', ':'])}`).join(pick(r, [';', ';;']))
          : k === 'f'
            ? `${pick(r, ['i', 'o', 'x', ''])}${pick(r, [':', ''])}${pick(r, MIDS)}`
            : k === 'pl' || k === 'pn'
              ? text(r, `${B64}-_+/=`, 0, 40)
              : k === 'sc'
                ? pick(r, ['c', 'm', 'C', 'M', '', 'cm'])
                : pick(r, [...WORDS, ...MIDS]);
  return pick(r, [`${k}=${v}`, `${k}=${v}`, k, `${k}=`]);
}

const query = (r: Rand, real: string[]) =>
  `${pick(r, ['?', '?', ''])}${times(int(r, 0, 4), () => anyParam(r, real)).join(pick(r, ['&', '&', '&&']))}${pick(r, ['', '', '#frag', '&'])}`;

/** A random JSON value for pl= and pn=, shaped now and then like what they expect. */
function jsonValue(r: Rand, depth = 0): unknown {
  const k = r();
  if (depth > 2 || k < 0.25) return pick(r, [() => pick(r, NAMES), () => r() * 200 - 100, () => null, () => true, () => String(int(r, 0, 9))])();
  if (k < 0.55)
    return times(int(r, 0, 3), () => [
      pick(r, [...NAMES, 7, null]),
      times(int(r, 0, 3), () => pick(r, [[lat(r), lng(r)], [String(lat(r)), String(lng(r))], [lat(r)], 'x', null])),
    ]);
  if (k < 0.75) return times(int(r, 0, 4), () => pick(r, [...NAMES, 3, null, ['a']]));
  if (k < 0.85) return { a: jsonValue(r, depth + 1) };
  return times(int(r, 0, 3), () => jsonValue(r, depth + 1));
}

// ─── Inputs for the helpers ──────────────────────────────────────────────────────────────────

const URLS: readonly string[] = [
  'https://example.invalid/a.png',
  'http://example.invalid/a.JPG?x=1',
  'https://example.invalid/a.jpeg#f',
  'https://example.invalid/a.gif?',
  'https://example.invalid/a.webp',
  'https://example.invalid/a.avif',
  'https://example.invalid/a.bmp',
  'https://example.invalid/a.svg',
  'https://example.invalid/a.png.txt',
  'https://example.invalid/png',
  'https://example.invalid/a.pngx',
  'https://example.invalid/a.png/b',
  'https://i.imgur.com/abc',
  'https://imgur.com/abc',
  'https://I.IMGUR.COM/abc',
  'https://i.redd.it/abc',
  'https://pbs.twimg.com/media/abc',
  'https://www.imgur.com/abc',
  'https://imgur.com.example.invalid/abc',
  'HTTPS://EXAMPLE.INVALID/A.PNG',
  '  https://example.invalid/a.png  ',
  'https://example.invalid/a b.png',
  'ftp://example.invalid/a.png',
  'example.invalid/a.png',
  'https://',
  'https://x',
  'http://[::1]/a.png',
  'https://user:pw@example.invalid/a.png',
  'https://example.invalid:8080/a.png?q=1#h',
  'not a url',
  '',
  'https://example.invalid/%E2%82%AC.png',
  'https://exa mple.invalid/a.png',
  'https://example.invalid/\ta.png',
];

// ─── The categories ──────────────────────────────────────────────────────────────────────────

/** An encode case records the string and what it decodes back to. */
const encodeCase = (api: GoldenApi, s: Links.URLState) => {
  const out = attempt(() => api.encodeURLState(s));
  if (typeof out !== 'string') return [out];
  return [out, api.hasURLState(out), attempt(() => api.decodeURLState(safe(out)))];
};

const decodeCase = (api: GoldenApi, search: string) => {
  const q = safe(search);
  return [api.hasURLState(q), attempt(() => api.decodeURLState(q)), attempt(() => api.decodeURLPlayers(q)), attempt(() => api.decodeURLPlayerNames(q))];
};

export interface Category {
  name: string;
  run(api: GoldenApi): unknown;
}

/** Cheap states for the link builders (few points, so no lattice search). */
const linkInputs = (r: Rand) => ({
  states: times(150, () => anyState(r, 3)),
  targets: times(40, () => coord(r)),
  fields: times(40, () => times(int(r, 0, 4), () => ({ name: pick(r, NAMES), coord: coord(r) }))),
  rosters: times(20, () => players(r, int(r, 0, 3))),
  names: [...NAMES],
});

const runLinks = (b: LinkBuilders, r: Rand) => {
  const x = linkInputs(r);
  return [
    x.states.map((s) => [attempt(() => b.toolPath(s, 'single')), attempt(() => b.toolPath(s, 'multi'))]),
    x.targets.map((t) => attempt(() => b.roundTargetLink(t))),
    x.fields.map((f, i) => attempt(() => b.roundFieldLink(x.targets[i], f))),
    x.rosters.map((p) => attempt(() => b.rosterLink(p))),
    x.names.map((n) => attempt(() => b.playerDatasetLink(n))),
  ];
};

export const CATEGORIES: readonly Category[] = [
  {
    name: 'encode: points',
    run: (api) => {
      const r = rng(1);
      return times(400, () => encodeCase(api, { targets: { type: 'p', entries: pointEntries(r, int(r, 0, r() < 0.8 ? 3 : 10)) } }));
    },
  },
  {
    name: 'encode: lattice',
    run: (api) => latticeSets(rng(2)).map((entries) => encodeCase(api, { targets: { type: 'p', entries } })),
  },
  {
    name: 'encode: lines',
    run: (api) => {
      const r = rng(3);
      return times(250, () => encodeCase(api, { targets: { type: 'l', entries: times(int(r, 0, 6), () => lineEntry(r)) } }));
    },
  },
  {
    name: 'encode: circles',
    run: (api) => {
      const r = rng(4);
      return times(250, () => {
        const entries = times(int(r, 0, 6), () => (r() < 0.05 ? [lat(r)] : circleEntry(r)));
        return encodeCase(api, { targets: { type: 'c', entries } });
      });
    },
  },
  {
    name: 'encode: non-finite targets',
    run: (api) => {
      const bad = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
      const out: unknown[] = [];
      for (const type of ['p', 'l', 'c'] as const)
        for (const x of bad)
          for (const at of [0, 1, 2, 3]) {
            const e = type === 'l' ? [1, 2, 3, 4] : type === 'c' ? [1, 2, 300] : [1, 2];
            if (at < e.length) e[at] = x;
            out.push(encodeCase(api, { targets: { type, entries: [[5, 6, 7, 8].slice(0, e.length), e] } }));
          }
      return out;
    },
  },
  {
    name: 'encode: view',
    run: (api) => {
      const r = rng(5);
      const zooms = [0, -0, 3.05, 3.15, 2.25, -1.25, 22, 1e21, Number.NaN, Number.POSITIVE_INFINITY];
      const odd = [-1e-7, 1e-7, 1e21, -1e21, Number.NaN, Number.POSITIVE_INFINITY, 0.0000005, 1.0000005, 91.0000005];
      return times(250, () => {
        const k = r();
        const view = {
          lat: k < 0.15 ? pick(r, odd) : r() * 180 - 90,
          lng: k > 0.85 ? pick(r, odd) : r() * 360 - 180,
          zoom: r() < 0.2 ? pick(r, zooms) : r() * 22,
        };
        return encodeCase(api, { view });
      });
    },
  },
  {
    name: 'encode: filter, overlay, style, projection, layers',
    run: (api) => {
      const r = rng(6);
      return times(250, () => {
        const s: Links.URLState = {};
        if (r() < 0.5) s.filter = { mode: pick(r, ['i', 'o'] as const), mid: pick(r, MIDS) };
        if (r() < 0.5) s.overlay = { mid: pick(r, MIDS) };
        if (r() < 0.4) s.style = pick(r, WORDS);
        if (r() < 0.4) s.projection = pick(r, WORDS);
        if (r() < 0.5) s.layers = Object.fromEntries(times(int(r, 0, 4), (): [string, boolean] => [pick(r, LAYER_IDS), r() < 0.5]));
        if (r() < 0.3) s.scoring = pick(r, ['closest', 'midpoint'] as const);
        return encodeCase(api, s);
      });
    },
  },
  {
    name: 'encode: players',
    run: (api) => {
      const r = rng(7);
      const cases = times(200, () => encodeCase(api, { players: players(r, int(r, 0, 5)) }));
      cases.push(encodeCase(api, { players: times(60, (i) => ({ name: NAMES[i % NAMES.length], points: [coord(r)] })) }));
      cases.push(encodeCase(api, { players: [{ name: 'y'.repeat(10000), points: times(50, () => coord(r)) }] }));
      return [cases, times(100, () => attempt(() => api.encodeURLPlayers(players(r, int(r, 0, 4)))))];
    },
  },
  {
    name: 'encode: player names',
    run: (api) => {
      const r = rng(8);
      const cases = times(200, () => encodeCase(api, { playerNames: times(int(r, 0, 5), () => pick(r, NAMES)) }));
      cases.push(encodeCase(api, { playerNames: times(200, (i) => NAMES[i % NAMES.length]) }));
      return [cases, times(100, () => attempt(() => api.encodeURLPlayerNames(times(int(r, 0, 4), () => pick(r, NAMES)))))];
    },
  },
  {
    name: 'encode: combined',
    run: (api) => {
      const r = rng(9);
      return times(300, () => encodeCase(api, anyState(r, 3)));
    },
  },
  {
    name: 'decode: simple decimals',
    run: (api) => {
      const r = rng(10);
      return times(400, () => decodeCase(api, `?t=${simpleTarget(r)}`));
    },
  },
  {
    name: 'decode: packed',
    run: (api) => {
      const r = rng(11);
      return times(400, () => decodeCase(api, `?t=${pick(r, ['p', 'l', 'c'])}${pick(r, [':', ':', ''])}${text(r, r() < 0.85 ? ENC : `${ENC}%+ é#`, 0, 40)}`));
    },
  },
  {
    name: 'decode: lattice',
    run: (api) => {
      const r = rng(12);
      const r2 = rng(17);
      const sets = [...times(12, () => cluster(r2, int(r2, 4, 30), [51, 51.5], [0, 0.5])), times(20, (i) => [51.5 + i * 0.01, -0.1 + i * 0.02])];
      const real = sets
        .map((entries) => api.encodeURLState({ targets: { type: 'p', entries } }))
        .filter((s) => s.startsWith('?t=pL'))
        .map((s) => s.slice(5));
      return [real.length, times(400, () => decodeCase(api, `?t=pL${latticeBody(r, real)}`))];
    },
  },
  {
    name: 'decode: query strings',
    run: (api) => {
      const r = rng(13);
      return times(600, () => decodeCase(api, query(r, [])));
    },
  },
  {
    name: 'decode: pl and pn',
    run: (api) => {
      const r = rng(14);
      return times(400, () => {
        const k = r();
        const value =
          k < 0.5
            ? b64url(JSON.stringify(jsonValue(r)), r() < 0.2)
            : k < 0.65
              ? b64raw(String.fromCharCode(...times(int(r, 0, 20), () => int(r, 0, 255))))
              : k < 0.8
                ? b64url(JSON.stringify(jsonValue(r))).slice(0, -1)
                : text(r, `${B64}-_+/= `, 0, 30);
        return decodeCase(api, `?${pick(r, ['pl', 'pn'])}=${value}`);
      });
    },
  },
  {
    name: 'links, flag off',
    run: (api) => runLinks(api.builders(false), rng(15)),
  },
  {
    name: 'links, flag on',
    run: (api) => runLinks(api.builders(true), rng(15)),
  },
  {
    name: 'helpers',
    run: (api) => {
      const r = rng(16);
      const types = ['p', 'l', 'c', 'x'] as Links.URLTargetState['type'][];
      const modes = ['point', 'line', 'circle', 'polygon'] as Parameters<GoldenApi['targetModeToUrlType']>[0][];
      const targets = times(200, () => {
        const type = pick(r, types);
        return { type, entries: times(int(r, 0, 4), () => times(int(r, 1, 5), () => (r() < 0.5 ? lat(r) : lng(r)))) };
      });
      return [
        types.map((t) => attempt(() => api.urlTypeToTargetMode(t))),
        modes.map((m) => attempt(() => api.targetModeToUrlType(m))),
        targets.map((t) => attempt(() => api.urlTargetsToImportEntries(t))),
        MIDS.map((m) => api.midToMyMapsUrl(m)),
      ];
    },
  },
  {
    name: 'url helpers',
    run: (api) => [URLS.map((u) => [api.isUrl(u), api.isImageUrl(u)]), NAMES.map((u) => [api.isUrl(u), api.isImageUrl(u)])],
  },
];

/** Every category's digest. */
export function runGolden(api: GoldenApi): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of CATEGORIES) out[c.name] = digest(canon(c.run(api)));
  return out;
}
