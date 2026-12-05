// The host store's golden cases: the store in one or two "tabs", each a fresh copy of
// the module (vi.resetModules) sharing what real tabs share, as host-sync.solid.test.ts runs them:
// one IndexedDB (fake-indexeddb), one localStorage and sessionStorage (Maps) and the BroadcastChannel.
// The cases drive the store through its own actions: create, import and duplicate a context; edits by
// id in two tabs; lock and start the next round; delete and restore; edits whose target is gone;
// and the land check; and two-tab races (a lock against a stale preview, D63's edit to a round
// another tab has just locked, deletes racing edits, imports in two tabs, a restore while the other
// tab edits, positions shifting under an edit; D63's removals from a round another tab has just
// locked, of a submission, a target, an elimination, and through the submissions set whole; the
// other edits to a round's inputs, Generate, a bot row, the bot's round and its setup, the Fair Draw,
// the times, a bot link's unhooking and a history round's roster, and a round locked and unlocked
// again before the other tab hears; a bot poll that only links a player to their Discord id, and the
// same link beside a new post). Ids, randomness, the
// clock and the time zone are pinned.
//
// Each case's lines are its calls and what they returned, and after each step (every tab saved,
// heard the others and caught up) each tab's notices and the host database's records (`tpg-host`,
// store `records`), by key: a record that changed since the last step written out whole, one that
// didn't marked unchanged, one that went marked gone. Then the databases, localStorage and
// sessionStorage.
//
// store.golden.test.ts plays them on the store and compares with their recording,
// __fixtures__/store-goldens.json. Both take the land check as "north of the equator is land".
//
// The fixtures are synthetic (D24): player-a style names, ctx-x style ids.

import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import type { BotSubmission } from '@tpg-kit/client';
import type { ParsedThreadMessage } from '@tpg-kit/import';
import { contextToYaml, type HostConfig, type HostPlayer } from '@tpg-kit/scoring';
import { unstampRecord } from '../engine-stamps.test-utils';
import { planBotRound } from '../lib/bot/adapter';
import type * as Store from './host';

/** The store's module. */
export type HostStore = typeof Store;
/** A fresh copy of the store's module, imported after the case's platform is installed. */
export type LoadStore = () => Promise<HostStore>;

export interface StoreCase {
  name: string;
  run(t: Steps): Promise<void>;
}

export interface Steps {
  /** Open a tab: a fresh copy of the store, started (startHostStore). */
  tab(name: string): Promise<HostStore>;
  /** A value, as text. */
  out(label: string, value: unknown): void;
  /** Await `fn`: its value, or what it threw. */
  call(label: string, fn: () => unknown): Promise<unknown>;
  /** Let every tab save and catch up, then write each tab's notices and the records. */
  step(label: string): Promise<void>;
}

// Loose shapes: the fixtures are old-shaped data written out by hand.
// biome-ignore lint/suspicious/noExplicitAny: the cases' data is untyped on purpose
type Any = any;

// ── Values as text ──────────────────────────────────────────────────────────

/**
 * An exact, readable text for a value (as host.cases.test-utils.ts in @tpg-kit/browser writes
 * one): numbers as JavaScript prints them (-0 kept), strings quoted, objects in their own key order
 * with keys holding undefined written out, holes in arrays marked, an Error by name and message.
 */
