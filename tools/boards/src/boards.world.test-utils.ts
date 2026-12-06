// The world the board's cases run in: the mock backend (@tpg-kit/client/mock's createMockApi: its
// boards, the fake TPG bot's live round, the Fair Draw contract and the drand relays, the cast), the
// boards the cases add to it (scored with the real engine, below), who's signed in, the site's player
// source (the field strength's), the coastline the land check reads, and the page's platform. The
// page reads it through vi.mock (boards.mocks.test-utils.ts), all through the one client (D60).
//
// All synthetic (D24): the cast's player-a… names and allowlisted ids, public landmarks, a made-up
// sea. Long digit runs never reach a golden (cases.test-utils.ts' grouped()).
import {
  encodePoolSeeds,
  type LeaderboardSnapshot,
  rowKey,
  type SandboxEntry,
  scoreSandbox,
  type SnapshotFormatRules,
  type SnapshotRound,
  type SnapshotRow,
  type SnapshotScoring,
  type SnapshotTarget,
  snapshotToKML,
} from '@tpg-kit/board';
import type { ApiClient, ApiFetch, CommunitySessionUser } from '@tpg-kit/client';
import { CAST, type CastKey, createMockApi, MOCK_EPOCH, MOCK_LIVE, MOCK_URLS, type MockControl, mockContract } from '@tpg-kit/client/mock';
import type { Coordinate, Point } from '@tpg-kit/geo';
import type { User } from '@tpg-kit/import';
import { type AnyStandings, DEFAULT_FORMULA, type StandingsRow } from '@tpg-kit/scoring';
import { type Accessor, createSignal } from 'solid-js';
import type { Log } from '../../../tooling/vitest/equiv.test-utils';
import LAND_INDEX from '../../../packages/geodata/data/geocoding/land/index.json';
import { resetProbe } from './map-probe.test-utils';
import { LONDON, PARIS, ROME, setPlacesLog } from './places.test-utils';

/** 2030-03-14 12:00 UTC, where the mock's clock starts. Date is frozen here while the cases run. */
export const CLOCK = MOCK_EPOCH;
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

export interface Setup {
  /** Where the page opens. */
  url: string;
  /** Who's signed in (a cast key), or nobody. */
  who?: CastKey | null;
  /** What the client says it talks to: the Worker unless a case says the mock. */
  backend?: 'worker' | 'mock';
  /** The site's player source: the cast's four players with their coverage (default), or nobody. */
  players?: 'cast' | 'none';
  /** A touch screen: `(hover: none)` matches, so a breakdown opens as a bottom sheet. */
  touch?: boolean;
  /** Change the mock's world before the page opens: boards, faults, latency. */
  edit?: (control: MockControl) => void;
}

export interface World {
  setup: Setup;
  log: Log;
  api: ApiClient;
  control: MockControl;
  /** Who's signed in, and the session's access token: the case's own signals, made with its world. */
  session: Accessor<CommunitySessionUser | null>;
  token: Accessor<string | null>;
  /** Sign the session in as someone (a cast key), or out (null), as the page would see it. */
  signIn(who: CastKey | null): void;
}

const current: { world: World | null } = { world: null };
const w = (): World => {
  if (!current.world) throw new Error('no case is running');
  return current.world;
};

/** The world of the case that's running (a step reads and changes it). */
export const world = (): World => w();

// ─── the client ───

/** The site's client: the case's, saying it talks to the Worker or the mock. */
export const siteApi = (): ApiClient => {
  const { api, setup } = w();
  return setup.backend === 'mock' ? api : { ...api, kind: 'worker' };
};
/** The site's fetch: the mock's network (the drand relays among it). */
export const siteFetch = (): ApiFetch => w().control.fetch;
/** The community API's flag: true on a case on the mock (a live binding). */
export let isUsingMockBackend = false;

const boards = () => w().api.leaderboards;
// The boards' load.
export const loadSnapshot = (slug: string) => boards().loadSnapshot(slug);
export const loadLiveFeed = (slug: string) => boards().loadLiveFeed(slug);
export const loadBoardVersion = (slug: string) => boards().loadBoardVersion(slug);
// The boards' API: the one call the board makes on the backend itself.
export const leaderboardBackend = {
  getKml: (slug: string, token?: string | null) => boards().getKml(slug, token),
};
// The Fair Draw API.
export const getContract = (code: string) => w().api.fairdraw.get(code);

