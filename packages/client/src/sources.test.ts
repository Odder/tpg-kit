// The games, bot, tournaments, World Cup and seasons namespaces' own behaviour: what they're built
// from (the passthroughs, the bot's URL, the Games cache, the directory's storage, the server
// labels) and what's one per client. What each call sends and gives back is
// sources.golden.test.ts's (pinned to the recording, and to the Worker's R2 routes).
import * as browserCaches from '@tpg-kit/browser/caches';
import { getColor } from '@tpg-kit/base';
import { describe, expect, it } from 'vitest';
import { type ApiFetch, BotApiError, createApiClient, type DirectoryStorage, type GamesCache } from './index';

const session = { getToken: async () => 'tok-a', refresh: async () => true };
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const BASE = 'https://api.example.invalid';

/** A fetch that records each call's URL and argument count, and answers from `answer`. */
function recorder(answer: (url: string) => Response = () => json([])) {
  const calls: { url: string; argc: number; self: unknown }[] = [];
  const fetch = function (this: unknown, ...args: [string, RequestInit?]) {
    calls.push({ url: args[0], argc: args.length, self: this });
    return Promise.resolve(answer(args[0]));
  } as ApiFetch;
  return { calls, fetch };
}

describe('the games, bot, tournaments, World Cup and seasons namespaces', () => {
  it('call fetch as a plain function: the official sheet with one argument, everything else with two', async () => {
    const { calls, fetch } = recorder((url) => (url.endsWith('/v1/auth/discord-token') ? json({ token: 't', expiresIn: 3600 }) : json({})));
    const api = createApiClient({ baseUrl: BASE, fetch, botUrl: 'https://bot.example.invalid', ...session });
    await api.games.fetchGames().catch(() => undefined);
    await api.games.loadSheetSeason(1, 2).catch(() => undefined);
    await api.bot.me();
    await api.tournaments.fetchTournament('cup-a').catch(() => undefined);
    await api.worldcup.fetchConfig().catch(() => undefined);
    await api.seasons.load('season-a');
    expect(calls.map((c) => c.self)).toEqual(calls.map(() => undefined));
    // the official sheet is read with fetch(url): one argument
    expect(calls.filter((c) => c.url.includes('/sheets/')).map((c) => c.argc)).toEqual([1]);
    expect(calls.filter((c) => !c.url.includes('/sheets/')).every((c) => c.argc === 2)).toBe(true);
  });

  it("reads the official API and its sheets through the Worker, and Challonge through the site's own Pages Function", async () => {
    const { calls, fetch } = recorder();
    const api = createApiClient({ baseUrl: `${BASE}/`, fetch, ...session });
    await api.games.fetchGames();
    await api.games.loadSheetSeason(1, 2).catch(() => undefined);
    await api.tournaments.fetchTournament('cup-a').catch(() => undefined);
    expect(calls.map((c) => c.url.replace(/\?_=\d+$/, '?_=…').replace(/sheets\/.*$/, 'sheets/…'))).toEqual([
      `${BASE}/official/games`,
      `${BASE}/sheets/…`,
      `${BASE}/official/players`,
      '/challonge/cup-a?_=…',
    ]);
  });

  it('reads them where the site says instead (the dev server has its proxies)', async () => {
    const { calls, fetch } = recorder();
    const api = createApiClient({
      baseUrl: BASE,
      fetch,
      officialBase: '/tpg-official',
      sheetsBase: '/tpg-sheets',
      challongeBase: '/tpg-challonge',
      ...session,
    });
    await api.games.fetchRounds(1);
    await api.games.loadSheetSeason(1, 2).catch(() => undefined);
    await api.tournaments.fetchTournament('cup-a').catch(() => undefined);
    expect(calls.map((c) => c.url.split('?')[0].replace(/sheets\/.*$/, 'sheets/…'))).toEqual([
      '/tpg-official/rounds/1',
      '/tpg-sheets/…',
      '/tpg-official/players',
      '/tpg-challonge/cup-a',
    ]);
  });

  it("can't reach a bot when the site has none, and sends nothing", async () => {
    const { calls, fetch } = recorder();
    const api = createApiClient({ baseUrl: BASE, fetch, ...session });
    const e = await api.bot.me().catch((err: unknown) => err);
    expect(e).toBeInstanceOf(BotApiError);
    expect(e).toMatchObject({ status: 0, code: 'offline', message: "I can't reach the TPG bot right now. I'll keep trying." });
    expect(calls).toEqual([]);
    expect(api.bot.baseUrl).toBe('');
  });

  it('gives each client its own bot session', async () => {
    let n = 0;
    const { calls, fetch } = recorder((url) =>
      url.endsWith('/v1/auth/discord-token') ? json({ token: `bot-${++n}`, expiresIn: 3600 }) : json({ userId: 'user-a', servers: [] }),
    );
    const options = { baseUrl: BASE, fetch, botUrl: 'https://bot.example.invalid/', ...session };
    const a = createApiClient(options);
    const b = createApiClient(options);
    await a.bot.me();
    await a.bot.me();
    await b.bot.me();
    b.bot.forgetSession();
    await a.bot.me();
    await b.bot.me();
    expect(a.bot.baseUrl).toBe('https://bot.example.invalid');
    expect(calls.map((c) => c.url.replace('https://bot.example.invalid', ''))).toEqual([
      '/v1/auth/discord-token',
      '/v1/me',
      '/v1/me', // a: one exchange, kept
      '/v1/auth/discord-token',
      '/v1/me', // b: its own
      '/v1/me', // a: still its own, after b forgot
      '/v1/auth/discord-token',
      '/v1/me', // b: forgotten, so a new one
    ]);
  });

  it('reads every time without a Games cache', async () => {
    const { calls, fetch } = recorder();
    const api = createApiClient({ baseUrl: BASE, fetch, ...session });
    await api.games.fetchGames();
    await api.games.fetchGames();
    expect(calls).toHaveLength(2);
  });

  it("takes @tpg-kit/browser/caches as it is, as the Games cache, under the 'games' key", async () => {
    const gamesCache: GamesCache = browserCaches;
    const { calls, fetch } = recorder(() => json([{ id: 1, name: 'game-1' }]));
    const api = createApiClient({ baseUrl: BASE, fetch, gamesCache, ...session });
    const first = await api.games.fetchGames();
    expect(await api.games.fetchGames()).toBe(first);
    expect(calls).toHaveLength(1);
    api.games.invalidateGamesCache('games');
    await api.games.fetchGames();
    expect(calls).toHaveLength(2);
    browserCaches.invalidate('games');
  });

  it("keeps the directory's last good answer in the storage it's given, and nowhere without one", async () => {
    const entry = { slug: 'cup-a', title: 'Cup A', status: 'live', round_count: 1, competitor_count: 2, last_updated_ms: 0, server: 'ALPHA' };
    const { fetch } = recorder(() => json([entry]));
    const items = new Map<string, string>();
    const storage: DirectoryStorage = { getItem: (k) => items.get(k) ?? null, setItem: (k, v) => void items.set(k, v) };
    const kept = createApiClient({ baseUrl: BASE, fetch, storage, ...session });
    const boards = await kept.games.fetchCommunityBoards();
    expect([...items.keys()]).toEqual(['tpg_games_directory_cache']);
    expect(kept.games.cachedCommunityBoards()).toEqual(boards);

    const none = createApiClient({ baseUrl: BASE, fetch, ...session });
    await none.games.fetchCommunityBoards();
    // nothing kept: the first-visit list of boards that predate the directory
    expect(none.games.cachedCommunityBoards().map((b) => b.format)).toEqual(['Gauntlet', 'Standard', 'Standard', 'Standard', 'Standard']);
  });

  it("labels a board's server as stored (trimmed) with no registry, or as the site's registry says", async () => {
    const entries = [
      { slug: 'a', title: 'A', status: 'live', round_count: 1, competitor_count: 2, last_updated_ms: 0, server: '  alpha-cord ' },
      { slug: 'b', title: 'B', status: 'live', round_count: 1, competitor_count: 2, last_updated_ms: 0, server: '' },
    ];
    const { fetch } = recorder(() => json(entries));
    const plain = await createApiClient({ baseUrl: BASE, fetch, ...session }).games.fetchCommunityBoards();
    expect(plain.map((b) => b.server)).toEqual(['alpha-cord', undefined]);
    const serverLabel = (v: string | null | undefined) => (v?.trim() === 'alpha-cord' ? 'ALPHA' : v?.trim() || undefined);
    const labelled = await createApiClient({ baseUrl: BASE, fetch, serverLabel, ...session }).games.fetchCommunityBoards();
    expect(labelled.map((b) => b.server)).toEqual(['ALPHA', undefined]);
    // no colour of its own: the palette's, by position (@tpg-kit/base)
    expect(labelled.map((b) => b.accent)).toEqual([getColor(0), getColor(1)]);
  });

  it('warms the Games data once per client', async () => {
    const { calls, fetch } = recorder();
    const a = createApiClient({ baseUrl: BASE, fetch, ...session });
    const b = createApiClient({ baseUrl: BASE, fetch, ...session });
    a.games.prefetchGamesData();
    a.games.prefetchGamesData();
    b.games.prefetchGamesData();
    for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
    expect(calls.filter((c) => c.url.endsWith('/official/games'))).toHaveLength(2);
  });

  it("asks the Worker's R2 routes, and reads their answers so", async () => {
    const answers: Record<string, Response> = {
      [`${BASE}/tournaments/cup%20a.json`]: new Response('Not found', { status: 404 }),
      [`${BASE}/worldcup/config`]: json({ pageUrl: 'https://cup.example.invalid/', csvUrl: 'https://cup.example.invalid/s.csv', organiser: 'organiser-a' }),
      [`${BASE}/seasons/season%20a.json`]: new Response('Not found', { status: 404 }),
      [`${BASE}/seasons/season-b.json`]: new Response('Internal error', { status: 500 }),
      [`${BASE}/seasons/season-b/files.json`]: json({ files: [{ name: 'a b.csv' }, { name: 'README.md' }, { name: 'season-b.json' }, { name: 'x.txt' }] }),
      [`${BASE}/seasons/season%20a/files.json`]: new Response('Not found', { status: 404 }),
    };
    const urls: string[] = [];
    const api = createApiClient({ baseUrl: `${BASE}/`, fetch: async (url) => (urls.push(url), answers[url].clone()), ...session });
    expect(await api.tournaments.loadSnapshot('cup a')).toBeNull();
    expect(await api.worldcup.fetchConfig()).toEqual({
      pageUrl: 'https://cup.example.invalid/',
      csvUrl: 'https://cup.example.invalid/s.csv',
      organiser: 'organiser-a',
    });
    await expect(api.seasons.load('season a')).rejects.toThrow('Unknown season: season a');
    await expect(api.seasons.load('season-b')).rejects.toThrow('Season load failed: 500');
    expect((await api.seasons.downloads('season-b')).map((f) => f.url)).toEqual([
      `${BASE}/seasons/season-b/files/a%20b.csv`,
      `${BASE}/seasons/season-b/files/README.md`,
      `${BASE}/seasons/season-b.json`,
    ]);
    expect(await api.seasons.downloads('season a')).toEqual([]);
    expect(api.seasons.kmlUrl('season a')).toBe(`${BASE}/seasons/season%20a.kml`);
    expect(urls).toEqual(Object.keys(answers));
  });

  it('reads the R2 data from the Worker, unauthenticated: it is public', async () => {
    const inits: (RequestInit | undefined)[] = [];
    const fetch: ApiFetch = async (_url, init) => {
      inits.push(init);
      return new Response('Not found', { status: 404 });
    };
    const api = createApiClient({ baseUrl: BASE, fetch, ...session });
    await api.tournaments.loadSnapshot('cup-a');
    await api.worldcup.fetchConfig().catch(() => undefined);
    await api.seasons.load('season-a').catch(() => undefined);
    await api.seasons.downloads('season-a');
    expect(inits).toEqual([{ credentials: 'omit' }, { credentials: 'omit' }, { credentials: 'omit' }, { credentials: 'omit' }]);
  });
});
