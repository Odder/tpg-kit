// Solid reactive bridge over the isolated tracker package. Holds the loaded
// player index, alias map, import metadata, and live import progress as signals
// the UI and the player-source adapter read. All persistence is client-side
// (IndexedDB via the package's store).
//
// Where its parts come from (D47): the tracker library is @tpg-kit/tracker and
// @tpg-kit/browser/players (through ./tracker-lib, with runImport on the site's one importer), the
// official API importer is @tpg-kit/import's with the site's official API (./official-import), and
// the start-up reads (the default sheet, our Worker's origin, the stored sheet and selections) are
// startTracker(), which the site install runs. The default sheet is the site's config.

import { createSignal, flush, type Setter } from 'solid-js';
import { cell } from '../cell';
import { appMemo } from '@tpg-kit/solid';
import { aliasIndex, ensureAliasMap } from '../aliases/aliases';
import { combineWithDiscord } from '@tpg-kit/tracker';
import {
  runImport,
  fetchTrackers,
  summarizeTrackers,
  byHandleMap,
  searchUsers,
  addAlias as addAliasPure,
  removeAlias as removeAliasPure,
  removeGroup as removeGroupPure,
  detectAliasGroups,
  loadIndex,
  saveIndex,
  loadAliases,
  saveAliases,
  loadMeta,
  saveMeta,
  clearAll as clearStore,
  type PlayerIndex,
  type AliasMap,
  type ImportMeta,
  type ImportProgress,
  type ImportRow,
  type SearchResult,
  type IndexedUser,
  type TrackerRow,
  type TrackerFacets,
  type Facet,
  type AliasSuggestion,
} from './tracker-lib';
import { fetchOfficialGames, fetchOfficialRows } from './official-import';
import { autoUpdateTracker } from '../settings/settings';
import { ensureFreshToken, hasGuildData, isInServer } from '../auth/community-auth';

/** The site's trackers sheet (site.tracker.defaultSheetUrl), set by startTracker. */
let DEFAULT_SHEET_URL = '';
const SHEET_URL_KEY = 'tpg_tracker_sheet_url';
const EXCLUDED_SERVERS_KEY = 'tpg_tracker_excluded_servers';
const EXCLUDED_GAMES_KEY = 'tpg_tracker_excluded_games';
const EXCLUDED_OFFICIAL_KEY = 'tpg_official_excluded_games';

/** Our Worker: a published board's `.kml` lives there, and it's the only host
 *  a tracker link may be sent our Discord token. The site client's, set by startTracker. */
let API_ORIGIN: string | null = null;

function isOurApi(url: string): boolean {
  try {
    return new URL(url).origin === API_ORIGIN;
  } catch {
    return false;
  }
}

const [index, setIndex] = createSignal<PlayerIndex | null>(null);
const [byHandle, setByHandle] = createSignal<Map<string, IndexedUser>>(new Map());
const [aliasMap, setAliasMapInternal] = createSignal<AliasMap>({});
const [meta, setMeta] = createSignal<ImportMeta | null>(null);
const [progress, setProgress] = createSignal<ImportProgress | null>(null);
const [importing, setImporting] = createSignal(false);
// A cell (../cell.ts): the signal, and the same value plainly (sheetUrlNow) for the store's own
// fetches, where the signal would be a flush behind a change just made.
const [sheetUrl, setSheetUrlInternal, sheetUrlNow] = cell<string>(DEFAULT_SHEET_URL);

// Filter state. Trackers + their server/game facets are loaded from the sheet
// before importing. Selection uses an *exclusion* model (opt-out): everything
// not in the excluded set is imported, so games/servers added to the sheet
// later are included by default.
// Cells too: loadFacets and startImport ask whether they're loaded (…Now), from wherever they're called.
const [trackers, setTrackers, trackersNow] = cell<TrackerRow[] | null>(null);
const [facets, setFacets, facetsNow] = cell<TrackerFacets | null>(null);
const [loadingFacets, setLoadingFacets] = createSignal(false);
const [facetError, setFacetError] = createSignal<string | null>(null);