// ─── the session ───

// The session is the case's (install() makes its signals with the world, signed in as the case
// says): nobody between cases.
const session = () => current.world?.session() ?? null;

export const currentUser = () => session();
export const isAuthenticated = () => session() !== null;
/** The session's access token: it changes when someone signs in or out (the board looks again). */
export const accessToken = () => current.world?.token() ?? null;
export const authError = () => null;
/** The user's servers are known: signed in with the `guilds` scope. */
export const hasGuildData = () => !!Object.values(CAST).find((u) => u.id === session()?.discord_id)?.guildsScope;
export const login = () => w().log('login: off to Discord');
export function mockLogin(user: CommunitySessionUser): void {
  w().log(`mockLogin ${JSON.stringify(user)}`);
}
export const ensureFreshToken = async (): Promise<string | null> => w().control.getToken();
const asSession = (key: CastKey): CommunitySessionUser => {
  const u = CAST[key];
  return { discord_id: u.id, username: u.username, global_name: u.global_name, avatar: u.avatar };
};

// ─── the site's player source (the field strength's) ───

/** The cast's four players, as the tracker lists them (ids with the player source's prefix). */
const PLAYERS = ['player-a', 'player-b', 'player-c', 'player-d'];
/** Each player's coverage: a few pins around Europe's landmarks, a different spread each. */
function pinsOf(name: string): Point[] {
  const i = PLAYERS.indexOf(name);
  const out: Point[] = [];
  for (let k = 0; k < 6 + i * 2; k++) out.push({ lat: 41 + ((k * 3 + i * 5) % 15), lng: -4 + ((k * 7 + i * 11) % 22) });
  return out;
}
/** The shell's initTracker: the player source is ready. */
export async function initTracker(): Promise<void> {
  w().log('initTracker');
}
/** The shell's sources' fetchPlayers. */
export async function fetchPlayers(): Promise<User[]> {
  w().log('fetchPlayers');
  if (w().setup.players === 'none') return [];
  return PLAYERS.map((name) => ({ discord_id: `tracker:${name}`, name, username: name, pointCount: pinsOf(name).length }));
}
/** One player's submissions, by the source's id. */
export async function fetchSubmissions(id: string): Promise<Point[]> {
  w().log(`fetchSubmissions ${id}`);
  return pinsOf(id.replace(/^tracker:/, ''));
}
/** The geo backend's WASM, made ready (the field strength's prepare awaits it). */
export async function initWasm(): Promise<boolean> {
  w().log('initWasm');
  return false;
}

// ─── boards the cases add, scored with the real engine ───

const PALETTE = ['#3b82f6', '#a855f7', '#22c55e', '#f97316', '#ef4444'];
// The landmarks live in places.test-utils.ts (the 5K tracker's place lookup reads them, from a module
// the package mocks can load without the world).
export { LONDON, PARIS, ROME };
/** Open sea, far from any coast (its 1-degree cell is all water): the land check says no once it knows. */
export const AT_SEA: Coordinate = { lat: 30.5, lng: -40.5 };

const pid = (name: string) => `pid-${name}`;
export const keyOf = (name: string) => rowKey({ playerIds: [pid(name)] });

/** A rule set, as a board publishes it (the formula's terms in order). */
export function rules(terms: SnapshotScoring['formula']['terms']): SnapshotScoring {
  return {
    scorer: 'closest',
    formula: { terms },
    dedupe: 'last',
    ties: { mode: 'standard', tolerance: 0, unit: 'km' },
    teamMode: 'individual',
    lowerWins: false,
  };
}
/** The default formula with a hand-given bonus. */
export const BONUS_RULES = rules([
  ...DEFAULT_FORMULA.terms,
  {
    id: 'landmark',
    kind: 'review',
    enabled: true,
    control: 'mark',
    op: 'add',
    amount: 500,
    label: 'Landmark bonus',
    note: 'The photo shows a named landmark.',
  },
]);
/** Distance, plus 500 for a submission on land: the formula reads isLand. */
export const LAND_RULES = rules([
  { id: 'dist', kind: 'distance', enabled: true, maxPoints: 5000, zeroKm: 20000 },
  { id: 'land', kind: 'custom', enabled: true, label: 'On land', expr: 'isLand * 500' },
]);

