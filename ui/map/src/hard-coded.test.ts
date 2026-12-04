// Nothing in this package's runtime code hard-codes what belongs to the theme or the site:
// - no colour literal that equals a theme value (D38, D46): a theme colour in MapLibre paint is the
//   tokens' TS constant (`THEMES[DEFAULT_THEME]['accent-green']`), and in a style string a CSS variable
//   (`rgb(var(--tpg-accent-blue) / 0.25)`). Other literals are exempt for now. So is VoronoiLayer's
//   exported `VORONOI_COLORS`, a data palette (a graph colouring where no two neighbouring cells share
//   a colour, D46): four of its eight entries happen to equal a theme accent, and they're pinned here
//   so nothing else slips in beside them;
// - no URL, but <Map>'s basemaps (D46: the CartoDB, OpenStreetMap, OpenTopoMap and Esri tiles and
//   styles, with the attribution links MapLibre shows for them) and the example a My Maps URL error
//   gives. Making the basemaps configurable is a later task; each file's list is pinned here.
// The runtime files are what tsconfig.json compiles: src/ minus the tests, their helpers, the setup
// and the fixtures.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { THEMES } from '@tpg-kit/tokens';
import { describe, expect, it } from 'vitest';

const src = dirname(fileURLToPath(import.meta.url));
const isTestCode = (f: string) => /\.test\.tsx?$/.test(f) || /\.test-utils\.tsx?$/.test(f) || /(^|\/)test-setup\.ts$/.test(f) || /(^|\/)__fixtures__\//.test(f);
const runtimeFiles = readdirSync(src, { recursive: true, encoding: 'utf8' })
  .map((f) => f.split('\\').join('/'))
  .filter((f) => /\.tsx?$/.test(f) && !isTestCode(f))
  .sort();

/** Every colour literal in a text (hex, rgb()/rgba(), hsl()/hsla()), in text order, with its offset and `r g b` channels where they can be read. */
export function colourLiterals(text: string): { at: number; literal: string; rgb: string | null }[] {
  const out: { at: number; literal: string; rgb: string | null }[] = [];
  for (const m of text.matchAll(/#([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b/g)) {
    let h = m[1];
    if (h.length <= 4) h = [...h].map((c) => c + c).join('');
    out.push({ at: m.index, literal: m[0], rgb: [0, 2, 4].map((i) => Number.parseInt(h.slice(i, i + 2), 16)).join(' ') });
  }
  for (const m of text.matchAll(/rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)[^)]*\)/g)) out.push({ at: m.index, literal: m[0], rgb: `${m[1]} ${m[2]} ${m[3]}` });
  for (const m of text.matchAll(/hsla?\([^)]*\)/g)) out.push({ at: m.index, literal: m[0], rgb: null });
  return out.sort((a, b) => a.at - b.at);
}

const themeChannels = new Map<string, string>();
for (const [theme, colours] of Object.entries(THEMES))
  for (const [token, hex] of Object.entries(colours)) themeChannels.set(colourLiterals(hex)[0].rgb!, `${theme} ${token}`);

/** Where VORONOI_COLORS sits in VoronoiLayer.tsx: the one exempt span. */
function voronoiPalette(text: string): [number, number] {
  const start = text.indexOf('export const VORONOI_COLORS = [');
  return [start, text.indexOf('];', start)];
}

/** The only URLs a runtime file may hold, in the order the file has them (see the header). */
const ALLOWED_URLS: Record<string, string[]> = {
  'Map.tsx': [
    'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json',
    'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json',
    'https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json',
    'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    'https://www.openstreetmap.org/copyright',
    'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    'https://www.openstreetmap.org/copyright',
    'https://a.tile.opentopomap.org/{z}/{x}/{y}.png',
    'https://b.tile.opentopomap.org/{z}/{x}/{y}.png',
    'https://c.tile.opentopomap.org/{z}/{x}/{y}.png',
    'https://www.openstreetmap.org/copyright',
    'http://viewfinderpanoramas.org',
    'https://opentopomap.org',
    'https://creativecommons.org/licenses/by-sa/3.0/',
    'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json',
  ],
  'kml-layer-config.ts': ['https://www.google.com/maps/d/view?mid=...'],
};

