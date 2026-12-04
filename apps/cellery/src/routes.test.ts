// @vitest-environment jsdom
// Every route on the recorded route list (ROUTES: 60 <Route>s, in order) on the
// real site: Cellery's config, its tools and the shell, rendered in jsdom on the mock backend. At
// each URL, with a query and a hash, the page it lands on is checked: its heading (the page's own,
// or, for a page with none, the text it shows first), the sign-in gate for signed-in users' pages,
// a redirect's target, with the query and the hash kept (D47 keeps both; a page that rewrites its
// own query says what it lands on). Standalone pages have no nav. Nothing logs a console error on
// the way. Then the five route names the widgets link to resolve through link() (D45's amendment).
//
// Three routes on the list aren't the tools': /auth/callback and /s/:code are the shell's own (its
// tests render them); /passport isn't on this site, and /closest/mystery is a private tool's. Both of
// those are "not found" on the public site.
import '../../../tooling/vitest/jsdom.test-utils';
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { SiteConfig } from '@tpg-kit/shell';
import { geodataDir } from '../vite/geodata';

// A page without a heading (Pinpoint's and Star Pinpoint's: a toolbar over the photo and the map; the
// Data Lab's and Line Heat's: panels over the map; the CSV editor's: a rail over the map; the classic
// Closest's and Midpoint's pages: a sidebar over the map; Proximity's and the Hashed TPG's: panels
// over the map) has `page: null` and the text it shows first in `shows`, each by the first words of
// its own (the Hashed TPG's: its nudge). Proximity reads its link and then strips the query (a
// replace to its path), so it lands with neither a query nor a hash (`search: ''`, `hash: ''`), at its
// own URL and through the redirects.
type Lands =
  | { page: string; standalone?: true; search?: string }
  | { page: null; shows: string; search?: string; hash?: string }
  | { redirect: string; page: string }
  | { redirect: string; page: null; shows: string; search?: string; hash?: string }
  | { gate: true }
  | { shell: string }
  | { gone: string };

/** What Proximity shows first, on a first visit. */
const PROXIMITY = 'Set a target and load a dataset — your points get ranked by distance.';

