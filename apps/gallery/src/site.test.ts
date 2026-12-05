// @vitest-environment-options {"url": "http://localhost:3000/gallery/map/map/context-menu"}
// The gallery site passes the shell's registry (createSiteRegistry: every check the install runs),
// on the mock backend with a whole platform, and its stylesheet names its nav's colours.
// The file runs on a state page's nested path (the line above), where the site config is read, so
// the map data's URL is checked from where the states load it.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSiteRegistry } from '@tpg-kit/shell';
import { navSafelist, navSourceInline } from '@tpg-kit/shell/tailwind';
import { COLOR_TOKENS } from '@tpg-kit/tokens';
import { describe, expect, it } from 'vitest';
import site from './site.config';

const ACCENTS = COLOR_TOKENS.filter((token) => token.startsWith('accent-')).map((color) => ({ color }));
const MAIN_CSS = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'main.css'), 'utf8');

describe('the gallery site', () => {
  it('passes the registry: the gallery and the demo pages routed, the gallery unlisted, the state page standalone', () => {
    const registry = createSiteRegistry(site);
    expect(registry.routes.map((r) => `${r.toolId} ${r.path}${r.standalone ? ' (standalone)' : ''}`)).toEqual([
      'gallery /gallery',
      'gallery /gallery/:pkg/:entry',
      'gallery /gallery/:pkg/:entry/:state (standalone)',
      'demo-map /demo/analysis/map',
      'demo-photo /demo/analysis/photo',
      'demo-classic /demo/classic/single',
      'demo-classic /demo/classic/multi',
      'demo-classic /demo/classic/groups',
      'demo-data /demo/data/editor',
      'demo-data /demo/data/mine',
      'demo-data /demo/data/shared',
      'demo-games /demo/games',
      'demo-host /demo/host/setup',
      'demo-host /demo/host/rounds',
      'demo-host /demo/host/leaderboard',
    ]);
    // ui/shell's gallery's demo nav (DEMO_NAV, DEMO_TOOLS), which its Nav and UserChip entries show.
    expect(registry.nav.map((s) => [s.id, s.entries.map((e) => e.path)])).toEqual([
      ['demo-analysis', ['/demo/analysis/map', '/demo/analysis/photo', '/demo/classic/single', '/demo/classic/multi', '/demo/classic/groups']],
      ['demo-data', ['/demo/data/editor', '/demo/data/mine', '/demo/data/shared']],
      ['demo-games', ['/demo/games']],
      ['demo-host', ['/demo/host/setup', '/demo/host/rounds', '/demo/host/leaderboard']],
    ]);
  });

  it('is on the mock, at home in the gallery, with the map data, the geocoder Worker and the WASM module', () => {
    expect(site.backend).toEqual({ kind: 'mock' });
    expect(site.home).toBe('/gallery');
    expect(site.platform?.dataUrl).toMatch(/^https?:\/\/[^/]+\/data\/$/);
    expect(typeof site.platform?.workers?.geocoder).toBe('function');
    expect(typeof site.platform?.wasm?.module.init).toBe('function');
    expect(site.servers?.length).toBeGreaterThan(0);
  });

  it('finds the map data at /data/ from a state page, never under the page’s own path', () => {
    // Without a <base>, a relative `data/` resolved against /gallery/map/map/context-menu, and Vite
    // answered /gallery/map/map/data/… with index.html: the geocoder never loaded on a state page.
    expect(location.pathname).toBe('/gallery/map/map/context-menu');
    expect(new URL(site.platform?.dataUrl ?? '').pathname).toBe('/data/');
  });

  it('names the classes its nav builds in its stylesheet, and those of every other accent', () => {
    const nav = navSafelist(site.nav);
    expect(nav.length).toBeGreaterThan(0);
    const all = navSafelist(ACCENTS);
    expect(MAIN_CSS).toContain(navSourceInline(ACCENTS));
    expect(nav.filter((cls) => !all.includes(cls))).toEqual([]);
    // five classes for each of the seven accents
    expect(all.length).toBe(35);
    expect(all).toContain('border-accent-cyan/30');
  });
});
