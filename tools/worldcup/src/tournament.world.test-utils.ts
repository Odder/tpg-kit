// The world the Tournament page's equivalence cases run in: what the page reads from the site (the
// settings, the tracker store, the player data source, the WASM start-up, the land seed pool, the
// sign-in, the alias map and the bracket itself) as stand-ins over the case's world, and a Worker
// that runs @tpg-kit/bracket's handler on this thread.
//
// The page reads the stand-ins through tournament.mocks.test-utils.ts's mocks of
// @tpg-kit/shell/settings, /tracker, /sources, /auth, /aliases and /api, @tpg-kit/geo-wasm's initWasm
// and @tpg-kit/targets' getLandSeedPoolOfSize. What the stand-ins stand for is pinned elsewhere: the
// settings, the tracker store, the sign-in and the alias map in ui/shell, the land pool in
// @tpg-kit/targets, the tournament reads (the Challonge passthrough and the Worker's snapshot) in
// @tpg-kit/client, their parse in @tpg-kit/bracket. The alias map's lookups are @tpg-kit/tracker's
// alias index, which the shell's store is built on. The World Cup engine the page borrows from is
// @tpg-kit/worldcup.
//
// The page's compute Worker is InThreadBracketWorker: createBracketHandler on this thread, every
// message structured-cloned and delivered on a later macrotask, as a Worker's are.
//
// What makes a recording repeatable: Math.random seeded (the draw-luck lottery draws from it),
// localeCompare pinned to en-US, numbers and times written in en-US and UTC (the page writes them
// in the default locale, which is the machine's), all per case; Date frozen by the test file.
// Timers with a delay and animation frames are held, and fired one by one, in the order they
// were set, only once everything else is quiet (`settle`), so how fast the machine is never shows.
import { createBracketHandler, fromSnapshot, toSnapshot, type BracketWorkerRequest, type BracketWorkerResponse, type TournamentData } from '@tpg-kit/bracket';
import type { Coordinate, Point } from '@tpg-kit/geo';
import type { User } from '@tpg-kit/import';
import { type Accessor, createSignal } from 'solid-js';
import { CAST, type CastKey } from '../../../packages/client/src/mock/seed';
import { aliasesForHandle, buildAliasIndex, type RedactedAlias, resolveHandle as resolveIn } from '../../../packages/tracker/src/alias-index';
import type { Log } from '../../../tooling/vitest/equiv.test-utils';

/** A tracker import's progress, as the tracker store reports it (the fields ImportGate reads). */
export interface Progress {
  phase: string;
  completed: number;
  total: number;
  message?: string;
  rows?: number;
}

/** The mock's alias map (packages/client's seed): three of its cast, two with an alias. */
export const MOCK_ALIASES: RedactedAlias[] = [
  { canonical_name: 'player-a', aliases: ['player-a-alt'] },
  { canonical_name: 'player-b', aliases: ['player-bee'] },
  { canonical_name: 'player-c', aliases: [] },
];

/** What a case sets up. */
export interface Setup {
  /** What Challonge's passthrough answers, by slug (the page asks for the registry's). */
  live: Record<string, TournamentData>;
  /** The Worker's snapshots, by slug: what the page falls back on when Challonge can't be reached. */
  snapshots?: Record<string, TournamentData>;
  /** Challonge's passthrough can't be reached. */
  challongeDown?: boolean;
  /** The first read of the bracket waits until a step lets it through (`World.release`). */
  gated?: boolean;
  playerSource?: 'tracker' | 'local';
  /** The tracker dataset is imported. */
  trackerReady?: boolean;
  /** The players the source lists, most points first (as the players facade returns them). */
  users: User[];
  /** Each source id's submissions. */
  points: Record<string, Point[]>;
  /** Who is signed in: one of the mock's cast, or nobody. */
  signedIn?: CastKey | null;
  /** The alias map's players (the mock's by default); it loads when someone is signed in. */
  aliases?: RedactedAlias[];
  /** The URL the page opens on. */
  url?: string;
}

/** The case's world: the stand-ins read it; a step drives it. */
export interface World {
  setup: Setup;
  log: Log;
  playerSource: Accessor<'tracker' | 'local'>;
  trackerReady: Accessor<boolean>;
  trackerImporting: Accessor<boolean>;
  trackerProgress: Accessor<Progress | null>;
  user: Accessor<CastKey | null>;
  aliasMapReady: Accessor<boolean>;
  /** Lets the gated bracket through. */
  release(): void;
  /** The tracker import (startImport): it runs until a step ends it with finishImport. */
  beginImport(): Promise<void>;
  /** Ends the import startImport began: imported, or failed with this message. */
  finishImport(outcome: { ok: true } | { ok: false; message: string }): void;
  setChallongeDown(down: boolean): void;
  signIn(who: CastKey | null): void;
}

