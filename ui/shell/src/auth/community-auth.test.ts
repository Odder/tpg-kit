import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Silent token refresh. Sessions used to end exactly 7 days after sign-in:
// Discord refuses to refresh without the client secret, answered 401, and any
// 4xx signed the user out. Renewals now go through the Worker, only a dead
// refresh token (invalid_grant) signs out, and tabs take turns so a rotated
// refresh token is never spent twice.

const STORAGE_KEY = 'tpg_community_session';
const REFRESH_URL = 'https://tpg-csv.odder.dev/auth/refresh';
const WEEK_S = 604800;
const MIN = 60 * 1000;

const store = new Map<string, string>();
let storageListeners: Array<(e: { key: string | null }) => void> = [];
const fetchMock = vi.fn();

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
  vi.setSystemTime(new Date('2026-10-15T12:00:00Z'));
  store.clear();
  storageListeners = [];
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  vi.stubGlobal('window', {
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
    addEventListener: (type: string, fn: (e: { key: string | null }) => void) => {
      if (type === 'storage') storageListeners.push(fn);
    },
  });
  vi.stubGlobal('navigator', { locks: fakeLocks() });
  vi.resetModules();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Seed a signed-in session whose access token expires `inMs` from now. */
function seedSession(inMs: number, token = 'a1', refreshToken = 'r1') {
  store.set(
    STORAGE_KEY,
    JSON.stringify({
      token,
      refreshToken,
      expiresAt: Date.now() + inMs,
      user: { discord_id: '42', username: 'player-a', global_name: null, avatar: null },
      guilds: [],
      guildsFetchedAt: Date.now(),
    }),
  );
}

const stored = () => JSON.parse(store.get(STORAGE_KEY) ?? 'null');

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const renewed = () => reply(200, { access_token: 'a2', refresh_token: 'r2', expires_in: WEEK_S });

/** A fresh copy of the store, as a newly opened tab would load it. */
const openTab = () => import('./community-auth.tab.test-utils');

describe('silent token refresh', () => {
  it('renews through the Worker before the token runs out', async () => {
    seedSession(5 * MIN);
    fetchMock.mockResolvedValueOnce(renewed());
    const auth = await openTab();

    expect(await auth.ensureFreshToken()).toBe('a2');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(REFRESH_URL);
    expect(JSON.parse(init.body)).toEqual({ refresh_token: 'r1' });
    expect(stored()).toMatchObject({
      token: 'a2',
      refreshToken: 'r2',
      expiresAt: Date.now() + WEEK_S * 1000,
    });
    expect(auth.accessToken()).toBe('a2');
  });

  it('keeps the session when the renewal fails for any other reason, and retries', async () => {
    seedSession(5 * MIN);
    // The original bug: Discord's 401 invalid_client used to sign everyone out.
    fetchMock.mockResolvedValueOnce(reply(401, { error: 'invalid_client' }));
    const auth = await openTab();

    // Still inside the buffer, so the current token is handed out meanwhile.
    expect(await auth.ensureFreshToken()).toBe('a1');
    expect(auth.isAuthenticated()).toBe(true);
    expect(stored().refreshToken).toBe('r1');

    fetchMock.mockResolvedValueOnce(renewed());
    await vi.advanceTimersByTimeAsync(MIN);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(stored().token).toBe('a2');
  });

  it('hands out no token once it has expired and can’t be renewed yet', async () => {
    seedSession(-MIN);
    fetchMock.mockImplementation(async () => reply(503, { error: 'not_configured' }));
    const auth = await openTab();

    expect(await auth.ensureFreshToken()).toBeNull();
    expect(auth.isAuthenticated()).toBe(true);
    expect(stored().refreshToken).toBe('r1');
  });

  it('signs out only when Discord says the refresh token is dead', async () => {
    seedSession(5 * MIN);
    fetchMock.mockResolvedValueOnce(reply(400, { error: 'invalid_grant' }));
    const auth = await openTab();

    expect(await auth.ensureFreshToken()).toBeNull();
    expect(auth.isAuthenticated()).toBe(false);
    expect(store.has(STORAGE_KEY)).toBe(false);
  });

  it('does not sign out on a rate limit', async () => {
    seedSession(5 * MIN);
    fetchMock.mockResolvedValueOnce(reply(429, { message: 'slow down' }));
    const auth = await openTab();

    expect(await auth.refreshAccessToken()).toBe(false);
    expect(auth.isAuthenticated()).toBe(true);
  });

  it('two tabs coming due together spend the refresh token once', async () => {
    seedSession(5 * MIN);
    const tabA = await openTab();
    vi.resetModules();
    const tabB = await openTab();
    // Discord rotates refresh tokens: spending r1 a second time is invalid_grant.
    fetchMock.mockImplementation(async (_url: string, init: { body: string }) =>
      JSON.parse(init.body).refresh_token === 'r1' && fetchMock.mock.calls.length === 1 ? renewed() : reply(400, { error: 'invalid_grant' }),
    );

    const [a, b] = await Promise.all([tabA.refreshAccessToken(), tabB.refreshAccessToken()]);

    expect([a, b]).toEqual([true, true]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(stored()).toMatchObject({ token: 'a2', refreshToken: 'r2' });
    expect(tabB.accessToken()).toBe('a2');
  });

  it('a 401 on a token another tab already replaced just adopts the new one', async () => {
    seedSession(WEEK_S * 1000, 'a2', 'r2');
    const auth = await openTab();

    expect(await auth.refreshAccessToken('a1')).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(auth.accessToken()).toBe('a2');
  });

  it('does not bring back a session signed out while the renewal was out', async () => {
    seedSession(5 * MIN);
    fetchMock.mockImplementationOnce(async () => {
      store.delete(STORAGE_KEY); // another tab signs out mid-flight
      return renewed();
    });
    const auth = await openTab();

    expect(await auth.refreshAccessToken()).toBe(false);
    expect(store.has(STORAGE_KEY)).toBe(false);
  });

  it('follows a renewal and a sign-out made in another tab', async () => {
    seedSession(5 * MIN);
    const auth = await openTab();

    // What another tab did shows in this tab's signals at Solid's next flush.
    const { flush } = await import('solid-js');
    seedSession(WEEK_S * 1000, 'a2', 'r2');
    storageListeners.forEach((fn) => fn({ key: STORAGE_KEY }));
    flush();
    expect(auth.accessToken()).toBe('a2');

    store.delete(STORAGE_KEY);
    storageListeners.forEach((fn) => fn({ key: STORAGE_KEY }));
    flush();
    expect(auth.isAuthenticated()).toBe(false);
  });
});
