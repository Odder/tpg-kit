// The package's four entries. `.` holds the components' and layers' runtime exports
// (DraggableMarker, MapZoomProbe, ShardedPointLayer, the two layer options and RoundsByServer among
// them) and the settings provider (D46). `./mock`, `./map.css` and `./gallery` point at their
// files, and `.` never loads the mock. (tools/gallery's no-ship test proves that no main entry
// reaches a gallery file.)
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

vi.mock('maplibre-gl', async () => await import('./fake-maplibre.test-utils'));

const PKG = join(dirname(fileURLToPath(import.meta.url)), '..');

describe('@tpg-kit/map', () => {
  it('exports the map, its context and settings, every layer, the menus, the popups and the options', async () => {
    const entry = await import('./index');
    expect(Object.keys(entry).sort()).toEqual(
      [
        'ArcLayer',
        'BatchedArcLayer',
        'BatchedCircleLayer',
        'BatchedMarkerLayer',
        'CircleLayer',
        'ClusteredMarkerLayer',
        'ContourLayer',
        'DistanceFieldLayer',
        'DraggableMarker',
        'GeoJsonAreaLayer',
        'HeatmapLayer',
        'InfoPopup',
        'KmlOverlayLayer',
        'LayerIcons',
        'Map',
        'MapDisplayOptions',
        'MapProvider',
        'MapSettingsProvider',
        'MapZoomProbe',
        'MarkerLayer',
        'PenaltyFillLayer',
        'PinLayer',
        'PlayerVoronoiLayer',
        'RadiusLayer',
        'RoundsByServer',
        'ShardedPointLayer',
        'VORONOI_COLORS',
        'VoronoiLayer',
        'createLayerPlace',
        'getKmlLayerOption',
        'getPolygonFilterLayerOption',
        'useMapContext',
        'useMapSettings',
      ].sort(),
    );
    // The palette's values, all eight.
    expect(entry.VORONOI_COLORS).toEqual(['#3b82f6', '#22c55e', '#f59e0b', '#ec4899', '#8b5cf6', '#06b6d4', '#f97316', '#84cc16']);
    expect(Object.keys(entry.LayerIcons)).toEqual([
      'points',
      'midpoints',
      'paths',
      'voronoi',
      'reflections',
      'target',
      'pin',
      'contour',
      'radius',
      'deadzone',
      'kml',
      'filter',
    ]);
  }, 30_000); // a dynamic import of the whole entry: slow under ci:local's parallel load

  it('throws when a layer has no map around it', async () => {
    const { useMapContext } = await import('./index');
    const { createRoot } = await import('solid-js');
    // The context has no default (docs/solid.md): Solid throws, and its error names the context.
    expect(() => createRoot(() => useMapContext())).toThrow(/the map: <Map> or <MapProvider> provides it.* has no provider above this read/);
  });

  it('points ./mock, ./map.css and ./gallery at their files', async () => {
    const pkg = JSON.parse(readFileSync(join(PKG, 'package.json'), 'utf8'));
    expect(pkg.exports).toEqual({ '.': './src/index.ts', './mock': './src/mock/index.ts', './map.css': './src/map.css', './gallery': './src/gallery.tsx' });
    for (const target of Object.values(pkg.exports) as string[]) expect(existsSync(join(PKG, target))).toBe(true);
    const mock = await import('./mock');
    // createLayerPlace there is the stand-in for `.`'s, under the same name.
    expect(Object.keys(mock).sort()).toEqual(['DEFAULT_MAP_THEME', 'createLayerPlace', 'createMockMapSettings']);
  });

  it('never loads the mock, a test helper or the CSS from `.`', () => {
    // Every import that names a file: `import … from` and `export … from`, a bare side-effect
    // `import '…'` and a dynamic `import('…')`, in either quote; relative, or by the package's own name
    // (through its exports). A relative or own-name import that finds no file fails too.
    // Known limits (D26): a specifier built at run time (a variable, a template literal), require(),
    // and files loaded other than by import (new URL(…, import.meta.url), a Worker) aren't followed.
    const pkg = JSON.parse(readFileSync(join(PKG, 'package.json'), 'utf8')) as { name: string; exports: Record<string, string> };
    const isFile = (f: string) => existsSync(join(PKG, 'src', f)) && statSync(join(PKG, 'src', f)).isFile();
    /** The file under src/ a specifier loads: undefined for another package, null for one of ours that finds no file. */
    const resolve = (from: string, specifier: string): string | null | undefined => {
      const spec = specifier.split('?')[0];
      let base: string;
      if (spec.startsWith('.')) base = join(dirname(from), spec).split('\\').join('/');
      else if (spec === pkg.name || spec.startsWith(`${pkg.name}/`)) {
        const target = pkg.exports[`.${spec.slice(pkg.name.length)}`];
        if (!target) return null;
        base = target.replace(/^\.\/src\//, '');
      } else return undefined;
      return ['', '.ts', '.tsx', '/index.ts', '/index.tsx'].map((ext) => `${base}${ext}`).find(isFile) ?? null;
    };
    const seen = new Set<string>();
    const unresolved: string[] = [];
    const walk = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      for (const m of readFileSync(join(PKG, 'src', file), 'utf8').matchAll(/\b(?:from|import)\s*\(?\s*(['"])([^'"\n]+)\1/g)) {
        const next = resolve(file, m[2]);
        if (next) walk(next);
        else if (next === null) unresolved.push(`${file}: ${m[2]}`);
      }
    };
    walk('index.ts');
    const reached = [...seen];
    expect(unresolved).toEqual([]);
    expect(reached.filter((f) => f.startsWith('mock/') || /test/.test(f) || f.endsWith('.css'))).toEqual([]);
    expect(reached.length).toBeGreaterThan(25);
  });
});
