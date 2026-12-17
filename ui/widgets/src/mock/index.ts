// @tpg-kit/widgets/mock: `createMockServices()`, a whole `Services` (D45) for the gallery and the
// tests. Its `api` is the mock backend (`createMockApi()`, D40): the real client over a fake Worker,
// whose world supplies the community CSVs, boards, games and alias map. The rest is held here, in
// cells (plain values Solid is told about): the settings (the defaults), the sign-in (read from the backend's session), the tracker's
// players and the CSV editor's datasets (./data.ts), and an in-memory storage. `link` gives the
// paths the goldens hold. All synthetic (D24).
//
// A separate entry (D39), so a site's production bundle never carries it: `@tpg-kit/widgets`
// doesn't import it (src/entry.test.ts).
import { EDITOR_FILES_KEY, type DatasetRecentEntry, type EditorFile } from '@tpg-kit/browser/datasets';
import { LocalFolderError } from '@tpg-kit/browser/players';
import type { AliasMapPayload } from '@tpg-kit/client';
import { type CastKey, createMockApi, MOCK_SERVERS, type MockApi } from '@tpg-kit/client/mock';
import { convertDistance, type DistanceUnit, formatDistance, getDistanceUnitLabel, kmFromDisplay, type Point, type PrecisionMode } from '@tpg-kit/geo';
import type { DatasetMeta, User } from '@tpg-kit/import';
import { createSignal, flush } from 'solid-js';
import type { DiscordGuild, MapTheme, PlayerSource, Services, StoredUpload, TpgServer, WidgetStorage } from '../services';
import { DEFAULT_MAP_THEME, MOCK_DATASETS, MOCK_PLAYERS, MOCK_TRACKER_IMPORTED_AT, type MockDataset, type MockPlayer } from './data';

export { DEFAULT_MAP_THEME, MOCK_DATASETS, MOCK_PLAYERS, MOCK_TRACKER_IMPORTED_AT, type MockDataset, type MockPlayer } from './data';

/** The settings the mock holds (the Settings fields that services read). */
export interface MockSettings {
  distanceUnit: DistanceUnit;
  precisionMode: PrecisionMode;
  playerSource: PlayerSource;
  mapTheme: MapTheme;
}

/** The settings' defaults. */
export const DEFAULT_MOCK_SETTINGS: MockSettings = {
  distanceUnit: 'km',
  precisionMode: 'smart',
  playerSource: 'tracker',
  mapTheme: DEFAULT_MAP_THEME,
};

export type LocalFolderErrorCode = LocalFolderError['code'];

export interface MockServicesOptions {
  /** The backend to read. Default: a fresh `createMockApi({ signedInAs })`. */
  mock?: MockApi;
  /** Who's signed in at the start, when `mock` isn't given. Default: nobody. */
  signedInAs?: CastKey;
  settings?: Partial<MockSettings>;
  /** What `services.storage` holds at the start. */
  storage?: Record<string, string>;
  /** The tracker's players. Default MOCK_PLAYERS. */
  players?: readonly MockPlayer[];
  /** The CSV editor's datasets. Default MOCK_DATASETS. */
  datasets?: readonly MockDataset[];
  /** When the tracker dataset was imported (on the backend's clock), or null: none. Default MOCK_TRACKER_IMPORTED_AT. */
  trackerImportedAt?: number | null;
  /** Old CSV editor file ids → the datasets they became (resolveEditorFileId). */
  legacyIds?: Record<string, string>;
}

export interface MockServicesControl {
  /** The backend and its controls (faults, latency, the clock, the world). */
  readonly mock: MockApi;
  setSettings(patch: Partial<MockSettings>): void;
  /** Signs the backend in (a cast key or an id) and the services with it. */
  signIn(who: CastKey | string): void;
  signOut(): void;
  /** Re-reads the backend's session, after changing it through `mock.control` directly. */
  syncAuth(): void;
  setTrackerImportedAt(ms: number | null): void;
  /** Makes fetchPlayers fail as a local CSV folder does (with playerSource 'local'), or not (null). */
  setLocalFolderError(code: LocalFolderErrorCode | null): void;
  setPlayers(players: readonly MockPlayer[]): void;
  setDatasets(datasets: readonly MockDataset[]): void;
  /** Every call that would reach outside the page, in order: `login(…)`, `ensureGuilds()`, `ensureAliasMap()`. */
  calls(): string[];
  /** What `services.storage` holds now. */
  storage(): Record<string, string>;
}