const current: { world: World | null } = { world: null };
const w = (): World => {
  if (!current.world) throw new Error('no world: the page renders inside a case');
  return current.world;
};

/** mulberry32: a small seeded generator. */
export function rng(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

// ─── the stand-ins ───

/** @tpg-kit/shell/settings: the three the pages read (formatDate: the World Cup's shared pieces). */
export const formatDistance = (km: number): string => `${Math.round(km * 1000) / 1000} km`;
export const formatDate = (s: string, atMs?: number): string => (s ? `${s} (at ${atMs ?? 'no time'})` : '');
export const playerSource = () => w().playerSource();

/** @tpg-kit/shell/tracker: the five the pages read. */
export async function initTracker(): Promise<void> {
  w().log('initTracker');
}
export const trackerReady = () => w().trackerReady();
export const trackerImporting = () => w().trackerImporting();
export const trackerProgress = () => w().trackerProgress();
export function startImport(): Promise<void> {
  const world = w();
  world.log('startImport');
  return world.beginImport();
}

/** @tpg-kit/shell/sources: the two the page reads. */
export async function fetchPlayers(): Promise<User[]> {
  const world = w();
  world.log('fetchPlayers');
  return structuredClone(world.setup.users);
}
export async function fetchSubmissions(sourceId: string): Promise<Point[]> {
  const world = w();
  world.log(`fetchSubmissions ${sourceId}`);
  return structuredClone(world.setup.points[sourceId] ?? []);
}

/** @tpg-kit/geo-wasm's initWasm: the distances are @tpg-kit/geo's plain JS. */
export async function initWasm(): Promise<boolean> {
  w().log('initWasm');
  return false;
}

/**
 * @tpg-kit/targets' getLandSeedPoolOfSize: the first `size`
 * of one fixed sequence of synthetic seeds, uniform on the sphere, so a larger pool holds a smaller
 * one, as the land pool does (getTargetPool over-asks and drops the Antarctic ones).
 */
export async function getLandSeedPoolOfSize(size: number): Promise<Coordinate[]> {
  w().log(`getLandSeedPoolOfSize ${size}`);
  const r = rng(7);
  return Array.from({ length: size }, () => ({ lat: (Math.asin(2 * r() - 1) * 180) / Math.PI, lng: r() * 360 - 180 }));
}

/** @tpg-kit/shell/auth: the three the pages read. The session's user, as the Worker returns it. */
export const isAuthenticated = () => w().user() !== null;
export const currentUser = () => {
  const who = w().user();
  if (!who) return null;
  const { id, username, global_name, avatar } = CAST[who];
  return { id, username, global_name, avatar };
};
export async function login(): Promise<void> {
  w().log('login');
}

/** @tpg-kit/shell/aliases: the five the page reads, over @tpg-kit/tracker's alias index, as the store's are. */
let aliasIndex: ReturnType<typeof buildAliasIndex> | null = null;
export const aliasMapReady = () => w().aliasMapReady();
export async function ensureAliasMap(): Promise<void> {
  w().log('ensureAliasMap');
  if (isAuthenticated()) setReady?.(true);
}
export function resolveHandle(name: string): string | null {
  return aliasMapReady() && aliasIndex ? resolveIn(aliasIndex, name) : null;
}
export function myAliases(): string[] {
  const username = currentUser()?.username;
  return aliasMapReady() && aliasIndex && username ? aliasesForHandle(aliasIndex, username) : [];
}
function aliasesFor(name: string): string[] {
  if (!aliasMapReady() || !aliasIndex || !name.trim()) return [];
  const handle = resolveIn(aliasIndex, name) ?? name.trim().toLowerCase();
  return aliasesForHandle(aliasIndex, handle);
}
export function allNamesFor(displayName: string, username?: string | null): string[] {
  const source = username?.trim() ? username : displayName;
  const raw = [displayName, ...(username?.trim() ? [username] : []), ...aliasesFor(source)];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const n of raw) {
    const k = n.trim().toLowerCase();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(n);
  }
  return out;
}
let setReady: ((v: boolean) => void) | null = null;

/**
 * The bracket, as siteApi().tournaments.load gives it: live off Challonge (read now, so fetchedAt
 * is the frozen clock), or else the snapshot, or else the passthrough's error.
 */
