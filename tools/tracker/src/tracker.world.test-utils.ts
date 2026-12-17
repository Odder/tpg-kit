// The world the tracker's cases run in: what the tracker's pages read from the site. The pages read
// it through the equivalence tests' vi.mocks (tracker.mocks.test-utils.ts). The stand-ins:
// - @tpg-kit/shell/tracker: the imported dataset and its import, the trackers sheet's servers and
//   games with the selection, the official games, the tracker aliases and the search, over the case's
//   state: the selection is opt-out, a server is in scope only when you're signed in with your
//   servers, the alias edits and the search are @tpg-kit/tracker's;
// - @tpg-kit/shell/settings: the settings the pages read and write, the map theme and a plain
//   distance format;
// - the sign-in (the shell's auth/community-auth.ts): signed out, signed in without the servers
//   scope, or signed in with the servers;
// - @tpg-kit/geocoder: the countries, from @tpg-kit/explorer's deterministic made-up lookup
//   (packages/explorer/src/golden.test-utils.ts), ready at once, never, or held until a step lets
//   them in;
// - the Explorer's tile client (explorer/tile-client.ts): every call logged, the Worker's own round
//   trip is tiles.worker.test.ts's;
// - for Connections: a tracker player's points (@tpg-kit/shell/sources, over the case's index and
//   aliases), the player list "My list" matches pasted names against (@tpg-kit/shell/sources: the
//   index's players, one per alias group, and two local ones), and where two players met
//   (@tpg-kit/import: @tpg-kit/explorer's made-up countries). A case with `connections` set gets the
//   page's platform too (install says what).
//
// The data is synthetic (D24, D60): the tracker index is @tpg-kit/explorer's golden generator's
// (players player-<letters>, games "Game <LETTERS>", every round and placing shape), the servers
// the mock's (SERVER-A to SERVER-C), the games made up. Every action a page takes is logged.
import {
  addAlias,
  type AliasMap,
  type AliasSuggestion,
  byHandleMap,
  detectAliasGroups,
  type Facet,
  type ImportMeta,
  type ImportProgress,
  type IndexedUser,
  type PlayerIndex,
  removeAlias,
  removeGroup,
  resolveGroup,
  type SearchResult,
  searchUsers,
  type TrackerFacets,
} from '@tpg-kit/tracker';
import type { Point } from '@tpg-kit/geo';
import type { User } from '@tpg-kit/import';
import * as units from '@tpg-kit/base';
import { createHash } from 'node:crypto';
import { createMemo, createSignal } from 'solid-js';
import { lookup } from '../../../packages/explorer/src/golden.test-utils';
import type { Log } from '../../../tooling/vitest/equiv.test-utils';

/** Who is signed in: nobody, someone whose sign-in predates the servers scope, or someone with their servers. */
export type SignIn = 'out' | 'noScope' | 'servers';

/** One row of the trackers sheet: its server and its game. */
export interface SheetRow {
  server: string;
  game: string;
}

export interface Setup {
  /** Where the router starts (each page's own path unless given). */
  url?: string;
  /** The imported dataset, or none. */
  index?: PlayerIndex | null;
  aliases?: AliasMap;
  meta?: ImportMeta | null;
  /** The trackers sheet's rows, loaded at the start ('loaded'), or once "Load servers & games" is asked for. */
  sheet?: SheetRow[];
  facets?: 'loaded' | 'ask';
  official?: { id: number; name: string }[] | null;
  signedIn?: SignIn;
  /** The servers you're in, signed in with them. */
  memberOf?: string[];
  playerSource?: 'tracker' | 'local';
  autoUpdate?: boolean;
  /** The countries: ready at once, never ('unavailable'), or held until a step lets them in. */
  places?: 'ready' | 'unavailable' | 'held';
  /** The Connections page's platform (install says what it adds). */
  connections?: boolean;
  /** Players from a local folder, for "My list" (fetchUserList, fetchUserPoints). */
  locals?: { id: string; name: string; points: { lat: number; lng: number }[] }[];
}

