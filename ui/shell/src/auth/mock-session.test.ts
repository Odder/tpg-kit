// @vitest-environment node
// The mock session (D47): on a mock site the real session code runs against the mock backend's world
// (D40), refresh included, and only Discord's side of it is the mock's (./mock-discord.ts). A cast
// member signs in, renews (after a 401 and on the timer) and signs out; a persisted session is
// signed in again for a cast member and dropped for anyone else; a new account is registered; the
// guilds come from the world; there's no Discord to go to; and the session waits for the mock's
// chunk.
import { CAST, MOCK_IDS, MOCK_SERVERS, MOCK_TRACKERS_SHEET, MOCK_URLS } from '@tpg-kit/client/mock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hearFreshSolid } from '../../../../tooling/vitest/solid-diagnostics.test-utils';
import { MOCK_BACKEND_URLS, type MockBackend } from './mock-discord';

const KEY = 'tpg_community_session';
const WEEK = 604800 * 1000;
const T0 = Date.UTC(2026, 9, 15, 12, 0, 0);

const store = new Map<string, string>();
const assigned: string[] = [];

/** Web Locks stand-in: callbacks for one name run strictly one after another. */
function fakeLocks() {
  const tails = new Map<string, Promise<unknown>>();
  return {
    request<T>(name: string, fn: () => Promise<T>): Promise<T> {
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
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(T0);
  store.clear();
  assigned.length = 0;
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  const session = new Map<string, string>();
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => session.get(k) ?? null,
    setItem: (k: string, v: string) => void session.set(k, v),
    removeItem: (k: string) => void session.delete(k),
  });
  vi.stubGlobal('window', {
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
    addEventListener: () => {},
    location: { origin: MOCK_URLS.origin, pathname: '/csv/mine', search: '', assign: (url: string) => void assigned.push(url) },
  });
  vi.stubGlobal('navigator', { locks: fakeLocks() });
  vi.resetModules();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.doUnmock('@tpg-kit/client/mock');
  vi.restoreAllMocks();
});

/**
 * Solid's flush, of the copy the page under test loaded (openMockSite). A sign-in or a sign-out
 * shows in the session's signals at the next flush, so the tests flush after each before they read.
 */
let flush: () => void = () => {};

/** A fresh page on a mock site whose servers are the mock's own. */
async function openMockSite(tracker?: { defaultSheetUrl?: string }) {
  await hearFreshSolid(); // the page's copy of Solid, under the check after each test
  ({ flush } = await import('solid-js'));
  const auth = await import('./community-auth');
  const { startSiteAuth } = await import('./start');
  const { siteApi, siteMockBackend } = await import('../api/site-api');
  const started = startSiteAuth({ backend: { kind: 'mock' }, servers: MOCK_SERVERS, ...(tracker ? { tracker } : {}) });
  expect(siteMockBackend()).toBe(started.mock);
  return { auth, api: siteApi(), started };
}

async function loaded(started: { mock: Promise<MockBackend | null> | null }): Promise<MockBackend> {
  const backend = await started.mock;
  if (!backend) throw new Error('the mock did not load');
  return backend;
}

/** Real macrotask turns (the clock is fake, so vi.waitFor would move it). */
async function settle() {
  for (let i = 0; i < 20; i++) await new Promise<void>((resolve) => setImmediate(resolve));
}

const asUser = (who: (typeof CAST)[keyof typeof CAST]) => ({ discord_id: who.id, username: who.username, global_name: who.global_name, avatar: who.avatar });
const stored = () => JSON.parse(store.get(KEY) ?? 'null');
const refreshes = (b: MockBackend) => b.control.requests().filter((r) => r.method === 'POST' && r.url === `${MOCK_URLS.worker}/auth/refresh`);

