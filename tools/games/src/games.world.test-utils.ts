// The world the Games cases run in: the mock backend (@tpg-kit/client/mock's createMockApi, the
// synthetic world: its official games, boards, directory, seasons and cast), who's signed in, and the
// page's platform. The pages read it through vi.mock (games.mocks.test-utils.ts), all through the one
// client (D60).
//
// The stand-ins below are what the pages import by name: the client (`siteApi`, and its module-level
// functions), the session (`isAuthenticated` … `ensureFreshToken`, over the mock's sign-in) and the
// alias map's own names (`myAliases`).
import type { ApiClient, ApiFetch, CommunitySessionUser } from '@tpg-kit/client';
import { CAST, type CastKey, createMockApi, MOCK_EPOCH, MOCK_SERVERS, MOCK_URLS, type MockControl } from '@tpg-kit/client/mock';
import { createSignal } from 'solid-js';
import type { Log } from '../../../tooling/vitest/equiv.test-utils';

/** 2030-03-14 12:00 UTC, where the mock's clock starts: its rounds are live, ended or due from here. Date is frozen here while the cases run. */
export const CLOCK = MOCK_EPOCH;

export interface Setup {
  /** Where the page opens. */
  url: string;
  /** Who's signed in (a cast key), or nobody. */
  who?: CastKey | null;
  /** What the client says it talks to: the Worker unless a case says the mock. */
  backend?: 'worker' | 'mock';
  /** The alias map's names for the signed-in user (myAliases). */
  aliases?: string[];
  /** Change the mock's world before the page opens: faults, latency, data. */
  edit?: (control: MockControl) => void;
}