let gate: Promise<void> = Promise.resolve();
export async function loadTournament(slug: string): Promise<TournamentData> {
  await gate;
  const world = w();
  world.log(`loadTournament ${slug}`);
  const live = world.setup.live[slug];
  if (live && !world.setup.challongeDown) return { ...structuredClone(live), slug, fetchedAt: Date.now() };
  const snap = world.setup.snapshots?.[slug];
  if (snap) return fromSnapshot(structuredClone(toSnapshot({ ...snap, slug })));
  throw new Error(`Challonge fetch failed (HTTP ${world.setup.challongeDown ? 502 : 404})`);
}

/** @tpg-kit/shell/api's siteApi: the tournament reads (@tpg-kit/client's), over the same world. */
export const siteApi = () => ({
  tournaments: { load: loadTournament },
});

// ─── the Worker ───

/** Messages and replies on their way, and jobs the handler is running. */
let inFlight = 0;
const realSetTimeout = globalThis.setTimeout;

/**
 * A Worker that runs @tpg-kit/bracket's handler on this thread: what the page's `new Worker(url)`
 * makes here. Messages each way are structured-cloned and delivered on a later macrotask.
 */
export class InThreadBracketWorker {
  // biome-ignore lint/suspicious/noExplicitAny: the client sets a MessageEvent-like handler
  onmessage: ((e: any) => void) | null = null;
  // biome-ignore lint/suspicious/noExplicitAny: and an ErrorEvent-like one
  onerror: ((e: any) => void) | null = null;
  private handle = createBracketHandler((msg: BracketWorkerResponse) => {
    const copy = structuredClone(msg);
    later(() => this.onmessage?.({ data: copy }));
  });
  postMessage(msg: BracketWorkerRequest): void {
    const copy = structuredClone(msg);
    current.world?.log(describe(copy));
    inFlight++;
    realSetTimeout(() => {
      void this.handle(copy).finally(() => inFlight--);
    }, 0);
  }
  terminate(): void {}
}

function later(fn: () => void) {
  inFlight++;
  realSetTimeout(() => {
    try {
      fn();
    } finally {
      inFlight--;
    }
  }, 0);
}

/** A job as the log shows it: its kind and its size, not its id (which counts every case before it). */
function describe(m: BracketWorkerRequest): string {
  if (m.kind === 'cancel') return 'worker: cancel a job';
  if (m.kind === 'pairwise') return `worker: pairwise, ${m.rows.length} players, ${m.rows.filter(Boolean).length} rows, ${m.seedCount} seeds`;
  return `worker: draw luck, ${m.data.participants.length} players, ${m.redraws} redraws`;
}

// ─── installing a world ───

/** Timers with a delay and animation frames, held until `settle` fires them. */
const held: { id: object; fn: () => void }[] = [];

