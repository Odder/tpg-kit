// The alias map's store over the real sign-in, on a mock site (a fresh module graph per test, started
// as the site install starts the sign-in): what ensureAliasMap asks plainly, where a signal's accessor
// would be a flush behind, or further behind while something on screen holds the write.
//
// - Whether anyone is signed in: called straight after a sign-in, in the same tick, it fetches the map.
// - Whether a map is loaded: called again while the load's write is held, it doesn't fetch again.
import { CAST, MOCK_SERVERS, MOCK_URLS } from '@tpg-kit/client/mock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockBackend } from '../auth/mock-discord';

type Solid = typeof import('solid-js');
type Web = typeof import('@solidjs/web');

let solid: Solid;
let web: Web;
let auth: typeof import('../auth/community-auth');
let aliases: typeof import('./aliases');
let backend: MockBackend;
let disposers: (() => void)[] = [];

beforeEach(async () => {
  vi.resetModules();
  localStorage.clear();
  solid = await import('solid-js');
  web = await import('@solidjs/web');
  auth = await import('../auth/community-auth');
  aliases = await import('./aliases');
  const { startSiteAuth } = await import('../auth/start');
  const started = startSiteAuth({ backend: { kind: 'mock' }, servers: MOCK_SERVERS });
  const loaded = await started.mock;
  if (!loaded) throw new Error('the mock did not load');
  backend = loaded;
});
afterEach(() => {
  for (const dispose of disposers) dispose();
  disposers = [];
  // The session's refresh timer goes with the session.
  auth.logout();
  vi.restoreAllMocks();
});

const owner = { discord_id: CAST.owner.id, username: CAST.owner.username, global_name: CAST.owner.global_name, avatar: CAST.owner.avatar };
/** The requests for the alias map that reached the mock's Worker. */
const asked = () => backend.control.requests().filter((r) => r.url === `${MOCK_URLS.worker}/aliases`);

describe('ensureAliasMap', () => {
  it('signed out, asks for nothing', async () => {
    await aliases.ensureAliasMap();
    expect(asked()).toHaveLength(0);
    expect(aliases.aliasMapReady()).toBe(false);
  });

  it('straight after a sign-in, in the same tick, fetches the map: it asks who is signed in plainly, not the signal', async () => {
    auth.mockLogin(owner);
    // The session's signal shows the sign-in only at Solid's next flush.
    expect(auth.isAuthenticated()).toBe(false);
    expect(auth.isAuthenticatedNow()).toBe(true);
    await aliases.ensureAliasMap();
    solid.flush();
    expect(asked()).toHaveLength(1);
    expect(aliases.aliasMapReady()).toBe(true);
    // The mock's map: player-a also plays as player-a-alt.
    expect(aliases.resolveHandle('player-a-alt')).toBe('player-a');
  });

  it('called again while the loaded map’s write is held, doesn’t fetch again: it asks whether a map is loaded plainly', async () => {
    auth.mockLogin(owner);
    solid.flush();
    // Something on screen that follows the map, as a page's request would: a list asked for again
    // when the map arrives, under a <Loading> with no `on`. Solid holds the map's write for it.
    const requests: { ready: boolean; answer: (list: string) => void }[] = [];
    const host = document.createElement('div');
    document.body.append(host);
    const dispose = web.render(() => {
      const list = solid.createMemo(() => {
        const ready = aliases.aliasMapReady();
        return new Promise<string>((answer) => {
          requests.push({ ready, answer });
        });
      });
      return solid.createComponent(solid.Loading, {
        fallback: 'loading',
        get children() {
          return web.memo(() => `a list, ${list()}`) as never;
        },
      });
    }, host);
    disposers.push(() => {
      dispose();
      host.remove();
    });
    await vi.waitFor(() => expect(requests).toHaveLength(1));
    requests[0].answer('without the map');
    await vi.waitFor(() => expect(host.textContent).toBe('a list, without the map'));

    await aliases.ensureAliasMap();
    await vi.waitFor(() => expect(requests.map((r) => r.ready)).toEqual([false, true]));
    expect(asked()).toHaveLength(1);
    // Held: the signal still says no map, though one is loaded.
    expect(aliases.aliasMapReady()).toBe(false);
    await aliases.ensureAliasMap();
    await aliases.ensureAliasMap();
    expect(asked()).toHaveLength(1);
    requests[1].answer('with the map');
    await vi.waitFor(() => expect(host.textContent).toBe('a list, with the map'));
    expect(aliases.aliasMapReady()).toBe(true);
    expect(asked()).toHaveLength(1);
  });
});
