// The site's API client and how it meets the session (D47): one client per site, built at the
// install, with the session bound late (getToken = ensureFreshToken, refresh = refreshAccessToken).
// - On the Worker: what createApiClient is given, and withAuth's 401 retry through the session's
//   refresh (the Web Lock, POST /auth/refresh with the stored refresh token, the call made again),
//   on a recording fetch.
// - On the mock: the client contract suite's withAuth and auth-refresh scenarios (D40,
//   packages/client/src/contract.test-utils.ts) through the shell's session, with the same outcomes
//   and the same requests as the suite's script, plus the renewal the shell's session sends.
// - siteFetch(), the site's fetch for what a page asks beside the client: on the Worker the global
//   fetch at each call; on a mock site the mock's network (its fake Worker and relays), never the
//   global fetch.
import * as caches from '@tpg-kit/browser/caches';
import { CAST, DRAND_ROUNDS, MOCK_CONTRACT_CODE, MOCK_SERVERS } from '@tpg-kit/client/mock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type ActContext, type Arranger, BASE, expected, outcomeOf, type Scenario, scenarios, SITE } from '../../../../packages/client/src/contract.test-utils';
import type { MockBackend } from '../auth/mock-discord';

const created = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock('@tpg-kit/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tpg-kit/client')>();
  return {
    ...actual,
    createApiClient: (options: Parameters<typeof actual.createApiClient>[0]) => {
      created.push(options as unknown as Record<string, unknown>);
      return actual.createApiClient(options);
    },
  };
});

const KEY = 'tpg_community_session';
const WORKER = 'https://api.example.invalid';
const T0 = Date.UTC(2026, 9, 15, 12, 0, 0);
const WEEK = 604800 * 1000;
const store = new Map<string, string>();
const seen: string[] = [];

function fakeLocks() {
  const tails = new Map<string, Promise<unknown>>();
  return {
    request<T>(name: string, fn: () => Promise<T>): Promise<T> {
      seen.push(`lock ${name}`);
      const run = (tails.get(name) ?? Promise.resolve()).then(fn);
      tails.set(
        name,
        run.catch(() => {}),
      );
      return run;
    },
  };
}

