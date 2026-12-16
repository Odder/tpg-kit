/// <reference lib="webworker" />
import { precacheAndRoute, cleanupOutdatedCaches, matchPrecache } from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { NetworkFirst, CacheFirst, StaleWhileRevalidate } from 'workbox-strategies';
import { clientsClaim } from 'workbox-core';
import { ExpirationPlugin } from 'workbox-expiration';
import { CacheableResponsePlugin } from 'workbox-cacheable-response';
import { backendMode } from './backend';
import { SITE_META } from './site.meta';

declare let self: ServiceWorkerGlobalScope;

// ─── Update promptly (works with registerType: 'autoUpdate') ───
// Without these, a new SW waits until every tab closes before activating, so a
// fresh deploy's index.html (with new hashed asset names) can be served by an
// OLD worker whose precache only has the old assets — a recipe for a stale shell
// requesting files this deploy no longer has. Take over as soon as we're ready.
self.skipWaiting();
clientsClaim();

// ─── SPA navigation fallback ───
// Serve the PRECACHED index.html for every navigation (address bar, refresh,
// link clicks) — the SPA router handles the actual route. Preferring the
// precache keeps the shell and its hashed asset references in lockstep: each
// deploy updates index.html and its assets together, so the shell can never ask
// for a CSS/JS hash the active worker doesn't have. (A stale NetworkFirst shell
// previously caused the host's SPA fallback to answer a missing .css with
// index.html → a MIME-type error.)
//
// This is a hand-written fetch listener rather than a Workbox NavigationRoute,
// and it is registered BEFORE any route so it sees the event first. The reason
// is stability. Routed through Workbox's precache strategy, a navigation whose
// precache entry has gone — storage cleared under a running worker, an eviction,
// a quota error — rejects somewhere below the route layer, and the browser turns
// that into ERR_FAILED: the site refuses to open on an ordinary reload while a
// hard reload (which bypasses the worker) looks perfectly fine. Neither a
// try/catch inside the route handler nor a router-wide setCatchHandler catches
// it; both were tried and measured. Owning the event is what makes the fallback
// chain below actually reachable.
//
// A worker must never be the reason a page won't open.
const SHELL_URL = '/index.html';

/** Honest last word, and better than the browser's "this site can't be reached". */
function offlineShell(): Response {
  return new Response(
    '<!doctype html><meta charset="utf-8"><title>Offline</title>' +
      '<p style="font:16px system-ui;padding:2rem">You are offline and this page ' +
      "hasn't been cached yet. Reconnect and reload.",
    { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
  );
}

async function handleNavigation(request: Request): Promise<Response> {
  // 1. The precached shell, which is the one guaranteed to match the assets
  //    this worker holds.
  try {
    const precached = await matchPrecache(SHELL_URL);
    if (precached) return precached;
  } catch {
    // Precache unreadable — carry on down the chain.
  }
  // 2. The network. Asking for the original URL rather than /index.html keeps
  //    any per-route rewriting the edge does (link previews) intact.
  try {
    const fresh = await fetch(request);
    if (fresh && fresh.ok) return fresh;
  } catch {
    // Offline.
  }
  // 3. Anything still lying around. ignoreSearch because the precache stores
  //    the shell under a revisioned key (index.html?__WB_REVISION__=…), so a
  //    plain match for '/index.html' never hits it.
  try {
    const held = await caches.match(SHELL_URL, { ignoreSearch: true });
    if (held) return held;
  } catch {
    // Cache Storage unavailable.
  }
  return offlineShell();
}

self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return;
  event.respondWith(handleNavigation(event.request));
});

// ─── Precache built assets ───
// The plugin injects the list of built files (JS, CSS, HTML, WASM, etc.) here.
// This is what makes offline work — on install, every hashed asset is cached.
precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();

// One-time cleanup of runtime caches no route writes any more. Unlike the
// precache, cleanupOutdatedCaches() never touches these: the legacy navigation
// cache (see below; a stale index.html could linger there across deploys), the
// retired player API's player data, and the font stylesheet as it was stored
// before 2026-12-17, which Chrome can't read back (see Google Fonts).
self.addEventListener('activate', (event) => {
  event.waitUntil(Promise.all(['tpg-navigations', 'tpg-api', 'tpg-font-stylesheets'].map((name) => caches.delete(name))));
});

