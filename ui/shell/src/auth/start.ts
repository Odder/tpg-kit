// The sign-in's start at the site install (D47): the site's servers registry, its one API client and
// the session, bound late (the client asks the session for a token at each call, and the session
// reads the client when it renews), so neither needs the other to be built.
//
// - The Worker: @tpg-kit/client over `site.backend.url`, with the session's ensureFreshToken and
//   refreshAccessToken, the site's passthroughs and bot, the Games cache (@tpg-kit/browser/caches,
//   in IndexedDB), localStorage for the games directory's last good answer (looked up at each use,
//   inside the client's own try), and the registry's server labels.
// - The mock (D40): the same client over the mock backend's fake network, with the same session,
//   so the real session code runs against it. The mock is its own chunk, loaded here on demand: the
//   client's requests wait for it, and so does the session (./community-auth.ts, startAuth). Like
//   createMockApi's own client it has no Games cache and keeps the directory in memory. The mock is
//   told the site's trackers sheet (site.tracker.defaultSheetUrl): its fake Google Sheets serves the
//   mock's own trackers sheet there, so the tracker asks the same URL on both backends.
//
// Beside the client it keeps the registry (the one the sign-in reads, which Services.servers is),
// the official TPG API for the tracker import (@tpg-kit/import's OfficialApi: the client's
// passthrough base and its fetch), and the site's fetch for what a page asks beside the client (the
// drand relays, the trackers sheet and its maps, siteFetch()): the global fetch, or the mock's
// network. So the shell has one of each.

import { createServerRegistry } from '@tpg-kit/base';
import * as gamesCache from '@tpg-kit/browser/caches';
import { type ApiClient, type ApiFetch, type AuthSession, createApiClient } from '@tpg-kit/client';
import type { OfficialApi } from '@tpg-kit/import';
import { installApi } from '../api/site-api';
import type { SiteConfig } from '../types';
import { ensureFreshToken, refreshAccessToken, startAuth } from './community-auth';
import { loadMockBackend, type MockBackend, mockBackendUrls } from './mock-discord';

/** The site's API client, and on the mock the mock backend as it loads. */
export interface SiteAuth {
  api: ApiClient;
  mock: Promise<MockBackend | null> | null;
}

/** Build the site's API client and start the sign-in (installSite does it once). */
export function startSiteAuth(site: Pick<SiteConfig, 'backend' | 'bot' | 'servers' | 'tracker' | 'origin'>): SiteAuth {
  const backend = site.backend ?? { kind: 'mock' };
  const registry = createServerRegistry(site.servers ?? []);
  const session: AuthSession = {
    getToken: () => ensureFreshToken(),
    refresh: (rejectedToken) => refreshAccessToken(rejectedToken),
  };

  if (backend.kind === 'worker') {
    // The global fetch, looked up at each call (the client's own default), on the official API's
    // passthrough: the site's, else the Worker's.
    // The same fetch is the site's (siteFetch()).
    const fetch: ApiFetch = (url, init) => globalThis.fetch(url, init);
    const official: OfficialApi = {
      baseUrl: backend.officialBase ?? `${backend.url.replace(/\/$/, '')}/official`,
      fetch: (url, init) => fetch(url, init as RequestInit),
    };
    const api = createApiClient({
      baseUrl: backend.url,
      ...session,
      ...(backend.officialBase === undefined ? {} : { officialBase: backend.officialBase }),
      ...(backend.sheetsBase === undefined ? {} : { sheetsBase: backend.sheetsBase }),
      ...(backend.challongeBase === undefined ? {} : { challongeBase: backend.challongeBase }),
      ...(site.bot ? { botUrl: site.bot.url } : {}),
      gamesCache,
      storage: {
        getItem: (key) => localStorage.getItem(key),
        setItem: (key, value) => localStorage.setItem(key, value),
      },
      serverLabel: registry.serverLabel,
    });
    installApi(api, null, { servers: registry, official, fetch, origin: site.origin ?? null });
    startAuth({ registry, api, discordClientId: backend.discordClientId, mock: null });
    return { api, mock: null };
  }

  const urls = mockBackendUrls();
  const loading = loadMockBackend(urls, site.tracker?.defaultSheetUrl);
  const directory = new Map<string, string>();
  // The mock's network: the client's fetch, the official API's and the site's (siteFetch()).
  const mockFetch: ApiFetch = (url, init) =>
    loading.then((mock) => (mock ? mock.control.fetch(url, init) : Promise.reject(new TypeError('The mock backend could not be loaded'))));
  const api = createApiClient({
    kind: 'mock',
    baseUrl: urls.worker,
    ...session,
    fetch: mockFetch,
    botUrl: urls.bot,
    challongeBase: urls.challonge,
    storage: { getItem: (key) => directory.get(key) ?? null, setItem: (key, value) => void directory.set(key, value) },
    serverLabel: registry.serverLabel,
  });
  // The mock's official API: its fake Worker's /official passthrough (the client's default there).
  const official: OfficialApi = { baseUrl: `${urls.worker}/official`, fetch: (url, init) => mockFetch(url, init as RequestInit) };
  installApi(api, loading, { servers: registry, official, fetch: mockFetch, origin: site.origin ?? null });
  startAuth({ registry, api, discordClientId: null, mock: loading });
  return { api, mock: loading };
}