export interface RoundSpec {
  name: string;
  target: Coordinate;
  location?: string;
  /** A line round's other end (the round is in line mode). */
  lineEnd?: Coordinate;
  /** A ring round's radius in km (the round is in circle mode). */
  radius?: number;
  /**
   * Each submission: who, where from, and the host's marks; a "score as" ruling (scored from
   * `scoredAt`, with the host's note), and a gauntlet immunity.
   */
  entries: { name: string; at: Coordinate; marks?: Record<string, number>; scoredAt?: Coordinate; scoreAs?: { note?: string }; immune?: true }[];
  fairDraw?: { code: string; specHash: string };
  /** The engine the round names as the one that scored it (D50: `SnapshotRound.engine`), as it's published. */
  engine?: unknown;
}

export interface BoardSpec {
  slug: string;
  title: string;
  status: 'live' | 'final';
  mode?: 'standard' | 'gauntlet';
  /** A gauntlet's cut per round. */
  cut?: number;
  /** A gauntlet in play: its last round is the live one, and the engine's cut as it stands takes these (no-shows first). */
  provisionalCut?: string[];
  rules: SnapshotScoring;
  /** Rules the board changed from: these rounds were scored with these rules instead (the Scoring page's earlier versions). */
  earlier?: { rules: SnapshotScoring; rounds: number[] }[];
  rounds: RoundSpec[];
  /** The rules go on the board (the Scoring page and the breakdowns); default yes. */
  publishScoring?: boolean;
  /** The host changed a row's points by hand after scoring: published, not what the replay gives. */
  adjust?: { round: number; name: string; by: number }[];
  /** Anything else the board carries (rules, poolSeeds, upcoming, hiddenTabs …). */
  extra?: Partial<LeaderboardSnapshot>;
  visibility?: 'public' | 'private';
  server?: string;
}

/** The land check the boards were published with: everywhere is land but the open sea above. */
const publishedLand = (lat: number, lng: number) => !(lat === AT_SEA.lat && lng === AT_SEA.lng);