export function show(v: unknown): string {
  if (v === undefined) return 'undefined';
  if (v === null) return 'null';
  if (typeof v === 'number') return Object.is(v, -0) ? '-0' : String(v);
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'boolean' || typeof v === 'bigint') return String(v);
  if (typeof v === 'function') return `[function ${v.name}]`;
  if (typeof v === 'symbol') return v.toString();
  if (Array.isArray(v)) return `[${Array.from({ length: v.length }, (_, i) => (i in v ? show(v[i]) : '<hole>')).join(',')}]`;
  if (v instanceof Map) return `Map{${[...v].map(([k, x]) => `${show(k)}=>${show(x)}`).join(',')}}`;
  if (v instanceof Set) return `Set{${[...v].map(show).join(',')}}`;
  if (v instanceof Error) return `${v.name}(${JSON.stringify(v.message)})`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .map((k) => `${JSON.stringify(k)}:${show(o[k])}`)
    .join(',')}}`;
}

// ── The platform ────────────────────────────────────────────────────────────

/** Web Storage over a Map (insertion order). */
export class MapStorage {
  readonly map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  key(i: number): string | null {
    return [...this.map.keys()][i] ?? null;
  }
  getItem(k: string): string | null {
    return this.map.has(k) ? (this.map.get(k) as string) : null;
  }
  setItem(k: string, v: string): void {
    this.map.set(k, String(v));
  }
  removeItem(k: string): void {
    this.map.delete(k);
  }
  clear(): void {
    this.map.clear();
  }
}

const g = globalThis as Record<string, unknown>;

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

/** The host database's records, by key, as text (none before the store first opens it). */
export async function readRecords(factory: IDBFactory): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!(await factory.databases()).some((d) => d.name === 'tpg-host')) return out;
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = factory.open('tpg-host');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    if (!db.objectStoreNames.contains('records')) return out;
    await new Promise<void>((resolve, reject) => {
      const req = db.transaction('records', 'readonly').objectStore('records').openCursor();
      req.onsuccess = () => {
        const cur = req.result;
        if (!cur) return resolve();
        // A context's rounds without the engine the store stamps them with (D50, engine-stamps.test-utils.ts).
        if (String(cur.key).startsWith('ctx:')) unstampRecord(cur.value);
        out.set(String(cur.key), show(cur.value));
        cur.continue();
      };
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
  return out;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Play one case: its lines, the records after every step, and the storages at the end. */
export async function playStore(c: StoreCase, load: LoadStore): Promise<string[]> {
  const lines: string[] = [];
  const tz = process.env.TZ;
  process.env.TZ = 'UTC';
  const factory = new IDBFactory();
  const local = new MapStorage();
  const session = new MapStorage();
  g.indexedDB = factory;
  g.IDBKeyRange = IDBKeyRange;
  Object.defineProperty(g, 'localStorage', { configurable: true, writable: true, value: local });
  Object.defineProperty(g, 'sessionStorage', { configurable: true, writable: true, value: session });
  // This browser is already on the host database (no v1 data, no grace wait).
  local.setItem('tpg_host_v2', '1');
  const random = Math.random;
  const now = Date.now;
  const crypto = globalThis.crypto as Crypto & { randomUUID: () => string };
  // While a tab's modules load, ids and random numbers come from a counter and a generator of their
  // own: what a module mints as it loads is its own business, and it never reaches the records. The
  // case's own calls, startHostStore included, draw from the main ones.
  let loading = false;
  let n = 0;
  let m = 0;
  Object.defineProperty(crypto, 'randomUUID', {
    configurable: true,
    writable: true,
    value: () => (loading ? `00000000-0000-4000-9000-${String(++m).padStart(12, '0')}` : `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`),
  });
  const caseRandom = rng(7);
  const loadRandom = rng(11);
  Math.random = () => (loading ? loadRandom() : caseRandom());
  // One instant for the whole case: how often a memo reads the clock is the reactive layer's
  // business, so a clock that moved on each read would make a replay differ from its recording for nothing.
  Date.now = () => 1_767_225_600_000; // 2026-01-01T00:00:00Z

  const tabs: [string, HostStore][] = [];
  let last = new Map<string, string>();
  const steps: Steps = {
    tab: async (name) => {
      loading = true;
      let tab: HostStore;
      try {
        tab = await load();
      } finally {
        loading = false;
      }
      await tab.startHostStore();
      tabs.push([name, tab]);
      return tab;
    },
    out: (label, value) => {
      lines.push(`${label} = ${show(value)}`);
    },
    call: async (label, fn) => {
      try {
        const value = await fn();
        lines.push(`${label} -> ${show(value)}`);
        return value;
      } catch (e) {
        lines.push(`${label} throws ${e instanceof Error ? `${e.name}: ${e.message}` : show(e)}`);
        return undefined;
      }
    },
    step: async (label) => {
      for (let i = 0; i < 4; i++) {
        await Promise.all(tabs.map(([, t]) => t.flushHost()));
        await sleep(25);
      }
      lines.push(`-- ${label}`);
      for (const [name, t] of tabs) {
        lines.push(`  ${name}: on ${show(t.activeContextId())}, notices ${show(t.hostNotices().map((x) => `${x.kind}: ${x.text}`))}`);
      }
      const now = await readRecords(factory);
      for (const [key, value] of now) lines.push(last.get(key) === value ? `  ${key} unchanged` : `  ${key} = ${value}`);
      for (const key of last.keys()) if (!now.has(key)) lines.push(`  ${key} gone`);
      last = now;
    },
  };
  try {
    await c.run(steps);
    await steps.step('at the end');
    const dbs = (await factory.databases()).map((d) => `${d.name} v${d.version}`).sort();
    lines.push(`databases = ${show(dbs)}`, `localStorage = ${show([...local.map])}`, `sessionStorage = ${show([...session.map])}`);
    return lines;
  } finally {
    Math.random = random;
    Date.now = now;
    delete (crypto as { randomUUID?: unknown }).randomUUID;
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
  }
}

// ── Fixtures ────────────────────────────────────────────────────────────────

const msg = (id: string, player: string, lat: number, lng = 2.5): ParsedThreadMessage =>
  ({
    id,
    fingerprint: `fp-${id}`,
    username: player,
    timestamp: '2026-07-01T18:00:00Z',
    body: `${lat}, ${lng}`,
    imageUrls: [],
    hasImageIndicator: true,
    entries: [{ player, playerId: '', coord: { lat, lng }, rawCoord: `${lat}, ${lng}` }],
    excluded: false,
    reviewed: false,
    source: 'thread',
  }) as unknown as ParsedThreadMessage;

/** A context with most fields set (host-sync's fixture, with synthetic names); `tag` keeps each one's values apart. */
function fixture(id: string, tag: string, n: number, change: Partial<HostConfig> = {}): HostConfig {
  const generation = {
    area: 'world',
    countryCodes: [],
    customGeoJson: '',
    customGeoJsonName: '',
    targetMode: 'point',
    targetCount: n,
    minSeparationKm: n * 10,
    maxSeparationKm: 0,
    samplingMode: 'area',
    excludedRegions: [],
    regionWeights: [],
    exclusions: [{ id: `z-${tag}`, kind: 'circle', enabled: true, center: { lat: n, lng: n }, radiusKm: 100 }],
  } as Any;
  return {
    id,
    name: `Context ${tag}`,
    generation,
    generators: [{ id: `g-${tag}`, name: `Gen ${tag}`, settings: generation }],
    selectedGeneratorId: `g-${tag}`,
    message: {
      template: `Go ${tag}`,
      targetLine: `{coords} ${tag}`,
      coordPrecision: 5,
      announcements: [{ id: `a-${tag}`, name: `Start ${tag}`, template: `Go ${tag}`, targetLine: `{coords} ${tag}`, resultLine: '{name}' }],
      seededDefaults: true,
    },
    scoring: {
      scorer: 'closest',
      dedupe: 'last',
      ties: { mode: 'standard', tolerance: 0, unit: 'km' },
      formula: { terms: [{ id: `dist-${tag}`, kind: 'distance', enabled: true, maxPoints: 5000, zeroKm: 20000 }] },
    },
    exportFormat: { header: `H ${tag}`, row: `{name} ${tag}` },
    targets: [{ input: `${n}, ${n}`, lineEndInput: '' }],
    targetMode: 'point',
    circleRadius: 500 + n,
    threadMessages: [msg(`m-${tag}`, `player-${tag}`, n), msg(`m2-${tag}`, `player-${tag}2`, n + 1)],
    teams: [{ id: `t-${tag}`, name: `Team ${tag}`, memberIds: [`p-${tag}`] }],
    submissionNameKind: 'nickname',
    lockRoster: false,
    pings: { defaultOptIn: true, overrides: { [`p-${tag}`]: false } },
    season: n,
    discordServer: 'CG',
    discordThreadUrl: `https://discord.com/channels/1/2/${n}`,
    rules: { mode: 'markdown', markdown: `Rules ${tag}` },
    accentColor: '#a855f7',
    hiddenBoardTabs: ['rules'],
    fiveKMeters: 20 + n,
    format: { mode: 'standard' },
    roundDefaults: { durationHours: 24 + n },
    firstRoundNumber: 10 * n,
    fairDraw: { enabled: false, drawTimeUtc: '', seed: `seed ${tag}` },
    ...change,
  } as Any as HostConfig;
}

const PLAYERS: HostPlayer[] = [
  { id: 'p-y', nickname: 'player-y', username: 'player-y-handle' } as HostPlayer,
  { id: 'p-z', nickname: 'player-z' } as HostPlayer,
];

