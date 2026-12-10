// The world the Data Lab's equivalence cases play in (D60): what the page reads.
// data-lab.equivalence.test.tsx puts it in for the page's modules:
//
// - the games: the official API as @tpg-kit/client reads it (createOfficialApi, pinned by
//   packages/client's goldens), over the mock's official world (packages/client's seed: its three
//   games and their rounds and submissions): fetchGames, fetchRounds and fetchRoundSubmissions are
//   this client's (siteApi().games). A case can put a synthetic World TPG in for game-1's four rounds
//   (WORLD_TPG below: the mock's are too few for a verdict, or a simulation), make a path fail, or
//   hold its answer back. Every request is logged.
// - the land: the country list continents.ts loads is @tpg-kit/targets' loadCountryAreas (pinned by
//   packages/targets' goldens), over the geocoder's maps read off disk (@tpg-kit/geodata), as the site
//   installs them.
// - formatDistance (@tpg-kit/shell/settings'): a stand-in that shows its input.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { distance } from '@tpg-kit/geo';
import { osmMaps, setGeocoderPlatform } from '@tpg-kit/geocoder';
import { loadCountryAreas as realLoadCountryAreas, setOsmMaps } from '@tpg-kit/targets';
import { createOfficialApi, NO_GAMES_CACHE } from '../../../packages/client/src/index';
import { MOCK_EPOCH } from '../../../packages/client/src/mock/index';
import { officialWorld } from '../../../packages/client/src/mock/seed';

