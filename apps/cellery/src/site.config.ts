// Cellery's site (D47, D60): its name and addresses (site.meta.ts), the nav, the backend, the
// servers, the trackers sheet, the tools (tools.ts, then the private ones on the dev server and in
// labs builds) and the platform the shell installs.
//
// - The nav: each section's colour, icon and default page, and the Classic menu's tooltip. Host is for
//   signed-in users. Labs is the private tools' section: in a public build nothing is in it, so it
//   isn't shown.
// - The backend is the build's (src/backend.ts): the mock (D40) for the dev server, the tests and a
//   plain build; the preview Worker (read only, no bot, D69) for `--mode preview`;
//   the Worker and the bot for `--mode production-worker`. A Worker backend has the Worker's address
//   (site.meta.ts) and the Discord OAuth app's client id (a public id that lives only here, D18). The
//   servers follow it: the mock's on the mock, the site's own (servers.ts, D49) on the Worker.
// - The trackers sheet: the default one.
// - The platform: the map data (`@tpg-kit/geodata`'s data/, which vite/geodata.ts serves at /data/
//   and copies into the build), the site's shared Workers (the geocoder, the tracker's parser, and
//   the photo decoder with the site's HEIC decoder: D41, D60; each tool writes its own), the WASM
//   accelerator, the Google Maps key (VITE_GOOGLE_MAPS_KEY) and the Twemoji folder.

import { MOCK_SERVERS } from '@tpg-kit/client/mock';
import * as geoWasm from '@tpg-kit/geo-wasm';
import { defineSite, type SiteBackend, type SiteConfig } from '@tpg-kit/shell';
import privateTools from 'virtual:tpg-private-tools';
import { type BackendMode, backendMode, PRODUCTION_BOT_URL } from './backend';
import { TPG_SERVERS } from './servers';
import { SITE_META } from './site.meta';
import { publicTools } from './tools';

/**
 * The Discord OAuth app's client id, a public id (D18: it lives in this file and in the Worker's
 * wrangler.toml). D73: written by script, allowed in this file by the privacy allowlist's
 * numbersInPaths entry.
 */
const DISCORD_CLIENT_ID = '1492121181019574443';

/** The backend and the bot for each mode (src/backend.ts says which build is which). */
export function backendFor(mode: BackendMode): { backend: SiteBackend; bot?: SiteConfig['bot'] } {
  if (mode === 'mock') return { backend: { kind: 'mock' } };
  const backend: SiteBackend = { kind: 'worker', url: SITE_META.workers[mode], discordClientId: DISCORD_CLIENT_ID };
  // The preview has no bot (D69): the browser would call it, and its actions post in Discord.
  return mode === 'preview' ? { backend } : { backend, bot: { url: PRODUCTION_BOT_URL } };
}

const { backend, bot } = backendFor(backendMode(import.meta.env.MODE));

export default defineSite({
  name: SITE_META.name,
  description: SITE_META.description,
  shortName: SITE_META.shortName,
  logo: SITE_META.logo,
  origin: SITE_META.origin,
  // Who a community CSV's page sends you to about a problem CSV (D61): a channel, no person's handle.
  contact: 'the TPG Tools channel on Discord',
  home: '/analysis/proximity',
  backend,
  ...(bot ? { bot } : {}),
  servers: backend.kind === 'mock' ? MOCK_SERVERS : TPG_SERVERS,
  dev: import.meta.env.DEV,
  tracker: {
    defaultSheetUrl: 'https://docs.google.com/spreadsheets/d/1RnCVhB6r9I5VtaNqFSseP_Ozbn6TONzMxebpjShUVF4/edit?gid=0#gid=0',
  },
  nav: [
    {
      // Closest & Midpoint became one tool (Proximity); the pages it replaced stay at their old
      // URLs under "Classic". World Cup and Tournament are unlisted (direct link only).
      id: 'analysis',
      label: 'Analysis',
      color: 'accent-blue',
      icon: 'M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z',
      defaultPath: '/analysis/proximity',
      classicTitle: 'The previous Closest & Midpoint pages, kept as they were',
    },
    {
      id: 'csv',
      label: 'CSV',
      color: 'accent-green',
      icon: 'M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z',
    },
    {
      id: 'tracker',
      label: 'Tracker',
      color: 'accent-purple',
      icon: 'M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z',
      // Land on Settings: that's where you import, the prerequisite for the rest.
      defaultPath: '/tracker/settings',
    },
    {
      id: 'games',
      label: 'Games',
      color: 'accent-yellow',
      icon: 'M16.5 18.75h-9m9 0a3 3 0 013 3h-15a3 3 0 013-3m9 0v-3.375c0-.621-.503-1.125-1.125-1.125h-.871M7.5 18.75v-3.375c0-.621.504-1.125 1.125-1.125h.872m5.007 0H9.497m5.007 0a7.454 7.454 0 01-.982-3.172M9.497 14.25a7.454 7.454 0 00.981-3.172M5.25 4.236c-.982.143-1.954.317-2.916.52A6.003 6.003 0 007.73 9.728M5.25 4.236V4.5c0 2.108.966 3.99 2.48 5.228M5.25 4.236V2.721C7.456 2.41 9.71 2.25 12 2.25c2.291 0 4.545.16 6.75.47v1.516M7.73 9.728a6.726 6.726 0 002.748 1.35m8.272-6.842V4.5c0 2.108-.966 3.99-2.48 5.228m2.48-5.492a46.32 46.32 0 012.916.52 6.003 6.003 0 01-5.395 4.972m0 0a6.726 6.726 0 01-2.749 1.35m0 0a6.772 6.772 0 01-3.044 0',
    },
    {
      // For organisers: hidden from the nav unless signed in (the pages are behind the sign-in gate).
      id: 'host',
      label: 'Host',
      color: 'accent-red',
      icon: 'M11 5.882V19.24a1.76 1.76 0 01-3.417.592l-2.147-6.15M18 13a3 3 0 100-6M5.436 13.683A4.001 4.001 0 017 6h1.832c4.1 0 7.625-1.234 9.168-3v14c-1.543-1.766-5.067-3-9.168-3H7a3.988 3.988 0 01-1.564-.317z',
      requiresAuth: true,
    },
    { id: 'labs', label: 'Labs' },
  ],
  tools: [...publicTools, ...privateTools],
  platform: {
    dataUrl: new URL('/data/', document.baseURI).href,
    workers: {
      geocoder: () => new Worker(new URL('./geocoder.worker.ts', import.meta.url), { type: 'module' }),
      trackerParse: () => new Worker(new URL('./tracker-parse.worker.ts', import.meta.url), { type: 'module' }),
      photoDecode: () => new Worker(new URL('./photo-decode.worker.ts', import.meta.url), { type: 'module' }),
    },
    wasm: { module: geoWasm },
    googleMapsKey: import.meta.env.VITE_GOOGLE_MAPS_KEY,
    twemojiBaseUrl: 'https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/svg',
  },
});