/** Puts the case's world in place, with what jsdom lacks; returns the world and the undo. */
export function install(setup: Setup, log: Log): { world: World; restore: () => void } {
  const restores: (() => void)[] = [];
  const replace = <T extends object>(target: T, key: PropertyKey, value: unknown) => {
    const own = Object.getOwnPropertyDescriptor(target, key);
    Object.defineProperty(target, key, { configurable: true, writable: true, value });
    restores.push(() => (own ? Object.defineProperty(target, key, own) : delete (target as Record<PropertyKey, unknown>)[key]));
  };

  const [source] = createSignal(setup.playerSource ?? 'tracker');
  const [ready, setTrackerReady] = createSignal(setup.trackerReady ?? false);
  const [importing, setImporting] = createSignal(false);
  const [progress, setProgress] = createSignal<Progress | null>(null);
  const [user, setUser] = createSignal<CastKey | null>(setup.signedIn ?? null);
  const [mapReady, setMapReady] = createSignal(false);
  setReady = setMapReady;
  aliasIndex = buildAliasIndex(setup.aliases ?? MOCK_ALIASES);
  let release = () => {};
  gate = setup.gated ? new Promise<void>((r) => (release = r)) : Promise.resolve();
  let importDone: (() => void) | null = null;
  const world: World = {
    setup: structuredClone(setup),
    log,
    playerSource: source,
    trackerReady: ready,
    trackerImporting: importing,
    trackerProgress: progress,
    user,
    aliasMapReady: mapReady,
    release: () => release(),
    beginImport() {
      setImporting(true);
      setProgress({ phase: 'fetching', completed: 4, total: 10, rows: 1234 });
      return new Promise<void>((resolve) => {
        importDone = resolve;
      });
    },
    finishImport(outcome) {
      if (!importDone) throw new Error('no import running');
      if (outcome.ok) {
        setProgress({ phase: 'done', completed: 10, total: 10, rows: 4321 });
        setTrackerReady(true);
      } else {
        setProgress({ phase: 'error', completed: 3, total: 10, message: outcome.message, rows: 0 });
      }
      setImporting(false);
      const done = importDone;
      importDone = null;
      done();
    },
    setChallongeDown(down) {
      world.setup.challongeDown = down;
    },
    signIn(who) {
      log(`signed in: ${who ?? 'nobody'}`);
      setUser(who);
      if (!who) setMapReady(false);
    },
  };
  current.world = world;
  restores.push(() => {
    current.world = null;
    setReady = null;
    aliasIndex = null;
    gate = Promise.resolve();
  });

  // The global Worker (the page's client makes one).
  replace(globalThis, 'Worker', InThreadBracketWorker);

  // Math.random seeded, localeCompare pinned, numbers and times in en-US and UTC.
  replace(Math, 'random', rng(20261119));
  const localeCompare = String.prototype.localeCompare;
  replace(String.prototype, 'localeCompare', function (this: string, that: string, locales?: Intl.LocalesArgument, options?: Intl.CollatorOptions) {
    return localeCompare.call(this, that, locales ?? 'en-US', options);
  });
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

  // Timers with a delay and animation frames: held (fired by settle). A zero delay runs as it would.
  held.length = 0;
  const realClear = globalThis.clearTimeout;
  replace(globalThis, 'setTimeout', (fn: (...a: unknown[]) => void, delay?: number, ...args: unknown[]) => {
    if (!delay) return realSetTimeout(fn, 0, ...args);
    const id = { held: delay };
    held.push({ id, fn: () => fn(...args) });
    return id;
  });
  replace(globalThis, 'clearTimeout', (id: unknown) => {
    const i = held.findIndex((h) => h.id === id);
    if (i >= 0) held.splice(i, 1);
    else realClear(id as Parameters<typeof clearTimeout>[0]);
  });
  replace(globalThis, 'requestAnimationFrame', (fn: FrameRequestCallback) => {
    const id = { frame: true };
    held.push({ id, fn: () => fn(0) });
    return id;
  });
  replace(globalThis, 'cancelAnimationFrame', (id: unknown) => {
    const i = held.findIndex((h) => h.id === id);
    if (i >= 0) held.splice(i, 1);
  });
  restores.push(() => {
    held.length = 0;
  });

  // jsdom has no scrolling and no 2D canvas: scrollIntoView logs what it shows, and a canvas's
  // context writes a digest of what was drawn on it into its data-drawn attribute.
  replace(Element.prototype, 'scrollIntoView', function (this: Element, opts: unknown) {
    log(
      `scrollIntoView ${this.tagName.toLowerCase()}${this.id ? `#${this.id}` : ''} "${(this.textContent ?? '').trim().slice(0, 40)}" ${JSON.stringify(opts)}`,
    );
  });
  replace(HTMLCanvasElement.prototype, 'getContext', function (this: HTMLCanvasElement, kind: string) {
    let ops = 0;
    let hash = 0x811c9dc5;
    const note = (op: string) => {
      for (let i = 0; i < op.length; i++) hash = Math.imul(hash ^ op.charCodeAt(i), 0x01000193) >>> 0;
      ops++;
      this.setAttribute('data-drawn', `${kind}: ${ops} ops, fnv ${hash.toString(16).padStart(8, '0')}`);
    };
    let fill = '';
    return {
      get fillStyle() {
        return fill;
      },
      set fillStyle(v: string) {
        fill = v;
        note(`fillStyle ${v}`);
      },
      fillRect: (x: number, y: number, wd: number, h: number) => note(`fillRect ${[x, y, wd, h].map((n) => n.toFixed(4)).join(' ')}`),
    };
  });

  return {
    world,
    restore: () => {
      for (const r of restores.reverse()) r();
    },
  };
}

// ─── waiting for the page ───

const tick = () => new Promise<void>((r) => realSetTimeout(r, 0));

/**
 * Waits until the page is quiet: no message to or from the Worker on its way, no job running, no
 * pipeline spinner (the blue one; the import gate's yellow one turns until a step ends the import),
 * for a few macrotasks in a row. Each time it is, the next held timer or frame fires, until none is
 * left. `spinner: false` doesn't wait for the spinner: the first frame of a gated read.
 */
export async function settle(what: string, opts: { spinner?: boolean } = {}): Promise<void> {
  const spinner = opts.spinner ?? true;
  const until = performance.now() + 60_000;
  let calm = 0;
  while (performance.now() < until) {
    await tick();
    const busy = inFlight > 0 || (spinner && document.querySelector('.animate-spin.border-accent-blue') !== null);
    if (busy) {
      calm = 0;
      continue;
    }
    if (++calm < 4) continue;
    const next = held.shift();
    if (next) {
      calm = 0;
      next.fn();
      continue;
    }
    return;
  }
  throw new Error(`the page never got to: ${what}`);
}