/** The backend's user, as the mock control's world has it. */
interface SessionUser {
  id: string;
  username: string;
  guilds: string[];
  guildsScope: boolean;
}

const DAY = 24 * 60 * 60 * 1000;
/** How old a tracker dataset may get before it wants a refresh (the tracker store's rule). */
const AUTO_UPDATE_MAX_AGE_MS = DAY;
/** The pickers' recents: browser/datasets' key and length. */
const RECENTS_KEY = 'tpg_recent_datasets';
const MAX_RECENTS = 6;
/** browser/datasets' prefix for a picker's kept upload. */
const UPLOAD_PREFIX = 'tpg_csv_';
/** The tracker's player ids. */
const TRACKER_PREFIX = 'tracker:';

const LOCAL_FOLDER_MESSAGES: Record<LocalFolderErrorCode, string> = {
  unsupported: 'Local CSV folders need a Chromium browser.',
  'no-folder': 'No local CSV folder chosen.',
  'no-permission': 'Permission to read the local CSV folder was not granted.',
};

/**
 * One piece of the mock's world. The value itself is plain, so a control's change is there at once
 * for whatever is called next (`peek`), as a backend's or a store's own state is. A counter beside
 * it tells Solid, and `set` then flushes (as @tpg-kit/map's mock does): what read the value in a
 * computation (`get`) has run again when a control returns, so a test reads the page straight
 * after it. The counter takes a write from anywhere (`ownedWrite`): it is this adapter's own
 * state, and a test pulls a control from wherever it stands, a view's setup included.
 */
function cell<T>(initial: T) {
  let value = initial;
  const [changes, setChanges] = createSignal(0, { ownedWrite: true });
  return {
    /** The value, for what the services call reactive: tracked. */
    get: (): T => {
      changes();
      return value;
    },
    /** The value, for what they don't (a fetch, a storage read that callers poll): not tracked. */
    peek: (): T => value,
    set: (next: T): void => {
      value = next;
      setChanges((n) => n + 1);
      flush();
    },
  };
}

