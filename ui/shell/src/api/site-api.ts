// The site's API client (@tpg-kit/client): one per site, built at the install (../auth/start.ts),
// for the Worker or for the mock backend. `siteApi()` gives it to whoever needs it: the tools, and
// the widgets' Services (D45), which get this same object.
//
// The install also keeps four things built beside it, so there's one of each per site:
// - the servers registry (`siteServers()`), the one the sign-in reads, which Services.servers is;
// - the official TPG API as the tracker import reads it (`siteOfficialApi()`, @tpg-kit/import's
//   OfficialApi): the client's passthrough base and its fetch;
// - the site's origin (`siteOrigin()`, `site.origin`, D60), the main entry's siteOrigin() kept here too, so a
//   store reads it through this entry, which loads none of the frame (the host store);
// - the site's fetch (`siteFetch()`), for the upstreams a page asks beside the client (the drand
//   relays the Fair Draw verifier asks, the trackers sheet and its maps the tracker import reads):
//   the global fetch on the Worker, the mock backend's network on a mock site, so a mock site's page
//   never leaves the mock.

import type { createServerRegistry } from '@tpg-kit/base';
import type { ApiClient, ApiFetch } from '@tpg-kit/client';
import type { OfficialApi } from '@tpg-kit/import';
import type { MockBackend } from '../auth/mock-discord';

/** The site's servers registry: @tpg-kit/base's createServerRegistry over site.servers. */
export type ServerRegistry = ReturnType<typeof createServerRegistry>;

/** What the install keeps beside the client. */
export interface SiteApiExtras {
  servers: ServerRegistry;
  official: OfficialApi;
  fetch: ApiFetch;
  /** Where the site is published (`site.origin`, D60), or null. */
  origin: string | null;
}

let client: ApiClient | null = null;
let mockBackend: Promise<MockBackend | null> | null = null;
let extras: SiteApiExtras | null = null;

/** Keep the site's client, on the mock the mock backend as it loads, and what's built beside them (the install, once). */
export function installApi(api: ApiClient, mock: Promise<MockBackend | null> | null, beside: SiteApiExtras): void {
  client = api;
  mockBackend = mock;
  extras = beside;
}

const NOT_INSTALLED = '@tpg-kit/shell/api: no site is installed yet (installSite, which ShellApp calls).';

/** The site's API client: the Worker's, or the mock's (`kind` says which). Throws before installSite. */
export function siteApi(): ApiClient {
  if (!client) throw new Error(NOT_INSTALLED);
  return client;
}

/** The site's servers registry, the one the sign-in reads (Services.servers). Throws before installSite. */
export function siteServers(): ServerRegistry {
  if (!extras) throw new Error(NOT_INSTALLED);
  return extras.servers;
}

/** Where the installed site is published (`site.origin`, D60), or null: what announcements' links start with. Throws before installSite. */
export function siteOrigin(): string | null {
  if (!extras) throw new Error(NOT_INSTALLED);
  return extras.origin;
}

/** The official TPG API for the tracker import (@tpg-kit/import's OfficialApi). Throws before installSite. */
export function siteOfficialApi(): OfficialApi {
  if (!extras) throw new Error(NOT_INSTALLED);
  return extras.official;
}

/**
 * The site's fetch, for an upstream the client doesn't cover (the drand relays, the trackers sheet
 * and its maps): on the Worker the global fetch, looked up at each call; on a mock site the mock
 * backend's network (its fake relays, trackers sheet, maps and Worker; a URL nobody there owns fails
 * as a browser's fetch does, and nothing reaches the real network). Throws before installSite.
 */
export function siteFetch(): ApiFetch {
  if (!extras) throw new Error(NOT_INSTALLED);
  return extras.fetch;
}

/**
 * On a mock site, the mock backend as it loads (its entry and the control over its world; null if it
 * couldn't load); null on the Worker. For the shell's own mock surfaces (the mock login's cast) and
 * tests: importing @tpg-kit/client/mock statically would put the mock into every site's bundle.
 */
export function siteMockBackend(): Promise<MockBackend | null> | null {
  return mockBackend;
}
