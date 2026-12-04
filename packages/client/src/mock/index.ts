// @tpg-kit/client/mock: the mock backend (D40). `createMockApi` is the real client over an in-memory
// fake of the community Worker (its statuses, bodies and headers follow the Worker's handlers in
// apps/worker/src, each citing its file), with fakes for the TPG bot, the official API and its
// sheets, Challonge, the World Cup's CSV, the drand relays, and the trackers sheet and its My Maps
// maps, and a control API. A separate entry
// (D39), so a site's production bundle never carries it: `@tpg-kit/client` doesn't import it.

import { createApiClient, type ApiClient } from '../client';
import { NO_GAMES_CACHE, type GamesCache } from '../games/cache';
import type { DirectoryStorage, ServerLabel } from '../games/community';
import { createMockControl, type MockControl } from './control';
import { type CastKey, MOCK_TRACKERS_SHEET, type MockSeed } from './seed';
import { mockServerLabel } from './servers';

/** The mock's default URLs (`example.invalid`: never a real host). */
export const MOCK_URLS = {
  origin: 'https://site.example.invalid',
  worker: 'https://api.example.invalid',
  bot: 'https://bot.example.invalid',
} as const;

export interface MockApiOptions {
  /** The world to start with: `'world'` (the default) or `'empty'`. */
  seed?: MockSeed;
  /** Who's signed in at the start (a cast key or an id). Default: nobody. */
  signedInAs?: CastKey | string | null;
  /**
   * The site's origin. The Worker builds a short link's URL from the page's Origin header, which a
   * fetch-level fake never sees, so the mock sends this one. Default: the page's own
   * (`location.origin`) in a browser, else `https://site.example.invalid`.
   */
  origin?: string;
  /** The fake Worker's URL. Default `https://api.example.invalid`. */
  baseUrl?: string;
  /** The fake bot's URL, or null for a site without one. Default `https://bot.example.invalid`. */
  botUrl?: string | null;
  /** The site's Challonge passthrough. Default `<origin>/challonge` (absolute: the client's own default is relative). */
  challongeBase?: string;
  /**
   * The site's trackers sheet (`site.tracker.defaultSheetUrl`, a Google Sheets link): the fake Google
   * Sheets serves the mock's trackers sheet at its CSV export, the URL the tracker asks. Default
   * `MOCK_TRACKERS_SHEET`, a made-up sheet.
   */
  trackersSheetUrl?: string;
  /** Where the clock starts. Default 2030-03-14T12:00:00Z. */
  startTime?: number;
  /** Let the clock run at real speed. Default false: it moves only with `control.advance`. */
  realTime?: boolean;
  /** The random source's seed (codes, tokens). Default 1. */
  randomSeed?: number;
  /** The Games cache. Default none, so every read goes out (a client's cache outlives a reset). */
  gamesCache?: GamesCache;
  /** Where the games directory's last good answer is kept. Default: in memory, per mock. */
  storage?: DirectoryStorage;
  /** The servers' labels. Default: the mock's registry (SERVER-A …). */
  serverLabel?: ServerLabel;
  /** The Worker can renew tokens (POST /auth/refresh). Default true. */
  refreshConfigured?: boolean;
  /** The Worker can keep a bot key, so boards can have the live round. Default true. */
  liveKeys?: boolean;
  /**
   * A real Worker for the Worker's routes, in the fake's place (the contract subject runs the
   * Worker on this world): it gets each request as a browser sends it, and its own requests
   * go to `control.outbound`. Seed its bucket with `mockR2Objects`.
   */
  realWorker?: (request: Request) => Promise<Response>;
}

export interface MockApi {
  /** The real client, over the fakes: `kind` is 'mock'. */
  api: ApiClient;
  control: MockControl;
}

/** A client over the mock backend, and the controls for it. */
export function createMockApi(options: MockApiOptions = {}): MockApi {
  const origin = (options.origin ?? (globalThis as { location?: { origin?: string } }).location?.origin ?? MOCK_URLS.origin).replace(/\/$/, '');
  const baseUrl = options.baseUrl ?? MOCK_URLS.worker;
  const botUrl = options.botUrl === undefined ? MOCK_URLS.bot : options.botUrl;
  const challongeBase = options.challongeBase ?? `${origin}/challonge`;
  const control = createMockControl({
    seed: options.seed,
    origin,
    baseUrl,
    botUrl: botUrl ?? MOCK_URLS.bot,
    challongeBase,
    trackersSheet: options.trackersSheetUrl ?? MOCK_TRACKERS_SHEET,
    startTime: options.startTime,
    realTime: options.realTime,
    randomSeed: options.randomSeed,
    refreshConfigured: options.refreshConfigured,
    liveKeys: options.liveKeys,
    realWorker: options.realWorker,
  });
  if (options.signedInAs) control.signIn(options.signedInAs);
  const memory = new Map<string, string>();
  const api = createApiClient({
    kind: 'mock',
    baseUrl,
    getToken: control.getToken,
    refresh: control.refresh,
    fetch: control.fetch,
    ...(botUrl ? { botUrl } : {}),
    challongeBase,
    gamesCache: options.gamesCache ?? NO_GAMES_CACHE,
    storage: options.storage ?? { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => void memory.set(k, v) },
    serverLabel: options.serverLabel ?? mockServerLabel,
  });
  return { api, control };
}

export type { MockControl, MockControlOptions, MockSession, MockUserInput } from './control';
export type { MockFault, MockRequestRecord } from './network';
export { CAST, type CastKey, MOCK_EPOCH, MOCK_IDS, type MockSeed } from './seed';
export { MOCK_SERVERS, type MockServer, mockServerLabel } from './servers';
export type { MockState, MockUser } from './state';
export {
  boardSnapshot,
  challongePage,
  MOCK_AREA_MAP,
  MOCK_BACKUP,
  MOCK_BOARDS,
  MOCK_CONTRACT_CODE,
  MOCK_CSVS,
  MOCK_DATASET_SHEET,
  MOCK_EXPLORER_SEASON,
  MOCK_LIVE,
  MOCK_SEASON,
  MOCK_SEASON_FILES,
  MOCK_SEASON_MANIFEST,
  MOCK_SEASON_TOURNAMENTS,
  MOCK_SHEET,
  MOCK_SHORT_CODE,
  MOCK_TOURNAMENT,
  MOCK_TOURNAMENT_B,
  MOCK_TRACKERS,
  MOCK_TRACKERS_SHEET,
  MOCK_UNREADABLE_BACKUP,
  MOCK_WORLDCUP,
  type MockTracker,
  mockBoard,
  mockContract,
  mockPlayerName,
  myMapsLink,
  officialWorld,
  storeBackup,
  trackerMaps,
  trackersSheet,
} from './seed';
export { DRAND_ROUNDS, RECORDED_DRAW_TIME } from './drand-rounds';
export { MOCK_DISCORD_APP_ID } from './discord-http';
export { type MockR2Object, type MockR2Options, mockR2Objects } from './r2';