/** The recorded routes, in order: [path, a URL on it, where it lands]. */
const ROUTES: [path: string, url: string, lands: Lands][] = [
  ['/closest/mystery', '/closest/mystery', { gone: 'a private tool' }],
  ['/', '/', { redirect: '/analysis/proximity', page: null, shows: PROXIMITY, search: '', hash: '' }],
  ['/analysis', '/analysis', { redirect: '/analysis/proximity', page: null, shows: PROXIMITY, search: '', hash: '' }],
  // Already open here (the visit before landed on it): the page reads a link as it opens, so this
  // one keeps its query and hash, as it would have.
  ['/analysis/proximity', '/analysis/proximity', { page: null, shows: PROXIMITY }],
  ['/analysis/pinpoint', '/analysis/pinpoint', { page: null, shows: 'Drop a photo here, or click to browse' }],
  ['/analysis/stars', '/analysis/stars', { page: null, shows: 'Drop a night-sky photo here, or click to browse' }],
  ['/analysis/hash', '/analysis/hash', { page: null, shows: 'Set a target and load a dataset — your points get ranked by where their hashes land.' }],
  ['/analysis/lines', '/analysis/lines', { page: null, shows: 'Open a context YAML…' }],
  ['/closest/single', '/closest/single', { page: null, shows: 'Closest & Midpoint now live together in Proximity.' }],
  ['/closest/multi', '/closest/multi', { page: null, shows: 'Closest & Midpoint now live together in Proximity.' }],
  ['/closest/group', '/closest/group', { page: null, shows: 'Closest & Midpoint now live together in Proximity.' }],
  ['/closest/worldcup', '/closest/worldcup', { page: '2026 TPG World Cup' }],
  // The page keeps ?t= on the season it shows: t=1 isn't one, so the
  // default; the router writes the query back with URLSearchParams (+ for a space).
  ['/closest/tournament', '/closest/tournament', { page: 'TPG Tournament — Season 3', search: '?s=abc+def&t=tpgtournament3' }],
  ['/midpoint/single', '/midpoint/single', { page: null, shows: 'Top N' }],
  ['/midpoint/tools', '/midpoint/tools', { redirect: '/midpoint/single', page: null, shows: 'Top N' }],
  ['/midpoint/multi', '/midpoint/multi', { page: null, shows: 'Min A-B dist' }],
  // Cities reads the city files from the site's data folder (D58), as the site serves them: 200 cities.
  ['/midpoint/cities', '/midpoint/cities', { page: null, shows: '200 cities' }],
  ['/midpoint/egg', '/midpoint/egg', { page: null, shows: 'Granularity' }],
  ['/midpoint/contours', '/midpoint/contours', { page: null, shows: 'Work in Progress' }],
  ['/pinpoint', '/pinpoint', { redirect: '/analysis/pinpoint', page: null, shows: 'Drop a photo here, or click to browse' }],
  ['/host', '/host', { redirect: '/host/round', page: 'gate' }],
  ['/host/setup', '/host/setup', { gate: true }],
  ['/host/generators', '/host/generators', { gate: true }],
  ['/host/round', '/host/round', { gate: true }],
  ['/host/communications', '/host/communications', { gate: true }],
  ['/host/submissions', '/host/submissions', { gate: true }],
  ['/host/leaderboard', '/host/leaderboard', { gate: true }],
  ['/host/scoreboard', '/host/scoreboard', { gate: true }],
  ['/host/configurations', '/host/configurations', { gate: true }],
  ['/host/generate', '/host/generate', { redirect: '/host/round', page: 'gate' }],
  ['/csv/editor', '/csv/editor', { page: null, shows: 'Bring your points in' }],
  ['/csv/mine', '/csv/mine', { gate: true }],
  ['/csv/community', '/csv/community', { page: 'Community' }],
  // No CSV on the mock is called csv-a, so the page says it can't open it.
  ['/csv/community/:id', '/csv/community/csv-a', { page: "Can't open this CSV" }],
  ['/editor', '/editor', { redirect: '/csv/editor', page: null, shows: 'Bring your points in' }],
  ['/auth/callback', '/auth/callback', { shell: 'AuthCallback' }],
  ['/tracker', '/tracker', { redirect: '/tracker/settings', page: 'Tracker Import' }],
  ['/tracker/explore', '/tracker/explore', { page: null, shows: 'No tracker data yet' }],
  ['/tracker/connections', '/tracker/connections', { page: null, shows: 'This works off the tracker data' }],
  ['/tracker/game', '/tracker/game', { page: null, shows: 'Paste a game-state file above, or load an example' }],
  ['/tracker/aliases', '/tracker/aliases', { page: 'User Aliases' }],
  ['/tracker/settings', '/tracker/settings', { page: 'Tracker Import' }],
  // The Games pages read the mock's official games and the season under the explorer's id: the URLs
  // name the mock's game-1 and player-a (their ids).
  ['/games', '/games', { page: 'Games' }],
  ['/games/mine', '/games/mine', { page: 'My games' }],
  ['/games/players/:discordId', '/games/players/100000000000000001', { page: 'player-a' }],
  ['/games/mystery-gauntlet-season-1', '/games/mystery-gauntlet-season-1', { page: 'Synthetic Gauntlet' }],
  ['/games/mystery-gauntlet-season-1/stats', '/games/mystery-gauntlet-season-1/stats', { page: 'Synthetic Gauntlet' }],
  ['/games/:gameId', '/games/1', { page: 'game-1' }],
  ['/games/:gameId/seasons/:season', '/games/1/seasons/2', { page: 'Season 2' }],
  // The board on the mock's public open-cup: its title, at its Rounds tab and at the Map tab's two
  // URLs. The page loads its board once, when it mounts, so the three visits stay on one board.
  ['/leaderboard/:slug/:tab?/:sub?', '/leaderboard/open-cup/rounds', { page: 'Open Cup', standalone: true }],
  ['/leaderboard/:slug/:tab?/:sub?', '/leaderboard/open-cup/map', { page: 'Open Cup', standalone: true }],
  ['/leaderboard/:slug/:tab?/:sub?', '/leaderboard/open-cup/map/full', { page: 'Open Cup', standalone: true }],
  ['/verify', '/verify', { page: 'Fair Draw', standalone: true }],
  ['/passport', '/passport', { gone: 'not on this site (D57)' }],
  ['/s/:code', '/s/abc', { shell: 'ShortRedirect' }],
  ['/guide', '/guide', { page: "Welcome to Cellery's TPG Tools" }],
  ['/admin', '/admin', { page: 'Games page moderation' }],
  ['/labs/data', '/labs/data', { page: null, shows: 'Where continents end' }],
  ['/labs/analysis', '/labs/analysis', { redirect: '/analysis/proximity', page: null, shows: PROXIMITY, search: '', hash: '' }],
  ['/poc/closest', '/poc/closest', { redirect: '/analysis/proximity', page: null, shows: PROXIMITY, search: '', hash: '' }],
  ['/poc/explorer', '/poc/explorer', { redirect: '/tracker/explore', page: null, shows: 'No tracker data yet' }],
  ['/poc/csv', '/poc/csv', { redirect: '/csv/editor', page: null, shows: 'Bring your points in' }],
];