beforeEach(() => {
  created.length = 0;
  seen.length = 0;
  store.clear();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(T0);
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  vi.stubGlobal('window', { setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms), addEventListener: () => {}, location: { origin: SITE } });
  vi.stubGlobal('navigator', { locks: fakeLocks() });
  vi.resetModules();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const seed = (token: string, refreshToken: string, expiresAt: number) =>
  store.set(
    KEY,
    JSON.stringify({
      token,
      refreshToken,
      expiresAt,
      user: { discord_id: '42', username: 'player-a', global_name: null, avatar: null },
      guilds: [],
      guildsFetchedAt: T0,
    }),
  );

/** A recording fetch: each request as `METHOD url bearer body`, answered from a list. */
function recordingFetch(answers: Response[]) {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const auth = (init?.headers as Record<string, string> | undefined)?.Authorization ?? '-';
    seen.push(`${init?.method ?? 'GET'} ${url} ${auth} ${typeof init?.body === 'string' ? init.body : '-'}`);
    const next = answers.shift();
    if (!next) throw new TypeError('Failed to fetch');
    return next;
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('siteApi', () => {
  it('throws before the site is installed', async () => {
    const { siteApi } = await import('./index');
    expect(() => siteApi()).toThrow('@tpg-kit/shell/api: no site is installed yet (installSite, which ShellApp calls).');
  });

  it('is the one client the install built', async () => {
    const { startSiteAuth } = await import('../auth/start');
    const { siteApi } = await import('./index');
    const { api } = startSiteAuth({ backend: { kind: 'worker', url: WORKER, discordClientId: 'test-client-id' } });
    expect(siteApi()).toBe(api);
    expect(siteApi()).toBe(siteApi());
    expect(created).toHaveLength(1);
  });
});

describe("siteOrigin: the site's origin, beside the client (the host store's announcements)", () => {
  it('throws before the site is installed', async () => {
    const { siteOrigin } = await import('./index');
    expect(() => siteOrigin()).toThrow('@tpg-kit/shell/api: no site is installed yet (installSite, which ShellApp calls).');
  });

  it('is site.origin on the Worker and on a mock site, and null where the site has none', async () => {
    const { startSiteAuth } = await import('../auth/start');
    const { siteOrigin } = await import('./index');
    startSiteAuth({ backend: { kind: 'worker', url: WORKER, discordClientId: 'test-client-id' }, origin: 'https://tools.example.invalid' });
    expect(siteOrigin()).toBe('https://tools.example.invalid');
    startSiteAuth({ backend: { kind: 'mock' }, servers: MOCK_SERVERS, origin: 'https://mock.example.invalid' });
    expect(siteOrigin()).toBe('https://mock.example.invalid');
    startSiteAuth({ backend: { kind: 'worker', url: WORKER, discordClientId: 'test-client-id' } });
    expect(siteOrigin()).toBeNull();
  });
});

describe("siteFetch: the site's fetch, for what a page asks beside the client (the drand relays)", () => {
  it('throws before the site is installed', async () => {
    const { siteFetch } = await import('./index');
    expect(() => siteFetch()).toThrow('@tpg-kit/shell/api: no site is installed yet (installSite, which ShellApp calls).');
  });

  it('on the Worker: the global fetch, looked up at each call, with the arguments the caller gave', async () => {
    const { startSiteAuth } = await import('../auth/start');
    const { siteFetch } = await import('./index');
    startSiteAuth({ backend: { kind: 'worker', url: WORKER, discordClientId: 'test-client-id' } });
    // installed after the site: the one asked is the one there at the call
    const later = vi.fn(async () => new Response('from the network'));
    vi.stubGlobal('fetch', later);
    expect(await (await siteFetch()('https://relay.example.invalid/v2/x')).text()).toBe('from the network');
    await siteFetch()('https://relay.example.invalid/v2/y', { method: 'HEAD' });
    expect(later.mock.calls).toEqual([
      ['https://relay.example.invalid/v2/x', undefined],
      ['https://relay.example.invalid/v2/y', { method: 'HEAD' }],
    ]);
  });

  it("on a mock site: the mock's network. Its fake relays answer the mock's draw, a URL nobody there owns fails, and the global fetch is never asked", async () => {
    vi.useRealTimers();
    const real = vi.fn(async () => new Response('from the real network'));
    vi.stubGlobal('fetch', real);
    const { startSiteAuth } = await import('../auth/start');
    const { siteFetch } = await import('./index');
    const { mock } = startSiteAuth({ backend: { kind: 'mock' }, servers: MOCK_SERVERS });
    // asked before the mock has loaded: it waits for it
    const early = siteFetch()(`${WORKER}/fairdraw/${MOCK_CONTRACT_CODE}`);
    const { control, module } = (await mock) as MockBackend;
    expect((await early).status).toBe(200);
    const { beacon } = module.mockContract();
    const [{ round, signature }] = DRAND_ROUNDS;
    for (const relay of beacon.relayUrls) {
      const res = await siteFetch()(`${relay}/v2/chains/${beacon.chainHash}/rounds/${round}`);
      expect([relay, res.status, await res.json()]).toEqual([relay, 200, { round, signature }]);
    }
    await expect(siteFetch()('https://elsewhere.example.invalid/x')).rejects.toThrow(new TypeError('Failed to fetch'));
    expect(real).not.toHaveBeenCalled();
    expect(control.requests().map((r) => [r.from, r.route, r.outcome])).toEqual([
      ['client', 'GET /fairdraw/:code', 200],
      ...beacon.relayUrls.map(() => ['client', 'drand GET /v2/chains/:chain/rounds/:round', 200]),
      ['client', null, 'network'],
    ]);
    expect(beacon.relayUrls.length).toBeGreaterThanOrEqual(2);
  });
});

describe('the Worker client', () => {
  it('gets the Worker, the session, the passthroughs, the bot, the Games cache, localStorage and the server labels', async () => {
    const { startSiteAuth } = await import('../auth/start');
    const auth = await import('../auth/community-auth');
    startSiteAuth({
      backend: {
        kind: 'worker',
        url: `${WORKER}/`,
        discordClientId: 'test-client-id',
        officialBase: '/tpg-official',
        sheetsBase: '/tpg-sheets',
        challongeBase: '/tpg-challonge',
      },
      bot: { url: 'https://bot.example.invalid' },
      servers: MOCK_SERVERS,
    });
    const options = created[0] as Record<string, unknown> & {
      storage: { getItem(k: string): string | null; setItem(k: string, v: string): void };
      serverLabel(v: string): string | undefined;
    };
    expect(Object.keys(options).sort()).toEqual(
      ['baseUrl', 'botUrl', 'challongeBase', 'gamesCache', 'getToken', 'officialBase', 'refresh', 'serverLabel', 'sheetsBase', 'storage'].sort(),
    );
    expect(options).toMatchObject({
      baseUrl: `${WORKER}/`,
      officialBase: '/tpg-official',
      sheetsBase: '/tpg-sheets',
      challongeBase: '/tpg-challonge',
      botUrl: 'https://bot.example.invalid',
    });
    expect(options.gamesCache).toBe(await import('@tpg-kit/browser/caches'));
    expect(options.serverLabel('server-a-cord')).toBe('SERVER-A');
    expect(options.serverLabel(' free text ')).toBe('free text');

    // The session: the store's own functions, asked at each call.
    seed('a1', 'r1', T0 + WEEK);
    expect(await (options.getToken as () => Promise<string | null>)()).toBe('a1');
    expect(await (options.refresh as (t: string) => Promise<boolean>)('a0')).toBe(true);
    expect(auth.accessToken()).toBe('a1');

    // localStorage, looked up at each use.
    const later = new Map<string, string>([['tpg_games_directory_cache', '[]']]);
    vi.stubGlobal('localStorage', { getItem: (k: string) => later.get(k) ?? null, setItem: (k: string, v: string) => void later.set(k, v) });
    expect(options.storage.getItem('tpg_games_directory_cache')).toBe('[]');
    options.storage.setItem('k', 'v');
    expect(later.get('k')).toBe('v');
  });

  it('leaves out what the site leaves out: the passthroughs and the bot take their defaults', async () => {
    const { startSiteAuth } = await import('../auth/start');
    const { api } = startSiteAuth({ backend: { kind: 'worker', url: WORKER, discordClientId: 'test-client-id' } });
    expect(Object.keys(created[0] as object).sort()).toEqual(['baseUrl', 'gamesCache', 'getToken', 'refresh', 'serverLabel', 'storage']);
    expect(api.kind).toBe('worker');
    expect(api.bot.baseUrl).toBe('');
    expect(caches.TTL).toBeDefined();
  });

  it("withAuth: a 401 renews through the session's refresh, under the lock, and the call is made again", async () => {
    seed('a1', 'r1', T0 + WEEK);
    recordingFetch([json(401, 'Unauthorized'), json(200, { access_token: 'a2', refresh_token: 'r2', expires_in: 604800 }), json(200, [])]);
    const { startSiteAuth } = await import('../auth/start');
    const auth = await import('../auth/community-auth');
    const { api } = startSiteAuth({ backend: { kind: 'worker', url: WORKER, discordClientId: 'test-client-id' } });
    expect(await api.withAuth((t) => api.backups.list(t))).toEqual([]);
    expect(seen).toEqual([
      `GET ${WORKER}/backups/me/contexts Bearer a1 -`,
      'lock tpg-auth-refresh',
      `POST ${WORKER}/auth/refresh - {"refresh_token":"r1"}`,
      `GET ${WORKER}/backups/me/contexts Bearer a2 -`,
    ]);
    expect(JSON.parse(store.get(KEY) as string)).toMatchObject({ token: 'a2', refreshToken: 'r2', expiresAt: T0 + WEEK });
    expect(auth.accessToken()).toBe('a2');
  });

  it('withAuth: a token near expiry is renewed before the call (getToken is ensureFreshToken)', async () => {
    seed('a1', 'r1', T0 + 5 * 60_000);
    recordingFetch([json(200, { access_token: 'a2', refresh_token: 'r2', expires_in: 604800 }), json(200, [])]);
    const { startSiteAuth } = await import('../auth/start');
    const { api } = startSiteAuth({ backend: { kind: 'worker', url: WORKER, discordClientId: 'test-client-id' } });
    expect(await api.withAuth((t) => api.backups.list(t))).toEqual([]);
    expect(seen).toEqual(['lock tpg-auth-refresh', `POST ${WORKER}/auth/refresh - {"refresh_token":"r1"}`, `GET ${WORKER}/backups/me/contexts Bearer a2 -`]);
  });

  it('withAuth: a dead refresh token signs out, and the call gives null', async () => {
    seed('a1', 'r1', T0 + WEEK);
    recordingFetch([json(401, 'Unauthorized'), json(400, { error: 'invalid_grant' })]);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { startSiteAuth } = await import('../auth/start');
    const auth = await import('../auth/community-auth');
    const { api } = startSiteAuth({ backend: { kind: 'worker', url: WORKER, discordClientId: 'test-client-id' } });
    expect(await api.withAuth((t) => api.backups.list(t))).toBeNull();
    expect(seen).toHaveLength(3);
    expect(auth.authState()).toBe('idle');
    expect(store.has(KEY)).toBe(false);
  });

  it('withAuth: a refresh that fails for now keeps the session and gives null', async () => {
    seed('a1', 'r1', T0 + WEEK);
    recordingFetch([json(401, 'Unauthorized'), json(503, { error: 'not_configured' })]);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { startSiteAuth } = await import('../auth/start');
    const auth = await import('../auth/community-auth');
    const { api } = startSiteAuth({ backend: { kind: 'worker', url: WORKER, discordClientId: 'test-client-id' } });
    expect(await api.withAuth((t) => api.backups.list(t))).toBeNull();
    expect(auth.authState()).toBe('authenticated');
    expect(JSON.parse(store.get(KEY) as string).refreshToken).toBe('r1');
  });
});

/** The client contract suite's session scenarios, on a mock site, through the shell's session. */
async function runOnShellMock(s: Scenario) {
  vi.resetModules();
  store.clear();
  const { startSiteAuth } = await import('../auth/start');
  const auth = await import('../auth/community-auth');
  const { api, mock } = startSiteAuth({ backend: { kind: 'mock' }, servers: MOCK_SERVERS });
  const backend = (await mock) as MockBackend;
  const { control } = backend;
  if (s.as) auth.mockLogin({ discord_id: CAST[s.as].id, username: CAST[s.as].username, global_name: CAST[s.as].global_name, avatar: CAST[s.as].avatar });
  const arrange: Arranger = {
    advance: (ms) => control.advance(ms),
    discordGuildsUnavailable: () => control.discord({ guilds: 'unavailable' }),
    noGuildsScope: () => {
      const me = control.session();
      if (me) control.updateUser(me.userId, { guildsScope: false });
    },
    expireToken: () => control.expireSession(),
    revokeSession: () => control.revokeSession(),
    foreignToken: () => {
      throw new Error('not a session scenario');
    },
    upstream: (route, fault, times) => control.fail(route, fault, { times }),
    botUnreachable: () => control.fail('bot *', 'network'),
  };
  s.arrange?.(arrange);
  const ctx: ActContext = {
    token: await auth.ensureFreshToken(),
    refreshToken: control.session()?.refreshToken ?? null,
    tokenOf: (who) => control.tokenFor(who),
    arrange,
  };
  const before = control.requests().length;
  const outcome = await outcomeOf(() => s.act(api, ctx));
  const requests = control
    .requests()
    .slice(before)
    .filter((r) => r.from === 'client')
    .map((r) => `${r.method} ${new URL(r.url).pathname}`);
  return { outcome, requests, auth };
}

describe("the mock client, through the shell's session (the contract suite's session scenarios)", () => {
  const session = scenarios().filter((s) => s.name.startsWith('withAuth:') || s.name.startsWith('auth refresh:'));

  it('has the six', () => {
    expect(session.map((s) => s.name)).toEqual([
      'withAuth: a token that ran out is renewed, and the call made again',
      "withAuth: a session that can't be renewed: null",
      "withAuth: a 403 isn't renewed",
      'auth refresh: a refresh token Discord knows, relayed no-store',
      'auth refresh: a dead refresh token is 400 invalid_grant',
      'auth refresh: no refresh token is 400 invalid_request',
    ]);
    expect(new URL(BASE).origin).toBe(WORKER);
  });

  it.each(session.map((s) => [s.name, s] as const))('%s', async (_name, s) => {
    vi.useRealTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { outcome, requests } = await runOnShellMock(s);
    expect(outcome).toEqual(await expected(s));
    // The suite's script, with the renewal the shell's session sends on a 401 (the suite's own mock
    // session sends it beside the client's fetch, so its script leaves it out).
    const script = s.script.map((e) => e.expect);
    const renewals = requests.filter((r) => r === 'POST /auth/refresh').length;
    if (s.name.startsWith('withAuth:')) {
      expect(requests.filter((r) => r !== 'POST /auth/refresh')).toEqual(script);
      expect(renewals).toBe(s.name.includes('403') ? 0 : 1);
      if (renewals) expect(requests.indexOf('POST /auth/refresh')).toBe(1);
    } else expect(requests).toEqual(script);
  });

  it("a renewed session is the shell's: the new token is kept, and the next call uses it", async () => {
    vi.useRealTimers();
    const [renew] = scenarios().filter((s) => s.name.startsWith('withAuth: a token that ran out'));
    const { auth } = await runOnShellMock(renew as Scenario);
    const kept = JSON.parse(store.get(KEY) as string);
    expect(auth.accessToken()).toBe(kept.token);
    expect(await auth.ensureFreshToken()).toBe(kept.token);
  });
});
