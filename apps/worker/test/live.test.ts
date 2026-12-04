// The live round, through the Worker's entry on an in-memory bucket, with Discord and the TPG bot
// fakes and the colo's cache in memory. Unlike src/leaderboard/live.test.ts (which mocks lib/auth and
// lib/guilds), the caller here is checked by the real auth and server code:
//   - who sees a live round: a member of the game's server, by Discord's answer, and nobody else
//     (no owner or moderator bypass), before the cache or the bot is touched;
//   - the cache's keys: each board's copy is filed under its slug and its setup, so a board never
//     gets another's round (a copied setup, a rename, a reclaimed slug included), and a warm copy is
//     never served to someone the access rule refuses;
//   - paused: with no BOT_API or no LIVE_KEY_SECRET (the preview has neither, D69) the round says
//     paused and no bot is asked;
//   - the bot fake stands in for every bot call: every request the Worker makes is Discord's or the
//     fake's, under the board's own guild and with the board's own key (afterEach checks it).
// The mock's servers are the known ones (no real id, D24); the people are the cast with made-up
// coordinates. Every module is fresh per test, so no token, server list or refresh carries over.
import { livePlayerId } from '@tpg-kit/board/live-feed';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/types';

vi.mock('cellery/servers', () => ({
  TPG_SERVERS: [
    { id: 'guild-a', label: 'SERVER-A', name: 'Server A', aliases: [] },
    { id: 'guild-b', label: 'SERVER-B', name: 'Server B', aliases: [] },
  ],
}));

const OWNER = '100000000000000001';
const HOST = '100000000000000002';
const MEMBER = '100000000000000003';
const OTHER = '100000000000000004';
const MOD = '100000000000000005';
const NO_SCOPE = '100000000000000006';
const BOT = 'https://bot.example.invalid';
const LIVE_CACHE = 'https://tpg-live.invalid/';
const NOW = Date.UTC(2026, 10, 27, 12);
const POSTED = '2026-11-27T11:00:00.000Z';

/** Discord's accounts, by token. The owner of the boards in SERVER-A is in SERVER-B only, unless it's `t-owner-in`. */
const ACCOUNTS: Record<string, { id: string; username: string; guilds: string[]; guildsScope: boolean }> = {
  't-owner': { id: OWNER, username: 'player-a', guilds: ['guild-b'], guildsScope: true },
  't-owner-in': { id: OWNER, username: 'player-a', guilds: ['guild-a'], guildsScope: true },
  't-host': { id: HOST, username: 'player-f', guilds: ['guild-a'], guildsScope: true },
  't-member': { id: MEMBER, username: 'player-b', guilds: ['guild-a'], guildsScope: true },
  't-other': { id: OTHER, username: 'player-c', guilds: ['guild-b'], guildsScope: true },
  't-mod': { id: MOD, username: 'player-d', guilds: ['guild-b'], guildsScope: true },
  't-no-scope': { id: NO_SCOPE, username: 'player-e', guilds: ['guild-a'], guildsScope: false },
};

/** The bot's games: each its own season, round, key and posts (made-up coordinates). */
const GAMES = {
  'game-a': { season: 'season-a', round: 'round-a', title: 'Round A', key: 'tpgb_key_for_game_a', at: { lat: 12.5, lon: -45.25 } },
  'game-b': { season: 'season-b', round: 'round-b', title: 'Round B', key: 'tpgb_key_for_game_b', at: { lat: -33.75, lon: 151.5 } },
  'game-c': { season: 'season-c', round: 'round-c', title: 'Round C', key: 'tpgb_key_for_game_c', at: { lat: 60.125, lon: 10.5 } },
} as const;
type Game = keyof typeof GAMES;

const salt = (text: string) => Buffer.from(`board-salt-${text}-padding`).toString('base64url');
const setupFor = (game: Game, guildId = 'guild-a') => ({ guildId, gameId: game, seasonId: GAMES[game].season, key: GAMES[game].key, salt: salt(game) });