// jsdom has no WebAssembly from a 503 (a browser loads it). The CSV editor starts WASM as it opens
// without waiting for it (`void initWasm()`), so its rejection would go unhandled here: on the
// editor's routes, initWasm answers false instead, as it does when WASM isn't there. Only there:
// anywhere else the rejection is the module's own, so a page that started WASM without handling it
// would fail this test. The editor's routes are its own and its two old addresses, which redirect to
// it (the editor opens, and starts WASM, before the address changes). Proximity starts it the same
// way as it mounts (`void initWasm().then(…)`), at /analysis/proximity and at its four old addresses,
// which redirect to it (it mounts before the address changes).
// The module's own console error still comes (the last test allows it), and so does the shell's warning.
vi.mock('@tpg-kit/geo-wasm', async (importOriginal) => {
  const original = await importOriginal<typeof import('@tpg-kit/geo-wasm')>();
  return {
    ...original,
    initWasm: (...args: Parameters<typeof original.initWasm>) => {
      const started = original.initWasm(...args);
      return ['/csv/editor', '/editor', '/poc/csv', '/analysis/proximity', '/', '/analysis', '/labs/analysis', '/poc/closest'].includes(location.pathname)
        ? started.catch(() => false)
        : started;
    },
  };
});

// MapLibre can't run in jsdom (it needs WebGL): the map pages (verify's, so far) draw on ui/map's
// recording fake, as the map's own tests do, over a synthetic basemap.
vi.mock('maplibre-gl', () => import('../../../ui/map/src/fake-maplibre.test-utils'));
const BASEMAP = { version: 8, name: 'synthetic basemap', sources: {}, layers: [{ id: 'background', type: 'background' }] };

/** The query and the hash every visit carries, which every landing keeps. */
const QUERY = '?s=abc%20def&t=1';
const HASH = '#part';
const GATE = 'You need to be logged in to access this';

let site: SiteConfig;
let dispose: () => void = () => {};
/** Each console error, with the path it was logged on. */
const errors: { at: string; args: unknown[] }[] = [];

beforeAll(async () => {
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void errors.push({ at: location.pathname, args }));
  // Nothing reaches a network: the WASM module's fetch and any other answer 503 (the mock backend
  // answers from memory), but a map's basemap style, which is a synthetic one (a map page reads it
  // before it makes its map, MapLibre's fake above), and the city files the classic Cities page reads
  // from the site's data folder (@tpg-kit/geodata's, D58), answered from that folder as the site
  // serves it (vite/geodata.ts).
  const cityFile = (url: string) => /\/data\/(city-data(?:-full)?\/[\w.]+\.json)$/.exec(url.split('?')[0])?.[1];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: unknown) => {
      const city = cityFile(String(url));
      if (city) return Promise.resolve(new Response(readFileSync(join(geodataDir(), city)), { status: 200 }));
      return Promise.resolve(/\/style\.json$/.test(String(url)) ? new Response(JSON.stringify(BASEMAP), { status: 200 }) : new Response('', { status: 503 }));
    }),
  );
  // jsdom has no Worker: Line Heat starts its run on a pool of them 350 ms after it opens, which a
  // slow visit could reach. A stand-in that never answers.
  vi.stubGlobal(
    'Worker',
    class {
      onmessage = null;
      onerror = null;
      postMessage() {}
      terminate() {}
    },
  );
  // The router scrolls to the top at each navigation; jsdom has no scrolling (it says so on stderr).
  window.scrollTo = () => {};
  // Nor scrolling an element into view: the board's Map tab keeps its current round's chip in view.
  Element.prototype.scrollIntoView ??= () => {};
  // Nor does it see what's on screen: the Guide's contents watch its sections with this.
  window.IntersectionObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  } as unknown as typeof IntersectionObserver;
  window.history.replaceState({}, '', '/analysis/proximity');
  site = (await import('./site.config')).default;
  const solid = await import('solid-js');
  const { render } = await import('solid-js/web');
  const { ShellApp } = await import('@tpg-kit/shell');
  const container = document.createElement('div');
  document.body.append(container);
  const stop = render(() => solid.createComponent(ShellApp, { site }), container);
  dispose = () => {
    stop();
    container.remove();
  };
  await vi.waitFor(() => expect(document.querySelector('main')?.textContent).toContain(PROXIMITY), { timeout: 100_000 });
});