export interface World {
  setup: Setup;
  log: Log;
  index: () => PlayerIndex | null;
  aliases: () => AliasMap;
  byHandle: () => Map<string, IndexedUser>;
  meta: () => ImportMeta | null;
  progress: () => ImportProgress | null;
  importing: () => boolean;
  sheetUrl: () => string;
  facets: () => TrackerFacets | null;
  loadingFacets: () => boolean;
  facetError: () => string | null;
  official: () => { id: number; name: string }[] | null;
  signIn: () => SignIn;
  settings: () => { playerSource: 'tracker' | 'local'; autoUpdateTracker: boolean };
  // what a step does
  setSignIn: (s: SignIn) => void;
  deliverFacets: (outcome: { ok: true } | { ok: false; message: string }) => void;
  setProgress: (p: ImportProgress | null) => void;
  finishImport: (outcome: { ok: true; index: PlayerIndex; meta: ImportMeta } | { ok: false; message: string }) => void;
  letPlacesIn: () => void;
  // internal. A selection and the aliases change from the value they have now, as the shell's store
  // changes them (its setter's own value: an accessor shows a write only at Solid's next flush, so two
  // changes in one tick, "Merge all", would lose the first).
  excludedServers: () => Set<string>;
  excludedGames: () => Set<string>;
  excludedOfficial: () => Set<string>;
  changeExcludedServers: (change: (now: Set<string>) => Set<string>) => void;
  changeExcludedGames: (change: (now: Set<string>) => Set<string>) => void;
  changeExcludedOfficial: (change: (now: Set<string>) => Set<string>) => void;
  changeAliases: (change: (now: AliasMap) => AliasMap) => void;
  setIndex: (i: PlayerIndex | null) => void;
  setMeta: (m: ImportMeta | null) => void;
  setImporting: (b: boolean) => void;
  setSheetUrl: (u: string) => void;
  setLoadingFacets: (b: boolean) => void;
  setSettings: (patch: Record<string, unknown>) => void;
  placesGate: Promise<boolean>;
}

const current: { world: World | null } = { world: null };
const w = (): World => {
  if (!current.world) throw new Error('no world: the case has not installed one');
  return current.world;
};

/** The mock's three servers, a server nobody in the cast is in, and trackers with no server. */
export const SERVERS = ['SERVER-A', 'SERVER-B', 'SERVER-C', ''];

/** A trackers sheet: each game under one or two servers. */
export const SHEET: SheetRow[] = [
  ...['Game A', 'Game B', 'Game C'].flatMap((game) => [
    { server: 'SERVER-A', game },
    { server: 'SERVER-A', game },
  ]),
  { server: 'SERVER-B', game: 'Game B' },
  { server: 'SERVER-B', game: 'Game D' },
  { server: 'SERVER-B', game: 'Game D' },
  { server: 'SERVER-C', game: 'Game E' },
  { server: 'SERVER-C', game: 'Game E' },
  { server: '', game: 'Game F' },
];

/** The official TPG games the API lists. */
export const OFFICIAL = [
  { id: 1, name: 'Official Classic' },
  { id: 2, name: 'Official Gauntlet' },
  { id: 3, name: 'Official Speedrun' },
];