let discord: 'ok' | 'down';
/** Every request the Worker made of its own. */
let asked: { url: string; auth: string | null; redirect?: RequestInit['redirect'] }[];
/** One event per game, so a check after the first read finds nothing new. */
let events: Record<string, { id: string; action: string }[]>;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function bot(url: URL, auth: string | null): Response {
  const m = /^\/v1\/guilds\/([^/]+)(\/.*)$/.exec(url.pathname);
  if (!m) return json(404, {});
  const [, guild, path] = m;
  const game = (Object.keys(GAMES) as Game[]).find((g) => path.includes(g) || path.includes(GAMES[g].season) || path.includes(GAMES[g].round));
  if (!game || guild !== 'guild-a') return json(404, {});
  const g = GAMES[game];
  if (auth !== `Bearer ${g.key}`) return json(401, { error: 'bad key' });
  if (path === `/games/${game}/events`) {
    const after = url.searchParams.get('after');
    const list = events[game].filter((e) => !after || e.id > after);
    return json(200, { events: list, cursor: list.at(-1)?.id ?? after });
  }
  if (path === `/seasons/${g.season}`) return json(200, { rounds: [{ id: g.round, ordinal: 1, status: 'open' }] });
  if (path === `/rounds/${g.round}`) return json(200, { status: 'open', title: g.title, closes_at: null, targets: [] });
  if (path === `/rounds/${g.round}/submissions`) {
    const author = { discordUserId: MEMBER, username: 'player-b', globalName: null, nick: null };
    return json(200, {
      submissions: [
        {
          status: 'seen',
          postedAt: POSTED,
          timing: 'on_time',
          author,
          entries: [{ id: `entry-${game}`, effective: { ...g.at, player: null }, observedName: null }],
        },
      ],
      nextCursor: null,
    });
  }
  return json(404, {});
}

async function outside(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const auth = new Headers(init?.headers).get('Authorization');
  asked.push({ url: url.href, auth, redirect: init?.redirect });
  if (url.origin === BOT) return bot(url, auth);
  const account = ACCOUNTS[auth?.replace(/^Bearer /, '') ?? ''];
  if (url.href === 'https://discord.com/api/users/@me') {
    return account ? json(200, { id: account.id, username: account.username, global_name: null, avatar: null }) : json(401, { message: '401: Unauthorized' });
  }
  if (url.href === 'https://discord.com/api/users/@me/guilds?limit=200') {
    if (discord === 'down') return json(503, { message: 'Service Unavailable' });
    if (!account) return json(401, { message: '401: Unauthorized' });
    if (!account.guildsScope) return json(403, { message: 'Missing Access' });
    return json(
      200,
      account.guilds.map((id) => ({ id, name: id })),
    );
  }
  throw new Error(`nothing else is asked: ${url.href}`);
}

/** The colo's Cache API, in memory: entries by URL, kept for their max-age. */
function fakeCache() {
  const store = new Map<string, { body: string; expires: number }>();
  const keyOf = (key: RequestInfo | URL) => (key instanceof Request ? key.url : String(key));
  return {
    store,
    async match(key: RequestInfo | URL) {
      const hit = store.get(keyOf(key));
      return hit && hit.expires > Date.now() ? new Response(hit.body) : undefined;
    },
    async put(key: RequestInfo | URL, res: Response) {
      const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get('Cache-Control') ?? '')?.[1] ?? 0);
      store.set(keyOf(key), { body: await res.text(), expires: Date.now() + maxAge * 1000 });
    },
  };
}

function memoryBucket(initial: Record<string, unknown>) {
  const store = new Map<string, string>();
  for (const [key, value] of Object.entries(initial)) store.set(key, typeof value === 'string' ? value : JSON.stringify(value));
  return {
    store,
    async get(key: string) {
      const body = store.get(key);
      return body === undefined ? null : { body, text: async () => body, json: async () => JSON.parse(body) };
    },
    async head(key: string) {
      return store.has(key) ? { key } : null;
    },
    async put(key: string, value: string) {
      store.set(key, value);
      return {};
    },
    async delete(keys: string | string[]) {
      for (const key of ([] as string[]).concat(keys)) store.delete(key);
    },
    async list({ prefix = '' }: { prefix?: string } = {}) {
      const keys = [...store.keys()].filter((k) => k.startsWith(prefix)).sort();
      return { objects: keys.map((key) => ({ key })), truncated: false };
    },
  };
}

function meta(slug: string, owner: string, extra: Record<string, unknown> = {}) {
  return {
    schema_version: 1,
    slug,
    discord_id: owner,
    display_name: 'player-a',
    title: slug,
    status: 'live',
    round_count: 1,
    competitor_count: 2,
    created_ms: Date.UTC(2026, 10, 1),
    last_updated_ms: Date.UTC(2026, 10, 1),
    visibility: 'public',
    server: 'SERVER-A',
    ...extra,
  };
}