afterAll(() => {
  dispose();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The page's heading: the first <h1> in <main>. */
const heading = () => document.querySelector('main h1')?.textContent?.trim() ?? null;

/** Go to a URL the way a link the router doesn't own does (the address changes, then popstate). */
function visit(url: string) {
  window.history.pushState({}, '', url);
  window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
}

describe('every recorded route on the site', () => {
  it('lists the recorded routes: 60, each once (the board three times, at three of its URLs)', () => {
    const routes = ROUTES.map(([path]) => path);
    expect(new Set(routes).size).toBe(60);
    expect(routes.length).toBe(62);
  });

  for (const [path, url, lands] of ROUTES) {
    if ('shell' in lands) continue;
    it(`${path}: ${url} ${'redirect' in lands ? `→ ${lands.redirect}` : 'gate' in lands ? '(the sign-in gate)' : 'gone' in lands ? `(gone: ${lands.gone})` : `(${'shows' in lands ? lands.shows : lands.page})`}`, async () => {
      visit(`${url}${QUERY}${HASH}`);
      const where = 'redirect' in lands ? lands.redirect : url;
      const page = 'gate' in lands || ('redirect' in lands && lands.page === 'gate') ? GATE : 'gone' in lands ? 'Not found' : lands.page;
      await vi.waitFor(
        () => {
          expect([location.pathname, location.search, location.hash, heading()]).toEqual([
            where,
            'search' in lands && lands.search !== undefined ? lands.search : QUERY,
            'hash' in lands && lands.hash !== undefined ? lands.hash : HASH,
            page,
          ]);
          if ('shows' in lands) expect(document.querySelector('main')?.textContent).toContain(lands.shows);
        },
        { timeout: 30_000 },
      );
      const standalone = 'standalone' in lands && lands.standalone === true;
      expect(document.querySelector('nav') === null).toBe(standalone);
    });
  }

  // The classic Closest's land seed pool samples land: here the coastline answers 503 too, which the
  // geocoder's land check says on the console, on a /closest/ route only (the page's land work
  // outlives its visit, so the line can come on the next route, /closest/worldcup);
  // a browser loads it.
  it("logs no console error on the way (but the 503s': jsdom has no WebAssembly from one, and no coastline on /closest/*; a browser loads both)", () => {
    const wasm = ({ args: e }: { args: unknown[] }) => e[0] === '[WASM] Failed to initialize:' && String((e[1] as Error)?.message).includes('WebAssembly');
    const coastline = ({ at, args: e }: { at: string; args: unknown[] }) =>
      at.startsWith('/closest/') && e[0] === '[Land] Failed to load the coastline index:' && (e[1] as Error)?.message === 'HTTP 503';
    expect(errors.filter((e) => !wasm(e) && !coastline(e))).toEqual([]);
    expect(errors.filter(coastline).length).toBeGreaterThan(0);
  });
});

describe('the route names the widgets link to (D45)', () => {
  it('resolve through link() to the recorded paths', async () => {
    const { link } = await import('@tpg-kit/shell');
    expect([
      link('tracker:settings'),
      link('csv:editor'),
      link('csv:community', { id: 'csv-a' }),
      link('games:game', { id: 'game-a' }),
      link('games:player', { id: 'player-a' }),
    ]).toEqual(['/tracker/settings', '/csv/editor', '/csv/community/csv-a', '/games/game-a', '/games/players/player-a']);
    expect(() => link('games:player')).toThrow('needs "id"');
  });

  it('and the names the pages link by: boards, verify, the games overview and the classic pages', async () => {
    const { link } = await import('@tpg-kit/shell');
    expect([
      link('boards:board', { slug: 'cup-a' }),
      link('boards:board', { slug: 'cup-a', tab: 'map', sub: 'full' }),
      link('verify:verify', { c: 'abc' }),
      link('games:overview'),
      link('proximity:analysis', { s: 'x' }),
      link('proximity:closest-single'),
      link('proximity:midpoint-cities'),
    ]).toEqual([
      '/leaderboard/cup-a',
      '/leaderboard/cup-a/map/full',
      '/verify?c=abc',
      '/games',
      '/analysis/proximity?s=x',
      '/closest/single',
      '/midpoint/cities',
    ]);
  });
});
