// The service worker read as data: load a src/sw.ts with Workbox's stand-ins
// (workbox.test-utils.ts) and a fake worker scope, then write down what it does at start-up, which
// route each URL of a list meets and with what strategy, cache and plugins (its routing table), what
// it clears on activate, and where a navigation's answer comes from as the precache, the network and
// Cache Storage fail one by one. sw.equivalence.test.ts reads the site's worker this way and compares
// it with the golden.

import { PRODUCTION_BOT_URL } from '../../src/backend';
import { SITE_META } from '../../src/site.meta';
import { resetWorkbox, workboxWorld } from './workbox.test-utils';

/** The site's origin in the cases: what `sameOrigin` is judged against. */
export const SW_ORIGIN = 'https://site.example.invalid';

/** The production Worker (site.meta.ts). */
const WORKER = SITE_META.workers.production;

/** What the build hands the worker as its precache list (self.__WB_MANIFEST). */
export const MANIFEST = [
  { url: 'index.html', revision: 'r-index' },
  { url: 'assets/index-abcdef.js', revision: null },
  { url: 'assets/index-abcdef.css', revision: null },
  { url: 'registerSW.js', revision: 'r-register' },
];

export interface UrlCase {
  url: string;
  method?: string;
  /** Sent with an Authorization header (a signed-in request). */
  signedIn?: boolean;
}