// Official TPG API games (loaded alongside the sheet facets). The official
// source is merged into the same dataset at import time; selection uses the
// same opt-out model as servers/games.
const [officialGames, setOfficialGames, officialGamesNow] = cell<{ id: number; name: string }[] | null>(null);
const [excludedOfficialGames, setExcludedOfficialGames] = createSignal<Set<string>>(new Set());

function loadExcluded(key: string): Set<string> {
  try {
    const raw = localStorage.getItem(key);
    if (raw) return new Set(JSON.parse(raw) as string[]);
  } catch {}
  return new Set();
}
function saveExcluded(key: string, set: Set<string>): void {
  try {
    localStorage.setItem(key, JSON.stringify([...set]));
  } catch {}
}

const [excludedServers, setExcludedServers] = createSignal<Set<string>>(new Set());
const [excludedGames, setExcludedGames] = createSignal<Set<string>>(new Set());

/**
 * The store's start-up (the site install runs it, once, with no owner): the site's default sheet and
 * our Worker's origin, then the stored sheet URL (read outside a try) and the three stored selections.
 */
export function startTracker(start: { defaultSheetUrl: string; apiBaseUrl: string }): void {
  DEFAULT_SHEET_URL = start.defaultSheetUrl;
  API_ORIGIN = new URL(start.apiBaseUrl).origin;
  setSheetUrlInternal(localStorage.getItem(SHEET_URL_KEY) ?? DEFAULT_SHEET_URL);
  setExcludedOfficialGames(loadExcluded(EXCLUDED_OFFICIAL_KEY));
  setExcludedServers(loadExcluded(EXCLUDED_SERVERS_KEY));
  setExcludedGames(loadExcluded(EXCLUDED_GAMES_KEY));
  // What's stored is the store's first values, not a change: flushed, so the first render reads it.
  flush();
}

export const trackerIndex = index;
export const trackerByHandle = byHandle;
export const trackerAliases = aliasMap;
export const trackerMeta = meta;
export const trackerProgress = progress;
export const trackerImporting = importing;
export const trackerSheetUrl = sheetUrl;
export const trackerFacets = facets;
export const trackerLoadingFacets = loadingFacets;
export const trackerFacetError = facetError;
export const trackerReady = () => index() != null;

/**
 * The tracker alias map with the redacted Discord alias map folded in — unions
 * handles that Discord knows are the same person (e.g. "player-a" + "player-a-alt")
 * even when the tracker's string similarity can't tell. Used ONLY by the
 * data-load source (search / dedup / point-merge); the user-editable
 * `trackerAliases` is left untouched. Falls back to `trackerAliases` when the
 * Discord map hasn't loaded (offline / signed out).
 */
export const combinedAliases = appMemo<AliasMap>(() => {
  const base = aliasMap();
  const idx = index();
  const discord = aliasIndex();
  if (!idx || !discord) return base;
  const handles = new Set(idx.users.map((u) => u.h));
  const countOf = (h: string) => byHandle().get(h)?.n ?? 0;
  return combineWithDiscord(base, handles, discord, countOf);
});

export function setTrackerSheetUrl(url: string): void {
  setSheetUrlInternal(url);
  try {
    localStorage.setItem(SHEET_URL_KEY, url);
  } catch {}
  // The loaded facets no longer match the new sheet — clear so they reload.
  setTrackers(null);
  setFacets(null);
  setFacetError(null);
}

// --- Server scoping ---
//
// The import is scoped to the Discord servers the signed-in user belongs to:
// other servers are neither listed nor imported.
//
// Closed by default: until we know your servers (signed out, or a session
// predating the `guilds` scope) NOTHING is in scope. Offering the whole sheet in
// that state — which is what this used to do — meant a stranger got handed a
// list of every server in the community, the opposite of scoping. The page asks
// you to sign in instead.
//
// This gates the *selection* too, not just the list — a server that isn't shown
// is also absent from `excludedServers`, so filtering the UI alone would have
// quietly imported it anyway.

/** Is this sheet server one the import is allowed to touch? */
export function serverInScope(value: string): boolean {
  return hasGuildData() && isInServer(value);
}