/** A board, scored round by round with @tpg-kit/board's sandbox (the engine the host's bake runs), as the Worker stores it. */
export function scoredBoard(spec: BoardSpec): { snapshot: LeaderboardSnapshot; stored: ReturnType<typeof stored> } {
  const mode = spec.mode ?? 'standard';
  const format: SnapshotFormatRules =
    mode === 'gauntlet' ? { mode: 'gauntlet', eliminateMode: 'count', eliminateCount: spec.cut ?? 1, basis: 'round' } : { mode: 'standard' };
  const names = [...new Set(spec.rounds.flatMap((r) => r.entries.map((e) => e.name)))];
  const eliminated: Record<string, number> = {};
  const rulesOf = (index: number) => spec.earlier?.find((e) => e.rounds.includes(index))?.rules ?? spec.rules;
  const rounds: SnapshotRound[] = spec.rounds.map((r, i) => {
    const index = i + 1;
    const target: SnapshotTarget = {
      coord: r.target,
      ...(r.lineEnd ? { lineEnd: r.lineEnd } : {}),
      ...(r.radius ? { radius: r.radius } : {}),
      ...(r.location ? { location: r.location } : {}),
    };
    const targetMode = r.lineEnd ? 'line' : r.radius ? 'circle' : 'point';
    const entries: SandboxEntry[] = r.entries.map((e) => ({
      id: e.name,
      name: e.name,
      coord: e.scoredAt ?? e.at,
      marks: e.marks ?? {},
      ...(e.immune ? { immune: true } : {}),
    }));
    const result = scoreSandbox(rulesOf(index), format, { targets: [target], targetMode }, entries, { isLand: publishedLand });
    const rows: SnapshotRow[] = result.rows.map((s) => {
      const entry = r.entries.find((e) => e.name === s.name);
      const marks = entry?.marks ?? {};
      const by = spec.adjust?.find((a) => a.round === index && a.name === s.name)?.by ?? 0;
      // A "score as" row stands where it was submitted and is measured from where the host scored it.
      const coord = entry?.scoredAt ? entry.at : s.coord;
      return {
        rank: s.rank,
        name: s.name,
        players: [s.name],
        playerIds: [pid(s.name)],
        coord,
        sourceCoords: [coord],
        ...(entry?.scoredAt ? { scoredAt: entry.scoredAt, scoreAs: entry.scoreAs ?? {} } : {}),
        distanceKm: s.distanceKm,
        points: s.points + by,
        ...(Object.keys(marks).length ? { marks } : {}),
        ...(entry?.immune ? { immune: true as const } : {}),
      };
    });
    const isLast = i === spec.rounds.length - 1;
    const live = mode === 'gauntlet' && isLast && spec.status === 'live';
    if (mode === 'gauntlet' && !live) for (const s of result.rows) if (s.out) eliminated[s.name] = index;
    if (live) for (const name of spec.provisionalCut ?? []) eliminated[name] = index;
    return {
      index,
      name: r.name,
      summary: `${rows.length} submissions`,
      targetMode,
      targets: [target],
      rows,
      ...(live ? { live: true } : {}),
      ...(r.fairDraw ? { fairDraw: r.fairDraw } : {}),
      ...(r.engine !== undefined ? { engine: r.engine as SnapshotRound['engine'] } : {}),
    };
  });
  const standingsRows: StandingsRow[] = names.map((name) => {
    const perRound = rounds.map((r) => r.rows.find((row) => row.name === name)?.points ?? 0);
    const total = Math.round(perRound.reduce((a, b) => a + b, 0) * 10) / 10;
    return { key: keyOf(name), name, total, perRound, rank: 0, ...(eliminated[name] ? { eliminatedRound: eliminated[name] } : {}) };
  });
  standingsRows.sort((a, b) => (b.eliminatedRound ?? Infinity) - (a.eliminatedRound ?? Infinity) || b.total - a.total);
  standingsRows.forEach((r, i) => (r.rank = i + 1));
  const standings: AnyStandings = { kind: mode, rows: standingsRows, roundCount: rounds.length };
  const snapshot: LeaderboardSnapshot = {
    schemaVersion: 1,
    title: spec.title,
    format: { mode, label: mode === 'gauntlet' ? `Gauntlet · drop ${spec.cut ?? 1}` : 'Standard' },
    status: spec.status,
    scorer: 'closest',
    lowerWins: false,
    generatedAt: CLOCK - 9 * MIN,
    includeImages: false,
    ...(spec.publishScoring === false ? {} : { scoring: { current: spec.rules, format, ...(spec.earlier ? { earlier: spec.earlier } : {}) } }),
    competitors: names.map((name, i) => ({ key: keyOf(name), name, color: PALETTE[i % PALETTE.length] })),
    standings,
    rounds,
    stats: [],
    ...spec.extra,
  };
  return { snapshot, stored: stored(spec, snapshot) };
}

function stored(spec: BoardSpec, snapshot: LeaderboardSnapshot) {
  const owner = CAST.owner;
  return {
    meta: {
      schema_version: 1 as const,
      slug: spec.slug,
      discord_id: owner.id,
      display_name: owner.global_name ?? owner.username,
      title: spec.title,
      status: spec.status,
      round_count: snapshot.rounds.length,
      competitor_count: snapshot.competitors.length,
      created_ms: CLOCK - 30 * DAY,
      last_updated_ms: CLOCK - DAY,
      visibility: spec.visibility ?? ('public' as const),
      ...(spec.server ? { server: spec.server } : {}),
    },
    snapshot: JSON.stringify(snapshot),
    kml: snapshotToKML(snapshot),
    live: null,
  };
}

/** Put boards on the mock's Worker. */
export const withBoards =
  (...specs: BoardSpec[]) =>
  (control: MockControl) =>
    control.edit((state) => {
      for (const spec of specs) state.boards.set(spec.slug, scoredBoard(spec).stored);
    });