function summarize(rows: SheetRow[]): TrackerFacets {
  const count = (key: (r: SheetRow) => string) => {
    const m = new Map<string, number>();
    for (const r of rows) m.set(key(r), (m.get(key(r)) ?? 0) + 1);
    return [...m.entries()].map(([value, n]) => ({ value, count: n })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
  };
  return { servers: count((r) => r.server), games: count((r) => r.game), total: rows.length };
}

// ─── the stand-ins: @tpg-kit/shell/tracker ───

export const trackerIndex = () => w().index();
export const trackerByHandle = () => w().byHandle();
export const trackerAliases = () => w().aliases();
/** The world has no Discord alias map: the combined aliases are the tracker's own. */
export const combinedAliases = () => w().aliases();
export const trackerMeta = () => w().meta();
export const trackerProgress = () => w().progress();
export const trackerImporting = () => w().importing();
export const trackerSheetUrl = () => w().sheetUrl();
export const trackerFacets = () => w().facets();
export const trackerLoadingFacets = () => w().loadingFacets();
export const trackerFacetError = () => w().facetError();
export const trackerReady = () => w().index() != null;
export function setTrackerSheetUrl(url: string): void {
  w().log(`setTrackerSheetUrl ${url}`);
  w().setSheetUrl(url);
}

const serverInScope = (value: string) => w().signIn() === 'servers' && (w().setup.memberOf ?? ['SERVER-A', 'SERVER-B']).includes(value);
export const scopedServerFacets = (): Facet[] => (w().facets()?.servers ?? []).filter((f) => serverInScope(f.value));
export const isServerEnabled = (value: string) => serverInScope(value) && !w().excludedServers().has(value);
export const isGameEnabled = (value: string) => !w().excludedGames().has(value);
const toggled = (set: Set<string>, value: string) => {
  const next = new Set(set);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
};
export function toggleServer(value: string): void {
  w().log(`toggleServer ${value}`);
  w().changeExcludedServers((now) => toggled(now, value));
}
export function toggleGame(value: string): void {
  w().log(`toggleGame ${value}`);
  w().changeExcludedGames((now) => toggled(now, value));
}
export function setAllServers(enabled: boolean): void {
  w().log(`setAllServers ${enabled}`);
  const scoped = scopedServerFacets();
  w().changeExcludedServers((now) => {
    const next = new Set(now);
    for (const f of scoped) enabled ? next.delete(f.value) : next.add(f.value);
    return next;
  });
}
export function setAllGames(enabled: boolean): void {
  w().log(`setAllGames ${enabled}`);
  const visible = visibleGameFacets();
  w().changeExcludedGames((now) => {
    const next = new Set(now);
    for (const f of visible) enabled ? next.delete(f.value) : next.add(f.value);
    return next;
  });
}
const sheetRows = () => (w().facets() ? (w().setup.sheet ?? SHEET) : []);
export function visibleGameFacets(): Facet[] {
  const counts = new Map<string, number>();
  for (const r of sheetRows()) if (isServerEnabled(r.server) && r.game) counts.set(r.game, (counts.get(r.game) ?? 0) + 1);
  return [...counts.entries()].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}
export const selectedTrackerCount = () => sheetRows().filter((r) => isServerEnabled(r.server) && !w().excludedGames().has(r.game)).length;
export const trackerOfficialGames = () => w().official();
export const isOfficialGameEnabled = (name: string) => !w().excludedOfficial().has(name);
export function toggleOfficialGame(name: string): void {
  w().log(`toggleOfficialGame ${name}`);
  w().changeExcludedOfficial((now) => toggled(now, name));
}
export function setAllOfficialGames(enabled: boolean): void {
  w().log(`setAllOfficialGames ${enabled}`);
  const all = (w().official() ?? []).map((g) => g.name);
  w().changeExcludedOfficial(() => (enabled ? new Set() : new Set(all)));
}
export const officialSelectedCount = () => (w().official() ?? []).filter((g) => isOfficialGameEnabled(g.name)).length;

export async function loadFacets(force = false): Promise<void> {
  const world = w();
  world.log(`loadFacets ${force}`);
  if (world.facets() && !force) return;
  if (world.setup.facets !== 'ask' || !force) return;
  world.setLoadingFacets(true);
}
export async function initTracker(): Promise<void> {
  w().log('initTracker');
}
export function startImport(): Promise<void> {
  const world = w();
  world.log('startImport');
  world.setImporting(true);
  world.setProgress({ phase: 'trackers', total: 0, completed: 0, failed: 0, rows: 0 });
  return Promise.resolve();
}
export function cancelImport(): void {
  const world = w();
  world.log('cancelImport');
  world.setImporting(false);
  world.setProgress({ phase: 'idle', total: 0, completed: 0, failed: 0, rows: 0, message: 'Import cancelled.' });
}
export async function clearTrackerData(): Promise<void> {
  const world = w();
  world.log('clearTrackerData');
  world.setIndex(null);
  world.changeAliases(() => ({}));
  world.setMeta(null);
  world.setProgress(null);
}
export async function removeTrackerAlias(canonical: string, alias: string): Promise<void> {
  w().log(`removeTrackerAlias ${canonical} ${alias}`);
  w().changeAliases((now) => removeAlias(now, canonical, alias));
}
export async function removeTrackerGroup(canonical: string): Promise<void> {
  w().log(`removeTrackerGroup ${canonical}`);
  w().changeAliases((now) => removeGroup(now, canonical));
}
export function detectTrackerAliases(): AliasSuggestion[] {
  w().log('detectTrackerAliases');
  const idx = w().index();
  return idx ? detectAliasGroups(idx, w().aliases()) : [];
}
export async function applyAliasSuggestion(canonical: string, memberHandles: string[]): Promise<void> {
  w().log(`applyAliasSuggestion ${canonical} ${memberHandles.join(',')}`);
  w().changeAliases((now) => {
    let map = now;
    for (const m of memberHandles) if (m !== canonical) map = addAlias(map, canonical, m);
    return map;
  });
}
export function searchTracker(query: string, limit = 30): SearchResult {
  const idx = w().index();
  if (!idx) return { exact: null, candidates: [] } as unknown as SearchResult;
  return searchUsers(idx, w().byHandle(), query, w().aliases(), limit);
}
/** The dataset is a day old or more and you're signed out: the store's rule over the case's clock. */
export function trackerUpdatesPaused(): boolean {
  const m = w().meta();
  return !!m && w().signIn() !== 'servers' && Date.now() - m.importedAt >= 24 * 60 * 60 * 1000;
}
export function trackerAgeLabel(): string {
  const m = w().meta();
  if (!m) return '';
  const days = Math.max(1, Math.floor((Date.now() - m.importedAt) / (24 * 60 * 60 * 1000)));
  return days === 1 ? 'a day' : `${days} days`;
}

// ─── @tpg-kit/shell/settings ───

export const settings = () => w().settings();
export function setSettings(patch: Record<string, unknown>): void {
  w().log(`setSettings ${JSON.stringify(patch)}`);
  w().setSettings(patch);
}
export const autoUpdateTracker = () => w().settings().autoUpdateTracker;
export const playerSource = () => w().settings().playerSource;
/** The reader's unit: km, unless a test picks another (and puts km back). */
let unit: units.DistanceUnit = 'km';
export const setUnit = (next: units.DistanceUnit): void => void (unit = next);
export const distanceUnit = () => unit;
/** A plain distance, so a frame reads the number the page computed; one asked for with its decimals is the real one. */
export const formatDistance = (km: number, options?: { decimals?: number }): string =>
  options ? units.formatDistance(km, { unit, ...options }) : `${Math.round(km * 1000) / 1000} km`;
export const convertDistance = (km: number): number => units.convertDistance(km, { unit });
export const kmFromDisplay = (v: number): number => units.kmFromDisplay(v, { unit });
export const getDistanceUnitLabel = (): string => units.getDistanceUnitLabel({ unit });
export const getSmallDistanceUnit = () => units.getSmallDistanceUnit({ unit });
/** The default map theme. */
export const MAP_THEME = {
  targetColor: '#ef4444',
  colorA: '#3b82f6',
  colorADerived: '#22d3ee',
  colorB: '#a855f7',
  colorBDerived: '#ec4899',
  colorABDerived: '#22c55e',
  pointSize: 5,
  targetSize: 10,
  highlightSize: 10,
  pointBorders: true,
  targetBorders: true,
  highlightBorders: true,
};
export const mapTheme = () => MAP_THEME;

// ─── the sign-in ───

export const isAuthenticated = () => w().signIn() !== 'out';
export const hasGuildData = () => w().signIn() === 'servers';
export const authError = (): string | null => null;
export async function login(): Promise<void> {
  w().log('login');
}
export function mockLogin(user: unknown): void {
  w().log(`mockLogin ${JSON.stringify(user)}`);
}

// ─── @tpg-kit/geocoder ───

export function loadGeocoder(): Promise<boolean> {
  w().log('loadGeocoder');
  return w().placesGate;
}
export function geocodeMany(coords: ReadonlyArray<{ lat: number; lng: number }>): Array<{ code: string; name: string } | null> {
  return lookup(coords.map((c) => ({ lat: c.lat, lng: c.lng }))) as Array<{ code: string; name: string } | null>;
}

// ─── the Explorer's tile client ───

export const submissionTileUrl = (version: number) => `tpgexplorer://${version}/{z}/{x}/{y}`;
export async function setSubmissionPoints(lat: Float64Array, lng: Float64Array): Promise<void> {
  w().log(`tiles: points ${lat.length} ${lng.length}`);
}
export async function setSubmissionPaint(version: number, paint: { colour: Uint8Array; order: Uint8Array; palette: string[] }): Promise<void> {
  let hash = 0x811c9dc5;
  for (const b of [...paint.colour, ...paint.order]) hash = Math.imul(hash ^ b, 0x01000193) >>> 0;
  w().log(`tiles: paint ${version}, ${paint.colour.length} rows, fnv ${hash.toString(16).padStart(8, '0')}, palette ${paint.palette.join(' ')}`);
}

// ─── Connections' sources ───

/** A tracker player's points, merged over their alias group, over the case's index. */
export function trackerPlayerPoints(canonical: string): Point[] {
  const idx = w().index();
  if (!idx) return [];
  const group = resolveGroup(w().aliases(), canonical);
  const byHandle = w().byHandle();
  const points: Point[] = [];
  for (const h of group.members) {
    const u = byHandle.get(h);
    if (!u) continue;
    for (const [lat, lng, rawUses] of u.p) {
      const uses = Array.isArray(rawUses) ? rawUses : [];
      const occurrences = uses.map(([g, season, round, s]) => ({
        type: 'tracker' as const,
        game: idx.games[g] ?? '',
        season,
        round,
        server: idx.servers?.[s] ?? '',
      }));
      points.push({ lat, lng, radius: 10, occurrences: occurrences.length ? occurrences : undefined });
    }
  }
  return points;
}

/** The players a pasted list is matched against: the index's, one per alias group (as `tracker:<canonical>`), then the case's local ones. */
export async function fetchUserList(): Promise<User[]> {
  const world = w();
  world.log('fetchUserList');
  const users: User[] = [];
  const seen = new Set<string>();
  for (const u of world.index()?.users ?? []) {
    const group = resolveGroup(world.aliases(), u.h);
    if (seen.has(group.canonical)) continue;
    seen.add(group.canonical);
    const lead = world.byHandle().get(group.canonical) ?? u;
    users.push({ discord_id: `tracker:${group.canonical}`, name: lead.d, username: lead.d, pointCount: lead.n });
  }
  for (const l of world.setup.locals ?? []) users.push({ discord_id: l.id, name: l.name, username: l.name, pointCount: l.points.length });
  return users;
}

/** A listed player's points: a tracker player's from the index, a local one's as the case gives them. */
export async function fetchUserPoints(id: string): Promise<Point[]> {
  w().log(`fetchUserPoints ${id}`);
  if (id.startsWith('tracker:')) return trackerPlayerPoints(id.slice('tracker:'.length));
  return (w().setup.locals ?? []).find((l) => l.id === id)?.points.map((p) => ({ ...p })) ?? [];
}

const flagOf = (code: string) => String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));

