// The mock's control API: who is signed in, what the world holds, what breaks, how slow it is, and
// what it all looks like now. Everything runs on the mock's own clock and seeded source, so the same
// steps give the same answers every time.

import { sendRefresh } from '../auth-refresh';
import type { ApiFetch } from '../fetch';
import { createClock, createRandom, type MockClock } from './clock';
import { issueSession } from './discord';
import { createNetwork, type MockFault, type MockRequestRecord } from './network';
import { CAST, type CastKey, MOCK_EPOCH, MOCK_IDS, type MockSeed, seedState } from './seed';
import { type MockState, type MockUser, snapshotState } from './state';
import type { WorkerEnv } from './worker/env';

export interface MockControlOptions {
  /** The world to start with. Default `'world'`. */
  seed?: MockSeed;
  /** The site's origin: the short links' and the Worker's CORS. */
  origin: string;
  /** The fake Worker's URL. */
  baseUrl: string;
  /** The fake bot's URL. */
  botUrl: string;
  /** The site's Challonge passthrough, absolute. */
  challongeBase: string;
  /** The site's trackers sheet (a Google Sheets link): its CSV export is the mock's trackers sheet. */
  trackersSheet: string;
  /** Where the clock starts. Default MOCK_EPOCH, 2030-03-14T12:00:00Z. */
  startTime?: number;
  /** Let the clock run at real speed from there. Default false: it moves only with `advance`. */
  realTime?: boolean;
  /** The random source's seed. Default 1. */
  randomSeed?: number;
  /** POST /auth/refresh works (the Worker has its client secret). Default true. */
  refreshConfigured?: boolean;
  /** Boards can have the live round (the Worker has its key secret). Default true. */
  liveKeys?: boolean;
  /** A real Worker for the Worker's routes, in the fake's place (the network's `realWorker`). */
  realWorker?: (request: Request) => Promise<Response>;
}

/** A synthetic account to add (`registerUser`). */
export interface MockUserInput {
  /** One of the allowlisted ids not in use; the next free one by default. */
  id?: string;
  username: string;
  global_name?: string | null;
  guilds?: string[];
  guildsScope?: boolean;
  admin?: boolean;
}

/** Who the client is signed in as. */
export interface MockSession {
  userId: string;
  token: string;
  refreshToken: string;
}