const board = (slug: string, owner = OWNER, extra: Record<string, unknown> = {}) => ({
  [`leaderboards/${slug}.meta.json`]: meta(slug, owner, extra),
  [`leaderboards/${slug}.json`]: `{"title":"${slug}","rounds":[]}`,
});

let worker: typeof import('../src/index').default;
let r2: ReturnType<typeof memoryBucket>;
let cache: ReturnType<typeof fakeCache>;
let env: Env;

function world(objects: Record<string, unknown>) {
  r2 = memoryBucket(objects);
  env = { CSV_BUCKET: r2, ADMIN_DISCORD_IDS: MOD, LIVE_KEY_SECRET: 'test-live-key-secret', BOT_API: `${BOT}/` } as unknown as Env;
}

async function call(method: string, path: string, token?: string, body?: unknown) {
  const res = await worker.fetch(
    new Request(`https://api.example.invalid${path}`, {
      method,
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    env,
  );
  const text = res.status === 204 ? '' : await res.text();
  return { status: res.status, text, cacheControl: res.headers.get('Cache-Control') };
}

/** GET a board's live round: its feed, or "<status> <code>". */
async function live(slug: string, token?: string) {
  const res = await call('GET', `/leaderboards/${slug}/live`, token);
  expect(res.cacheControl).toBe('no-store, max-age=0');
  if (res.status === 200)
    return JSON.parse(res.text) as { asOf: number; round: { id: string; title: string; posts: { player: string | null }[] } | null; paused?: string };
  try {
    return `${res.status} ${(JSON.parse(res.text) as { code: string }).code}`;
  } catch {
    return `${res.status}`;
  }
}

async function setLive(slug: string, setup: Record<string, unknown>, token = 't-owner') {
  return (await call('PUT', `/leaderboards/${slug}/live`, token, setup)).status;
}

const botAsked = () => asked.filter((r) => r.url.startsWith(BOT));
const liveKeys = () => [...cache.store.keys()].filter((k) => k.startsWith(LIVE_CACHE)).sort();
const sealed = (slug: string) => JSON.parse(r2.store.get(`leaderboards/${slug}.live.json`)!) as { iv: string; sealed: string };

/** The feed a game's round gives a board with that game's salt. */
async function feedOf(game: Game, asOf = NOW) {
  const g = GAMES[game];
  return {
    asOf,
    round: {
      id: g.round,
      title: g.title,
      status: 'open',
      closesAt: null,
      targets: [],
      posts: [{ id: `entry-${game}`, player: await livePlayerId(MEMBER, salt(game)), name: 'player-b', ...g.at, at: POSTED, verified: false, late: false }],
    },
  };
}

beforeEach(async () => {
  discord = 'ok';
  asked = [];
  events = {
    'game-a': [{ id: 'ev-1', action: 'round.open' }],
    'game-b': [{ id: 'ev-1', action: 'round.open' }],
    'game-c': [{ id: 'ev-1', action: 'round.open' }],
  };
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.stubGlobal('fetch', vi.fn(outside));
  cache = fakeCache();
  vi.stubGlobal('caches', { default: cache });
  vi.resetModules();
  worker = (await import('../src/index')).default;
});

afterEach(() => {
  // The bot fake stands in for every bot call: nothing went anywhere but Discord's API and the fake,
  // and every bot call was under the board's guild, with a key, never following a redirect.
  expect(asked.filter((r) => !r.url.startsWith('https://discord.com/api/') && !r.url.startsWith(`${BOT}/v1/guilds/guild-a/`))).toEqual([]);
  for (const r of botAsked()) expect(r.auth?.startsWith('Bearer tpgb_') && r.redirect === 'manual').toBe(true);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('who sees a live round', () => {
  beforeEach(async () => {
    world({ ...board('spring-cup'), ...board('hidden-cup', OWNER, { visibility: 'private' }) });
    expect(await setLive('spring-cup', setupFor('game-a'))).toBe(204);
    expect(await setLive('hidden-cup', setupFor('game-b'))).toBe(204);
  });

  it("serves a member of the game's server, as Discord says, with the round the bot has", async () => {
    expect(await live('spring-cup', 't-member')).toEqual(await feedOf('game-a'));
    expect(botAsked().every((r) => r.auth === `Bearer ${GAMES['game-a'].key}`)).toBe(true);
  });

  it('refuses everyone else, the owner and the moderators included, and asks the bot nothing', async () => {
    expect(await live('spring-cup')).toBe('401 sign_in');
    expect(await live('spring-cup', 't-nobody')).toBe('401 sign_in');
    expect(await live('spring-cup', 't-other')).toBe('403 not_member');
    expect(await live('spring-cup', 't-owner')).toBe('403 not_member');
    expect(await live('spring-cup', 't-mod')).toBe('403 not_member');
    expect(await live('spring-cup', 't-no-scope')).toBe('403 reconnect');
    expect(botAsked()).toEqual([]);
    expect(liveKeys()).toEqual([]);
    expect(await live('spring-cup', 't-owner-in')).toEqual(await feedOf('game-a'));
  });

  it("says try again when Discord can't say, and asks the bot nothing", async () => {
    discord = 'down';
    expect(await live('spring-cup', 't-member')).toBe('503 unavailable');
    expect(botAsked()).toEqual([]);
  });

  it("goes by the board's visibility first: a private board is a 404, for a member too", async () => {
    expect(await live('hidden-cup', 't-member')).toBe('404');
    expect(await live('hidden-cup', 't-owner-in')).toEqual(await feedOf('game-b'));
    // its owner, outside the game's server: no owner bypass
    expect(await live('hidden-cup', 't-owner')).toBe('403 not_member');
  });

  it('refuses a board since republished to another server, whoever asks', async () => {
    r2.store.set('leaderboards/spring-cup.meta.json', JSON.stringify(meta('spring-cup', OWNER, { server: 'SERVER-B' })));
    expect(await live('spring-cup', 't-member')).toBe('403 not_member');
    expect(await live('spring-cup', 't-other')).toBe('403 not_member');
    expect(botAsked()).toEqual([]);
  });
});

describe("the cache's keys", () => {
  beforeEach(async () => {
    world({ ...board('spring-cup'), ...board('summer-cup'), ...board('copy-cup') });
    expect(await setLive('spring-cup', setupFor('game-a'))).toBe(204);
    expect(await setLive('summer-cup', setupFor('game-b'))).toBe(204);
  });

  it("files each board's copy under its slug and its setup, and gives each board its own round", async () => {
    expect(await live('spring-cup', 't-member')).toEqual(await feedOf('game-a'));
    expect(await live('summer-cup', 't-member')).toEqual(await feedOf('game-b'));
    expect(liveKeys()).toEqual([`${LIVE_CACHE}spring-cup/${sealed('spring-cup').iv}`, `${LIVE_CACHE}summer-cup/${sealed('summer-cup').iv}`]);

    // Within 45 s each read is the board's own copy, and the bot isn't asked.
    const before = botAsked().length;
    vi.setSystemTime(NOW + 30_000);
    expect(await live('summer-cup', 't-member')).toEqual(await feedOf('game-b'));
    expect(await live('spring-cup', 't-member')).toEqual(await feedOf('game-a'));
    expect(botAsked().length).toBe(before);
  });

  it("never serves a board another's copy, even with the very same setup copied byte for byte", async () => {
    expect(await live('spring-cup', 't-member')).toEqual(await feedOf('game-a'));
    r2.store.set('leaderboards/copy-cup.live.json', r2.store.get('leaderboards/spring-cup.live.json')!);
    const before = botAsked().length;
    expect(await live('copy-cup', 't-member')).toEqual(await feedOf('game-a'));
    expect(botAsked().length).toBeGreaterThan(before);
    expect(liveKeys()).toEqual([`${LIVE_CACHE}copy-cup/${sealed('spring-cup').iv}`, `${LIVE_CACHE}spring-cup/${sealed('spring-cup').iv}`]);
  });

  it('never serves a warm copy to someone the access rule refuses', async () => {
    expect(await live('spring-cup', 't-member')).toEqual(await feedOf('game-a'));
    const before = { bot: botAsked().length, keys: liveKeys() };
    for (const token of [undefined, 't-nobody', 't-other', 't-owner', 't-mod', 't-no-scope']) {
      const answer = await live('spring-cup', token);
      expect(typeof answer).toBe('string');
      expect(String(answer)).toMatch(/^40[13] /);
    }
    expect(await live('copy-cup', 't-member')).toBe('404');
    expect(botAsked().length).toBe(before.bot);
    expect(liveKeys()).toEqual(before.keys);
  });

  it('reads a renamed board afresh under its new slug, and its old slug serves nothing', async () => {
    expect(await live('spring-cup', 't-member')).toEqual(await feedOf('game-a'));
    expect((await call('POST', '/leaderboards/spring-cup/rename', 't-owner', { new_slug: 'renamed-cup' })).status).toBe(200);
    const before = botAsked().length;
    expect(await live('renamed-cup', 't-member')).toEqual(await feedOf('game-a'));
    expect(botAsked().length).toBeGreaterThan(before);
    expect(await live('spring-cup', 't-member')).toBe('404');
    expect(liveKeys()).toContain(`${LIVE_CACHE}renamed-cup/${sealed('renamed-cup').iv}`);
  });

  it("gives a slug someone else reclaims their own round, never the old board's copy", async () => {
    expect(await live('spring-cup', 't-member')).toEqual(await feedOf('game-a'));
    expect((await call('DELETE', '/leaderboards/spring-cup', 't-owner')).status).toBe(204);
    expect(await live('spring-cup', 't-member')).toBe('404');
    for (const [key, value] of Object.entries(board('spring-cup', HOST))) r2.store.set(key, typeof value === 'string' ? value : JSON.stringify(value));
    expect(await live('spring-cup', 't-member')).toBe('404');
    expect(await setLive('spring-cup', setupFor('game-c'), 't-host')).toBe(204);
    expect(await live('spring-cup', 't-member')).toEqual(await feedOf('game-c'));
  });

  it('keeps no key or salt in the cache, only the contract', async () => {
    await live('spring-cup', 't-member');
    const [entry] = liveKeys().map((k) => cache.store.get(k)!.body);
    for (const secret of [GAMES['game-a'].key, salt('game-a'), sealed('spring-cup').sealed, MEMBER]) expect(entry).not.toContain(secret);
  });
});

describe('paused, without the bot or the secret', () => {
  beforeEach(async () => {
    world(board('spring-cup'));
    expect(await setLive('spring-cup', setupFor('game-a'))).toBe(204);
  });

  it('says paused: bot with no BOT_API, and asks no bot', async () => {
    delete env.BOT_API;
    expect(await live('spring-cup', 't-member')).toEqual({ asOf: NOW, round: null, paused: 'bot' });
    expect(botAsked()).toEqual([]);
  });

  it('says paused: bot with no LIVE_KEY_SECRET, asks no bot, and refuses a new setup', async () => {
    delete env.LIVE_KEY_SECRET;
    expect(await live('spring-cup', 't-member')).toEqual({ asOf: NOW, round: null, paused: 'bot' });
    const before = r2.store.get('leaderboards/spring-cup.live.json');
    expect(await setLive('spring-cup', setupFor('game-b'))).toBe(503);
    expect(r2.store.get('leaderboards/spring-cup.live.json')).toBe(before);
    expect(botAsked()).toEqual([]);
  });

  it("says paused on the preview's settings (read only, no secrets, no bot), and takes no setup", async () => {
    for (const k of ['LIVE_KEY_SECRET', 'BOT_API', 'ADMIN_DISCORD_IDS'] as const) delete env[k];
    env.READ_ONLY = '1';
    expect(await live('spring-cup', 't-member')).toEqual({ asOf: NOW, round: null, paused: 'bot' });
    expect(await live('spring-cup', 't-other')).toBe('403 not_member');
    expect(await setLive('spring-cup', setupFor('game-b'))).toBe(403);
    expect((await call('DELETE', '/leaderboards/spring-cup/live', 't-owner')).status).toBe(403);
    expect(botAsked()).toEqual([]);
  });

  it('reads the bot again once BOT_API is back', async () => {
    delete env.BOT_API;
    expect((await live('spring-cup', 't-member')) as object).toMatchObject({ paused: 'bot' });
    env.BOT_API = BOT;
    vi.setSystemTime(NOW + 46_000);
    expect(await live('spring-cup', 't-member')).toEqual(await feedOf('game-a', NOW + 46_000));
  });
});