/** The tab's contexts by name, in order. */
const names = (t: HostStore) => t.contexts().map((c) => c.name);
/** The round on screen's submissions, by id. */
const posts = (t: HostStore) => t.threadMessages().map((m) => `${m.id}${m.excluded ? ' (excluded)' : ''}`);
/** Each round's index, status and points. */
const roundsOf = (t: HostStore) =>
  t.rounds().map((r) => `${r.index} ${r.status}${r.outcome ? `: ${r.outcome.rows.map((x) => `${x.name} ${x.points}`).join(', ')}` : ''}`);

/**
 * The race cases' context: host-sync's fixture with a second team and a results
 * message, so a disband, a rename and an announcement's removal each race an edit to another one.
 */
function raceFixture(id: string, tag: string, n: number, change: Partial<HostConfig> = {}): HostConfig {
  const generation = {
    area: 'world',
    countryCodes: [],
    customGeoJson: '',
    customGeoJsonName: '',
    targetMode: 'point',
    targetCount: n,
    minSeparationKm: n * 10,
    maxSeparationKm: 0,
    samplingMode: 'area',
    excludedRegions: [],
    regionWeights: [],
    exclusions: [{ id: `z-${tag}`, kind: 'circle', enabled: true, center: { lat: n, lng: n }, radiusKm: 100 }],
  } as Any;
  return {
    id,
    name: `Context ${tag}`,
    generation,
    generators: [{ id: `g-${tag}`, name: `Gen ${tag}`, settings: generation }],
    selectedGeneratorId: `g-${tag}`,
    message: {
      template: `Go ${tag}`,
      targetLine: `{coords} ${tag}`,
      coordPrecision: 5,
      announcements: [
        { id: `a-${tag}`, name: `Start ${tag}`, template: `Go ${tag}`, targetLine: `{coords} ${tag}`, resultLine: '{name}' },
        { id: `a2-${tag}`, name: `Results ${tag}`, template: `{results} ${tag}`, targetLine: '{coords}', resultLine: '{name}' },
      ],
      seededDefaults: true,
    },
    scoring: {
      scorer: 'closest',
      dedupe: 'last',
      ties: { mode: 'standard', tolerance: 0, unit: 'km' },
      formula: { terms: [{ id: `dist-${tag}`, kind: 'distance', enabled: true, maxPoints: 5000, zeroKm: 20000 }] },
    },
    exportFormat: { header: `H ${tag}`, row: `{name} ${tag}` },
    targets: [{ input: `${n}, ${n}`, lineEndInput: '' }],
    targetMode: 'point',
    circleRadius: 500 + n,
    threadMessages: [msg(`m-${tag}`, `player-${tag}`, n), msg(`m2-${tag}`, `player-${tag}2`, n + 1)],
    teams: [
      { id: `t-${tag}`, name: `Team ${tag}`, memberIds: [`p-${tag}`] },
      { id: `t2-${tag}`, name: `Team ${tag}2`, memberIds: [`p2-${tag}`] },
    ],
    submissionNameKind: 'nickname',
    lockRoster: false,
    pings: { defaultOptIn: true, overrides: {} },
    season: n,
    discordServer: 'CG',
    rules: { mode: 'markdown', markdown: `Rules ${tag}` },
    format: { mode: 'standard' },
    firstRoundNumber: 10 * n,
    ...change,
  } as Any as HostConfig;
}

const RACE_PLAYERS: HostPlayer[] = [
  { id: 'p-x', nickname: 'player-x' } as HostPlayer,
  { id: 'p2-x', nickname: 'player-x2' } as HostPlayer,
  { id: 'p-q', nickname: 'player-q', username: 'player-q-handle' } as HostPlayer,
];

/** Each team's id, name and members. */
const teamsOf = (t: HostStore) => t.teams().map((x) => `${x.id}:${x.name ?? ''}:${x.memberIds.join('+')}`);

/**
 * D63's case: b edits the round a has just locked, before hearing of the lock; the store drops the edit
 * with the database's notice. store.golden.test.ts pins its lines from D63_STEP on.
 */
export const D63_CASE = 'race: an edit to a round another tab has just locked (D63)';
/** D63's case's race step: b's edit. */
export const D63_STEP = 'b edits the round a just locked, before hearing of the lock';

/**
 * D63's removals: each removal path from a round another tab has just locked. The store drops each
 * with the database's notice, review record and all; each is pinned from its step on, as D63's case is.
 */
export const D63_SUBMISSION_CASE = 'race: a submission removed from a round another tab has just locked (D63)';
export const D63_TARGET_CASE = 'race: a target removed from a round another tab has just locked (D63)';
export const D63_ELIMINATION_CASE = 'race: an elimination removed from a round another tab has just locked (D63)';
export const D63_SET_CASE = 'race: submissions set whole on a round another tab has just locked (D63)';

/**
 * The rest of a round's inputs, each written outside roundInputEdit: Generate,
 * a bot row's decision, the bot's round and its setup, the Fair Draw, the times and a bot link's
 * unhooking, and a player rostered from a history round. Each as D63's removals are.
 */
export const D63_GENERATE_CASE = 'race: targets generated for a round another tab has just locked (D63)';
export const D63_BOT_ROW_CASE = 'race: a bot row decided on a round another tab has just locked (D63)';
export const D63_BOT_ROUND_CASE = "race: the bot's round brought into a round another tab has just locked (D63)";
export const D63_SETTINGS_CASE = 'race: the Fair Draw, times and a bot link set on a round another tab has just locked (D63)';
export const D63_ROSTER_CASE = 'race: a player rostered from a history round another tab has just locked (D63)';

/** Every D63 case, with its race step (where b changes the round a has just locked). */
export const D63_STEPS: Readonly<Record<string, string>> = {
  [D63_CASE]: D63_STEP,
  [D63_SUBMISSION_CASE]: 'b removes a submission from the round a just locked, before hearing of the lock',
  [D63_TARGET_CASE]: 'b removes a target from the round a just locked, before hearing of the lock',
  [D63_ELIMINATION_CASE]: 'b removes an elimination from the round a just locked, before hearing of the lock',
  [D63_SET_CASE]: 'b sets the submissions of the round a just locked without one, before hearing of the lock',
  [D63_GENERATE_CASE]: 'b generates targets for the round a just locked, before hearing of the lock',
  [D63_BOT_ROW_CASE]: 'b decides a bot row in the round a just locked, before hearing of the lock',
  [D63_BOT_ROUND_CASE]: "b brings the bot's round and its setup into the round a just locked, before hearing of the lock",
  [D63_SETTINGS_CASE]: 'b sets the Fair Draw, the times and a bot link on the round a just locked, before hearing of the lock',
  [D63_ROSTER_CASE]: 'b approves a submission in the history round a just locked, before hearing of the lock',
};