export function createMockControl(options: MockControlOptions) {
  const clock: MockClock = createClock(options.startTime ?? MOCK_EPOCH, options.realTime ?? false);
  const random = createRandom(options.randomSeed ?? 1);
  let state: MockState = seedState(options.seed ?? 'world', options.origin, options.baseUrl);
  let session: MockSession | null = null;

  const workerEnv: WorkerEnv = {
    get state() {
      return state;
    },
    clock,
    random,
    origin: options.origin,
    refreshConfigured: options.refreshConfigured ?? true,
    liveKeys: options.liveKeys ?? true,
    botRead: () => Promise.reject(new TypeError('not wired')),
  };
  const botEnv = {
    get state() {
      return state;
    },
    clock,
    random,
  };
  const network = createNetwork({
    state: () => state,
    worker: workerEnv,
    bot: botEnv,
    baseUrl: options.baseUrl,
    botUrl: options.botUrl,
    challongeBase: options.challongeBase,
    origin: options.origin,
    trackersSheet: options.trackersSheet,
    realWorker: options.realWorker,
  });

  /** Guild ids in the mock are never numbers, so none can be mistaken for a real server (D18, D24). */
  function checkGuilds(guilds: readonly string[] | undefined): void {
    const numeric = guilds?.find((g) => /^\d+$/.test(g));
    if (numeric !== undefined) throw new Error(`Mock guild ids aren't numbers: ${numeric}`);
  }

  /** A cast key, a Discord id, or a token, as the user it names. */
  function userOf(who: CastKey | string): MockUser {
    const id = (CAST as Record<string, MockUser>)[who]?.id ?? state.tokens.get(who)?.userId ?? who;
    const user = state.users.get(id);
    if (!user) throw new Error(`No such mock user: ${who}`);
    return user;
  }

  const control = {
    /** The fake network, for what the client doesn't cover: `fetchContractBeacon(c, { fetch: control.fetch })`. */
    fetch: network.fetch as ApiFetch,
    /** The real Worker's own requests (`realWorker`), answered by this world's fakes: Discord, the passthroughs' upstreams, the bot. */
    outbound: network.outbound,
    /** The cast, by key. */
    cast: CAST,
    clock,
    origin: options.origin,
    urls: { worker: options.baseUrl, bot: options.botUrl, challonge: options.challongeBase, trackersSheet: options.trackersSheet },

    // ─── People ───

    /** Add a synthetic account. Its id is one of the seven allowlisted ones (D18), never anything else. */
    registerUser(input: MockUserInput): MockUser {
      const id = input.id ?? MOCK_IDS.find((x) => !state.users.has(x));
      if (!id) throw new Error('All seven synthetic ids (100000000000000001-007) are in use.');
      if (!(MOCK_IDS as readonly string[]).includes(id)) throw new Error(`${id} isn't one of the synthetic ids (100000000000000001-007).`);
      if (state.users.has(id)) throw new Error(`${id} is in use.`);
      checkGuilds(input.guilds);
      const user: MockUser = {
        id,
        username: input.username,
        global_name: input.global_name ?? null,
        avatar: null,
        guilds: [...(input.guilds ?? [])],
        guildsScope: input.guildsScope ?? true,
        admin: input.admin ?? false,
      };
      state.users.set(id, user);
      return structuredClone(user);
    },

    /** Change someone's account: their servers, their scope, whether they moderate. */
    updateUser(who: CastKey | string, patch: Partial<Omit<MockUser, 'id'>>): void {
      checkGuilds(patch.guilds);
      Object.assign(userOf(who), structuredClone(patch));
    },

    /**
     * Sign the client in as someone (a cast key or an id): a fresh Discord session, which the client's
     * `getToken` hands out. `foreignApp`: the token was issued to another Discord app. Returns the token.
     */
    signIn(who: CastKey | string, opts: { foreignApp?: boolean } = {}): string {
      const user = userOf(who);
      const next = issueSession(state, random, user.id, opts.foreignApp ?? false);
      session = { userId: user.id, token: next.accessToken, refreshToken: next.refreshToken };
      return next.accessToken;
    },

    /** A Discord token for someone, without signing the client in (for calls that take a token). */
    tokenFor(who: CastKey | string): string {
      return issueSession(state, random, userOf(who).id).accessToken;
    },

    signOut(): void {
      session = null;
    },

    /** The client's session, or null when signed out. */
    session(): MockSession | null {
      return session ? { ...session } : null;
    },

    /** The session's access token stops working; its refresh token still renews it. */
    expireSession(): void {
      if (!session) return;
      const entry = state.tokens.get(session.token);
      if (entry) entry.valid = false;
    },

    /** The session is revoked at Discord: neither its token nor its refresh token works any more. */
    revokeSession(): void {
      if (!session) return;
      const entry = state.tokens.get(session.token);
      if (entry) entry.valid = false;
      state.refreshTokens.delete(session.refreshToken);
    },

    /** How Discord is doing: its server lists (`unavailable`: the Worker can't tell who's in what) and its token endpoint. */
    discord(status: { guilds?: 'ok' | 'unavailable'; tokens?: 'ok' | 'unreachable' }): void {
      Object.assign(state.discord, status);
    },

    // ─── The world ───

    /** Back to a fresh world (`'world'` by default, or `'empty'`): no faults, no latency, signed out. */
    reset(seed: MockSeed = 'world'): void {
      state = seedState(seed, options.origin, options.baseUrl);
      session = null;
      network.clearFaults();
      network.clearLatency();
      network.clearRequests();
    },

    /**
     * Set a bot game's event feed (empty by default), oldest first: what the Worker's live read
     * pages before it reads the round (`bot GET /v1/guilds/:guild/games/:game/events`).
     */
    setBotEvents(gameId: string, events: { type: string; at?: string }[]): void {
      state.bot.events.set(
        gameId,
        events.map((e, i) => ({ id: `event-${(i + 1).toString(36)}`, type: e.type, at: e.at ?? new Date(clock.now()).toISOString() })),
      );
    },

    /** Change the world directly (seed a board, empty a list): the state the fakes answer from. */
    edit(change: (state: MockState) => void): void {
      change(state);
    },

    // ─── What breaks, and how slowly ───

    /**
     * Answer a route with a fault: an exact route (`'PUT /csvs/me'`, `'bot GET /v1/me'`,
     * `'official GET /rounds/:game'` …), a whole service (`'worker *'`, `'bot *'`), or everything
     * (`'*'`). Until cleared, or for `times` requests.
     */
    fail(route: string, fault: MockFault, opts: { times?: number } = {}): void {
      network.fail(route, fault, opts.times);
    },
    clearFaults(route?: string): void {
      network.clearFaults(route);
    },
    /** Add latency to a route (the same keys as `fail`), or `'never'` answer (until the request is aborted). */
    latency(ms: number | 'never', route = '*'): void {
      network.latency(ms, route);
    },
    clearLatency(): void {
      network.clearLatency();
    },

    /** Move the fakes' clock on (rate limits, bot sessions, key expiry). */
    advance(ms: number): void {
      clock.advance(ms);
    },

    // ─── Reading it ───

    /** The world as plain data. */
    state(): Record<string, unknown> {
      return snapshotState(state);
    },
    /** Every request the network has seen since the last reset. */
    requests(): MockRequestRecord[] {
      return network.requests();
    },
  };

  /** The client's session, as the shell's would be: its token, and a renewal through POST /auth/refresh. */
  const authSession = {
    /** The session's token, or null when signed out (the client's `getToken`). */
    getToken: async (): Promise<string | null> => session?.token ?? null,
    /**
     * Renew after the Worker refused `rejectedToken` (the client's `refresh`): POST /auth/refresh
     * with the session's refresh token. A 400 `invalid_grant` signs out; anything else that isn't
     * a new token is false, to be tried again later (the shell's rules).
     */
    refresh: async (rejectedToken: string): Promise<boolean> => {
      const current = session;
      if (!current || current.token !== rejectedToken) return !!current;
      let res: Response;
      try {
        res = await sendRefresh(network.fetch, options.baseUrl, current.refreshToken, new AbortController().signal);
      } catch {
        return false;
      }
      const body = (await res.json().catch(() => null)) as { access_token?: unknown; refresh_token?: unknown; error?: unknown } | null;
      if (res.ok && typeof body?.access_token === 'string' && typeof body.refresh_token === 'string') {
        if (session === current) session = { ...current, token: body.access_token, refreshToken: body.refresh_token };
        return true;
      }
      // A dead refresh token signs out; anything else is "try again later" (the shell's rule).
      if (res.status === 400 && body?.error === 'invalid_grant' && session === current) session = null;
      return false;
    },
  };

  return Object.assign(control, authSession);
}

export type MockControl = ReturnType<typeof createMockControl>;
