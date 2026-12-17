// The site-wide state the widgets read (D45). One object, `Services`, which the shell builds and
// provides through <ServicesProvider>; a widget reads it with `useServices()`, never a store.
//
// Each member has its store's export name and signature (the shell's settings, sign-in, tracker,
// alias map, player and dataset sources, servers registry), so a component destructures what it
// reads, e.g.
//
//   const { playerSource } = useServices().settings;
//
// Reactivity: a reactive member is a Solid accessor, or a function that reads one (marked "reactive"
// below), so a memo or JSX that calls it re-runs when it changes. No member
// is a raw Readable: where the shell holds an adapter's Readable, it wraps it with fromReadable.
//
// Call `useServices()` once, at a component's (or a hook's) setup, and destructure: an event handler
// or a promise callback has no owner to find the context through. Without a provider it throws.
//
// One member is new, `link` (D45's amendment): the widgets' links to other tools' pages ask it for
// the path, and show their content without the link where the site doesn't ship that tool.
import type { JSX } from '@solidjs/web';
import { type Accessor, createContext, useContext } from 'solid-js';
import type { DatasetRecentEntry, EDITOR_FILES_KEY, EditorFile } from '@tpg-kit/browser/datasets';
import type { ApiClient } from '@tpg-kit/client';
import type { DistanceFormatOptions, Point } from '@tpg-kit/geo';
import type { DatasetMeta, User } from '@tpg-kit/import';
import type { MapTheme } from '@tpg-kit/map';

export interface Services {
  settings: SettingsService;
  auth: AuthService;
  /** The community Worker and what the site reads beside it (@tpg-kit/client), or the mock's. */
  api: ApiClient;
  sources: PlayerSources;
  aliases: AliasService;
  servers: ServerRegistry;
  storage: WidgetStorage;
  /**
   * The path of another tool's page (D45's amendment; the shell's `link()`): `link('games:player',
   * { id })` fills the route's `:id`. Null when the site doesn't ship that tool: the widget then shows
   * the same content without the link. The widgets ask for five: `tracker:settings`, `csv:editor`,
   * `csv:community`, `games:game` and `games:player` (the last three with `{ id }`).
   */
  link(target: string, params?: Record<string, string | number>): string | null;
}

/** The user's settings. */
export interface SettingsService {
  /** Where player search data comes from. */
  playerSource: Accessor<PlayerSource>;
  /** The map's point colours and sizes. */
  mapTheme: Accessor<MapTheme>;
  /** The distance unit and precision, for core functions that take them as options. */
  distanceFormat: Accessor<DistanceFormatOptions>;
  /** Reactive. A distance in the user's unit and precision. */
  formatDistance(km: number, options?: { decimals?: number }): string;
  /** Reactive. km → the user's unit. */
  convertDistance(km: number): number;
  /** Reactive. A value typed in the user's unit → km. */
  kmFromDisplay(value: number): number;
  /** Reactive. The user's unit's short label. */
  getDistanceUnitLabel(): string;
}

/**
 * Which player data search reads: a local CSV folder or the imported tracker (the settings' own
 * name). Not @tpg-kit/import's PlayerSource, the interface of
 * fetchUserList + fetchUserPoints that the players' services (PlayerSources) satisfy.
 */
export type PlayerSource = 'local' | 'tracker';

/**
 * @tpg-kit/map's type (D46: the map's settings own it), re-exported here under the same name.
 */
export type { MapTheme };

/** The Discord sign-in. */
export interface AuthService {
  /** The session's token, or null when signed out. */
  accessToken: Accessor<string | null>;
  /** Reactive. Is the signed-in user in that server (a label or a guild id)? False without guild data (:178). */
  isInServer(labelOrId: string | null | undefined): boolean;
  /** Reactive. The known servers the user is in (:195). */
  myTpgServers(): TpgServer[];
  /** Fetch the user's servers when they're missing or stale; null when unavailable (:320). */
  ensureGuilds(): Promise<DiscordGuild[] | null>;
  /** Start a Discord sign-in, coming back to `returnTo` (:368). */
  login(returnTo?: string): Promise<void>;
}