/** Change a seeded board's snapshot (and its meta's last update, if given). */
export const patchBoard = (slug: string, patch: Partial<LeaderboardSnapshot>, lastUpdated?: number) => (control: MockControl) =>
  control.edit((state) => {
    const board = state.boards.get(slug);
    if (!board) throw new Error(`no board ${slug}`);
    const snapshot = { ...(JSON.parse(board.snapshot) as LeaderboardSnapshot), ...patch };
    state.boards.set(slug, {
      ...board,
      snapshot: JSON.stringify(snapshot),
      meta: { ...board.meta, ...(lastUpdated != null ? { last_updated_ms: lastUpdated } : {}) },
    });
  });

/** A small seed pool over western Europe, baked as a board carries it: the field strength rates players over it. */
export const POOL_SEEDS = encodePoolSeeds(Array.from({ length: 48 }, (_, i) => ({ lat: 40 + (i % 8) * 2, lng: -6 + Math.floor(i / 8) * 4 })));

/**
 * The mock's Fair Draw contract (drawn at the relays' recorded round) under another code, pinned to the
 * generation algorithm v4: the reveal case shows a v4 draw (the mock's own contract is v5; the
 * verifiers' tests have both).
 */
export const withV4Contract = (code: string) => (control: MockControl) =>
  control.edit((state) => {
    state.contracts.set(code, JSON.stringify({ ...mockContract(), algo: 'tpg-gen.v4' }));
  });

/**
 * The bot's round in play on a board, as spring-cup has it: the board reads the mock's game-1 with its
 * key (MOCK_LIVE), whose round 2 is open. Here that round's one public target is `target`, and its posts
 * are these, each verified, by a cast member (the bot's own shape, from the round's first submission).
 */
export const withLiveRound = (slug: string, target: Coordinate, posts: { who: CastKey; at: Coordinate }[]) => (control: MockControl) =>
  control.edit((state) => {
    const board = state.boards.get(slug);
    const round = state.bot.rounds.get('round-2');
    const template = state.bot.submissions.get('round-2')?.[0];
    if (!board || !round || !template) throw new Error(`no board ${slug}, or no round in play`);
    state.boards.set(slug, {
      ...board,
      live: { guildId: MOCK_LIVE.guildId, gameId: MOCK_LIVE.gameId, seasonId: MOCK_LIVE.seasonId, key: MOCK_LIVE.key, salt: MOCK_LIVE.salt },
    });
    state.bot.rounds.set('round-2', {
      ...round,
      targets: [{ id: 'target-2', position: 0, geometry: { type: 'point', at: { lat: target.lat, lon: target.lng } }, visibility: 'public' }],
    });
    state.bot.submissions.set(
      'round-2',
      posts.map(({ who, at }, i) => {
        const u = CAST[who];
        const n = `live-${i + 1}`;
        const line = `${at.lat}, ${at.lng}`;
        return {
          ...structuredClone(template),
          id: `sub-${n}`,
          history: `hist-${n}`,
          print: `print-${n}`,
          messageId: `msg-${n}`,
          author: { id: `person-${u.username}`, discordUserId: u.id, username: u.username, globalName: u.global_name, nick: null },
          postedAt: new Date(CLOCK - (5 * 60 - i * 30) * MIN).toISOString(),
          status: 'verified' as const,
          text: line,
          entries: [{ ...template.entries[0], id: `entry-${n}`, effective: { lat: at.lat, lon: at.lng, player: null }, sourceLine: line }],
        };
      }),
    );
  });

/** Several edits in turn. */
export const all =
  (...edits: ((c: MockControl) => void)[]) =>
  (c: MockControl) => {
    for (const e of edits) e(c);
  };

// ─── the coastline (the land check's) ───

// @tpg-kit/geodata's land index (imported above), the coastline's 1-degree grid: what the land check
// loads first. Its cells answer for the points the cases use (all water or all land), so no
// coastline tile is needed, and none is served.

// ─── the case ───

