// The site install (D47): the site's config is installed once, at start, before the first render.
// It checks the manifests (createSiteRegistry, which throws a RegistryError), then starts the
// stores, in this order:
//
// 1. the flags (the URL's overrides, else the stored ones);
// 2. the platform: every slot the lower packages hold, and the dev handles (platform.ts). Its two
//    settings-backed slots take the settings store's plain readers, asked on every call (plain: the
//    kernels and the geocoder ask from an effect's second half or a promise, where nothing tracks a
//    signal's accessor);
// 3. the sign-in (auth/start.ts): the site's API client, then the session's restore, its refresh
//    timer, its storage listener and the background guild check. The stores start before any
//    tool's, and nothing in the flags' or the platform's start reads the session;
// 4. the other stores' start-up (start-stores.ts), in this order: the alias
//    map's cache, the stored settings, the tracker's stored sheet and selections. After the sign-in,
//    so a store never sees the session's restore as a change;
// 5. each tool's start(), in the site's tool order. A failure is logged with the tool's id, not
//    thrown, so one tool can't stop the others or the app.
//
// ShellApp installs its site, with no owner: the install is the page's (it outlives the component),
// and each start writes its store's first values, which nothing under an owner may. They are flushed
// before what reads them next: the flags and the session by their own start, the other stores once
// together (startStores), so the next start, the tools' start() and the first render read them. Whoever else calls installSite (a test)
// calls it outside any owner too. Installing the same site again does nothing, and another one throws. (The tracker's load and the daily background import wait for the
// frame to be on screen: start-stores.ts, startPage.)

import type { StorageRule } from '@tpg-kit/browser/storage';
import { startSiteAuth } from './auth/start';
import { startFlags } from './flags/state';
import { installPlatform } from './platform';
import { createSiteRegistry, type SiteRegistry } from './registry';
import { computeBackendNow, geocodingSourceNow } from './settings/settings';
import { startStores } from './start-stores';
import { assembleStorageRules } from './storage-rules';
import type { SiteConfig } from './types';

let installed: { site: SiteConfig; registry: SiteRegistry } | null = null;

/** Install the site (once). Returns its registry; throws a RegistryError on a broken manifest. */
export function installSite(site: SiteConfig): SiteRegistry {
  if (installed) {
    if (installed.site === site) return installed.registry;
    throw new Error(`@tpg-kit/shell: a site is already installed (${JSON.stringify(installed.site.name)}); a page installs one site, once.`);
  }
  const registry = createSiteRegistry(site);
  installed = { site, registry };

  startFlags(registry.flags.map((f) => f.flag));
  installPlatform(site, { computeBackend: computeBackendNow, geocodingSource: geocodingSourceNow });
  startSiteAuth(site);
  startStores(site);
  for (const { toolId, start } of registry.starts) {
    const failed = (error: unknown) => console.error(`[shell] tool "${toolId}": start() failed:`, error);
    try {
      const done = start();
      if (done && typeof (done as Promise<void>).then === 'function') (done as Promise<void>).catch(failed);
    } catch (error) {
      failed(error);
    }
  }
  return registry;
}

/** The installed site. Throws before installSite. */
export function installedSite(): SiteConfig {
  if (!installed) throw new Error('@tpg-kit/shell: no site is installed yet (installSite, which ShellApp calls).');
  return installed.site;
}

/** The installed site's registry. Throws before installSite. */
export function installedRegistry(): SiteRegistry {
  if (!installed) throw new Error('@tpg-kit/shell: no site is installed yet (installSite, which ShellApp calls).');
  return installed.registry;
}

/**
 * Where the installed site is published (`site.origin`, D60), or null when the site has none: what
 * an announcement's links start with (`{maplink}` and `{leaderboard}`, `@tpg-kit/format`'s
 * `siteUrl`). index.html's canonical and Open Graph tags take the same value at build. The CSV
 * pages' share links and Fair Draw's `/verify` link start with the browser's origin instead.
 * Throws before installSite.
 */
export function siteOrigin(): string | null {
  return installedSite().origin ?? null;
}

/** Where the installed site's short links live: `site.shortLinks.origin`, default its origin; null without either. Throws before installSite. */
export function shortLinkOrigin(): string | null {
  const site = installedSite();
  return site.shortLinks?.origin ?? site.origin ?? null;
}

/** The Storage tab's rules for this site: the shell's and its tools', in order (storage-rules.ts). */
export function siteStorageRules(): StorageRule[] {
  return assembleStorageRules(installedRegistry().storageRules);
}