export interface World {
  setup: Setup;
  log: Log;
  api: ApiClient;
  control: MockControl;
  user: () => CommunitySessionUser | null;
  /** The alias map's names for the signed-in user. */
  aliases: () => string[];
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
/** The site's fetch: the mock's network. */
export const siteFetch = (): ApiFetch => w().control.fetch;
/** The community API's flag: true on a case on the mock (a live binding). */
export let isUsingMockBackend = false;

const games = () => w().api.games;
// The games' I/O, the client's.
export const fetchGames = (...a: Parameters<ApiClient['games']['fetchGames']>) => games().fetchGames(...a);
export const fetchPlayerNames = (...a: Parameters<ApiClient['games']['fetchPlayerNames']>) => games().fetchPlayerNames(...a);
export const fetchRounds = (...a: Parameters<ApiClient['games']['fetchRounds']>) => games().fetchRounds(...a);
export const fetchRoundSubmissions = (...a: Parameters<ApiClient['games']['fetchRoundSubmissions']>) => games().fetchRoundSubmissions(...a);
export const fetchUserSubmissions = (...a: Parameters<ApiClient['games']['fetchUserSubmissions']>) => games().fetchUserSubmissions(...a);
export const fetchPending = (...a: Parameters<ApiClient['games']['fetchPending']>) => games().fetchPending(...a);
export const loadGameSummary = (...a: Parameters<ApiClient['games']['loadGameSummary']>) => games().loadGameSummary(...a);
export const loadSeasonStandings = (...a: Parameters<ApiClient['games']['loadSeasonStandings']>) => games().loadSeasonStandings(...a);
export const loadSeasonWinner = (...a: Parameters<ApiClient['games']['loadSeasonWinner']>) => games().loadSeasonWinner(...a);
export const loadRoundField = (...a: Parameters<ApiClient['games']['loadRoundField']>) => games().loadRoundField(...a);
export const loadActiveRound = (...a: Parameters<ApiClient['games']['loadActiveRound']>) => games().loadActiveRound(...a);
export const loadStandings = (...a: Parameters<ApiClient['games']['loadStandings']>) => games().loadStandings(...a);
export const loadWinner = (...a: Parameters<ApiClient['games']['loadWinner']>) => games().loadWinner(...a);
export const loadPlayerCount = (...a: Parameters<ApiClient['games']['loadPlayerCount']>) => games().loadPlayerCount(...a);
export const loadPlayerProfile = (...a: Parameters<ApiClient['games']['loadPlayerProfile']>) => games().loadPlayerProfile(...a);
export const prefetchGamesData = (...a: Parameters<ApiClient['games']['prefetchGamesData']>) => games().prefetchGamesData(...a);
export const loadSheetSeason = (...a: Parameters<ApiClient['games']['loadSheetSeason']>) => games().loadSheetSeason(...a);
export const loadPlayerSheetResults = (...a: Parameters<ApiClient['games']['loadPlayerSheetResults']>) => games().loadPlayerSheetResults(...a);
export const fetchCommunityBoards = () => games().fetchCommunityBoards();
export const cachedCommunityBoards = () => games().cachedCommunityBoards();
export const invalidateGamesCache = (key: string) => games().invalidateGamesCache(key);
// The boards' load and API.
export const loadSnapshot = (slug: string) => w().api.leaderboards.loadSnapshot(slug);
export const leaderboardBackend = {
  adminListing: (token: string) => w().api.leaderboards.adminListing(token),
  moderate: (...a: Parameters<ApiClient['leaderboards']['moderate']>) => w().api.leaderboards.moderate(...a),
  adminSetStatus: (...a: Parameters<ApiClient['leaderboards']['adminSetStatus']>) => w().api.leaderboards.adminSetStatus(...a),
  directory: (token?: string | null) => w().api.leaderboards.directory(token),
};
// The season's load.
export const loadSeason = (id: string) => w().api.seasons.load(id);
export const loadDownloads = (id: string) => w().api.seasons.downloads(id);

// ─── the session ───
//
// The session and the aliases are signals of the case's world, made with what the case starts from: a
// case's set-up runs while its page mounts, where Solid 2 takes no write. Between cases there is nobody.

const session = (): CommunitySessionUser | null => current.world?.user() ?? null;
const castOf = (id: string | undefined) => Object.values(CAST).find((u) => u.id === id);

export const currentUser = () => session();
export const isAuthenticated = () => session() !== null;
/** The user's servers are known: signed in with the `guilds` scope. */
export const hasGuildData = () => !!castOf(session()?.discord_id)?.guildsScope;
/** In a server, by a label or a guild id (the mock's registry), when the servers are known. */
export function isInServer(labelOrId: string | null | undefined): boolean {
  const u = castOf(session()?.discord_id);
  const v = labelOrId?.trim().toLowerCase();
  if (!u?.guildsScope || !v) return false;
  const server = MOCK_SERVERS.find((s) => s.id === v || s.label.toLowerCase() === v || s.aliases.includes(v));
  return !!server && u.guilds.includes(server.id);
}
export const login = () => w().log('login: off to Discord');
/** The mock's sign-in, as the shell's mock login form gives it: someone of the cast, by their account. */
export function mockLogin(user: CommunitySessionUser): void {
  const who = Object.entries(CAST).find(([, u]) => u.id === user.discord_id)?.[0] as CastKey | undefined;
  w().log(`mockLogin ${JSON.stringify(user)} (the cast's ${who ?? 'nobody'})`);
  if (who) w().signIn(who);
}
export const ensureFreshToken = async (): Promise<string | null> => w().control.getToken();
const asSession = (key: CastKey): CommunitySessionUser => {
  const u = CAST[key];
  return { discord_id: u.id, username: u.username, global_name: u.global_name, avatar: u.avatar };
};

export const myAliases = () => current.world?.aliases() ?? [];

// ─── the case ───

/** Timers with a delay: held, fired by settle(); intervals: fired one round at a time by tickIntervals(). */
const held: { id: object; fn: () => void }[] = [];
const intervals: { id: object; fn: () => void }[] = [];
const zeroes = new Set<ReturnType<typeof setTimeout>>();
const realSetTimeout = globalThis.setTimeout;
let requestsSeen = 0;
/** Calls to the global fetch since the case began. */
export let globalFetches = 0;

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
  const who = setup.who ?? null;
  const [user, setUser] = createSignal<CommunitySessionUser | null>(who ? asSession(who) : null);
  const [aliases] = createSignal(setup.aliases ?? []);
  if (who) control.signIn(who);
  else control.signOut();
  const world: World = {
    setup,
    log,
    api,
    control,
    user,
    aliases,
    signIn(next) {
      if (next) {
        control.signIn(next);
        setUser(asSession(next));
      } else {
        control.signOut();
        setUser(null);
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
  restores.push(() => {
    held.length = 0;
    intervals.length = 0;
    zeroes.clear();
  });

  // jsdom has no 2D canvas or Path2D: the pin layer's image is drawn on one that keeps its operations,
  // and its pixels are those operations in words (the trace shows them in addImage).
  replace(
    globalThis,
    'Path2D',
    class {
      constructor(readonly d: string) {}
    },
  );
  replace(HTMLCanvasElement.prototype, 'getContext', function (this: HTMLCanvasElement, kind: string) {
    const ops: string[] = [];
    const op = (s: string) => void ops.push(s);
    const all =
      (name: string) =>
      (...args: unknown[]) =>
        op([name, ...args].join(' '));
    const setter = (name: string) => ({ set: (v: unknown) => op(`${name} ${v}`), configurable: true });
    const ctx = {
      scale: (x: number, y: number) => op(`scale ${x} ${y}`),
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
      getImageData: (x: number, y: number, wd: number, h: number) => ({
        width: wd,
        height: h,
        data: `${kind} ${this.width}x${this.height} at ${x},${y}: ${ops.join('; ')}`,
      }),
    };
    for (const name of ['fillStyle', 'strokeStyle', 'lineWidth', 'globalAlpha', 'font', 'textBaseline', 'textAlign'])
      Object.defineProperty(ctx, name, setter(name));
    return ctx;
  });

  // The router's scroll on navigation (jsdom has none), and the global fetch: the mock's network (the
  // stats page fetches the season's downloads with siteFetch(), counted here).
  replace(window, 'scrollTo', () => {});
  replace(Element.prototype, 'scrollTo', (options?: unknown) => log(`scrollTo ${JSON.stringify(options)}`));
  globalFetches = 0;
  replace(globalThis, 'fetch', (...a: Parameters<ApiFetch>) => {
    globalFetches++;
    return control.fetch(...a);
  });

  // Downloads: logged, with the bytes' count (a zip's, a CSV's).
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

// ─── waiting for the page ───

const tick = () => new Promise<void>((r) => realSetTimeout(r, 0));

/** Waits until no zero-delay timer is on its way, then fires every held timer in turn, until none is left. */
export async function settle(): Promise<void> {
  for (let guard = 0; guard < 500; guard++) {
    for (let k = 0; k < 4; k++) await tick();
    if (zeroes.size) continue;
    const next = held.shift();
    if (!next) return;
    next.fn();
  }
  throw new Error('the page never settled');
}

/**
 * Fires the timers held now, and none that follow: with a latency on the mock's network (a held timer a
 * request), the requests on their way answer, and whatever they lead to is held in its turn.
 */
export function release(): void {
  for (const h of held.splice(0)) h.fn();
}

/** A few macrotasks, without firing a held timer: the page as it is before a delay runs out. */
export async function quietly(): Promise<void> {
  for (let k = 0; k < 4; k++) await tick();
}

/** Fires every interval once (the Season Explorer's play: one step). */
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