/** A whole `Services` over the mock backend and synthetic data, with the controls to change it. */
export function createMockServices(options: MockServicesOptions = {}): { services: Services; control: MockServicesControl } {
  const mock = options.mock ?? createMockApi(options.signedInAs ? { signedInAs: options.signedInAs } : {});
  const now = () => mock.control.clock.now();
  const calls: string[] = [];

  // ─── storage ───
  const memory = new Map<string, string>(Object.entries(options.storage ?? {}));
  const storage: WidgetStorage = {
    getItem: (key) => memory.get(key) ?? null,
    setItem: (key, value) => void memory.set(key, String(value)),
    removeItem: (key) => void memory.delete(key),
  };

  // ─── settings ───
  const settings = cell<MockSettings>({ ...DEFAULT_MOCK_SETTINGS, ...options.settings });
  const distanceFormat = () => ({ unit: settings.get().distanceUnit, precision: settings.get().precisionMode });

  // ─── servers ───
  const servers: readonly TpgServer[] = MOCK_SERVERS;
  // The registry's lookups, over the mock's servers.
  const resolveServer = (labelOrId: string | null | undefined): TpgServer | undefined => {
    const v = labelOrId?.trim();
    if (!v) return undefined;
    const byId = servers.find((s) => s.id === v);
    if (byId) return byId;
    const key = v.toLowerCase();
    return servers.find((s) => s.label.toLowerCase() === key || s.aliases.includes(key));
  };

  // ─── auth: the backend's session ───
  const readSession = (): { token: string; user: SessionUser } | null => {
    const s = mock.control.session();
    if (!s) return null;
    const users = mock.control.state().users as Record<string, SessionUser>;
    const user = users[s.userId];
    return user ? { token: s.token, user } : null;
  };
  const session = cell(readSession());
  const guildsOf = (s: ReturnType<typeof readSession>): string[] | null => (s?.user.guildsScope ? s.user.guilds : null);
  /** The user's guild ids, or null when there's no guild data (signed out, or no `guilds` scope). */
  const guilds = (): string[] | null => guildsOf(session.get());

  // ─── the tracker and the players ───
  const players = cell<readonly MockPlayer[]>(options.players ?? MOCK_PLAYERS);
  const importedAt = cell<number | null>(options.trackerImportedAt === undefined ? MOCK_TRACKER_IMPORTED_AT : options.trackerImportedAt);
  const folderError = cell<LocalFolderErrorCode | null>(null);
  const toUser = (p: MockPlayer): User => ({
    discord_id: p.id,
    name: p.name,
    username: p.username ?? p.name,
    pointCount: p.points.length,
    // the tracker list always carries the other spellings, empty or not
    aliases: [...(p.aliases ?? [])],
  });
  const trackerReady = () => importedAt.get() !== null;
  const trackerHasData = () => importedAt.peek() !== null;
  // The tracker list, most points first (a stable sort, so ties keep
  // their order). `forceRefresh` only re-reads a local folder; the mock has no cache to skip.
  async function fetchPlayers(_forceRefresh?: boolean): Promise<User[]> {
    if (settings.peek().playerSource === 'local') {
      const code = folderError.peek();
      if (code) throw new LocalFolderError(code, LOCAL_FOLDER_MESSAGES[code]);
      return [];
    }
    return trackerHasData()
      ? players
          .peek()
          .map(toUser)
          .sort((a, b) => b.pointCount - a.pointCount)
      : [];
  }
  const playerById = (id: string) => (trackerHasData() ? players.peek().find((p) => p.id === id) : undefined);
  const copyPoints = (points: readonly Point[]) => points.map((p) => ({ ...p }));

  // ─── the CSV editor's datasets ───
  // Read by functions the services call "not reactive" (callers poll them), so always peeked.
  const datasetsCell = cell<readonly MockDataset[]>(options.datasets ?? MOCK_DATASETS);
  const datasets = datasetsCell.peek;
  const legacyIds = options.legacyIds ?? {};
  const resolveEditorFileId = (id: string) => (datasets().some((d) => d.id === id) ? id : (legacyIds[id] ?? id));
  const datasetById = (id: string) => datasets().find((d) => d.id === resolveEditorFileId(id));
  const loadDatasetRecents = (): DatasetRecentEntry[] => {
    try {
      const raw = storage.getItem(RECENTS_KEY);
      if (raw) return JSON.parse(raw) as DatasetRecentEntry[];
    } catch {}
    return [];
  };

  // ─── the alias map (the backend's, fetched when signed in) ───
  const aliasIndex = cell<AliasIndex | null>(null);

  const services: Services = {
    settings: {
      playerSource: () => settings.get().playerSource,
      mapTheme: () => settings.get().mapTheme,
      distanceFormat,
      formatDistance: (km, options) => formatDistance(km, { ...distanceFormat(), ...options }),
      convertDistance: (km) => convertDistance(km, distanceFormat()),
      kmFromDisplay: (value) => kmFromDisplay(value, distanceFormat()),
      getDistanceUnitLabel: () => getDistanceUnitLabel(distanceFormat()),
    },
    auth: {
      accessToken: () => session.get()?.token ?? null,
      isInServer: (labelOrId) => {
        const server = resolveServer(labelOrId);
        return server ? (guilds() ?? []).includes(server.id) : false;
      },
      myTpgServers: () => servers.filter((s) => (guilds() ?? []).includes(s.id)),
      // The user's guilds as the sign-in keeps them: the mock's servers by name, any other guild by its id.
      ensureGuilds: async (): Promise<DiscordGuild[] | null> => {
        calls.push('ensureGuilds()');
        const ids = guildsOf(session.peek());
        return ids ? ids.map((id) => ({ id, name: servers.find((s) => s.id === id)?.name ?? id, icon: null })) : null;
      },
      login: async (returnTo) => {
        calls.push(`login(${returnTo === undefined ? '' : JSON.stringify(returnTo)})`);
      },
    },
    api: mock.api,
    sources: {
      fetchPlayers,
      // As the facade does: a tracker id names its player even when
      // the dataset doesn't have them; an id from no known source names nobody.
      fetchPlayerData: async (id) => {
        if (!id.startsWith(TRACKER_PREFIX)) return { discord_id: id, name: '', username: '', points: [] };
        const p = playerById(id);
        const name = p?.name ?? id.slice(TRACKER_PREFIX.length);
        return { discord_id: id, name, username: name, points: copyPoints(p?.points ?? []) };
      },
      fetchUserList: (forceRefresh) => fetchPlayers(forceRefresh),
      fetchUserPoints: async (id) => copyPoints(playerById(id)?.points ?? []),
      trackerReady,
      // The tracker store's formulas, on the backend's clock.
      trackerUpdatesPaused: () => {
        const t = importedAt.get();
        return t !== null && guilds() === null && now() - t >= AUTO_UPDATE_MAX_AGE_MS;
      },
      trackerAgeLabel: () => {
        const t = importedAt.get();
        if (t === null) return '';
        const days = Math.max(1, Math.floor((now() - t) / DAY));
        if (days < 14) return days === 1 ? 'a day' : `${days} days`;
        const weeks = Math.floor(days / 7);
        if (weeks < 9) return `${weeks} weeks`;
        const months = Math.max(2, Math.round(days / 30));
        return `${months} months`;
      },
      EDITOR_FILES_KEY,
      loadEditorFiles: (): EditorFile[] => datasets().map((d) => ({ id: d.id, name: d.name, pointCount: d.points.length, modifiedAt: d.modifiedAt })),
      loadEditorFilePoints: async (id) => {
        const d = datasetById(id);
        return d ? copyPoints(d.points) : null;
      },
      resolveEditorFileId,
      loadDatasetRecents,
      // browser/datasets' rules: newest first, one per source, at most six.
      pushDatasetRecent: (entry) => {
        const next = [{ ...entry, ts: now() }, ...loadDatasetRecents().filter((r) => !(r.kind === entry.kind && r.id === entry.id))].slice(0, MAX_RECENTS);
        storage.setItem(RECENTS_KEY, JSON.stringify(next));
        return next;
      },
      // Nothing to copy: the mock never had the old editor's files.
      migrateLegacyFiles: async () => ({ files: 0, points: 0 }),
      loadDatasetIndex: (): DatasetMeta[] =>
        datasets().map((d) => ({
          id: d.id,
          name: d.name,
          rows: d.points.length,
          placed: d.points.length,
          columns: 3,
          createdAt: d.createdAt,
          modifiedAt: d.modifiedAt,
        })),
      loadDatasetPoints: async (id) => {
        const d = datasets().find((x) => x.id === id);
        return d ? copyPoints(d.points) : null;
      },
      saveToStorage: (key, content, filename = null) => {
        const data: StoredUpload = { content, filename, savedAt: now() };
        storage.setItem(UPLOAD_PREFIX + key, JSON.stringify(data));
        return true;
      },
      loadFromStorage: (key) => {
        try {
          const raw = storage.getItem(UPLOAD_PREFIX + key);
          return raw ? (JSON.parse(raw) as StoredUpload) : null;
        } catch {
          return null;
        }
      },
    },
    aliases: {
      ensureAliasMap: async () => {
        calls.push('ensureAliasMap()');
        const token = session.peek()?.token;
        if (!token) return;
        // As the store does: offline or a fault keeps whatever map there is, and
        // never rejects, because callers fire it and forget (void ensureAliasMap()).
        try {
          const payload = await mock.api.community.getAliases(token);
          if (payload && Array.isArray(payload.players)) aliasIndex.set(buildAliasIndex(payload.players));
        } catch {}
      },
      allNamesFor: (displayName, username) => allNamesFor(aliasIndex.get(), displayName, username),
    },
    servers: {
      resolveServer,
      serverOptionText: (server) => (server.name ? `${server.label} — ${server.name}` : server.label),
    },
    storage,
    link: mockLink,
  };

  const control: MockServicesControl = {
    mock,
    setSettings: (patch) => settings.set({ ...settings.peek(), ...patch }),
    signIn: (who) => {
      mock.control.signIn(who);
      session.set(readSession());
    },
    signOut: () => {
      mock.control.signOut();
      session.set(null);
    },
    syncAuth: () => session.set(readSession()),
    setTrackerImportedAt: (ms) => importedAt.set(ms),
    setLocalFolderError: (code) => folderError.set(code),
    setPlayers: (list) => players.set(list),
    setDatasets: (list) => datasetsCell.set(list),
    calls: () => [...calls],
    storage: () => Object.fromEntries(memory),
  };

  return { services, control };
}

