// The four packages' entries together, as the gallery loads them, and the tool's manifest. Each
// package's own src/gallery.test.ts checks its coverage and its goldens; this checks what only the
// whole gallery can: ids unique across packages, every entry in the package it says, the paths,
// and the list the browser run reads.
import { createRegistry } from '@tpg-kit/shell';
import { describe, expect, it } from 'vitest';
import { entryPath, fillHeight, isPackage, loadAll, PACKAGES, shotList, statePath, WIDTH_PX, widthsOf } from './entries';
import tool from './tool';

describe('the entries', () => {
  it('load for all four packages, each entry in its own package, every id once', async () => {
    const groups = await loadAll();
    expect(groups.map((g) => g.pkg)).toEqual(['ui', 'map', 'widgets', 'shell']);
    const ids: string[] = [];
    for (const g of groups) {
      expect(g.entries.length).toBeGreaterThan(0);
      for (const e of g.entries) {
        expect(e.id.split('/')[0]).toBe(g.pkg);
        ids.push(e.id);
      }
    }
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('every state is in the browser run’s list, at its widths, at its solo path', async () => {
    const groups = await loadAll();
    const list = shotList(groups);
    expect(list.length).toBe(groups.reduce((n, g) => n + g.entries.reduce((m, e) => m + e.states.length, 0), 0));
    expect(new Set(list.map((s) => s.path)).size).toBe(list.length);
    for (const s of list) expect(s.path).toBe(`/gallery/${s.entry}/${s.state}`);
    // the run's MapLibre check looks for this state: it must stay
    expect(list.find((s) => s.path === '/gallery/map/map/controls')?.widths).toEqual(['desktop', 'phone']);
  });
});

describe('the paths and sizes', () => {
  it('an entry is /gallery/<pkg>/<name>, a state one segment more', () => {
    expect(entryPath('ui/button')).toBe('/gallery/ui/button');
    expect(statePath('ui/button', 'variants')).toBe('/gallery/ui/button/variants');
  });

  it('the packages, the widths and the fill heights', () => {
    expect(PACKAGES).toEqual(['ui', 'map', 'widgets', 'shell']);
    expect(isPackage('map')).toBe(true);
    expect(isPackage('hello')).toBe(false);
    expect(isPackage(undefined)).toBe(false);
    expect(WIDTH_PX).toEqual({ desktop: 1280, phone: 390 });
    expect(widthsOf({})).toEqual(['desktop', 'phone']);
    expect(widthsOf({ widths: ['phone'] })).toEqual(['phone']);
    expect([fillHeight({}, 'desktop'), fillHeight({}, 'phone'), fillHeight({ height: 300 }, 'phone')]).toEqual([480, 560, 300]);
  });
});

describe('the manifest', () => {
  it('is unlisted, with the index, the entry page and the standalone state page, each loaded lazily', async () => {
    expect(tool.status).toBe('unlisted');
    expect(tool.section).toBeUndefined();
    const registry = createRegistry([tool]);
    expect(registry.routes.map((r) => [r.path, r.standalone === true])).toEqual([
      ['/gallery', false],
      ['/gallery/:pkg/:entry', false],
      ['/gallery/:pkg/:entry/:state', true],
    ]);
    expect([...registry.nav.values()].flat()).toEqual([]);
    for (const route of tool.routes) expect(typeof (await route.component()).default).toBe('function');
  });
});