/** Server facets the user may choose from — their own servers, when we know them. */
export function scopedServerFacets(): Facet[] {
  return (facets()?.servers ?? []).filter((f) => serverInScope(f.value));
}

/** Do we know which servers you're in? Nothing community-scoped works without it. */
export const serverScopeReady = () => hasGuildData();

/** How old a dataset may get before the background refresh wants to re-run it. */
const AUTO_UPDATE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * The imported dataset is going stale and can't be refreshed: one exists, it's
 * past the refresh age, and signed out we can't resolve which servers are yours
 * — so both the background refresh and a manual re-import would come to nothing.
 *
 * Surfaced where tracker data is *used* (the player picker), not just on the
 * tracker page: someone imports once and then spends their time on the tools.
 */
export function trackerUpdatesPaused(): boolean {
  const m = meta();
  return !!m && !serverScopeReady() && Date.now() - m.importedAt >= AUTO_UPDATE_MAX_AGE_MS;
}

/** How old the dataset is, in plain words ("2 days", "3 weeks"). */
export function trackerAgeLabel(): string {
  const m = meta();
  if (!m) return '';
  const days = Math.max(1, Math.floor((Date.now() - m.importedAt) / (24 * 60 * 60 * 1000)));
  if (days < 14) return days === 1 ? 'a day' : `${days} days`;
  const weeks = Math.floor(days / 7);
  if (weeks < 9) return `${weeks} weeks`;
  const months = Math.max(2, Math.round(days / 30));
  return `${months} months`;
}

// --- Import filter selection (opt-out) ---

export const isServerEnabled = (value: string) => serverInScope(value) && !excludedServers().has(value);
export const isGameEnabled = (value: string) => !excludedGames().has(value);

// A selection changes from the setter's own value, which has every write so far: the accessor shows
// one only at the next flush, so two toggles in one tick would lose the first.
function changeExcluded(set: Setter<Set<string>>, key: string, change: (next: Set<string>) => void) {
  let next = new Set<string>();
  set((before) => {
    next = new Set(before);
    change(next);
    return next;
  });
  saveExcluded(key, next);
}

function toggleExcluded(set: Setter<Set<string>>, key: string, value: string) {
  changeExcluded(set, key, (next) => {
    if (next.has(value)) next.delete(value);
    else next.add(value);
  });
}

export const toggleServer = (value: string) => toggleExcluded(setExcludedServers, EXCLUDED_SERVERS_KEY, value);
export const toggleGame = (value: string) => toggleExcluded(setExcludedGames, EXCLUDED_GAMES_KEY, value);

export function setAllServers(enabled: boolean): void {
  // Only touches servers in scope; out-of-scope ones are filtered out downstream
  // regardless of how they're recorded here.
  const scoped = scopedServerFacets();
  changeExcluded(setExcludedServers, EXCLUDED_SERVERS_KEY, (next) => {
    for (const f of scoped) {
      if (enabled) next.delete(f.value);
      else next.add(f.value);
    }
  });
}
export function setAllGames(enabled: boolean): void {
  // Only affect the games currently eligible (i.e. under enabled servers);
  // leave the selection state of hidden games untouched.
  const visible = visibleGameFacets().map((f) => f.value);
  changeExcluded(setExcludedGames, EXCLUDED_GAMES_KEY, (next) => {
    for (const v of visible) {
      if (enabled) next.delete(v);
      else next.add(v);
    }
  });
}

// --- Official TPG API selection (opt-out, same model) ---

export const trackerOfficialGames = officialGames;
export const isOfficialGameEnabled = (name: string) => !excludedOfficialGames().has(name);
export const toggleOfficialGame = (name: string) => toggleExcluded(setExcludedOfficialGames, EXCLUDED_OFFICIAL_KEY, name);

export function setAllOfficialGames(enabled: boolean): void {
  const next = enabled ? new Set<string>() : new Set((officialGames() ?? []).map((g) => g.name));
  setExcludedOfficialGames(next);
  saveExcluded(EXCLUDED_OFFICIAL_KEY, next);
}