const URL_RE = /\b[a-z][a-z0-9+.-]*:\/\/[^\s'"`)]+/gi;

describe('the runtime files', () => {
  it('are the components, the layers, the settings, the mock and the index, never a test', () => {
    for (const f of [
      'Map.tsx',
      'ContextMenu.tsx',
      'MapTools.tsx',
      'InfoPopup.tsx',
      'MapDisplayOptions.tsx',
      'kml-layer-config.ts',
      'polygon-filter-layer-config.ts',
      'RoundsByServer.tsx',
      'settings.tsx',
      'mock/index.ts',
      'index.ts',
      'MapContext.tsx',
      'MapZoomProbe.tsx',
      'DraggableMarker.tsx',
      'layers/index.ts',
      'layers/ArcLayer.tsx',
      'layers/BatchedArcLayer.tsx',
      'layers/BatchedCircleLayer.tsx',
      'layers/BatchedMarkerLayer.tsx',
      'layers/CircleLayer.tsx',
      'layers/ClusteredMarkerLayer.tsx',
      'layers/ContourLayer.tsx',
      'layers/DistanceFieldLayer.tsx',
      'layers/GeoJsonAreaLayer.tsx',
      'layers/HeatmapLayer.tsx',
      'layers/KmlOverlayLayer.tsx',
      'layers/MarkerLayer.tsx',
      'layers/PenaltyFillLayer.tsx',
      'layers/PinLayer.tsx',
      'layers/PlayerVoronoiLayer.tsx',
      'layers/RadiusLayer.tsx',
      'layers/ShardedPointLayer.tsx',
      'layers/VoronoiLayer.tsx',
    ])
      expect(runtimeFiles).toContain(f);
    expect(runtimeFiles.filter(isTestCode)).toEqual([]);
  });

  it('hold no colour literal that equals a theme value (D38), but the Voronoi palette', () => {
    const found: string[] = [];
    const exempt: string[] = [];
    for (const f of runtimeFiles) {
      const text = readFileSync(join(src, f), 'utf8');
      const [from, to] = f === 'layers/VoronoiLayer.tsx' ? voronoiPalette(text) : [-1, -1];
      for (const { at, literal, rgb } of colourLiterals(text)) {
        if (!rgb || !themeChannels.has(rgb)) continue;
        if (at > from && at < to) exempt.push(`${literal} is ${themeChannels.get(rgb)}`);
        else found.push(`${f}: ${literal} is ${themeChannels.get(rgb)}`);
      }
    }
    expect(found).toEqual([]);
    expect(exempt).toEqual(['#3b82f6 is dark accent-blue', '#22c55e is dark accent-green', '#06b6d4 is dark accent-cyan', '#f97316 is dark accent-orange']);
  });

  it('use the tokens where a theme colour is meant', () => {
    // The D38 replacements: 16 through the TS constants (12 paint defaults,
    // MapTools' two lasso colours, the two layer options' colours), and DraggableMarker's two
    // style-string colours through CSS variables. (map.css's are map-css.test.ts's.)
    const uses = (f: string, re: RegExp) => [...readFileSync(join(src, f), 'utf8').matchAll(re)].length;
    const constant = /THEMES\[DEFAULT_THEME\]\['([a-z-]+)'\]/g;
    expect({
      GeoJsonAreaLayer: uses('layers/GeoJsonAreaLayer.tsx', constant),
      HeatmapLayer: uses('layers/HeatmapLayer.tsx', constant),
      KmlOverlayLayer: uses('layers/KmlOverlayLayer.tsx', constant),
      PenaltyFillLayer: uses('layers/PenaltyFillLayer.tsx', constant),
      MapTools: uses('MapTools.tsx', constant),
      kml: uses('kml-layer-config.ts', constant),
      polygonFilter: uses('polygon-filter-layer-config.ts', constant),
      DraggableMarker: uses('DraggableMarker.tsx', /rgb\(var\(--tpg-[a-z-]+\)/g),
    }).toEqual({ GeoJsonAreaLayer: 4, HeatmapLayer: 6, KmlOverlayLayer: 1, PenaltyFillLayer: 1, MapTools: 2, kml: 1, polygonFilter: 1, DraggableMarker: 2 });
  });

  it('hold no URL but the basemaps and the My Maps example, each where it was', () => {
    const found: Record<string, string[]> = {};
    for (const f of runtimeFiles) {
      const urls = [...readFileSync(join(src, f), 'utf8').matchAll(URL_RE)].map((m) => m[0]);
      if (urls.length) found[f] = urls;
    }
    expect(found).toEqual(ALLOWED_URLS);
  });
});

describe('the checks see what they look for', () => {
  it('a theme colour in any spelling', () => {
    const hits = colourLiterals('a #3b82f6 b #3B82F6 c rgba(59, 130, 246, 0.5) d rgb(59 130 246) e #fff f hsl(0 0% 0%) g rgba(234,179,8,0.18)');
    expect(hits.map((h) => themeChannels.get(h.rgb ?? '') ?? null)).toEqual([
      'dark accent-blue',
      'dark accent-blue',
      'dark accent-blue',
      'dark accent-blue',
      null,
      null,
      'dark accent-yellow',
    ]);
  });

  it('every theme value', () => {
    for (const colours of Object.values(THEMES)) for (const hex of Object.values(colours)) expect(themeChannels.has(colourLiterals(hex)[0].rgb!)).toBe(true);
  });

  it('only the palette is exempt: a theme colour just past it is found', () => {
    const text = "export const VORONOI_COLORS = [\n  '#3b82f6',\n];\nconst X = '#22c55e';";
    const [from, to] = voronoiPalette(text);
    expect(colourLiterals(text).map(({ at }) => at > from && at < to)).toEqual([true, false]);
  });

  it('a URL, in any scheme', () => {
    expect([...'a https://x.example.invalid/y b tpgradius://r1/{z} c'.matchAll(URL_RE)].map((m) => m[0])).toEqual([
      'https://x.example.invalid/y',
      'tpgradius://r1/{z}',
    ]);
  });
});