/** Where two players met: @tpg-kit/explorer's made-up country, as "<flag> <name>"; the sea is nowhere. */
export async function identifyLocation(
  lat: number,
  lng: number,
): Promise<{ countryCode: string; countryName: string; flag: string; formatted: string } | null> {
  w().log(`identifyLocation ${lat} ${lng}`);
  const [hit] = lookup([{ lat, lng }]) as ({ code: string; name: string } | null)[];
  if (!hit) return null;
  const flag = hit.code ? flagOf(hit.code) : '';
  const name = hit.name || 'Unnamed';
  return { countryCode: hit.code, countryName: name, flag, formatted: flag ? `${flag} ${name}` : name };
}

// ─── the platform ───

const realSetTimeout = globalThis.setTimeout;
/** Timers with a delay and animation frames, held until `settle` fires them. */
const held: { id: object; fn: () => void }[] = [];
/** Zero-delay timers on their way (the countries' chunks yield with them). */
const zeroes = new Set<ReturnType<typeof setTimeout>>();

/** Puts the case's world in place, with what jsdom lacks; returns the world and the undo. */
export function install(setup: Setup, log: Log): { world: World; restore: () => void } {
  const restores: (() => void)[] = [];
  const replace = <T extends object>(target: T, key: PropertyKey, value: unknown) => {
    const own = Object.getOwnPropertyDescriptor(target, key);
    Object.defineProperty(target, key, { configurable: true, writable: true, value });
    restores.push(() => (own ? Object.defineProperty(target, key, own) : delete (target as Record<PropertyKey, unknown>)[key]));
  };

  const [index, setIndex] = createSignal<PlayerIndex | null>(setup.index ?? null);
  const [aliases, setAliases] = createSignal<AliasMap>(setup.aliases ?? {});
  const byHandle = createMemo(() => {
    const idx = index();
    return idx ? byHandleMap(idx) : new Map<string, IndexedUser>();
  });
  const [meta, setMeta] = createSignal<ImportMeta | null>(setup.meta ?? null);
  const [progress, setProgress] = createSignal<ImportProgress | null>(null);
  const [importing, setImporting] = createSignal(false);
  const [sheetUrl, setSheetUrl] = createSignal('https://sheets.example.invalid/trackers');
  const sheet = setup.sheet ?? SHEET;
  const [facets, setFacets] = createSignal<TrackerFacets | null>(setup.facets === 'ask' ? null : summarize(sheet));
  const [loadingFacets, setLoadingFacets] = createSignal(false);
  const [facetError, setFacetError] = createSignal<string | null>(null);
  const [official] = createSignal(setup.official === undefined ? OFFICIAL : setup.official);
  const [signIn, setSignIn] = createSignal<SignIn>(setup.signedIn ?? 'out');
  const [settingsValue, setSettingsValue] = createSignal({ playerSource: setup.playerSource ?? 'local', autoUpdateTracker: setup.autoUpdate ?? false });
  const [excludedServers, setExcludedServers] = createSignal(new Set<string>());
  const [excludedGames, setExcludedGames] = createSignal(new Set<string>());
  const [excludedOfficial, setExcludedOfficial] = createSignal(new Set<string>());
  let letIn = (_ok: boolean) => {};
  const placesGate =
    setup.places === 'unavailable' ? Promise.resolve(false) : setup.places === 'held' ? new Promise<boolean>((r) => (letIn = r)) : Promise.resolve(true);

  const world: World = {
    setup,
    log,
    index,
    aliases,
    byHandle,
    meta,
    progress,
    importing,
    sheetUrl,
    facets,
    loadingFacets,
    facetError,
    official,
    signIn,
    settings: settingsValue,
    setSignIn(s) {
      log(`sign-in: ${s}`);
      setSignIn(s);
    },
    deliverFacets(outcome) {
      setLoadingFacets(false);
      if (outcome.ok) {
        setFacetError(null);
        setFacets(summarize(sheet));
      } else setFacetError(outcome.message);
    },
    setProgress,
    finishImport(outcome) {
      if (outcome.ok) {
        setIndex(outcome.index);
        setMeta(outcome.meta);
        setProgress({
          phase: 'done',
          total: outcome.meta.trackerCount,
          completed: outcome.meta.trackerCount,
          failed: outcome.meta.failedCount,
          rows: outcome.meta.guessCount,
        });
      } else {
        setProgress({ phase: 'error', total: 12, completed: 3, failed: 3, rows: 0, message: outcome.message });
      }
      setImporting(false);
    },
    letPlacesIn: () => letIn(true),
    excludedServers,
    excludedGames,
    excludedOfficial,
    changeExcludedServers: (change) => void setExcludedServers((now) => change(now)),
    changeExcludedGames: (change) => void setExcludedGames((now) => change(now)),
    changeExcludedOfficial: (change) => void setExcludedOfficial((now) => change(now)),
    changeAliases: (change) => void setAliases((now) => change(now)),
    setIndex,
    setMeta,
    setImporting,
    setSheetUrl,
    setLoadingFacets,
    setSettings: (patch) => setSettingsValue((s) => ({ ...s, ...patch })),
    placesGate,
  };
  current.world = world;
  restores.push(() => {
    current.world = null;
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

  // Timers with a delay and animation frames: held (fired by settle). A zero delay runs as it would.
  held.length = 0;
  const realClear = globalThis.clearTimeout;
  replace(globalThis, 'setTimeout', (fn: (...a: unknown[]) => void, delay?: number, ...args: unknown[]) => {
    if (!delay) {
      // a zero delay runs as it would; settle waits for it
      const id = realSetTimeout(() => {
        zeroes.delete(id);
        fn(...args);
      }, 0);
      zeroes.add(id);
      return id;
    }
    const id = { held: delay };
    held.push({ id, fn: () => fn(...args) });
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
    zeroes.clear();
  });

  // jsdom has no 2D canvas or Path2D: the pin layer's image is drawn on one that keeps its operations,
  // and its pixels are those operations in words (the trace shows them in addImage). Each context
  // asked for is kept with its operations (newDraws): the Connections network asks for one a draw.
  replace(
    globalThis,
    'Path2D',
    class {
      constructor(readonly d: string) {}
    },
  );
  drawn.length = 0;
  drawsRead = 0;
  replace(HTMLCanvasElement.prototype, 'getContext', function (this: HTMLCanvasElement, kind: string) {
    const ops: string[] = [];
    const op = (s: string) => void ops.push(s);
    drawn.push({ canvas: this, ops });
    const all =
      (name: string) =>
      (...args: unknown[]) =>
        op([name, ...args].join(' '));
    return {
      scale: (x: number, y: number) => op(`scale ${x} ${y}`),
      set fillStyle(v: string) {
        op(`fillStyle ${v}`);
      },
      set strokeStyle(v: string) {
        op(`strokeStyle ${v}`);
      },
      set lineWidth(v: number) {
        op(`lineWidth ${v}`);
      },
      set globalAlpha(v: number) {
        op(`globalAlpha ${v}`);
      },
      set font(v: string) {
        op(`font ${v}`);
      },
      set textBaseline(v: string) {
        op(`textBaseline ${v}`);
      },
      fill: (path?: { d: string }, rule?: string) => op(path ? `fill ${path.d} ${rule}` : 'fill'),
      stroke: (path?: { d: string }) => op(path ? `stroke ${path.d}` : 'stroke'),
      setTransform: all('setTransform'),
      fillRect: all('fillRect'),
      beginPath: all('beginPath'),
      moveTo: all('moveTo'),
      lineTo: all('lineTo'),
      arc: all('arc'),
      strokeText: all('strokeText'),
      fillText: all('fillText'),
      getImageData: (x: number, y: number, w: number, h: number) => ({
        width: w,
        height: h,
        data: `${kind} ${this.width}x${this.height} at ${x},${y}: ${ops.join('; ')}`,
      }),
    };
  });

  // The Connections page's platform (`connections`): performance.now on the cases' clock, which
  // stands still but for 16 ms each frame settle fires (the engine's timings and its throttle on
  // progress, the network's fit animation); Math.random seeded (Surprise me, shuffle); the network's
  // wrap (a div whose first child is a canvas) 800 × 600, as jsdom lays nothing out; pointer capture,
  // which jsdom lacks; and settle stops a frame loop that has drawn nothing for a few frames.
  clock.now = 1000;
  if (setup.connections) {
    replace(performance, 'now', () => clock.now);
    replace(Math, 'random', seeded(61));
    for (const [prop, size] of [
      ['clientWidth', 800],
      ['clientHeight', 600],
    ] as const) {
      const original = Object.getOwnPropertyDescriptor(Element.prototype, prop)?.get;
      Object.defineProperty(HTMLElement.prototype, prop, {
        configurable: true,
        get(this: HTMLElement) {
          return this.firstElementChild instanceof HTMLCanvasElement ? size : (original?.call(this) ?? 0);
        },
      });
      restores.push(() => delete (HTMLElement.prototype as unknown as Record<string, unknown>)[prop]);
    }
    replace(Element.prototype, 'setPointerCapture', () => {});
    replace(Element.prototype, 'releasePointerCapture', () => {});
  }

  // Downloads, the clipboard and confirm(): logged. A download's bytes can be read back (readBlob).
  let urls = 0;
  const blobs = new Map<string, Blob>();
  replace(URL, 'createObjectURL', (blob: Blob) => {
    const url = `blob:case/${++urls}`;
    blobs.set(url, blob);
    log(`createObjectURL ${url} (${blob.size} bytes${blob.type ? `, ${blob.type}` : ''})`);
    return url;
  });
  replace(URL, 'revokeObjectURL', (url: string) => log(`revokeObjectURL ${url}`));
  const anchorClick = HTMLAnchorElement.prototype.click;
  replace(HTMLAnchorElement.prototype, 'click', function (this: HTMLAnchorElement) {
    if (!this.download) return anchorClick.call(this);
    log(`download ${this.download} from ${this.href}`);
  });
  replace(navigator, 'clipboard', {
    writeText: (text: string) => {
      log(`clipboard ${JSON.stringify(text)}`);
      return Promise.resolve();
    },
  });
  let answer = false;
  replace(globalThis, 'confirm', (message: string) => {
    log(`confirm ${JSON.stringify(message)} → ${answer}`);
    return answer;
  });
  confirmAnswer = (a) => (answer = a);
  readBlob = async (url) => {
    const blob = blobs.get(url);
    if (!blob) throw new Error(`no blob at ${url}`);
    const bytes = await new Promise<Uint8Array>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(new Uint8Array(r.result as ArrayBuffer));
      r.onerror = () => reject(r.error);
      r.readAsArrayBuffer(blob);
    });
    return `${bytes.length} bytes, sha256 ${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}`;
  };

  return {
    world,
    restore: () => {
      for (const r of restores.reverse()) r();
    },
  };
}