/** The URLs the routing table is read on. */
export const URL_CASES: UrlCase[] = [
  // the precache
  { url: `${SW_ORIGIN}/index.html` },
  { url: `${SW_ORIGIN}/` },
  { url: `${SW_ORIGIN}/assets/index-abcdef.js` },
  { url: `${SW_ORIGIN}/assets/index-OLD.js` },
  { url: `https://elsewhere.example.invalid/assets/index-abcdef.js` },
  // fonts
  { url: 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500&display=swap' },
  { url: 'https://fonts.gstatic.com/s/inter/v13/abc.woff2' },
  // MapLibre's CSS from unpkg
  { url: 'https://unpkg.com/maplibre-gl@5.15.0/dist/maplibre-gl.css' },
  { url: 'https://unpkg.com/solid-js@1.9.10/dist/solid.js' },
  // map styles
  { url: 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json' },
  { url: 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/sprite.png' },
  { url: `${SW_ORIGIN}/styles/style.json` },
  // map tiles
  { url: 'https://tile.openstreetmap.org/3/4/2.png' },
  { url: 'https://a.basemaps.cartocdn.com/dark_all/3/4/2.png' },
  { url: 'https://tiles.basemaps.cartocdn.com/vectortiles/carto.streets/v1/3/4/2.mvt' },
  { url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/3/2/4' },
  { url: 'https://tiles.example.invalid/3/4/2.pbf' },
  { url: 'https://tiles.example.invalid/3/4/2.webp?key=k' },
  { url: `${SW_ORIGIN}/tiles/3/4/2.mvt` },
  // the Worker: anonymous GETs only
  { url: `${WORKER}/csvs` },
  { url: `${WORKER}/csvs/csv-a` },
  { url: `${WORKER}/csvs/csv-a`, signedIn: true },
  { url: `${WORKER}/csvs/csv-a`, method: 'HEAD' },
  { url: `${WORKER}/csvs/csv-a`, method: 'PUT' },
  { url: `${WORKER}/csvs/csv-a`, method: 'DELETE' },
  { url: `${WORKER}/leaderboards` },
  { url: `${WORKER}/leaderboards/open-cup` },
  { url: `${WORKER}/leaderboards/open-cup/meta` },
  { url: `${WORKER}/leaderboards/open-cup/live` },
  { url: `${WORKER}/leaderboards/hidden-cup`, signedIn: true },
  { url: `${WORKER}/leaderboards/open-cup`, method: 'PUT', signedIn: true },
  { url: `${WORKER}/me`, signedIn: true },
  { url: `${WORKER}/aliases`, signedIn: true },
  { url: `${WORKER}/backup`, signedIn: true },
  { url: `${WORKER}/seasons/season-a.kml`, signedIn: true },
  { url: `${WORKER}/seasons/season-a.json` },
  { url: `${WORKER}/tournaments/tournament-a.json` },
  { url: `${WORKER}/worldcup/config` },
  { url: `${WORKER}/s/abcdef` },
  { url: `${WORKER}/auth/refresh`, method: 'POST' },
  { url: `${WORKER.replace('https://', 'https://api.')}/csvs` },
  { url: `${WORKER}.example.invalid/csvs` },
  { url: 'https://preview-worker.example.invalid/csvs' },
  // the bot and Discord: never
  { url: `${PRODUCTION_BOT_URL}/games` },
  { url: 'https://discord.com/api/users/@me', signedIn: true },
  // the site's own files
  { url: `${SW_ORIGIN}/data/countries.json` },
  { url: `${SW_ORIGIN}/data/geocoding/cells.bin` },
  { url: `${SW_ORIGIN}/csv/points.csv` },
  { url: `${SW_ORIGIN}/city-data/cities.json` },
  { url: `https://elsewhere.example.invalid/data/countries.json` },
  { url: `${SW_ORIGIN}/challonge/tournament-a` },
  { url: `${SW_ORIGIN}/s/abcdef` },
  { url: `${SW_ORIGIN}/favicon.svg` },
];

/** A case's row id: the method, the URL, and whether it's signed in. */
export const urlCaseId = (c: UrlCase) => `${c.method ?? 'GET'} ${c.url}${c.signedIn ? ' (signed in)' : ''}`;

type Listener = (event: unknown) => void;

/** The worker scope the module runs in: its listeners, and what it asked of it. */
interface FakeScope {
  listeners: Record<string, Listener[]>;
  __WB_MANIFEST: unknown[];
  addEventListener(type: string, listener: Listener): void;
  skipWaiting(): Promise<void>;
}

const globals = globalThis as unknown as { self?: unknown; caches?: unknown; fetch: typeof fetch };

/** Load a worker module (`load` imports it) into a fresh fake scope, Workbox's record reset first. */
export async function loadWorker(load: () => Promise<unknown>): Promise<FakeScope> {
  resetWorkbox();
  const calls = workboxWorld().calls;
  const scope: FakeScope = {
    listeners: {},
    __WB_MANIFEST: structuredClone(MANIFEST),
    addEventListener(type, listener) {
      calls.push(`self.addEventListener(${type})`);
      (scope.listeners[type] ??= []).push(listener);
    },
    async skipWaiting() {
      calls.push('self.skipWaiting');
    },
  };
  globals.self = scope;
  await load();
  return scope;
}

/** What the worker did as it loaded: Workbox's calls and the scope's, in order, and its precache list. */
function startUpOf() {
  const world = workboxWorld();
  return { calls: [...world.calls], precached: world.precached };
}

/** The route each URL meets first (as Workbox's router: in registration order, for the request's method). */
function routingTableOf(): Record<string, unknown> {
  const routes = workboxWorld().routes;
  const out: Record<string, unknown> = {};
  for (const c of URL_CASES) {
    const url = new URL(c.url);
    const request = new Request(c.url, { method: c.method ?? 'GET', headers: c.signedIn ? { Authorization: 'Bearer token-a' } : {} });
    const index = routes.findIndex((r) => r.method === request.method && r.capture({ url, request, sameOrigin: url.origin === SW_ORIGIN }));
    out[urlCaseId(c)] = index < 0 ? { route: null } : { route: index, rule: routes[index].handler.describe() };
  }
  return out;
}

/** A fake Cache Storage: what match answers (the shell, nothing, or a throw), and every call. */
function fakeCaches(held: 'shell' | 'none' | 'throw') {
  const calls: unknown[] = [];
  return {
    calls,
    match: async (url: string, options?: unknown) => {
      calls.push(['match', url, options]);
      if (held === 'throw') throw new Error('Cache Storage unavailable');
      return held === 'shell' ? new Response('the shell from Cache Storage', { headers: { 'Content-Type': 'text/html' } }) : undefined;
    },
    delete: async (name: string) => {
      calls.push(['delete', name]);
      return true;
    },
  };
}

/** What activate clears. */
async function activateOf(scope: FakeScope) {
  const caches = fakeCaches('none');
  globals.caches = caches;
  const waits: Promise<unknown>[] = [];
  for (const listener of scope.listeners.activate ?? []) listener({ waitUntil: (p: Promise<unknown>) => waits.push(p) });
  await Promise.all(waits);
  return { listeners: scope.listeners.activate?.length ?? 0, waitUntil: waits.length, caches: caches.calls };
}

export interface NavigationScenario {
  id: string;
  precache: 'shell' | 'none' | 'throw';
  network: 'ok' | 404 | 500 | 'offline';
  held: 'shell' | 'none' | 'throw';
}

export const NAVIGATION_SCENARIOS: NavigationScenario[] = [
  { id: 'the precached shell first', precache: 'shell', network: 'ok', held: 'shell' },
  { id: 'no precached shell: the network', precache: 'none', network: 'ok', held: 'shell' },
  { id: 'the precache throws: the network', precache: 'throw', network: 'ok', held: 'shell' },
  { id: 'no precache, the network answers 404: Cache Storage', precache: 'none', network: 404, held: 'shell' },
  { id: 'no precache, the network answers 500: Cache Storage', precache: 'none', network: 500, held: 'shell' },
  { id: 'no precache, offline: Cache Storage', precache: 'none', network: 'offline', held: 'shell' },
  { id: 'nothing anywhere: the offline page', precache: 'none', network: 'offline', held: 'none' },
  { id: 'everything throws: the offline page', precache: 'throw', network: 'offline', held: 'throw' },
  { id: 'a 404 and nothing held: the offline page', precache: 'none', network: 404, held: 'none' },
];

/** Where a navigation's answer came from in each scenario, and what the worker asked on the way. */
async function navigationOf(scope: FakeScope) {
  const realFetch = globals.fetch;
  const out: Record<string, unknown> = {};
  try {
    for (const s of NAVIGATION_SCENARIOS) {
      const world = workboxWorld();
      world.matchPrecacheCalls = [];
      world.matchPrecache = async () => {
        if (s.precache === 'throw') throw new Error('precache unreadable');
        return s.precache === 'shell' ? new Response('the precached shell', { headers: { 'Content-Type': 'text/html' } }) : undefined;
      };
      const fetched: string[] = [];
      globals.fetch = (async (request: { url: string }) => {
        fetched.push(request.url);
        if (s.network === 'offline') throw new TypeError('Failed to fetch');
        return new Response(s.network === 'ok' ? 'the shell from the network' : 'an error page', { status: s.network === 'ok' ? 200 : s.network });
      }) as unknown as typeof fetch;
      const caches = fakeCaches(s.held);
      globals.caches = caches;
      let answer: Promise<Response> | undefined;
      const request = { mode: 'navigate', url: `${SW_ORIGIN}/leaderboard/open-cup?tab=map` };
      for (const listener of scope.listeners.fetch ?? []) listener({ request, respondWith: (p: Promise<Response>) => (answer = p) });
      const res = answer ? await answer : undefined;
      out[s.id] = {
        status: res?.status ?? null,
        type: res?.headers.get('content-type') ?? null,
        body: res ? await res.text() : null,
        matchPrecache: [...world.matchPrecacheCalls],
        fetched,
        caches: caches.calls,
      };
    }
    // Anything but a navigation is left to the routes.
    let responded = false;
    for (const listener of scope.listeners.fetch ?? [])
      listener({ request: { mode: 'cors', url: `${SW_ORIGIN}/data/countries.json` }, respondWith: () => (responded = true) });
    out['a request that is not a navigation'] = { responded };
  } finally {
    globals.fetch = realFetch;
  }
  return out;
}

/** The whole reading of a worker module. */
export async function readWorker(load: () => Promise<unknown>) {
  const scope = await loadWorker(load);
  return {
    startUp: startUpOf(),
    listeners: Object.fromEntries(Object.entries(scope.listeners).map(([type, list]) => [type, list.length])),
    routes: routingTableOf(),
    activate: await activateOf(scope),
    navigation: await navigationOf(scope),
  };
}