// ─── the links (D45's amendment) ───

/**
 * The widgets' five link targets → the paths the goldens hold, and whether the id follows.
 */
const PINNED_LINKS = new Map<string, [path: string, takesId: boolean]>([
  ['tracker:settings', ['/tracker/settings', false]],
  ['csv:editor', ['/csv/editor', false]],
  ['csv:community', ['/csv/community/', true]],
  ['games:game', ['/games/', true]],
  ['games:player', ['/games/players/', true]],
]);

/**
 * The mock's `link`: the recorded path for the five targets, so every golden replays (the id put in
 * as written, not encoded), and null for any other: a site without that
 * tool. Like the shell's, it throws when a route that takes the id isn't given one: an id missing,
 * null or empty, which the shell's link() reads as not given.
 */
function mockLink(target: string, params: Record<string, string | number> = {}): string | null {
  const known = PINNED_LINKS.get(target);
  if (!known) return null;
  const [path, takesId] = known;
  if (!takesId) return path;
  const id: string | number | null | undefined = params.id;
  if (id === undefined || id === null || id === '') throw new Error(`link(${JSON.stringify(target)}): the route ${JSON.stringify(`${path}:id`)} needs "id"`);
  return `${path}${id}`;
}

// ─── the alias map's lookups ───

interface AliasIndex {
  /** lower-cased alias → handle, or null when it names more than one handle */
  aliasToHandle: Map<string, string | null>;
  /** lower-cased handle → its aliases */
  handleToAliases: Map<string, string[]>;
}

