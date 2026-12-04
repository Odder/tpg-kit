import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { _resetGuildCache, tpgGuildIds } from './guilds';

// Membership is checked with Discord using the caller's own token; only the
// known TPG servers are kept, and answers are cached so one page view doesn't
// burn Discord's rate limit.

const CG = 'guild-a';
const DGG = 'guild-b';
const NOT_TPG = 'guild-x';

// The known TPG servers are the mock's, as on the contract subject (D24: no real guild id in a
// test). guild-x is no TPG server.
vi.mock('cellery/servers', () => ({
  TPG_SERVERS: [
    { id: 'guild-a', label: 'SERVER-A', name: 'Server A', aliases: [] },
    { id: 'guild-b', label: 'SERVER-B', name: 'Server B', aliases: [] },
  ],
}));

const fetchMock = vi.fn();

beforeEach(() => {
  _resetGuildCache();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const guilds = (...ids: string[]) => new Response(JSON.stringify(ids.map((id) => ({ id, name: id }))), { status: 200 });

describe('tpgGuildIds', () => {
  it('keeps only the TPG servers you are in', async () => {
    fetchMock.mockResolvedValueOnce(guilds(CG, NOT_TPG, DGG));
    const ids = await tpgGuildIds('t1');
    expect(ids).toEqual(new Set([CG, DGG]));
  });

  it('asks Discord once for a burst of requests, then remembers', async () => {
    fetchMock.mockResolvedValue(guilds(CG));
    await Promise.all([tpgGuildIds('t1'), tpgGuildIds('t1'), tpgGuildIds('t1')]);
    await tpgGuildIds('t1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reads a refusal as a missing scope', async () => {
    fetchMock.mockResolvedValueOnce(new Response('401: Unauthorized', { status: 401 }));
    expect(await tpgGuildIds('t1')).toBe('no-scope');
  });

  it('waits out a short rate limit and asks again', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ retry_after: 0.01 }), { status: 429 })).mockResolvedValueOnce(guilds(DGG));
    expect(await tpgGuildIds('t1')).toEqual(new Set([DGG]));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("says it can't tell rather than guessing when Discord is unreachable", async () => {
    fetchMock.mockRejectedValueOnce(new Error('network'));
    expect(await tpgGuildIds('t1')).toBe('unavailable');
    // …and doesn't remember that: the next ask tries again.
    fetchMock.mockResolvedValueOnce(guilds(CG));
    expect(await tpgGuildIds('t1')).toEqual(new Set([CG]));
  });

  it('gives up on a long rate limit instead of holding the request', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ retry_after: 30 }), { status: 429 }));
    expect(await tpgGuildIds('t1')).toBe('unavailable');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  describe('five minutes is the cap', () => {
    const T0 = Date.UTC(2026, 10, 8, 12, 0, 0);
    const MINUTE = 60_000;

    /** A colo's cache that holds on to everything, so only the answer's own expiry can end it. */
    function keepsEverything() {
      const store = new Map<string, string>();
      vi.stubGlobal('caches', {
        default: {
          match: async (key: string) => (store.has(key) ? new Response(store.get(key)) : undefined),
          put: async (key: string, res: Response) => void store.set(key, await res.text()),
        },
      });
      return store;
    }

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(T0);
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("takes a colo copy's own expiry into another isolate, instead of starting five minutes over", async () => {
      keepsEverything();
      fetchMock.mockResolvedValue(guilds(CG));
      await tpgGuildIds('t1');
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // Another isolate picks up the copy four minutes in, and can use it for one more.
      vi.setSystemTime(T0 + 4 * MINUTE);
      _resetGuildCache();
      await tpgGuildIds('t1');
      expect(fetchMock).toHaveBeenCalledTimes(1);

      vi.setSystemTime(T0 + 5 * MINUTE + 1000);
      await tpgGuildIds('t1');
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('never trusts a colo copy past it, however long the cache keeps one', async () => {
      keepsEverything();
      fetchMock.mockResolvedValueOnce(guilds(CG));
      await tpgGuildIds('t1');

      vi.setSystemTime(T0 + 5 * MINUTE + 1000);
      _resetGuildCache();
      fetchMock.mockResolvedValueOnce(guilds());
      expect(await tpgGuildIds('t1')).toEqual(new Set());
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('counts a copy with no expiry as a miss', async () => {
      const store = keepsEverything();
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('t1'));
      const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
      store.set(`https://tpg-membership.invalid/${hex}`, JSON.stringify([CG]));
      fetchMock.mockResolvedValueOnce(guilds());
      expect(await tpgGuildIds('t1')).toEqual(new Set());
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });
});
