// The site's service worker and its web app manifest: VitePWA, registered in vite.config.ts.
// injectManifest, so src/sw.ts holds the caching rules, and it takes the Worker's address from the
// site's config itself (D71). The manifest's name, short name and icons are the site's
// (src/site.meta.ts) and its colours the theme's page colour (the head's theme colour,
// vite/site-head.ts); its description, start page, categories and the rest are written here.
// test/sw/sw.equivalence.test.ts holds the options to the recorded ones.
import { DEFAULT_THEME, THEMES } from '@tpg-kit/tokens';
import type { PluginOption } from 'vite';
import { type ManifestOptions, VitePWA, type VitePWAOptions } from 'vite-plugin-pwa';
import { SITE_META, type SiteMeta } from '../src/site.meta';

/** An icon's media type, by its file's extension. */
const iconType = (path: string): string => (path.endsWith('.svg') ? 'image/svg+xml' : 'image/png');

/** The web app manifest: the site's name, short name and icons, and its words. */
export function manifestOf(site: SiteMeta = SITE_META): Partial<ManifestOptions> {
  const colour = THEMES[DEFAULT_THEME]['surface-page'];
  return {
    name: site.name,
    short_name: site.shortName,
    description: 'Geospatial analysis tools for the TPG community — midpoints, closest distances, team comparisons',
    start_url: '/midpoint/single',
    display: 'standalone',
    background_color: colour,
    theme_color: colour,
    orientation: 'any',
    icons: [
      {
        src: site.logo,
        sizes: 'any',
        type: iconType(site.logo),
        purpose: 'any',
      },
      ...site.touchIcons.map((icon) => ({ src: icon.path, sizes: icon.sizes, type: iconType(icon.path) })),
    ],
    categories: ['utilities', 'navigation'],
    scope: '/',
    lang: 'en',
  };
}

/** VitePWA's options for the site. */
export function pwaOptions(site: SiteMeta = SITE_META): Partial<VitePWAOptions> {
  return {
    registerType: 'autoUpdate',
    // Use injectManifest so we control the SW logic (runtime caching for tiles, API, etc.)
    strategies: 'injectManifest',
    srcDir: 'src',
    filename: 'sw.ts',
    injectManifest: {
      // Precache all built assets up to 5 MB each (WASM files are large)
      maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
    },
    manifest: manifestOf(site),
    devOptions: {
      enabled: false, // Don't run SW in dev (conflicts with HMR)
    },
  };
}

/** The plugin, for vite.config.ts. */
export function pwa(site: SiteMeta = SITE_META): PluginOption[] {
  return VitePWA(pwaOptions(site));
}
