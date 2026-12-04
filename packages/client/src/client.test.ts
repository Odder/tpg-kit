// createApiClient's own behaviour: what it's built from and how it wires the backends.
// What each call sends and gives back is client.golden.test.ts's (pinned to the recording).
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type ApiFetch,
  createApiClient,
  createBackupBackend,
  createCommunityBackend,
  createContractBackend,
  createLeaderboardBackend,
  createShortLinkBackend,
} from './index';

const session = { getToken: async () => 'tok-a', refresh: async () => true };
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  vi.unstubAllGlobals();
});

describe('createApiClient', () => {
  it("says which backend it talks to, and keeps the Worker's URL as given", () => {
    expect(createApiClient({ baseUrl: 'https://api.example.invalid/', ...session })).toMatchObject({
      kind: 'worker',
      baseUrl: 'https://api.example.invalid/',
    });
    expect(createApiClient({ baseUrl: 'https://mock.example.invalid', kind: 'mock', ...session }).kind).toBe('mock');
  });

  it("takes the platform's fetch as it is", () => {
    const f: ApiFetch = fetch;
    expect(typeof f).toBe('function');
  });

  it('calls the fetch it was given as a plain function, never as a method', async () => {
    const seen: unknown[] = [];
    const fetch = function (this: unknown) {
      seen.push(this);
      return Promise.resolve(ok([]));
    } as ApiFetch;
    const api = createApiClient({ baseUrl: 'https://api.example.invalid', fetch, ...session });
    await api.community.listCsvs();
    await api.leaderboards.directory('tok-a');
    await api.backups.list('tok-a');
    await api.auth.refresh('refresh-a', new AbortController().signal);
    expect(seen).toEqual([undefined, undefined, undefined, undefined]);
  });

  it('each backend factory, used on its own, calls a raw fetch as a plain function too', async () => {
    const seen: unknown[] = [];
    const fetch = function (this: unknown) {
      seen.push(this);
      return Promise.resolve(ok([]));
    } as ApiFetch;
    const base = 'https://api.example.invalid';
    const swallow = (p: Promise<unknown>) =>
      p.then(
        () => undefined,
        () => undefined,
      );
    await swallow(createCommunityBackend(base, fetch).listCsvs());
    await swallow(createLeaderboardBackend(base, fetch).directory('tok-a'));
    await swallow(createBackupBackend(base, fetch).list('tok-a'));
    await swallow(createContractBackend(base, fetch).get('code-a'));
    await swallow(createShortLinkBackend(base, fetch).create('https://site.example.invalid/x'));
    expect(seen).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });

  it('with no fetch, looks the global one up at each call', async () => {
    const api = createApiClient({ baseUrl: 'https://api.example.invalid', ...session });
    const first = vi.fn(async () => ok([]));
    const second = vi.fn(async () => ok([]));
    globalThis.fetch = first as typeof fetch;
    await api.community.listCsvs();
    globalThis.fetch = second as typeof fetch;
    await api.community.listCsvs();
    expect([first.mock.calls.length, second.mock.calls.length]).toEqual([1, 1]);
  });

  it("reads the session's token for the loaders and withAuth, and asks it to renew after a 401", async () => {
    const calls: string[] = [];
    const tokens = ['tok-a', 'tok-b'];
    const api = createApiClient({
      baseUrl: 'https://api.example.invalid',
      fetch: async (_url, init) => {
        const auth = (init!.headers as Record<string, string>).Authorization;
        calls.push(auth);
        return auth === 'Bearer tok-a' ? new Response('Unauthorized', { status: 401 }) : ok({ slug: 'spring-cup' });
      },
      getToken: async () => tokens.shift() ?? null,
      refresh: async (rejected) => {
        calls.push(`refresh ${rejected}`);
        return true;
      },
    });
    expect(await api.withAuth((token) => api.leaderboards.getMeta('spring-cup', token))).toEqual({ slug: 'spring-cup' });
    expect(calls).toEqual(['Bearer tok-a', 'refresh tok-a', 'Bearer tok-b']);
  });

  it('builds the board namespace on one backend: its loaders use the same calls', async () => {
    const urls: string[] = [];
    const api = createApiClient({
      baseUrl: 'https://api.example.invalid/',
      fetch: async (url) => {
        urls.push(url);
        return ok({ slug: 'spring-cup', last_updated_ms: 5 });
      },
      ...session,
    });
    const spy = vi.spyOn(api.leaderboards, 'getMeta');
    expect(await api.leaderboards.loadBoardVersion('spring-cup')).toBe(5);
    expect(spy).toHaveBeenCalledWith('spring-cup', 'tok-a');
    expect(api.leaderboards.kmlUrl('spring-cup')).toBe('https://api.example.invalid/leaderboards/spring-cup.kml');
    expect(urls).toEqual(['https://api.example.invalid/leaderboards/spring-cup/meta']);
  });

  it("passes the caller's signal to the auth refresh untouched", async () => {
    let signal: AbortSignal | null | undefined;
    const api = createApiClient({
      baseUrl: 'https://api.example.invalid',
      fetch: async (_url, init) => {
        signal = init?.signal;
        return new Response(null, { status: 503 });
      },
      ...session,
    });
    const controller = new AbortController();
    expect((await api.auth.refresh('refresh-a', controller.signal)).status).toBe(503);
    expect(signal).toBe(controller.signal);
  });

  it("links a Fair Draw code on the page's own origin, read when asked", () => {
    const api = createApiClient({ baseUrl: 'https://api.example.invalid', ...session });
    vi.stubGlobal('window', { location: { origin: 'https://site.example.invalid' } });
    expect(api.fairdraw.verifyUrl('AbcDefG')).toBe('https://site.example.invalid/verify?c=AbcDefG');
    vi.stubGlobal('window', { location: { origin: 'https://fork.example.invalid' } });
    expect(api.fairdraw.verifyUrl('AbcDefG')).toBe('https://fork.example.invalid/verify?c=AbcDefG');
  });

  it("shortens through the namespace's own create, and sends /s/:code to the Worker", async () => {
    const api = createApiClient({
      baseUrl: 'https://api.example.invalid/',
      fetch: async () => ok({ code: 'AbcDefG', short_url: 'https://site.example.invalid/s/AbcDefG' }),
      ...session,
    });
    const spy = vi.spyOn(api.shortLinks, 'create');
    expect(await api.shortLinks.shorten('https://site.example.invalid/x')).toBe('https://site.example.invalid/s/AbcDefG');
    expect(spy).toHaveBeenCalledWith('https://site.example.invalid/x');
    expect(api.shortLinks.redirectUrl('a/b')).toBe('https://api.example.invalid/s/a%2Fb');
  });
});