/** What confirm() answers from now on (no, until a case says yes). */
export let confirmAnswer: (answer: boolean) => void = () => {};
/** A download's bytes, by its object URL: their count and digest. */
export let readBlob: (url: string) => Promise<string> = async () => '';

// ─── waiting for the page ───

/** Every 2D context a canvas handed out while the case runs, with its operations. */
const drawn: { canvas: HTMLCanvasElement; ops: string[] }[] = [];
let drawsRead = 0;
/** The contexts asked for (draws) since the last call. */
export function newDraws(): { canvas: HTMLCanvasElement; ops: string[] }[] {
  const out = drawn.slice(drawsRead);
  drawsRead = drawn.length;
  return out;
}

/** The cases' performance.now (a `connections` case's): it moves 16 ms with each frame settle fires. */
const clock = { now: 1000 };
/** mulberry32. */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let r = Math.imul(s ^ (s >>> 15), 1 | s);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}
/** A `connections` case's frame loop is done when this many frames in a row drew nothing and only frames are held. */
const IDLE_FRAMES = 8;

const tick = () => new Promise<void>((r) => realSetTimeout(r, 0));

/**
 * Waits until no zero-delay timer is on its way, then fires every held timer and frame in turn, until
 * none is left. In a `connections` case each frame moves the clock 16 ms, and a frame loop that never
 * ends (the network view's) stops once IDLE_FRAMES frames in a row drew nothing and only frames are
 * held: they stay held for the next step.
 */
export async function settle(): Promise<void> {
  const loop = current.world?.setup.connections === true;
  let idle = 0;
  for (let guard = 0; guard < 2000; guard++) {
    // a macrotask or four for what's on its way (one in a `connections` case: its frame loop runs long)
    for (let k = 0; k < (loop ? 1 : 4); k++) await tick();
    if (zeroes.size) continue;
    if (loop && idle >= IDLE_FRAMES && held.every((h) => 'frame' in h.id)) return;
    const next = held.shift();
    if (!next) return;
    const before = drawn.length;
    next.fn();
    if (loop && 'frame' in next.id) {
      clock.now += 16;
      idle = drawn.length === before ? idle + 1 : 0;
    } else idle = 0;
  }
  throw new Error('the page never settled');
}

/** A few macrotasks, without firing a held timer: the page as it is before a delay runs out. */
export async function quietly(): Promise<void> {
  for (let k = 0; k < 4; k++) await tick();
}