/** Timers with a delay: held, fired by settle() (below LONG_MS) or by poll() (the live board's 30 s and longer). */
const LONG_MS = 10_000;
const held: { id: object; fn: () => void; delay: number }[] = [];
const intervals: { id: object; fn: () => void }[] = [];
const zeroes = new Set<ReturnType<typeof setTimeout>>();
const realSetTimeout = globalThis.setTimeout;
/** Web Crypto calls still out (install() notes them; settle() waits for them). */
const cryptoOut = new Set<Promise<unknown>>();
const CRYPTO_CALLS = [
  'digest',
  'importKey',
  'exportKey',
  'sign',
  'verify',
  'encrypt',
  'decrypt',
  'deriveKey',
  'deriveBits',
  'generateKey',
  'wrapKey',
  'unwrapKey',
] as const;
let requestsSeen = 0;
/** Calls to the global fetch since the case began, but the coastline's. */
export let globalFetches = 0;
/** The canvases drawn on (TerritoryMap's, Confetti's): their operations, and whether a step has logged them since. */
const canvases: { kind: string; canvas: HTMLCanvasElement; ops: string[]; logged: number }[] = [];

/** Puts the case's world in place, with what jsdom lacks; returns the world and the undo. */
export function install(setup: Setup, log: Log): { world: World; restore: () => void } {
  const restores: (() => void)[] = [];
  const replace = <T extends object>(target: T, key: PropertyKey, value: unknown) => {
    const own = Object.getOwnPropertyDescriptor(target, key);
    Object.defineProperty(target, key, { configurable: true, writable: true, value });
    restores.push(() => (own ? Object.defineProperty(target, key, own) : delete (target as Record<PropertyKey, unknown>)[key]));
  };

  const { api, control } = createMockApi({ origin: MOCK_URLS.origin, storage: localStorage });
  setup.edit?.(control);
  requestsSeen = 0;
  // The session's signals start as the case opens (a write here, while the page is being set up,
  // would be one from an owned scope); a step signs someone else in with signIn.
  const opensAs = setup.who ?? null;
  const [session, setSession] = createSignal<CommunitySessionUser | null>(opensAs ? asSession(opensAs) : null);
  const [token, setToken] = createSignal<string | null>(opensAs ? control.signIn(opensAs) : null);
  const world: World = {
    setup,
    log,
    api,
    control,
    session,
    token,
    signIn(who) {
      if (who) {
        setToken(control.signIn(who));
        setSession(asSession(who));
      } else {
        control.signOut();
        setToken(null);
        setSession(null);
      }
    },
  };
  current.world = world;
  isUsingMockBackend = setup.backend === 'mock';
  restores.push(() => {
    current.world = null;
    isUsingMockBackend = false;
  });

  // Numbers and times in en-US and UTC, whatever the machine's locale.
  const pin = (l: Intl.LocalesArgument | undefined) => (l === undefined || (Array.isArray(l) && l.length === 0) ? 'en-US' : l);
  const numberLocale = Number.prototype.toLocaleString;
  replace(Number.prototype, 'toLocaleString', function (this: number, locales?: Intl.LocalesArgument, options?: Intl.NumberFormatOptions) {
    return numberLocale.call(this, pin(locales), options);
  });
  for (const name of ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString'] as const) {
    const original = Date.prototype[name];
    replace(Date.prototype, name, function (this: Date, locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
      return original.call(this, pin(locales), { timeZone: 'UTC', ...options });
    });
  }

  // Web Crypto: its work (the live round's player ids, an HMAC each, in the mock's Worker and on the
  // page) runs off the thread and comes back when the machine gets to it, not after a set number of
  // ticks. Each call is noted while it's out, and settle() waits for it, so a step's requests are all
  // in before the next step starts, however loaded the machine is (the full suite once made it flake).
  cryptoOut.clear();
  const subtle = globalThis.crypto.subtle;
  for (const name of CRYPTO_CALLS) {
    const original = subtle[name] as (...args: unknown[]) => Promise<unknown>;
    replace(subtle, name, (...args: unknown[]) => {
      const out = original.apply(subtle, args);
      const done = () => cryptoOut.delete(out);
      cryptoOut.add(out);
      out.then(done, done);
      return out;
    });
  }

  // Timers: a zero delay runs as it would (settle waits for it); a delay is held; intervals are held apart.
  held.length = 0;
  intervals.length = 0;
  const realClear = globalThis.clearTimeout;
  replace(globalThis, 'setTimeout', (fn: (...a: unknown[]) => void, delay?: number, ...args: unknown[]) => {
    if (!delay) {
      const id = realSetTimeout(() => {
        zeroes.delete(id);
        fn(...args);
      }, 0);
      zeroes.add(id);
      return id;
    }
    const id = { held: delay };
    held.push({ id, fn: () => fn(...args), delay });
    return id;
  });
  replace(globalThis, 'clearTimeout', (id: unknown) => {
    const i = held.findIndex((h) => h.id === id);
    if (i >= 0) held.splice(i, 1);
    else {
      zeroes.delete(id as ReturnType<typeof setTimeout>);
      realClear(id as Parameters<typeof clearTimeout>[0]);
    }
  });
  replace(globalThis, 'setInterval', (fn: () => void, delay?: number) => {
    const id = { interval: delay };
    intervals.push({ id, fn });
    log(`setInterval ${delay}`);
    return id;
  });
  replace(globalThis, 'clearInterval', (id: unknown) => {
    const i = intervals.findIndex((h) => h.id === id);
    if (i >= 0) {
      intervals.splice(i, 1);
      log('clearInterval');
    }
  });
  // Animation frames (the confetti's): asked for, never run.
  replace(globalThis, 'requestAnimationFrame', () => {
    log('requestAnimationFrame');
    return 1;
  });
  replace(globalThis, 'cancelAnimationFrame', () => {});
  restores.push(() => {
    held.length = 0;
    intervals.length = 0;
    zeroes.clear();
  });

  // A touch screen answers (hover: none); the rest is the shared viewport's.
  if (setup.touch) {
    const media = window.matchMedia;
    replace(window, 'matchMedia', (q: string) =>
      q === '(hover: none)' ? { media: q, matches: true, addEventListener() {}, removeEventListener() {} } : media(q),
    );
  }

  // jsdom has no 2D canvas: one that keeps its operations, which a step logs as a count and a digest.
  canvases.length = 0;
  replace(HTMLCanvasElement.prototype, 'getContext', function (this: HTMLCanvasElement, kind: string) {
    const ops: string[] = [];
    canvases.push({ kind, canvas: this, ops, logged: 0 });
    const op = (s: string) => void ops.push(s);
    const all =
      (name: string) =>
      (...args: unknown[]) =>
        op([name, ...args.map((a) => (typeof a === 'number' ? a.toFixed(6) : String(a)))].join(' '));
    const setter = (name: string) => ({ set: (v: unknown) => op(`${name} ${v}`), configurable: true });
    const ctx: Record<string, unknown> = {};
    for (const name of [
      'scale',
      'setTransform',
      'fillRect',
      'clearRect',
      'beginPath',
      'moveTo',
      'lineTo',
      'arc',
      'fill',
      'stroke',
      'save',
      'restore',
      'translate',
      'rotate',
    ])
      ctx[name] = all(name);
    for (const name of ['fillStyle', 'strokeStyle', 'lineWidth', 'globalAlpha']) Object.defineProperty(ctx, name, setter(name));
    return ctx;
  });

  // The router's scroll (jsdom has none), the clipboard, and the global fetch: the mock's network, and
  // the coastline's files (the land check's index; nothing else of it is served).
  replace(window, 'scrollTo', () => {});
  replace(Element.prototype, 'scrollTo', () => {});
  replace(Element.prototype, 'scrollIntoView', function (this: Element) {
    log(`scrollIntoView ${this.id ? `#${this.id}` : `.${[...this.classList].join('.')}`}`);
  });
  // The maps' recording fake: a fresh trace (and marker numbers) for each case; the 5K tracker's place
  // lookup and the geocoder's load log to the case (places.test-utils.ts).
  resetProbe();
  setPlacesLog(log);
  restores.push(() => setPlacesLog(null));
  replace(navigator, 'clipboard', { writeText: async (text: string) => log(`clipboard ${JSON.stringify(text)}`) });
  globalFetches = 0;
  replace(globalThis, 'fetch', (input: Parameters<ApiFetch>[0], init?: Parameters<ApiFetch>[1]) => {
    const url = new URL(String(input), location.href);
    if (url.pathname.startsWith('/data/geocoding/land/')) {
      log(`coastline ${url.pathname}`);
      if (url.pathname.endsWith('/index.json'))
        return Promise.resolve(new Response(JSON.stringify(LAND_INDEX), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      return Promise.resolve(new Response('', { status: 404 }));
    }
    globalFetches++;
    return control.fetch(input, init);
  });

  // Downloads: logged, with the bytes' count.
  let urls = 0;
  replace(URL, 'createObjectURL', (blob: Blob) => {
    const url = `blob:case/${++urls}`;
    log(`createObjectURL ${url} (${blob.size} bytes${blob.type ? `, ${blob.type}` : ''})`);
    return url;
  });
  replace(URL, 'revokeObjectURL', (url: string) => log(`revokeObjectURL ${url}`));
  const anchorClick = HTMLAnchorElement.prototype.click;
  replace(HTMLAnchorElement.prototype, 'click', function (this: HTMLAnchorElement) {
    if (!this.download) return anchorClick.call(this);
    log(`download ${this.download} from ${this.href}`);
  });

  return {
    world,
    restore: () => {
      for (const r of restores.reverse()) r();
    },
  };
}

/** FNV-1a, as hex: a canvas's operations in a few characters. */
function digest(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

// ─── waiting for the page ───

const tick = () => new Promise<void>((r) => realSetTimeout(r, 0));

/**
 * Waits until no zero-delay timer is on its way and no Web Crypto call is out (however long that takes:
 * the machine's speed decides it, not the count of ticks), then fires every held timer shorter than
 * LONG_MS in turn, until none is left.
 */
export async function settle(): Promise<void> {
  for (let guard = 0; guard < 500; guard++) {
    for (let k = 0; k < 4; k++) await tick();
    if (zeroes.size) continue;
    if (cryptoOut.size) {
      await Promise.allSettled([...cryptoOut]);
      continue;
    }
    const i = held.findIndex((h) => h.delay < LONG_MS);
    if (i < 0) return;
    const [next] = held.splice(i, 1);
    next.fn();
  }
  throw new Error('the page never settled');
}

/**
 * Fires the short timers held now, and none that follow: with a latency on the mock's network (a held
 * timer a request), the requests on their way answer, and whatever they lead to is held in its turn.
 */
export function release(): void {
  const short = held.filter((h) => h.delay < LONG_MS);
  for (const h of short) held.splice(held.indexOf(h), 1);
  for (const h of short) h.fn();
}

/** A few macrotasks, without firing a held timer: the page as it is before a delay runs out. */
export async function quietly(): Promise<void> {
  for (let k = 0; k < 4; k++) await tick();
}

/** The long timers that are held now (the live board's next look), fired once each. */
export function fireLong(): number {
  const long = held.filter((h) => h.delay >= LONG_MS);
  for (const h of long) held.splice(held.indexOf(h), 1);
  for (const h of long) h.fn();
  return long.length;
}

/** Fires every interval once (the clocks' ticks). */
export function tickIntervals(): void {
  for (const i of [...intervals]) i.fn();
}

/** The requests the mock's network has seen since the last call: method, path and outcome, the host left out. */
export function newRequests(): string[] {
  const all = w().control.requests();
  const out = all.slice(requestsSeen).map((r) => `${r.from === 'worker' ? 'worker → ' : ''}${r.method} ${r.url.replace(/^https?:\/\/[^/]+/, '')} ${r.outcome}`);
  requestsSeen = all.length;
  return out;
}

/** What the canvases drew since the last call: each one's size, its operations' count and their digest. */
export function newDrawings(): string[] {
  const out: string[] = [];
  for (const c of canvases) {
    if (c.ops.length === c.logged) continue;
    c.logged = c.ops.length;
    out.push(`canvas ${c.kind} ${c.canvas.width}x${c.canvas.height}: ${c.ops.length} ops, digest ${digest(c.ops.join(';'))}`);
  }
  return out;
}