/** Official game names that will be imported under the current selection. */
export function selectedOfficialGameNames(): string[] {
  return selectedOfficialNamesOf(officialGames() ?? []);
}
function selectedOfficialNamesOf(games: { id: number; name: string }[]): string[] {
  return games.filter((g) => !excludedOfficialGames().has(g.name)).map((g) => g.name);
}
export const officialSelectedCount = () => selectedOfficialGameNames().length;

/**
 * Games eligible given the current server selection — a game shows up only if
 * at least one of its trackers belongs to an enabled server. Counts reflect the
 * number of trackers that would be imported under the enabled servers.
 */
export function visibleGameFacets(): Facet[] {
  const rows = trackers();
  if (!rows) return [];
  const counts = new Map<string, number>();
  for (const t of rows) {
    if (!isServerEnabled((t['Discord server'] ?? '').trim())) continue;
    const game = (t.Game ?? '').trim();
    if (!game) continue;
    counts.set(game, (counts.get(game) ?? 0) + 1);
  }
  return [...counts.entries()].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

/** Tracker rows matching the current server + game selection (and in scope). */
export function selectedTrackers(): TrackerRow[] {
  const rows = trackers();
  return rows ? selectedTrackersOf(rows) : [];
}
function selectedTrackersOf(rows: TrackerRow[]): TrackerRow[] {
  const exG = excludedGames();
  return rows.filter((t) => isServerEnabled((t['Discord server'] ?? '').trim()) && !exG.has((t.Game ?? '').trim()));
}
export const selectedTrackerCount = () => selectedTrackers().length;

// Whether a load or an import is running, as the store's own guards ask it: loadingFacets() and
// importing() show a write only at the next flush, so two calls in one tick would both get past them.
let facetsLoading = false;
let importRunning = false;

/** Fetch the trackers sheet + official games and derive facets for the UI. */
export async function loadFacets(force = false): Promise<void> {
  if (facetsLoading) return;
  if (!force && facetsNow() && officialGamesNow()) return;
  facetsLoading = true;
  setLoadingFacets(true);
  setFacetError(null);
  try {
    // Official games are best-effort — a sheet load shouldn't fail because the
    // official API is unreachable, and vice-versa.
    const [rows, official] = await Promise.all([
      fetchTrackers(sheetUrlNow()),
      fetchOfficialGames().catch((e) => {
        console.warn('[tracker] official games unavailable:', e);
        return [] as { id: number; name: string }[];
      }),
    ]);
    setTrackers(rows);
    setFacets(summarizeTrackers(rows));
    setOfficialGames(official);
  } catch (e) {
    setFacetError((e as Error)?.message ?? 'Could not load the trackers sheet.');
  } finally {
    facetsLoading = false;
    setLoadingFacets(false);
  }
}

// Memoized so concurrent callers (the facade, the pages) await the same load
// rather than racing — important because the index can be tens of MB.
let initPromise: Promise<void> | null = null;
export function initTracker(): Promise<void> {
  if (!initPromise) {
    initPromise = (async () => {
      try {
        const [idx, aliases, m] = await Promise.all([loadIndex(), loadAliases(), loadMeta()]);
        if (idx) {
          setIndex(idx);
          setByHandle(byHandleMap(idx));
        }
        setAliasMapInternal(aliases);
        if (m) setMeta(m);
      } catch (e) {
        console.warn('[tracker] init failed:', e);
      }
    })();
  }
  return initPromise;
}

// Daily background refresh. The dataset is built locally and goes stale as new
// rounds are played; rather than make users remember to re-import, we quietly
// re-run the import (with their saved server/game selection) once it's a day old.
let autoUpdateAttempted = false;

/**
 * If the user has an imported dataset older than a day, re-import it in the
 * background using their saved selection. Runs at most once per session, honours
 * the `autoUpdateTracker` setting (on by default), and never triggers a *first*
 * import — only refreshes data that's already there. Call after `initTracker()`
 * has resolved so `meta()` reflects the persisted import.
 */
export async function maybeAutoUpdateTracker(): Promise<void> {
  if (autoUpdateAttempted || importRunning) return;
  if (!autoUpdateTracker()) return;
  const m = meta();
  if (!m) return; // nothing imported yet — don't surprise the user with a first import
  if (Date.now() - m.importedAt < AUTO_UPDATE_MAX_AGE_MS) return;
  // Signed out, we can't tell which servers are yours, so the selection resolves
  // to nothing — refreshing now would quietly replace a good dataset with an
  // empty one. Wait until we know the scope again.
  if (!serverScopeReady()) {
    console.log('[tracker] skipping the background refresh — sign in so I know which servers are yours.');
    return;
  }
  autoUpdateAttempted = true;
  console.log('[tracker] dataset is over a day old — refreshing in the background.');
  await startImport();
}

let abortController: AbortController | null = null;

export async function startImport(): Promise<void> {
  if (importRunning) return;
  importRunning = true;
  setImporting(true);
  setProgress({ phase: 'trackers', total: 0, completed: 0, failed: 0, rows: 0, message: 'Reading trackers sheet…' });
  abortController = new AbortController();
  const signal = abortController.signal;
  try {
    // Make sure trackers + official games are loaded so we can apply the filter. The selection is
    // made from the rows and the games in hand: trackers() and officialGames() show what's set here
    // only at Solid's next flush.
    let rows = trackersNow();
    if (!rows) {
      rows = await fetchTrackers(sheetUrlNow(), signal);
      setTrackers(rows);
      setFacets(summarizeTrackers(rows));
    }
    let official = officialGamesNow();
    if (!official) {
      official = await fetchOfficialGames(signal).catch(() => [] as { id: number; name: string }[]);
      setOfficialGames(official);
    }
    const selected = selectedTrackersOf(rows);
    const officialNames = selectedOfficialNamesOf(official);

    // Nothing to fetch from either source: bail BEFORE the index is rebuilt.
    // An empty run would save an empty index over a perfectly good dataset —
    // which is exactly what a signed-out background refresh would have done.
    if (selected.length === 0 && officialNames.length === 0) {
      setProgress({
        phase: 'idle',
        total: 0,
        completed: 0,
        failed: 0,
        rows: 0,
        message: serverScopeReady() ? 'Nothing selected to import.' : 'Sign in with Discord so I know which servers are yours.',
      });
      return;
    }

    // Official API + tracker maps fetch in parallel (different hosts, so they
    // don't contend for connections), then fold into one index build. The
    // official promise is kicked off here and awaited inside runImport, right
    // before building.
    const runOfficial = officialNames.length > 0;
    let officialMeta: ImportMeta['official'] | undefined;

    // Live counts from each side, merged into a single "fetching" progress bar.
    let oc = { total: 0, completed: 0, failed: 0, rows: 0 };
    let tc = { total: 0, completed: 0, failed: 0, rows: 0 };
    const emitFetching = () =>
      setProgress({
        phase: 'fetching',
        total: oc.total + tc.total,
        completed: oc.completed + tc.completed,
        failed: oc.failed + tc.failed,
        rows: oc.rows + tc.rows,
        message: runOfficial ? 'Fetching trackers + official API…' : undefined,
      });

    const officialPromise: Promise<ImportRow[]> = runOfficial
      ? fetchOfficialRows({ gameNames: officialNames, signal }, (p) => {
          oc = { total: p.total, completed: p.completed, failed: p.failed, rows: p.rows };
          emitFetching();
        }).then((r) => {
          officialMeta = { games: r.games, rounds: r.rounds, guesses: r.guesses, failedRounds: r.failedRounds };
          return r.rows;
        })
      : Promise.resolve([]);
    // Defensive: if runImport throws before it awaits this (e.g. on cancel),
    // keep the rejection from surfacing as "unhandled" — runImport's own await
    // still sees the real rejection.
    officialPromise.catch(() => {});

    // A published board's `.kml` link only answers members of its server, so
    // those go out signed in. Only to our own API: the links come from a
    // shared sheet, and the token must never reach anyone else's host.
    const token = await ensureFreshToken();
    const headersFor = (url: string) => (token && isOurApi(url) ? { Authorization: `Bearer ${token}` } : undefined);

    const { index: idx, meta: m } = await runImport(
      { sheetUrl: sheetUrlNow(), trackers: selected, extraRows: officialPromise, concurrency: 128, headersFor, signal },
      (p) => {
        if (p.phase === 'fetching') {
          tc = { total: p.total, completed: p.completed, failed: p.failed, rows: p.rows };
          emitFetching();
        } else {
          setProgress(p);
        }
      },
    );
    if (officialMeta) m.official = officialMeta;
    setProgress({
      phase: 'saving',
      total: m.trackerCount,
      completed: m.trackerCount,
      failed: m.failedCount,
      rows: m.guessCount + m.answerCount,
      message: 'Saving locally…',
    });
    await Promise.all([saveIndex(idx), saveMeta(m)]);
    setIndex(idx);
    setByHandle(byHandleMap(idx));
    setMeta(m);

    // First-time auto-merge: with no aliases yet, fold in the obvious
    // suggestions (digit suffixes, decoration tags, typos) so the dataset is
    // usable in one click. Skipped on re-imports so the user's curated
    // alias groups aren't trampled.
    if (Object.keys(aliasMap()).length === 0) {
      const suggestions = detectAliasGroups(idx, {});
      if (suggestions.length > 0) {
        let next: AliasMap = {};
        for (const s of suggestions) {
          for (const member of s.members) {
            if (member.h !== s.canonical) next = addAliasPure(next, s.canonical, member.h);
          }
        }
        const merged = next;
        await persistAliases(() => merged);
        console.log(`[tracker] auto-merged ${suggestions.length} alias group(s) on first import.`);
      }
    }

    // Warm the Discord alias map so `combinedAliases` can group cross-spelling
    // aliases (offline-first, no-op when signed out or already loaded).
    void ensureAliasMap();

    setProgress({ phase: 'done', total: m.trackerCount, completed: m.trackerCount, failed: m.failedCount, rows: m.guessCount + m.answerCount });
  } catch (e) {
    if ((e as Error)?.name === 'ImportAbortedError') {
      setProgress({ phase: 'idle', total: 0, completed: 0, failed: 0, rows: 0, message: 'Import cancelled.' });
    } else {
      console.error('[tracker] import failed:', e);
      setProgress({ phase: 'error', total: 0, completed: 0, failed: 0, rows: 0, message: (e as Error)?.message ?? 'Import failed.' });
    }
  } finally {
    importRunning = false;
    setImporting(false);
    abortController = null;
  }
}

export function cancelImport(): void {
  abortController?.abort();
}

// An alias change is made from the setter's own value, which has every write so far: aliasMap()
// shows one only at the next flush, so two changes in one tick would lose the first.
async function persistAliases(change: (now: AliasMap) => AliasMap): Promise<void> {
  let next: AliasMap = {};
  setAliasMapInternal((now) => {
    next = change(now);
    return next;
  });
  try {
    await saveAliases(next);
  } catch (e) {
    console.warn('[tracker] save aliases failed:', e);
  }
}

export const addTrackerAlias = (canonical: string, alias: string) => persistAliases((now) => addAliasPure(now, canonical, alias));
export const removeTrackerAlias = (canonical: string, alias: string) => persistAliases((now) => removeAliasPure(now, canonical, alias));
export const removeTrackerGroup = (canonical: string) => persistAliases((now) => removeGroupPure(now, canonical));

/** Scan all ungrouped handles for likely alias groups. */
export function detectTrackerAliases(): AliasSuggestion[] {
  const idx = index();
  if (!idx) return [];
  return detectAliasGroups(idx, aliasMap());
}

/** Fold every member of a suggested cluster into one canonical handle. */
export function applyAliasSuggestion(canonical: string, memberHandles: string[]): Promise<void> {
  return persistAliases((now) => {
    let map = now;
    for (const m of memberHandles) {
      if (m !== canonical) map = addAliasPure(map, canonical, m);
    }
    return map;
  });
}

export async function clearTrackerData(): Promise<void> {
  await clearStore();
  setIndex(null);
  setByHandle(new Map());
  setMeta(null);
  setProgress(null);
}

export function searchTracker(query: string, limit = 30): SearchResult {
  const idx = index();
  if (!idx) return { query: '', exact: null, group: null, candidates: [] };
  return searchUsers(idx, byHandle(), query, aliasMap(), limit);
}