describe('the mock session', () => {
  it("uses the mock's own URLs, and the client says it's the mock", async () => {
    expect(MOCK_BACKEND_URLS).toEqual(MOCK_URLS);
    const { api, started } = await openMockSite();
    expect(api.kind).toBe('mock');
    expect(api.baseUrl).toBe(MOCK_URLS.worker);
    expect(api.bot.baseUrl).toBe(MOCK_URLS.bot);
    expect((await loaded(started)).control.urls).toEqual({
      worker: MOCK_URLS.worker,
      bot: MOCK_URLS.bot,
      challonge: `${MOCK_URLS.origin}/challonge`,
      trackersSheet: MOCK_TRACKERS_SHEET,
    });
  });

  it("tells the mock the site's trackers sheet, where it serves its own; a site without one gets the mock's", async () => {
    const sheet = 'https://docs.google.com/spreadsheets/d/sheet-site-2/edit#gid=3';
    const { started } = await openMockSite({ defaultSheetUrl: sheet });
    const { control } = await loaded(started);
    expect(control.urls.trackersSheet).toBe(sheet);
    const res = await control.fetch('https://docs.google.com/spreadsheets/d/sheet-site-2/export?format=csv&gid=3');
    expect([res.status, (await res.text()).split('\r\n')[0]]).toEqual([
      200,
      'Game,Season,Range start,Range end,Host,Link,Discord thread/post link,Discord server',
    ]);
    vi.resetModules();
    const other = await loaded((await openMockSite({})).started);
    expect(other.control.urls.trackersSheet).toBe(MOCK_TRACKERS_SHEET);
  });

  it('a cast member signs in, renews after a 401 and on the timer, and signs out', async () => {
    const { auth, api, started } = await openMockSite();
    const backend = await loaded(started);
    const { control } = backend;
    store.set('tpg_alias_map', '{}');

    auth.mockLogin(asUser(CAST.owner));

    flush();
    const first = control.session();
    expect(first?.userId).toBe(CAST.owner.id);
    expect(auth.authState()).toBe('authenticated');
    expect(auth.currentUser()).toEqual({ discord_id: CAST.owner.id, username: 'player-a', global_name: 'Player A', avatar: null });
    expect(auth.accessToken()).toBe(first?.token);
    expect(auth.userGuilds()).toEqual([
      { id: 'guild-a', name: 'Server A', icon: null },
      { id: 'guild-b', name: 'Server B', icon: null },
    ]);
    expect(auth.needsGuildReconnect()).toBe(false);
    expect(auth.isInServer('SERVER-A')).toBe(true);
    expect(auth.isInServer('SERVER-C')).toBe(false);
    expect(auth.memberServerLabel('server-a-cord')).toBe('SERVER-A');
    expect(auth.myTpgServers().map((s) => s.label)).toEqual(['SERVER-A', 'SERVER-B']);
    expect(stored()).toEqual({
      token: first?.token,
      user: auth.currentUser(),
      guilds: auth.userGuilds(),
      guildsFetchedAt: T0,
      refreshToken: first?.refreshToken,
      expiresAt: T0 + WEEK,
    });

    // A 401: withAuth renews through the session's refresh (POST /auth/refresh on the mock's Worker).
    control.expireSession();
    const rows = await api.withAuth((t) => api.backups.list(t));
    expect(rows).toEqual(expect.any(Array));
    expect(refreshes(backend)).toHaveLength(1);
    const renewed = stored();
    expect(renewed.token).not.toBe(first?.token);
    expect(renewed.refreshToken).not.toBe(first?.refreshToken);
    expect(renewed.expiresAt).toBe(T0 + WEEK);
    expect(auth.accessToken()).toBe(renewed.token);

    // The proactive timer, ten minutes before the renewed token runs out. At that very millisecond
    // the token isn't due yet (isDue is strict), so the timer re-arms at 0 and renews a
    // millisecond later.
    await vi.advanceTimersByTimeAsync(WEEK - 10 * 60_000);
    await settle();
    expect(refreshes(backend)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await settle();
    expect(refreshes(backend)).toHaveLength(2);
    expect(stored().token).not.toBe(renewed.token);
    expect(stored().expiresAt).toBe(T0 + 2 * WEEK - 10 * 60_000 + 1);
    expect(await auth.ensureFreshToken()).toBe(stored().token);

    auth.logout();

    flush();
    expect(auth.authState()).toBe('idle');
    expect(store.has(KEY)).toBe(false);
    expect(store.has('tpg_alias_map')).toBe(false);
    expect(await auth.ensureFreshToken()).toBeNull();
    expect(await api.withAuth((t) => api.backups.list(t))).toBeNull();
  });

  it('a session Discord has revoked is signed out at the next 401', async () => {
    const { auth, api, started } = await openMockSite();
    const { control } = await loaded(started);
    auth.mockLogin(asUser(CAST.member));
    flush();
    control.revokeSession();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await api.withAuth((t) => api.backups.list(t))).toBeNull();
    expect(auth.authState()).toBe('idle');
    expect(store.has(KEY)).toBe(false);
    expect(console.warn).toHaveBeenCalledWith('[community-auth] refresh token rejected');
  });

  it("signs a persisted cast member in again in this page's world", async () => {
    store.set(
      KEY,
      JSON.stringify({
        token: 'from-an-earlier-page',
        refreshToken: 'gone',
        expiresAt: T0 - 1,
        user: asUser(CAST.member),
        guilds: [],
        guildsFetchedAt: T0 - 1,
      }),
    );
    const { auth, api, started } = await openMockSite();
    // Restored once the mock has loaded: until then, signed out, and no token goes out.
    expect(auth.authState()).toBe('idle');
    const token = auth.ensureFreshToken();
    const { control } = await loaded(started);
    expect(await token).toBe(control.session()?.token);
    expect(control.session()?.userId).toBe(CAST.member.id);
    expect(auth.authState()).toBe('authenticated');
    expect(auth.currentUser()).toEqual(asUser(CAST.member));
    expect(auth.userGuilds()).toEqual([{ id: 'guild-a', name: 'Server A', icon: null }]);
    expect(stored()).toMatchObject({ token: control.session()?.token, refreshToken: control.session()?.refreshToken, expiresAt: T0 + WEEK });
    expect(await api.withAuth((t) => api.backups.list(t))).toEqual([]);
    expect(control.requests().filter((r) => r.outcome === 401)).toEqual([]);
  });

  it('drops a persisted session that is not one of the cast', async () => {
    store.set(
      KEY,
      JSON.stringify({
        token: 'a1',
        refreshToken: 'r1',
        expiresAt: T0 + WEEK,
        user: { discord_id: '42', username: 'player-z', global_name: null, avatar: null },
      }),
    );
    store.set('tpg_alias_map', '{}');
    const { auth, started } = await openMockSite();
    await loaded(started);
    expect(auth.authState()).toBe('idle');
    expect(auth.currentUser()).toBeNull();
    expect(store.has(KEY)).toBe(false);
    expect(store.has('tpg_alias_map')).toBe(false);
    expect(await auth.ensureFreshToken()).toBeNull();
  });

  it('registers a new account: the next free synthetic id, or the one asked for when it is free', async () => {
    const { auth, started } = await openMockSite();
    const { control } = await loaded(started);
    auth.mockLogin({ discord_id: '', username: 'player-z', global_name: 'Player Z', avatar: null });
    flush();
    expect(auth.currentUser()).toEqual({ discord_id: MOCK_IDS[6], username: 'player-z', global_name: 'Player Z', avatar: null });
    expect(auth.userGuilds()).toEqual([]);
    expect(auth.hasGuildData()).toBe(true);
    expect(control.session()?.userId).toBe(MOCK_IDS[6]);
    // Every synthetic id is taken now.
    expect(() => auth.mockLogin({ discord_id: 'someone-else', username: 'player-y', global_name: null, avatar: null })).toThrow('All seven synthetic ids');
    // A cast member by id, whatever name is passed: the world's account.
    auth.mockLogin({ discord_id: CAST.host.id, username: 'ignored', global_name: null, avatar: null });
    flush();
    expect(auth.currentUser()).toEqual(asUser(CAST.host));
  });

  it('takes an asked-for synthetic id when it is free', async () => {
    const { auth, started } = await openMockSite();
    const { control } = await loaded(started);
    control.edit((state) => void state.users.delete(CAST.host.id));
    auth.mockLogin({ discord_id: CAST.host.id, username: 'player-q', global_name: null, avatar: null });
    flush();
    expect(auth.currentUser()).toEqual({ discord_id: CAST.host.id, username: 'player-q', global_name: null, avatar: null });
  });

  it("gets the user's servers from the world, as Discord would answer", async () => {
    const { auth, started } = await openMockSite();
    const { control } = await loaded(started);
    auth.mockLogin(asUser(CAST.noScope));
    flush();
    expect(auth.userGuilds()).toBeNull();
    expect(auth.needsGuildReconnect()).toBe(true);
    expect(stored().guilds).toBeUndefined();

    auth.mockLogin(asUser(CAST.outsider));

    flush();
    expect(auth.userGuilds()).toEqual([{ id: 'guild-x', name: 'guild-x', icon: null }]);
    expect(auth.myTpgServers()).toEqual([]);

    control.updateUser(CAST.outsider.id, { guilds: ['guild-c', 'guild-a'] });
    expect(await auth.refreshGuilds()).toEqual([
      { id: 'guild-c', name: 'Server C', icon: null },
      { id: 'guild-a', name: 'Server A', icon: null },
    ]);
    expect(auth.myTpgServers().map((s) => s.label)).toEqual(['SERVER-A', 'SERVER-C']);

    // Discord can't list servers: the fetch fails for now, and the list we have stays.
    const known = auth.userGuilds();
    const fetchedAt = auth.guildsFetchedAt();
    control.discord({ guilds: 'unavailable' });
    control.updateUser(CAST.outsider.id, { guilds: ['guild-b'] });
    vi.setSystemTime(T0 + 7 * 60 * 60_000);
    expect(await auth.ensureGuilds()).toEqual(known);
    expect(auth.userGuilds()).toEqual(known);
    expect(auth.guildsFetchedAt()).toBe(fetchedAt);
    expect(auth.needsGuildReconnect()).toBe(false);
    control.discord({ guilds: 'ok' });
    expect(await auth.ensureGuilds()).toEqual([{ id: 'guild-b', name: 'Server B', icon: null }]);
  });

  it('the sign-in arms the proactive timer: renewed ten minutes before the week is up', async () => {
    const { auth, started } = await openMockSite();
    const backend = await loaded(started);
    auth.mockLogin(asUser(CAST.member));
    flush();
    const first = stored();
    await vi.advanceTimersByTimeAsync(WEEK - 10 * 60_000);
    await settle();
    await vi.advanceTimersByTimeAsync(1);
    await settle();
    expect(refreshes(backend)).toHaveLength(1);
    expect(stored().token).not.toBe(first.token);
    expect(stored().refreshToken).not.toBe(first.refreshToken);
    expect(auth.accessToken()).toBe(stored().token);
  });

  it('has no Discord to go to: login() and handleCallback() fail with the mock login words', async () => {
    const { auth, started } = await openMockSite();
    await loaded(started);
    await auth.login('/somewhere');
    expect(auth.authState()).toBe('error');
    expect(auth.authError()).toBe('Disabled while the mock backend is active — use mock login');
    expect(assigned).toEqual([]);
    expect(auth.consumeReturnTo()).toBeNull();

    sessionStorage.setItem('tpg_pkce_state', 'st');
    sessionStorage.setItem('tpg_pkce_verifier', 'v');
    await auth.handleCallback('code', 'other');
    expect(auth.authError()).toBe('Login state mismatch — possible CSRF. Please try again.');
    sessionStorage.setItem('tpg_pkce_state', 'st');
    sessionStorage.setItem('tpg_pkce_verifier', 'v');
    await auth.handleCallback('code', 'st');
    expect(auth.authError()).toBe('Disabled while the mock backend is active — use mock login');
    expect(store.has(KEY)).toBe(false);
  });

  it('waits for the mock: a sign-in before it has loaded lands once it has', async () => {
    const { auth, started } = await openMockSite();
    auth.mockLogin(asUser(CAST.admin));
    flush();
    expect(auth.authState()).toBe('idle');
    const token = auth.ensureFreshToken();
    const { control } = await loaded(started);
    await settle();
    expect(auth.authState()).toBe('authenticated');
    expect(await token).toBe(control.session()?.token);
    expect(auth.currentUser()).toEqual(asUser(CAST.admin));
  });

  it("stays signed out when the mock can't be loaded, and says so", async () => {
    vi.doMock('@tpg-kit/client/mock', () => {
      throw new Error('chunk failed');
    });
    store.set(KEY, JSON.stringify({ token: 'a1', refreshToken: 'r1', expiresAt: T0 + WEEK, user: asUser(CAST.owner) }));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { auth, api, started } = await openMockSite();
    expect(await started.mock).toBeNull();
    expect(error).toHaveBeenCalledWith('[shell] the mock backend failed to load:', expect.any(Error));
    auth.mockLogin(asUser(CAST.owner));
    flush();
    expect(auth.authState()).toBe('idle');
    await expect(api.community.listCsvs()).rejects.toThrow('The mock backend could not be loaded');
    // The persisted session is kept for a page whose mock loads.
    expect(stored().token).toBe('a1');
  });
});