// ─── Google Fonts ───
// Font stylesheets change rarely → stale-while-revalidate. Only a readable answer
// is kept: the page is cross-origin isolated (public/_headers), and there Chrome
// throws when an opaque one is read back from the cache, so the page loses its
// fonts. index.html asks for the stylesheet with `crossorigin`, which makes it readable.
registerRoute(
  ({ url }) => url.origin === 'https://fonts.googleapis.com',
  new StaleWhileRevalidate({ cacheName: 'tpg-font-css', plugins: [new CacheableResponsePlugin({ statuses: [200] })] }),
);
// Font files are immutable (hashed URLs) → cache-first
registerRoute(
  ({ url }) => url.origin === 'https://fonts.gstatic.com',
  new CacheFirst({
    cacheName: 'tpg-font-files',
    plugins: [new ExpirationPlugin({ maxEntries: 30, maxAgeSeconds: 365 * 24 * 60 * 60 }), new CacheableResponsePlugin({ statuses: [0, 200] })],
  }),
);

// ─── MapLibre CSS (from unpkg) ───
registerRoute(
  ({ url }) => url.origin === 'https://unpkg.com' && url.pathname.includes('maplibre'),
  new CacheFirst({
    cacheName: 'tpg-maplibre-css',
    plugins: [new ExpirationPlugin({ maxEntries: 5, maxAgeSeconds: 30 * 24 * 60 * 60 }), new CacheableResponsePlugin({ statuses: [0, 200] })],
  }),
);

// ─── Map tile style JSON ───
// Style definitions update occasionally → network-first with cache fallback
registerRoute(
  ({ url }) => url.pathname.endsWith('style.json') || (url.hostname.includes('basemaps.cartocdn.com') && url.pathname.includes('gl/')),
  new NetworkFirst({
    cacheName: 'tpg-map-styles',
    plugins: [new ExpirationPlugin({ maxEntries: 10, maxAgeSeconds: 7 * 24 * 60 * 60 }), new CacheableResponsePlugin({ statuses: [0, 200] })],
  }),
);

// ─── Map raster tiles ───
// Cache tiles the user has viewed for offline use. Limit count to prevent
// unbounded storage. Opaque (no-cors) responses are cached too (status 0).
registerRoute(
  ({ url }) =>
    url.hostname.includes('tile.openstreetmap.org') ||
    (url.hostname.includes('basemaps.cartocdn.com') && /\/\d+\/\d+\/\d+/.test(url.pathname)) ||
    url.hostname.includes('server.arcgisonline.com') ||
    /\/\d+\/\d+\/\d+\.(png|jpg|jpeg|webp|pbf|mvt)$/.test(url.pathname),
  new CacheFirst({
    cacheName: 'tpg-map-tiles',
    plugins: [new ExpirationPlugin({ maxEntries: 600, maxAgeSeconds: 30 * 24 * 60 * 60 }), new CacheableResponsePlugin({ statuses: [0, 200] })],
  }),
);

// ─── Community Library API (the site's Worker) ───
// The Worker this build talks to, from the site's config (D71): src/backend.ts
// picks the backend by the build's mode, src/site.meta.ts has each Worker's
// address. The mock has none (its Worker is a fake inside the page), and
// neither has a Worker whose address isn't known yet: then nothing matches.
const workerAddress = (() => {
  const mode = backendMode(import.meta.env.MODE);
  return mode === 'mock' ? '' : SITE_META.workers[mode];
})();
const WORKER_HOST = workerAddress ? new URL(workerAddress).hostname : null;

// Only ANONYMOUS GETs are cached. Authenticated requests (Authorization
// header present) bypass the SW entirely and go straight to the network —
// caching them is a leak risk because a per-user response could end up
// served to a different user from the same browser cache.
//
// Anonymous responses are public-by-definition and safe to cache via
// NetworkFirst: always shows fresh data when online (no
// networkTimeoutSeconds → SW waits for the live response), falls back to
// the last fetch when offline.
//
// Only 200s are cached: 404s must NOT shadow live data because a
// deleted-then-recreated CSV would otherwise serve "not found" forever.
//
// Writes (PUT/PATCH/DELETE) are not handled here at all. workbox
// `registerRoute` only matches GET by default, so non-GET methods pass
// through untouched — exactly what we want for trust-boundary writes.
registerRoute(
  ({ url, request }) => url.hostname === WORKER_HOST && request.method === 'GET' && !request.headers.has('Authorization'),
  new NetworkFirst({
    cacheName: 'tpg-community-api',
    plugins: [new ExpirationPlugin({ maxEntries: 100, maxAgeSeconds: 7 * 24 * 60 * 60 }), new CacheableResponsePlugin({ statuses: [200] })],
  }),
);

// ─── Local data files (city data, CSVs in public/) ───
registerRoute(
  ({ url, sameOrigin }) => sameOrigin && (url.pathname.startsWith('/csv/') || url.pathname.startsWith('/city-data/') || url.pathname.startsWith('/data/')),
  new CacheFirst({
    cacheName: 'tpg-local-data',
    plugins: [new ExpirationPlugin({ maxEntries: 50, maxAgeSeconds: 30 * 24 * 60 * 60 })],
  }),
);