/** mulberry32: a small seeded generator. */
export function rng(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ─── A synthetic World TPG ───

/** Inland places on every continent (public coordinates, two decimals), where a round can land. */
const PLACES: [number, number][] = [
  // Africa
  [-1.29, 36.82],
  [12.64, -8],
  [-15.39, 28.32],
  [15.5, 32.56],
  [9.03, 38.74],
  [-4.44, 15.27],
  [-26.2, 28.05],
  [30.04, 31.24],
  // Asia
  [28.61, 77.21],
  [39.9, 116.41],
  [47.89, 106.91],
  [35.69, 51.39],
  [24.71, 46.68],
  [43.24, 76.95],
  [30.57, 104.07],
  [55.01, 82.94],
  [34.56, 69.21],
  // Europe
  [48.86, 2.35],
  [52.52, 13.4],
  [40.42, -3.7],
  [52.23, 21.01],
  [55.76, 37.62],
  [50.45, 30.52],
  [48.21, 16.37],
  // North America
  [39.74, -104.99],
  [41.88, -87.63],
  [19.43, -99.13],
  [49.9, -97.14],
  [32.78, -96.8],
  [33.75, -84.39],
  // South America
  [-15.79, -47.88],
  [-16.49, -68.12],
  [4.71, -74.07],
  [-25.26, -57.58],
  [-33.45, -70.67],
  [-3.12, -60.02],
  // Oceania
  [-23.7, 133.88],
  [-35.28, 149.13],
  [-5.86, 144.23],
  [-44, 170.48],
];

const DAY = 86_400_000;
const ts = (offset: number) => String(MOCK_EPOCH + offset);

/**
 * World TPG's rounds as the official API sends them, made up from a seeded generator: seasons 3 and 4
 * (the 5 000 km rule, kept nine times in ten), season 5 (the median rule, its submissions below),
 * two rounds on water and the last one still in play. 34 rounds in all.
 */
function worldTpg(seed: number): { rounds: Record<string, unknown>[]; subs: Record<string, Record<string, unknown>[]> } {
  const r = rng(seed);
  const rounds: Record<string, unknown>[] = [];
  const subs: Record<string, Record<string, unknown>[]> = {};
  let prev: [number, number] | null = null;
  let number = 0;
  for (const [season, count] of [
    [3, 12],
    [4, 11],
    [5, 11],
  ] as const) {
    for (let i = 0; i < count; i++) {
      number++;
      const keep = r() < 0.9;
      const far = prev ? PLACES.filter((p) => distance({ lat: p[0], lng: p[1] }, { lat: prev![0], lng: prev![1] }) >= 5000) : PLACES;
      const pool = keep && far.length > 0 ? far : PLACES;
      const water = number === 7 || number === 26;
      const place: [number, number] = water
        ? [Math.round((r() * 40 - 20) * 100) / 100, -140 + Math.round(r() * 2000) / 100]
        : pool[Math.floor(r() * pool.length)];
      const ongoing = season === 5 && i === count - 1;
      rounds.push({
        number,
        season,
        game: 1,
        latitude: place[0],
        longitude: place[1],
        ongoing,
        country: null,
        water,
        start_timestamp: ts(-(40 - number) * DAY),
        end_timestamp: ts(-(40 - number) * DAY + 3_600_000),
      });
      if (!water) prev = place;
      if (season === 5) {
        const n = 4 + Math.floor(r() * 6);
        subs[`1/${number}`] = Array.from({ length: n }, (_, k) => ({
          id: number * 100 + k,
          game: 1,
          round: number,
          discord_id: `player-${'abcdefghij'[k]}`,
          place: k + 1,
          latitude: Math.max(-80, Math.min(80, place[0] + (r() - 0.5) * 30)),
          longitude: place[1] + (r() - 0.5) * 50,
          '5k': false,
          antipode_5k: false,
          is_tie: false,
        }));
      }
    }
  }
  return { rounds, subs };
}

export const WORLD_TPG = worldTpg(2026);

// ─── The world ───

export interface Setup {
  /** Put the synthetic World TPG in for game-1's rounds (the mock's four otherwise). */
  worldTpg?: boolean;
  /** Paths (after the API's base) that answer 404. */
  fail?: string[];
  /** Paths whose answers wait until `release` lets them go; `land` is the country maps' first read. */
  hold?: string[];
}

/** A held answer's gate: closed until `open` is called. */
interface Gate {
  opened: Promise<void>;
  open: () => void;
}

export interface World {
  setup: Setup;
  log: (entry: string) => void;
  official: Map<string, unknown>;
  inFlight: number;
  gates: Map<string, Gate>;
  /** The requests waiting at a gate (they are in flight too). */
  waiting: number;
}

let current: World | null = null;
/** The console's own warn, before a case puts the log in for it. */
const consoleWarn = console.warn.bind(console);
const w = (): World => {
  if (!current) throw new Error('no world: the case installs one before it mounts');
  return current;
};

/** A fresh world for a case: the mock's official world, as the setup changes it. */
export function install(setup: Setup, log: (entry: string) => void): World {
  const official = officialWorld();
  if (setup.worldTpg) {
    official.set('rounds/1', WORLD_TPG.rounds);
    for (const k of [...official.keys()]) if (k.startsWith('submissions/game/1/')) official.delete(k);
    for (const [k, list] of Object.entries(WORLD_TPG.subs)) {
      const [g, round] = k.split('/');
      official.set(`submissions/game/${g}/round/${round}`, list);
    }
  }
  const gates = new Map<string, Gate>();
  for (const path of setup.hold ?? []) {
    let open = () => {};
    const opened = new Promise<void>((r) => {
      open = r;
    });
    gates.set(path, { opened, open });
  }
  current = { setup, log, official, inFlight: 0, gates, waiting: 0 };
  installOsm();
  // What the page warns about (a failed read) goes in the log, word for word. Solid's development
  // diagnostics arrive at console.warn too (`[STRICT_READ_UNTRACKED] …`): those go on to the console.
  console.warn = (...args: unknown[]) => {
    if (/^\[[A-Z_]{8,}\]/.test(String(args[0]))) return consoleWarn(...args);
    log(`warn: ${args.map((a) => (a instanceof Error ? `${a.name}: ${a.message}` : String(a))).join(' ')}`);
  };
  return current;
}

const API = 'https://tpg.example.invalid/api/v1';

/**
 * The wait at the path's gate, when the case holds it. Nothing to await otherwise: an answer that
 * isn't held must take exactly the turns it always took (the cases' first frame depends on it).
 */
function held(world: World, path: string): Promise<void> | undefined {
  const gate = world.gates.get(path);
  if (!gate) return undefined;
  world.waiting++;
  return gate.opened.finally(() => {
    world.waiting--;
  });
}

/** Lets a held answer go (a path the case's setup holds, or `land`). */
export function release(path: string): void {
  const gate = w().gates.get(path);
  if (!gate) throw new Error(`nothing holds ${path}`);
  gate.open();
}

/** The official API's answers from the world, each request logged. */
async function worldFetch(url: string | URL | Request): Promise<Response> {
  const world = w();
  const path = String(url).slice(API.length + 1);
  world.inFlight++;
  try {
    const gate = held(world, path);
    if (gate) await gate;
    await new Promise((r) => setTimeout(r, 0));
    const failed = world.setup.fail?.includes(path) ?? false;
    world.log(`GET ${path}${failed ? ' → 404' : ''}`);
    if (failed || !world.official.has(path)) return new Response('', { status: 404 });
    return new Response(JSON.stringify(world.official.get(path)), { status: 200 });
  } finally {
    world.inFlight--;
  }
}

/** The official API's three reads, as the page reads them (siteApi().games). */
export const games = createOfficialApi(API, worldFetch, NO_GAMES_CACHE);
export const fetchGames = games.fetchGames;
export const fetchRounds = games.fetchRounds;
export const fetchRoundSubmissions = games.fetchRoundSubmissions;

/** formatDistance (@tpg-kit/shell/settings'): a stand-in that shows its input. */
export const formatDistance = (km: number): string => `${Math.round(km * 1000) / 1000} km`;

// ─── The land ───

let osmInstalled = false;
/** The geocoder's maps, @tpg-kit/geodata's files read off disk, installed once. */
function installOsm(): void {
  if (osmInstalled) return;
  osmInstalled = true;
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../node_modules/@tpg-kit/geodata');
  setGeocoderPlatform({
    baseUrl: 'http://localhost/data/',
    fetch: async (url) => {
      const gate = current ? held(current, 'land') : undefined;
      if (gate) await gate;
      const body = readFileSync(resolve(root, `.${decodeURIComponent(new URL(url).pathname)}`));
      return {
        ok: true,
        status: 200,
        json: async () => JSON.parse(body.toString('utf8')),
        arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer,
      };
    },
  });
  setOsmMaps(osmMaps);
}

/** loadCountryAreas: @tpg-kit/targets', over the maps off disk. */
export function loadCountryAreas(): ReturnType<typeof realLoadCountryAreas> {
  installOsm();
  return realLoadCountryAreas();
}

// ─── Waiting ───

const tick = () => new Promise<void>((r) => setTimeout(r, 5));

/** True while the page shows the simulation's progress (its plain land shares stand in meanwhile). */
const simulating = () => document.body.textContent?.includes('until the rule-aware seasons finish') ?? false;

/** Wait until no request is out, no simulation runs and the page has been still for a few ticks. */
export async function settle(what: string): Promise<void> {
  const until = performance.now() + 300_000;
  let calm = 0;
  let last = '';
  while (performance.now() < until) {
    await tick();
    const now = document.body.innerHTML;
    // A request waiting at a gate isn't waited for: its step is the one that lets it go.
    if ((current?.inFlight ?? 0) - (current?.waiting ?? 0) > 0 || simulating() || now !== last) {
      last = now;
      calm = 0;
      continue;
    }
    if (++calm >= 6) return;
  }
  throw new Error(`the page never got to: ${what}`);
}

// ─── The locale ───

/**
 * Number#toLocaleString with no locale reads the machine's; the page prints counts with it
 * ("100,000 simulated seasons"). Pinned to en-US for a recording and its replay alike; returns the undo.
 */
export function pinLocale(): () => void {
  const toLocaleString = Number.prototype.toLocaleString;
  Number.prototype.toLocaleString = function (this: number, locales?: Intl.LocalesArgument, options?: Intl.NumberFormatOptions) {
    return toLocaleString.call(this, locales ?? 'en-US', options);
  };
  return () => {
    Number.prototype.toLocaleString = toLocaleString;
  };
}