const norm = (s: string) => s.trim().toLowerCase();

function buildAliasIndex(players: AliasMapPayload['players']): AliasIndex {
  const aliasToHandle = new Map<string, string | null>();
  const handleToAliases = new Map<string, string[]>();
  for (const p of players) {
    const handle = p.canonical_name?.trim() ?? '';
    if (handle) handleToAliases.set(norm(handle), p.aliases ?? []);
    for (const a of p.aliases ?? []) {
      const key = norm(a);
      if (!key) continue;
      if (!aliasToHandle.has(key)) aliasToHandle.set(key, handle || null);
      else {
        const cur = aliasToHandle.get(key);
        if (cur != null && norm(cur) !== norm(handle)) aliasToHandle.set(key, null);
      }
    }
  }
  return { aliasToHandle, handleToAliases };
}

function aliasesFor(index: AliasIndex | null, name: string): string[] {
  if (!index || !name.trim()) return [];
  const handle = index.aliasToHandle.get(norm(name)) ?? name.trim().toLowerCase();
  return index.handleToAliases.get(norm(handle)) ?? [];
}

function allNamesFor(index: AliasIndex | null, displayName: string, username?: string | null): string[] {
  const source = username?.trim() ? username : displayName;
  const raw = [displayName, ...(username?.trim() ? [username] : []), ...aliasesFor(index, source)];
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
