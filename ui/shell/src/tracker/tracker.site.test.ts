// The tracker import on a mock site, end to end: the site is installed with the mock backend,
// so the trackers sheet, every map's KML, the published board's KML and the official API are all asked
// with the site's fetch (siteFetch() and the official API's), which there is the mock backend's
// network. The mock serves its own trackers sheet at the site's trackers sheet URL, and its maps hold
// the cast. A full import (the facets, the players, the maps) finds the mock's cast and makes no
// request off the page's origin: the global fetch here records every request and fails any that
// leaves the origin, as a browser with the network cut would. (One site per test file: a page installs
// one site, once. On a Worker site the requests are the recorded ones, byte for byte: the stores'
// equivalence run, stores-equiv/, replays the store's imports against its recorded fetches.)
import 'fake-indexeddb/auto';
import { CAST, MOCK_SERVERS, MOCK_TRACKERS, type MockRequestRecord } from '@tpg-kit/client/mock';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { siteMockBackend } from '../api/site-api';
import { hasGuildData, mockLogin } from '../auth/community-auth';
import { installSite } from '../site';
import type { ToolManifest } from '../types';
import { loadFacets, scopedServerFacets, selectedTrackers, startImport, trackerFacets, trackerIndex, trackerMeta, trackerProgress } from './tracker';

// The site's trackers sheet: a made-up one (a site's config names its own; the mock serves its sheet there).
const SHEET = 'https://docs.google.com/spreadsheets/d/sheet-site-1/edit#gid=0';

// One tool with one page that's never rendered here: the site needs a home.
const home: ToolManifest = {
  id: 'home',
  title: 'Home',
  description: 'The home page.',
  status: 'stable',
  routes: [{ path: '/home', component: () => Promise.resolve({ default: () => null }) }],
};

const asked: string[] = [];
const offOrigin: string[] = [];

beforeAll(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      const url = new URL(String(input), location.href);
      asked.push(url.href);
      if (url.origin !== location.origin) {
        offOrigin.push(url.href);
        throw new TypeError('Failed to fetch');
      }
      return new Response('Not found', { status: 404 });
    }),
  );
  installSite({
    name: 'A mock site',
    description: 'For the tracker import on the mock.',
    home: '/home',
    nav: [],
    tools: [home],
    backend: { kind: 'mock' },
    servers: MOCK_SERVERS,
    tracker: { defaultSheetUrl: SHEET },
  });
});
afterAll(() => {
  vi.unstubAllGlobals();
});

const until = async (done: () => boolean, what: string) => {
  for (let i = 0; i < 5000 && !done(); i++) await new Promise<void>((r) => setTimeout(r, 0));
  if (!done()) throw new Error(`timed out waiting for ${what}`);
};

describe('on a mock site', () => {
  it("imports the mock's cast from the mock's trackers sheet, its maps and its official API, and asks nothing off the page's origin", async () => {
    const owner = CAST.owner;
    mockLogin({ discord_id: owner.id, username: owner.username, global_name: owner.global_name, avatar: null });
    await until(hasGuildData, 'the sign-in');

    // the facets: the mock's sheet and the official games
    await loadFacets();
    expect(trackerFacets()?.total).toBe(MOCK_TRACKERS.length);
    expect(
      scopedServerFacets()
        .map((f) => f.value)
        .sort(),
    ).toEqual(['SERVER-A', 'SERVER-B']);
    expect(selectedTrackers().map((t) => t.Game)).toEqual(['Alpha TPG', 'Alpha TPG', 'Beta TPG', 'Spring Cup']);

    // the import: the maps in the owner's scope and the official games
    await startImport();
    expect(trackerProgress()).toMatchObject({ phase: 'done' });
    expect(trackerMeta()).toMatchObject({ trackerCount: 4, fetchedCount: 4, failedCount: 0 });
    expect(trackerMeta()?.official).toMatchObject({ games: 3, failedRounds: 0 });

    // every player imported is the cast: each under their name, and player-d under their id too, as the
    // official import names a player its API lists with no name and no username (the mock's official
    // world has that case, officialWorld())
    const index = trackerIndex()!;
    const cast = new Set(Object.values(CAST).map((u) => u.username));
    const handles = index.users.map((u) => u.h);
    expect(handles.filter((h) => cast.has(h)).sort()).toEqual([...cast].sort());
    expect(handles.filter((h) => !cast.has(h))).toEqual([CAST.admin.id]);
    // game-2 has no rounds yet, so it adds nothing
    expect(index.games.slice().sort()).toEqual(['Alpha TPG', 'Beta TPG', 'Spring Cup', 'game-1', 'game-3']);

    // nothing left the page: the global fetch was never asked off the origin (nor at all)
    expect(offOrigin).toEqual([]);
    expect(asked).toEqual([]);

    // the mock's network answered every request, each of the mock's own fakes, and was never asked a map out of scope
    const requests: MockRequestRecord[] = (await siteMockBackend())!.control.requests();
    expect(requests.filter((r) => r.route === null)).toEqual([]);
    const routes = requests.map((r) => r.route);
    expect(routes.filter((r) => r === 'sheets GET /spreadsheets/d/:id/export')).toHaveLength(1);
    expect(routes.filter((r) => r === 'mymaps GET /maps/d/kml')).toHaveLength(3);
    expect(routes.filter((r) => r === 'GET /leaderboards/:slug.kml')).toHaveLength(1);
    expect(routes.some((r) => r?.startsWith('GET /official/'))).toBe(true);
    const sheet = requests.find((r) => r.route === 'sheets GET /spreadsheets/d/:id/export')!;
    expect(sheet.url).toBe('https://docs.google.com/spreadsheets/d/sheet-site-1/export?format=csv&gid=0');
    const maps = requests
      .filter((r) => r.route === 'mymaps GET /maps/d/kml')
      .map((r) => new URL(r.url).searchParams.get('mid'))
      .sort();
    expect(maps).toEqual(['mock-alpha-1', 'mock-alpha-2', 'mock-beta-1']);
    expect(requests.every((r) => r.outcome === 200)).toBe(true);
  });
});