/** The players, the tracker's state and the CSV editor's datasets. */
export interface PlayerSources {
  // The player list, routed by settings.playerSource.
  fetchPlayers(forceRefresh?: boolean): Promise<User[]>;
  fetchPlayerData(id: string): Promise<{ discord_id: string; name: string; username: string; points: Point[] }>;
  /** = fetchPlayers. With fetchUserPoints it is @tpg-kit/import's PlayerSource. */
  fetchUserList(forceRefresh?: boolean): Promise<User[]>;
  fetchUserPoints(id: string): Promise<Point[]>;

  // The imported tracker dataset.
  trackerReady: Accessor<boolean>;
  /** Reactive. The dataset is going stale and can't be refreshed while signed out. */
  trackerUpdatesPaused: Accessor<boolean>;
  /** Reactive. How old the dataset is, in words ("2 days"). */
  trackerAgeLabel: Accessor<string>;

  // The CSV editor's datasets: @tpg-kit/browser/datasets' functions, except loadEditorFilePoints and
  // loadDatasetPoints, which read the tracker (the shell's).
  /** The storage key a change to the list shows up under (the `storage` event). */
  readonly EDITOR_FILES_KEY: typeof EDITOR_FILES_KEY;
  /** Not reactive: callers poll it. */
  loadEditorFiles(): EditorFile[];
  loadEditorFilePoints(id: string): Promise<Point[] | null>;
  resolveEditorFileId(id: string): string;
  loadDatasetRecents(): DatasetRecentEntry[];
  pushDatasetRecent(entry: Omit<DatasetRecentEntry, 'ts'>): DatasetRecentEntry[];
  /** Copies the old editor's files into datasets, once per page load. */
  migrateLegacyFiles(): Promise<{ files: number; points: number }>;
  /** The datasets' index (datasets/store.ts loadIndex). */
  loadDatasetIndex(): DatasetMeta[];
  loadDatasetPoints(id: string): Promise<Point[] | null>;

  // A picker's own uploaded file, kept between visits.
  saveToStorage(key: string, content: string, filename?: string | null): boolean;
  loadFromStorage(key: string): StoredUpload | null;
}

/** An upload kept by saveToStorage. */
export interface StoredUpload {
  content: string;
  filename: string | null;
  savedAt: number;
}

/** The Discord alias map. */
export interface AliasService {
  /** Load or refresh the map when signed in (:67). */
  ensureAliasMap(): Promise<void>;
  /** Reactive. Every spelling of the person a name belongs to (:144). */
  allNamesFor(displayName: string, username?: string | null): string[];
}

/** A Discord server the user is in, as the sign-in keeps it. */
export interface DiscordGuild {
  id: string;
  name: string;
  /** Icon hash; null when unset. */
  icon: string | null;
}

/** A TPG Discord server. */
export interface TpgServer {
  /** The guild id. */
  id: string;
  /** The short label boards and contexts store. */
  label: string;
  /** The server's full name, when known. */
  name?: string;
  /** Lower-cased free-text labels that also resolve to it. */
  aliases: string[];
}

/** The site's servers (old lib/servers/registry.ts; the site's config). */
export interface ServerRegistry {
  /** By a label, an alias or a guild id. */
  resolveServer(labelOrId: string | null | undefined): TpgServer | undefined;
  /** How a server reads when you're picking one. */
  serverOptionText(server: TpgServer): string;
}

/**
 * Where widgets remember things between visits, under their keys (a picker's selection, a
 * leaderboard's height, the target recents …). The shell passes `localStorage`.
 */
export interface WidgetStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

// No default: a read with no provider above it throws, and Solid's error carries this name, which
// says what to mount.
const ServicesContext = createContext<Services>(undefined, {
  name: "@tpg-kit/widgets' services: the shell's <ServicesProvider> provides them; tests and the gallery use createMockServices() from @tpg-kit/widgets/mock",
});

/** Provides the site's services to everything under it. */
export function ServicesProvider(props: { services: Services; children: JSX.Element }): JSX.Element {
  return <ServicesContext value={props.services}>{props.children}</ServicesContext>;
}

/** The site's services. Call it at a component's or hook's setup; it throws without a provider. */
export function useServices(): Services {
  return useContext(ServicesContext);
}