/** A D63 case's start: X in two tabs, `prepare` run in a and b and saved, then a locks the round. */
async function lockedUnderB(t: Steps, change: Partial<HostConfig>, prepare?: (a: HostStore, b: HostStore) => void): Promise<[HostStore, HostStore]> {
  const a = await t.tab('a');
  a.createContextFromConfig(raceFixture('ctx-x', 'x', 1, change));
  await t.step('one context');
  const b = await t.tab('b');
  a.switchContext('ctx-x');
  b.switchContext('ctx-x');
  prepare?.(a, b);
  await t.step('both on X');
  await t.call('a lockRound', () => a.lockRound());
  return [a, b];
}

/** Each saved round's index, status and submissions. */
async function savedPosts(t: Steps, a: HostStore): Promise<void> {
  const saved = await a.committedContext('ctx-x');
  t.out(
    'saved rounds',
    saved?.config.rounds?.map((r) => `${r.index} ${r.status}: ${r.snapshot.threadMessages.map((m) => `${m.id}${m.excluded ? ' (excluded)' : ''}`).join(', ')}`),
  );
}

/** Each saved round's index, status and targets. */
async function savedTargets(t: Steps, a: HostStore): Promise<void> {
  const saved = await a.committedContext('ctx-x');
  t.out(
    'saved targets',
    saved?.config.rounds?.map((r) => `${r.index} ${r.status}: ${r.snapshot.targetMode} ${r.snapshot.targets.map((x) => x.input).join(' | ')}`),
  );
}

/** A post on the bot by a newcomer (a made-up post of the bot's shape, short synthetic ids). */
const BOT_POST = {
  id: 'post-n',
  history: 'first',
  print: 'print-n',
  messageId: 'message-n',
  author: { id: 'bp-n', discordUserId: 'du-n', username: 'player-n-handle', globalName: 'player-n', nick: null },
  postedAt: '2026-07-01T19:00:00.000Z',
  timing: 'on_time',
  isForward: false,
  status: 'seen',
  reason: null,
  editedAfterReview: false,
  heldEdit: false,
  flood: false,
  version: 1,
  text: 'Here: 3, 2.5',
  entries: [
    { id: 'entry-n', position: 0, corrected: null, effective: { lat: 3, lon: 2.5, player: null }, observedName: null, viaMention: false, sourceLine: '3, 2.5' },
  ],
  photos: [],
} as unknown as BotSubmission;

/** A bot link (synthetic ids). */
const BOT_LINK = {
  guildId: 'guild-x',
  gameId: 'game-x',
  seasonId: 'season-x',
  threadId: 'thread-x',
  guildName: 'Server x',
  gameTitle: 'Game x',
  seasonNumber: 7,
};

/** A post on the bot by player-q, who is in RACE_PLAYERS without a Discord id. */
const BOT_POST_Q = {
  ...(BOT_POST as Any),
  id: 'post-q',
  print: 'print-q',
  messageId: 'message-q',
  author: { id: 'bp-q', discordUserId: 'du-q', username: 'player-q-handle', globalName: 'player-q', nick: null },
} as unknown as BotSubmission;
const NO_NAME = () => ({ id: '', match: 'none' as const });

/** What a poll of `subs` writes in the tab's round on screen, counted (lib/bot/adapter's planner, on the tab's state). */
function planCounts(t: HostStore, subs: BotSubmission[]): Record<string, number> {
  const plan = planBotRound({
    current: JSON.parse(JSON.stringify(t.currentRound()?.snapshot.threadMessages ?? [])),
    subs,
    players: JSON.parse(JSON.stringify(t.players())),
    allowCreate: true,
    resolveName: NO_NAME,
  });
  return {
    inserts: plan.inserts.length,
    patches: plan.patches.length,
    removes: plan.removes.length,
    newPlayers: plan.newPlayers.length,
    playerLinks: plan.playerLinks.length,
  };
}

/** Whether player-q is linked to a Discord id in the tab's registry. */
const linked = (t: HostStore) =>
  t
    .players()
    .filter((p) => p.id === 'p-q')
    .map((p) => (p.discordUserId ? 'linked' : 'not linked'));

export function storeCases(): StoreCase[] {
  return [
    {
      name: 'create, import and duplicate a context',
      async run(t) {
        const a = await t.tab('a');
        await t.step('a fresh database: one starter context');
        t.out('a names', names(a));
        await t.call('createContext', () => a.createContext('  Alpha ').name);
        await t.step('created');
        await t.call('createContextFromConfig', () => a.createContextFromConfig(fixture('ctx-x', 'x', 1)).id);
        await t.step('created from a config');
        const yaml = contextToYaml(fixture('ctx-y', 'y', 2, { published: { slug: 'board-y', lastUpdated: 1, status: 'live' } } as Any), PLAYERS);
        await t.call('importContextFromYaml', () => a.importContextFromYaml(yaml));
        await t.call('importContextFromYaml (not a context)', () => a.importContextFromYaml('just: [some, yaml]'));
        await t.step('imported from YAML (a fresh id, no board)');
        await t.call('importContext', () => a.importContext(fixture('ctx-z', 'z', 3), PLAYERS));
        await t.step('imported with its players');
        await t.call('duplicateContext', () => a.duplicateContext('ctx-x'));
        await t.step('duplicated');
        t.out('a names', names(a));
        t.out('a on', a.activeContextId());
        const b = await t.tab('b');
        t.out('b names', names(b));
        t.out('b on', b.activeContextId());
        t.out(
          'b players',
          b.players().map((p) => p.id),
        );
      },
    },
    {
      name: 'edits by id in two tabs',
      async run(t) {
        const a = await t.tab('a');
        a.createContextFromConfig(fixture('ctx-x', 'x', 1));
        a.createContextFromConfig(fixture('ctx-y', 'y', 2));
        await t.step('two contexts');
        const b = await t.tab('b');
        a.switchContext('ctx-x');
        b.switchContext('ctx-x');
        await t.step('both tabs on X');
        a.setContextSeason(5);
        a.hostTargets.updateTargetInput(a.hostTargets.targets[0].id, '7, 7');
        b.setContextDiscordThread('https://discord.com/channels/9/9/9');
        b.setThreadMessages((prev) => [...prev, msg('late-b', 'player-b', 3)]);
        a.setThreadMessages((prev) => [...prev, msg('late-a', 'player-a', 4)]);
        await t.step('different fields, before either saw the other');
        b.updateThreadMessage('late-a', { excluded: true });
        a.addRosterPlayer('player-c');
        b.setScoring('dedupe', 'first');
        a.updateAnnouncement(a.announcements()[0].id, { template: 'Edited in a' });
        await t.step('an edit to a submission the other tab added, the roster, the scoring, an announcement');
        a.setContextSeason(1);
        await a.flushHost();
        b.setContextSeason(2);
        await t.step('the same field: the later save wins');
        t.out('seasons', [a.working.season, b.working.season]);
        t.out('a posts', posts(a));
        t.out('b posts', posts(b));
        t.out('teams', [a.teams().length, b.teams().length]);
        b.switchContext('ctx-y');
        b.setContextSeason(22);
        a.setContextRules({ mode: 'markdown', markdown: 'Rules from a' });
        await t.step('two contexts at once: each edit lands in its own');
        t.out('a on X sees', [a.working.season, a.working.rules?.markdown]);
        t.out('b on Y sees', [b.working.season, b.working.rules?.markdown]);
      },
    },
    {
      name: 'lock and start the next round',
      async run(t) {
        const a = await t.tab('a');
        a.createContextFromConfig(fixture('ctx-x', 'x', 1));
        await t.step('a context with two submissions');
        const b = await t.tab('b');
        a.switchContext('ctx-x');
        b.switchContext('ctx-x');
        await t.step('both tabs on X');
        const first = a.currentRound()?.id ?? '';
        await t.call('a lockRound', () => a.lockRound());
        await t.step('locked');
        await t.call('b lockRound (already locked)', () => b.lockRound());
        await t.call('b deleteRound (locked)', () => b.deleteRound(first));
        await t.step('refused: the round is locked');
        a.unlockRound(first);
        await t.step('unlocked');
        a.setThreadMessages((prev) => [...prev, msg('late', 'player-c', 1.5)]);
        await t.call('a lockRound again', () => a.lockRound());
        await t.step('locked again, with the late submission');
        await t.call('a startNextRound', () => a.startNextRound());
        await t.step('the next round');
        t.out('a rounds', roundsOf(a));
        const planned = a.addRound();
        await t.step('a round set up ahead');
        await t.call('b makeCurrentRound (the locked one)', () => b.makeCurrentRound(first));
        await t.step("refused: a locked round can't be made current");
        b.hostTargets.updateTargetInput(b.hostTargets.targets[0].id, '2, 2');
        b.setThreadMessages([msg('r2', 'player-a', 2.5), msg('r2b', 'player-b', -2.5)]);
        await t.step('the second round gets a target and submissions');
        await t.call('b startNextRound (to the round set up ahead)', () => b.startNextRound());
        await t.step('moved to the round set up ahead');
        t.out('b rounds', roundsOf(b));
        t.out('current is the planned one', b.currentRound()?.id === planned.id);
        await t.call('b deleteCurrentRound', () => b.deleteCurrentRound());
        await t.step('the current round deleted');
        t.out('a rounds', roundsOf(a));
      },
    },
    {
      name: 'delete and restore',
      async run(t) {
        const a = await t.tab('a');
        a.createContextFromConfig(fixture('ctx-x', 'x', 1));
        a.createContextFromConfig(fixture('ctx-y', 'y', 2));
        await t.step('two contexts');
        const b = await t.tab('b');
        b.switchContext('ctx-y');
        a.switchContext('ctx-x');
        await t.step('b on Y, a on X');
        a.deleteContext('ctx-y');
        await t.step('Y deleted in a');
        t.out('b names', names(b));
        t.out('b on', b.activeContextId());
        await t.call(
          'a replaceContextFromBackup (Y, gone)',
          async () => (await a.replaceContextFromBackup(fixture('ctx-y', 'y', 2, { season: 77 }), PLAYERS))?.name ?? null,
        );
        await t.step('Y restored from a backup');
        await t.call(
          'b replaceContextFromBackup (X, there)',
          async () => (await b.replaceContextFromBackup(fixture('ctx-x', 'x', 1, { season: 88, name: 'Context x, restored' }), []))?.name ?? null,
        );
        await t.step('X replaced by a backup');
        t.out('a sees X', [a.working.name, a.working.season]);
        a.deleteContext('ctx-x');
        await t.step('X deleted');
        a.deleteContext('ctx-y');
        await t.step('the last one deleted: a fresh one takes its place');
        t.out('a names', names(a));
        t.out('b names', names(b));
      },
    },
    {
      name: 'an edit whose target is gone',
      async run(t) {
        const a = await t.tab('a');
        a.createContextFromConfig(fixture('ctx-x', 'x', 1));
        a.createContextFromConfig(fixture('ctx-y', 'y', 2));
        await t.step('two contexts');
        const b = await t.tab('b');
        a.switchContext('ctx-y');
        b.switchContext('ctx-x');
        await t.step('a on Y, b on X');
        a.deleteContext('ctx-x');
        b.setContextSeason(99);
        b.setThreadMessages((prev) => [...prev, msg('lost', 'player-b', 5)]);
        await t.step('X deleted in a while b edits it');
        t.out('b on', b.activeContextId());
        t.out('b names', names(b));
        const extra = a.addRound();
        await t.step('a round added to Y');
        b.switchContext('ctx-y');
        b.selectRound(extra.id);
        await t.step('b views it');
        await t.call('a deleteRound', () => a.deleteRound(extra.id));
        b.renameRound(extra.id, 'Gone round');
        b.setThreadMessages([msg('on-gone', 'player-b', 6)]);
        await t.step('the round deleted in a while b edits it');
        a.setContextSeason(5);
        await t.call(
          'b replaceContextFromBackup (Y)',
          async () => (await b.replaceContextFromBackup(fixture('ctx-y', 'y', 2, { season: 55 }), []))?.name ?? null,
        );
        await t.step('Y restored in b while a edits it');
        t.out('a sees Y', [a.working.name, a.working.season]);
      },
    },
    {
      name: 'a submission at sea, on screen and locked',
      async run(t) {
        const a = await t.tab('a');
        const land = { terms: [{ id: 'land', kind: 'custom', enabled: true, expr: 'isLand * 1000' }] };
        a.createContextFromConfig(
          fixture('ctx-l', 'l', 1, {
            targets: [{ input: '0, 0', lineEndInput: '' }],
            threadMessages: [msg('sea', 'player-a', -10, 0), msg('land', 'player-b', 10, 0)],
            scoring: { scorer: 'closest', dedupe: 'last', ties: { mode: 'standard', tolerance: 0, unit: 'km' }, formula: land },
          } as Any),
        );
        await t.step('a context whose formula reads isLand');
        a.switchContext('ctx-l');
        t.out(
          'on screen',
          a.viewedRoundOutcome()?.rows.map((r) => `${r.name} ${r.points}`),
        );
        t.out(
          'live board',
          a.liveCurrentRound()?.outcome?.rows.map((r) => `${r.name} ${r.points}`),
        );
        await t.call('lockRound', () => a.lockRound());
        await t.step('locked');
        a.unlockRound(a.currentRound()?.id ?? '');
        await t.call('startNextRound', () => a.startNextRound());
        await t.step('locked by starting the next round');
        t.out('rounds', roundsOf(a));
      },
    },
    // ── The races (five synthetic cases, the first split in two so that D63's step, where the store
    // differs from the recording, ends a case of its own) ──
    {
      name: 'race: a lock against a stale preview',
      async run(t) {
        const a = await t.tab('a');
        a.createContextFromConfig(raceFixture('ctx-x', 'x', 1));
        await t.step('one context');
        const b = await t.tab('b');
        a.switchContext('ctx-x');
        b.switchContext('ctx-x');
        await t.step('both on X');
        b.setThreadMessages((prev) => [...prev, msg('race-b', 'player-b', 2)]);
        await b.flushHost();
        await t.call('a lockRound (b saved an edit a has not heard)', () => a.lockRound());
        await t.step('the lock against a stale preview');
        t.out('a rounds', roundsOf(a));
        t.out('a posts', posts(a));
        await t.call('a lockRound (now it has heard)', () => a.lockRound());
        await t.step('locked once a has heard');
        t.out('b rounds', roundsOf(b));
        a.unlockRound(a.currentRound()?.id ?? '');
        await t.step('unlocked');
        b.hostTargets.updateTargetInput(b.hostTargets.targets[0].id, '3, 3');
        await b.flushHost();
        await t.call('a startNextRound (b moved the target, unheard)', () => a.startNextRound());
        await t.step('next round against a stale preview');
        t.out('a rounds', roundsOf(a));
        await t.call('a startNextRound (heard)', () => a.startNextRound());
        await t.step('next round');
        t.out('b rounds', roundsOf(b));
      },
    },
    {
      name: D63_CASE,
      async run(t) {
        const a = await t.tab('a');
        a.createContextFromConfig(raceFixture('ctx-x', 'x', 1));
        await t.step('one context');
        const b = await t.tab('b');
        a.switchContext('ctx-x');
        b.switchContext('ctx-x');
        await t.step('both on X');
        await t.call('a lockRound', () => a.lockRound());
        b.setThreadMessages((prev) => [...prev, msg('race-b2', 'player-c', 3)]);
        b.updateThreadMessage('m-x', { excluded: true });
        b.setContextSeason(42);
        await t.step(D63_STEP);
        t.out('a rounds', roundsOf(a));
        t.out('b rounds', roundsOf(b));
        t.out('b posts', posts(b));
        t.out('seasons', [a.working.season, b.working.season]);
        const saved = await a.committedContext('ctx-x');
        t.out(
          'saved rounds',
          saved?.config.rounds?.map(
            (r) => `${r.index} ${r.status}: ${r.snapshot.threadMessages.map((m) => `${m.id}${m.excluded ? ' (excluded)' : ''}`).join(', ')}`,
          ),
        );
      },
    },
    {
      name: D63_SUBMISSION_CASE,
      async run(t) {
        // b reviewed m-x first, so removing it also forgets a review record.
        const [a, b] = await lockedUnderB(t, {}, (_a, b) => b.updateThreadMessage('m-x', { reviewed: true }));
        b.removeThreadMessage('m-x');
        await t.step(D63_STEPS[D63_SUBMISSION_CASE]);
        t.out('b rounds', roundsOf(b));
        t.out('b posts', posts(b));
        await savedPosts(t, a);
      },
    },
    {
      name: D63_TARGET_CASE,
      async run(t) {
        const [a, b] = await lockedUnderB(t, {
          targets: [
            { input: '1, 1', lineEndInput: '' },
            { input: '2, 2', lineEndInput: '' },
          ],
        } as Any);
        b.hostTargets.removeTarget(b.hostTargets.targets[1].id);
        await t.step(D63_STEPS[D63_TARGET_CASE]);
        t.out(
          'b targets',
          b.hostTargets.targets.map((x) => x.input),
        );
        const saved = await a.committedContext('ctx-x');
        t.out(
          'saved targets',
          saved?.config.rounds?.map((r) => `${r.index} ${r.status}: ${r.snapshot.targets.map((x) => x.input).join(' | ')}`),
        );
      },
    },
    {
      name: D63_ELIMINATION_CASE,
      async run(t) {
        let key = '';
        const [a, b] = await lockedUnderB(t, {}, (a) => {
          t.out('field', a.viewedRoundField());
          key = a.viewedRoundField()[0]?.key ?? '';
          a.addManualElimination(key, 'gone');
        });
        t.out('a rounds', roundsOf(a));
        b.removeManualElimination(key);
        await t.step(D63_STEPS[D63_ELIMINATION_CASE]);
        t.out(
          'b eliminations',
          b.manualEliminations().map((e) => e.key),
        );
        const saved = await a.committedContext('ctx-x');
        t.out(
          'saved eliminations',
          saved?.config.rounds?.map((r) => `${r.index} ${r.status}: ${(r.manualEliminations ?? []).map((e) => e.key).join(', ')}`),
        );
      },
    },
    {
      name: D63_SET_CASE,
      async run(t) {
        const [a, b] = await lockedUnderB(t, {});
        b.setThreadMessages((prev) => prev.filter((m) => m.id !== 'm2-x'));
        await t.step(D63_STEPS[D63_SET_CASE]);
        t.out('b posts', posts(b));
        await savedPosts(t, a);
      },
    },
    {
      name: 'race: deletes racing edits',
      async run(t) {
        const a = await t.tab('a');
        a.createContextFromConfig(raceFixture('ctx-x', 'x', 1));
        a.createContextFromConfig(raceFixture('ctx-y', 'y', 2));
        await t.step('two contexts');
        const b = await t.tab('b');
        a.switchContext('ctx-x');
        b.switchContext('ctx-x');
        await t.step('both on X');
        a.disbandTeam('t-x');
        b.renameTeam('t-x', 'Renamed in b');
        b.renameTeam('t2-x', 'Second renamed in b');
        await t.step('a team disbanded in a while b renames it and another');
        t.out('a teams', teamsOf(a));
        t.out('b teams', teamsOf(b));
        a.removeAnnouncement('a-x');
        b.updateAnnouncement('a-x', { template: 'Edited in b' });
        b.updateAnnouncement('a2-x', { template: 'Results edited in b' });
        await t.step('an announcement removed while edited');
        t.out(
          'b announcements',
          b.announcements().map((x) => `${x.id}:${x.template}`),
        );
        a.removeThreadMessage('m2-x');
        b.updateThreadMessage('m2-x', { excluded: true });
        b.updateThreadMessage('m-x', { excluded: true });
        await t.step('a submission removed while excluded');
        t.out('b posts', posts(b));
        b.deleteContext('ctx-x');
        await b.flushHost();
        await t.call('a lockRound (X deleted in b, unheard)', () => a.lockRound());
        a.setContextSeason(7);
        await t.step('X deleted in b while a locks and edits it');
        t.out('a on', a.activeContextId());
        t.out('a names', names(a));
        await t.call('a duplicateContext (X gone)', () => a.duplicateContext('ctx-x'));
        await t.step('duplicate of a gone context');
        t.out('a names', names(a));
      },
    },
    {
      name: 'race: imports in two tabs',
      async run(t) {
        const a = await t.tab('a');
        const b = await t.tab('b');
        await t.step('two tabs on a fresh database');
        a.importContext(raceFixture('ctx-z', 'z', 3), RACE_PLAYERS);
        b.importContext(raceFixture('ctx-z', 'z', 3, { season: 9, name: 'Context z from b' }), RACE_PLAYERS);
        await t.step('both import the same id at once');
        t.out('a names', names(a));
        t.out('b names', names(b));
        const yaml = contextToYaml(raceFixture('ctx-q', 'q', 4, { published: { slug: 'board-q', lastUpdated: 1, status: 'live' } } as Any), RACE_PLAYERS);
        await t.call('a importContextFromYaml', () => a.importContextFromYaml(yaml));
        await t.call('b createContext', () => b.createContext('Beta').name);
        await t.call('b duplicateContext (z)', () => b.duplicateContext('ctx-z'));
        await t.step('an import, a create and a duplicate in two tabs');
        t.out('a names', names(a));
        t.out('b names', names(b));
        t.out(
          'a players',
          a.players().map((p) => `${p.id}:${p.nickname}`),
        );
        b.switchContext('ctx-z');
        b.setContextSeason(31);
        a.importContext(raceFixture('ctx-z', 'z', 3, { season: 1 }), []);
        await t.step('an import over an id that is there, while the other tab edits it');
        t.out('b sees z', [b.working.name, b.working.season]);
      },
    },
    {
      name: 'race: a restore while the other tab edits',
      async run(t) {
        const a = await t.tab('a');
        a.createContextFromConfig(raceFixture('ctx-x', 'x', 1));
        await t.step('one context');
        const b = await t.tab('b');
        a.switchContext('ctx-x');
        b.switchContext('ctx-x');
        await t.step('both on X');
        await t.call(
          'b restore X',
          async () => (await b.replaceContextFromBackup(raceFixture('ctx-x', 'x', 1, { season: 88, name: 'Context x, restored' }), RACE_PLAYERS))?.name ?? null,
        );
        a.setContextSeason(4);
        a.setThreadMessages((prev) => [...prev, msg('after-restore', 'player-a', 2)]);
        a.renameTeam('t-x', 'Renamed in a');
        await t.step('a edits X before hearing of the restore');
        t.out('a sees X', [a.working.name, a.working.season]);
        t.out('a posts', posts(a));
        t.out('a teams', teamsOf(a));
        await t.call('a lockRound', () => a.lockRound());
        await t.step('locked');
        await t.call(
          'b restore X over the locked round',
          async () => (await b.replaceContextFromBackup(raceFixture('ctx-x', 'x', 1, { season: 89 }), []))?.name ?? null,
        );
        await t.call('a unlock + lock before hearing', async () => {
          a.unlockRound(a.currentRound()?.id ?? '');
          return a.lockRound();
        });
        await t.step('restored again while a unlocks and locks');
        t.out('a rounds', roundsOf(a));
        t.out('b rounds', roundsOf(b));
      },
    },
    {
      name: 'race: positions shift under an edit',
      async run(t) {
        const a = await t.tab('a');
        a.createContextFromConfig(
          raceFixture('ctx-x', 'x', 1, { threadMessages: [msg('m-x', 'player-x', 1), msg('m2-x', 'player-x2', 2), msg('m3-x', 'player-x3', 3)] } as Any),
        );
        await t.step('one context, three submissions');
        const b = await t.tab('b');
        a.switchContext('ctx-x');
        b.switchContext('ctx-x');
        await t.step('both on X');
        a.removeThreadMessage('m-x');
        b.updateThreadMessage('m3-x', { excluded: true });
        await t.step('a removes the first while b excludes the last');
        t.out('a posts', posts(a));
        t.out('b posts', posts(b));
        a.addRosterPlayer('player-n');
        b.renameTeam('t2-x', 'Renamed in b');
        await t.step('a adds to the roster while b renames a team');
        t.out('a teams', teamsOf(a));
        t.out('b teams', teamsOf(b));
      },
    },
    // ── A lock undone before the other tab hears (D63 drops nothing),
    // then the edits to a round's inputs outside roundInputEdit, each as D63's removals are. ──
    {
      name: 'race: edits to a round another tab locked and unlocked again, before this one heard',
      async run(t) {
        const [a, b] = await lockedUnderB(t, {
          targets: [
            { input: '1, 1', lineEndInput: '' },
            { input: '2, 2', lineEndInput: '' },
          ],
        } as Any);
        a.unlockRound(a.currentRound()?.id ?? '');
        await a.flushHost();
        b.removeThreadMessage('m-x');
        b.hostTargets.removeTarget(b.hostTargets.targets[1].id);
        b.addManualElimination('p-x', 'gone');
        await t.step('b edits the round a locked and unlocked again, before hearing of either');
        await savedPosts(t, a);
        await savedTargets(t, a);
        const saved = await a.committedContext('ctx-x');
        t.out(
          'saved eliminations',
          saved?.config.rounds?.map((r) => (r.manualEliminations ?? []).map((e) => e.key).join(',')),
        );
      },
    },
    {
      name: D63_GENERATE_CASE,
      async run(t) {
        const [a, b] = await lockedUnderB(t, {});
        b.applyGeneratedTargets([{ coord: { lat: 7, lng: 7 } } as Any]);
        await t.step(D63_STEPS[D63_GENERATE_CASE]);
        t.out(
          'b targets',
          b.hostTargets.targets.map((x) => x.input),
        );
        await savedTargets(t, a);
      },
    },
    {
      name: D63_BOT_ROW_CASE,
      async run(t) {
        const [a, b] = await lockedUnderB(t, {});
        b.patchBotRow(b.claimContext(), 'm-x', () => ({ excluded: true }));
        await t.step(D63_STEPS[D63_BOT_ROW_CASE]);
        t.out('b posts', posts(b));
        await savedPosts(t, a);
      },
    },
    {
      name: D63_BOT_ROUND_CASE,
      async run(t) {
        // The round has no target yet, so the bot's setup brings its targets as well as its end and name.
        const [a, b] = await lockedUnderB(t, { targets: [{ input: '', lineEndInput: '' }] } as Any);
        const setup = {
          targets: { targets: [{ coord: { lat: 7, lng: 7 } }], mode: 'point', ids: ['bt-1'], ignored: [] },
          endTime: '2026-07-02T18:00',
          name: 'From the bot',
        };
        // One after the other, with no await between: both go in one save.
        t.out('b applyBotRound', b.applyBotRound(b.claimContext(), [BOT_POST]));
        t.out('b importBotRoundSetup', b.importBotRoundSetup(b.claimContext(), setup as Any));
        await t.step(D63_STEPS[D63_BOT_ROUND_CASE]);
        t.out('b posts', posts(b));
        t.out('players', [a.players().map((x) => x.id), b.players().map((x) => x.id)]);
        await savedPosts(t, a);
        await savedTargets(t, a);
        const saved = await a.committedContext('ctx-x');
        t.out(
          'saved round fields',
          saved?.config.rounds?.map((r) => [r.index, r.status, r.endTime ?? null, r.name ?? null]),
        );
      },
    },
    {
      name: D63_SETTINGS_CASE,
      async run(t) {
        let roundId = '';
        const [a, b] = await lockedUnderB(t, {}, (_a, b) => {
          roundId = b.currentRound()?.id ?? '';
          b.setBotRound(b.claimContext(), 'bot-round-x');
        });
        t.out('b bot round', b.currentRound()?.botRoundId ?? null);
        b.setFairDraw({ enabled: true, seed: 'seed b' });
        b.setRoundTimes(roundId, { endTime: '2026-07-02T18:00' });
        // The link's season has none of the round's bot rounds: an unlocked round would stop listening.
        b.applyBotLink('ctx-x', BOT_LINK, { season: 7 }, new Set(['bot-round-y']));
        await t.step(D63_STEPS[D63_SETTINGS_CASE]);
        const saved = await a.committedContext('ctx-x');
        t.out(
          'saved round fields',
          saved?.config.rounds?.map((r) => [r.index, r.status, r.snapshot.fairDraw ?? null, r.endTime ?? null, r.botRoundId ?? null]),
        );
        t.out('saved link', [saved?.config.botLink?.gameId ?? null, saved?.config.season ?? null]);
      },
    },
    {
      name: D63_ROSTER_CASE,
      async run(t) {
        const a = await t.tab('a');
        a.importContext(raceFixture('ctx-x', 'x', 1), RACE_PLAYERS);
        a.switchContext('ctx-x');
        await t.step('one context, with players');
        const first = a.currentRound()?.id ?? '';
        await t.call('a startNextRound', () => a.startNextRound());
        a.unlockRound(first);
        await t.step('round 10 is history, unlocked');
        const b = await t.tab('b');
        b.switchContext('ctx-x');
        a.selectRound(first);
        b.selectRound(first);
        await t.step('both on round 10');
        await t.call('a lockRound (round 10)', () => a.lockRound());
        b.updateThreadMessage('m-x', {
          reviewed: true,
          entries: [{ player: 'player-q', playerId: 'p-q', coord: { lat: 1, lng: 2.5 }, rawCoord: '1, 2.5' }],
        } as Any);
        await t.step(D63_STEPS[D63_ROSTER_CASE]);
        await savedPosts(t, a);
        const saved = await a.committedContext('ctx-x');
        t.out(
          'saved teams',
          (saved?.config.teams ?? []).map((x) => x.id),
        );
        t.out(
          'saved round teams',
          saved?.config.rounds?.map((r) => `${r.index} ${r.status}: ${(r.snapshot.teams ?? []).map((x) => x.id).join(', ')}`),
        );
      },
    },
    // ── A bot poll that writes only the registry, and the control. No race: both land as
    // recorded. ──
    {
      name: 'a bot poll that only links a known player to their Discord id',
      async run(t) {
        // The row as the bot's first poll made it, in a context restored where the registry has the
        // player but not their Discord id (the context's YAML leaves Discord ids out).
        const first = planBotRound({ current: [], subs: [BOT_POST_Q], players: RACE_PLAYERS, allowCreate: true, resolveName: NO_NAME });
        const a = await t.tab('a');
        a.importContext(raceFixture('ctx-x', 'x', 1, { threadMessages: [first.inserts[0]] } as Any), RACE_PLAYERS);
        a.switchContext('ctx-x');
        await t.step('a restored context with a bot row');
        t.out('the poll writes', planCounts(a, [BOT_POST_Q]));
        t.out('a applyBotRound', a.applyBotRound(a.claimContext(), [BOT_POST_Q]));
        await t.step('the bot polls: nothing new but the link');
        t.out('p-q', linked(a));
        t.out('a applyBotRound', a.applyBotRound(a.claimContext(), [BOT_POST_Q]));
        await t.step('the next poll');
        t.out('p-q', linked(a));
        t.out('posts', posts(a));
      },
    },
    {
      name: 'a bot poll that links a known player beside a new post',
      async run(t) {
        const a = await t.tab('a');
        a.importContext(raceFixture('ctx-x', 'x', 1), RACE_PLAYERS);
        a.switchContext('ctx-x');
        await t.step('a context with players');
        t.out('the poll writes', planCounts(a, [BOT_POST_Q]));
        t.out('a applyBotRound', a.applyBotRound(a.claimContext(), [BOT_POST_Q]));
        await t.step('the bot polls: a new post and the link');
        t.out('p-q', linked(a));
        t.out('posts', posts(a));
      },
    },
  ];
}
