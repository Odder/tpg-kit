/**
 * Look inside the shipped geocoding maps (public/data/geocoding), decoded
 * exactly as the app decodes them:
 *
 *   node scripts/geocoding-inspect.ts territories [out.geojson]
 *       every area as GeoJSON (properties: claims "AR/CL", name)
 *   node scripts/geocoding-inspect.ts land <west,south,east,north> [out.geojson]
 *       the coastline land in a box: the tiles' polygons, plus every cell
 *       that is all land as its square
 *   node scripts/geocoding-inspect.ts lookup <points.json> <answers.json>
 *       answer [[lat, lng], ...] as the app would: {claims (or null), land, coarse}
 *       per point; used by scripts/check-geocoding.py
 *   node scripts/geocoding-inspect.ts bench
 *       decode and lookup speed
 *
 * Output defaults to .cache/geocoding/inspect/. Open the GeoJSON in QGIS (or
 * geojson.io for a small box).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeGeoMap, type GeoPolygons } from '../../geocoder/src/geocoder-format.ts';
import { geocoderFromData, indexPolygons, polygonsToGeoJSON, type GeocoderIndex } from '../../geocoder/src/geocoder-index.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data', 'geocoding');
const OUT = join(ROOT, '.cache', 'geocoding', 'inspect');

const read = (path: string) => new Uint8Array(readFileSync(path));

// The land index, as src/lib/geo/land.ts reads it (that module needs the browser).
interface Tile {
  x: number;
  y: number;
  size: number;
  file: string;
}
const landIndex = (() => {
  const json = JSON.parse(readFileSync(join(DATA, 'land', 'index.json'), 'utf8'));
  const cells = Uint8Array.from(Buffer.from(json.cells, 'base64'));
  const tiles: Tile[] = json.tiles.map(([x, y, size, file]: [number, number, number, string]) => ({ x, y, size, file }));
  const tileOf = new Int32Array(360 * 180).fill(-1);
  tiles.forEach((t, i) => {
    for (let cy = t.y; cy < Math.min(180, t.y + t.size); cy++) for (let cx = t.x; cx < Math.min(360, t.x + t.size); cx++) tileOf[cy * 360 + cx] = i;
  });
  const state = (cell: number) => (cells[cell >> 2] >> ((cell & 3) * 2)) & 3;
  return { tiles, tileOf, state, coarse: json.coarse as string };
})();
const cellOf = (lat: number, lng: number) => Math.min(179, Math.max(0, Math.floor(lat + 90))) * 360 + Math.min(359, Math.max(0, Math.floor(lng + 180)));
const gridOf = (t: Tile) => ({ x0: t.x - 180, y0: t.y - 90, nx: Math.min(t.size, 360 - t.x), ny: Math.min(t.size, 180 - t.y) });

const tileMaps = new Map<number, { polygons: GeoPolygons; index: GeocoderIndex }>();
function tile(i: number) {
  let m = tileMaps.get(i);
  if (!m) {
    const t = landIndex.tiles[i];
    const polygons = decodeGeoMap(read(join(DATA, 'land', t.file)));
    m = { polygons, index: geocoderFromData(indexPolygons(polygons, gridOf(t))) };
    tileMaps.set(i, m);
  }
  return m;
}
let coarseMap: GeocoderIndex | null = null;
function onLandCoarse(lat: number, lng: number): boolean {
  const s = landIndex.state(cellOf(lat, lng));
  if (s !== 2) return s === 1;
  coarseMap ??= geocoderFromData(indexPolygons(decodeGeoMap(read(join(DATA, 'land', landIndex.coarse)))));
  return coarseMap.lookup(lat, lng) >= 0;
}
function onLand(lat: number, lng: number): boolean {
  const cell = cellOf(lat, lng);
  const s = landIndex.state(cell);
  return s === 2 ? tile(landIndex.tileOf[cell]).index.lookup(lat, lng) >= 0 : s === 1;
}

function write(path: string, fc: GeoJSON.FeatureCollection) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(fc));
  const n = fc.features.length;
  console.log(`wrote ${path} (${n} features, ${(readFileSync(path).length / 1e6).toFixed(1)} MB)`);
}

const [cmd, ...args] = process.argv.slice(2);
if (cmd === 'territories') {
  const g = decodeGeoMap(read(join(DATA, 'territories.bin')));
  const fc = polygonsToGeoJSON(g);
  for (const f of fc.features) {
    const p = f.properties as { claims: string[]; name: string };
    f.properties = { claims: p.claims.join('/'), name: p.name, disputed: p.claims.length !== 1 };
  }
  write(args[0] ?? join(OUT, 'territories.geojson'), fc);
} else if (cmd === 'land') {
  const [w, s, e, n] = (args[0] ?? '').split(',').map(Number);
  if (![w, s, e, n].every(Number.isFinite)) throw new Error('land needs a box: west,south,east,north');
  const features: GeoJSON.Feature[] = [];
  const seen = new Set<number>();
  for (let lat = Math.floor(s); lat < n; lat++) {
    for (let lng = Math.floor(w); lng < e; lng++) {
      const cell = cellOf(lat + 0.5, lng + 0.5);
      const st = landIndex.state(cell);
      if (st === 1) {
        features.push({
          type: 'Feature',
          properties: { layer: 'cell all land' },
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [lng, lat],
                [lng + 1, lat],
                [lng + 1, lat + 1],
                [lng, lat + 1],
                [lng, lat],
              ],
            ],
          },
        });
      } else if (st === 2 && !seen.has(landIndex.tileOf[cell])) {
        seen.add(landIndex.tileOf[cell]);
        for (const f of polygonsToGeoJSON(tile(landIndex.tileOf[cell]).polygons).features) {
          const polys = (f.geometry as GeoJSON.MultiPolygon).coordinates.filter((p) => {
            let x0 = Infinity,
              y0 = Infinity,
              x1 = -Infinity,
              y1 = -Infinity;
            for (const [x, y] of p[0]) {
              x0 = Math.min(x0, x);
              x1 = Math.max(x1, x);
              y0 = Math.min(y0, y);
              y1 = Math.max(y1, y);
            }
            return x0 <= e && x1 >= w && y0 <= n && y1 >= s; // its box meets the asked box
          });
          for (const p of polys) features.push({ type: 'Feature', properties: { layer: 'land' }, geometry: { type: 'Polygon', coordinates: p } });
        }
      }
    }
  }
  write(args[1] ?? join(OUT, `land_${args[0].replace(/,/g, '_')}.geojson`), { type: 'FeatureCollection', features });
} else if (cmd === 'lookup') {
  const points: [number, number][] = JSON.parse(readFileSync(args[0], 'utf8'));
  const t0 = performance.now();
  const terr = geocoderFromData(indexPolygons(decodeGeoMap(read(join(DATA, 'territories.bin')))));
  const tTerr = performance.now() - t0;
  const answers = points.map(([lat, lng]) => {
    const i = terr.lookup(lat, lng);
    return { claims: i < 0 ? null : terr.features[i].claims, land: onLand(lat, lng), coarse: onLandCoarse(lat, lng) };
  });
  writeFileSync(args[1], JSON.stringify(answers));
  console.log(`[lookup] ${points.length} points; territories decoded + indexed in ${tTerr.toFixed(0)} ms, ${tileMaps.size} land tiles`);
} else if (cmd === 'bench') {
  const bytes = read(join(DATA, 'territories.bin'));
  let t = performance.now();
  const g = decodeGeoMap(bytes);
  const tDecode = performance.now() - t;
  t = performance.now();
  const terr = geocoderFromData(indexPolygons(g));
  const tIndex = performance.now() - t;
  console.log(`territories: ${(bytes.length / 1e6).toFixed(2)} MB, ${g.X.length} vertices; decode ${tDecode.toFixed(0)} ms, index ${tIndex.toFixed(0)} ms`);
  let seed = 1;
  const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const pts = Array.from({ length: 1_000_000 }, () => [rnd() * 170 - 85, rnd() * 360 - 180]);
  t = performance.now();
  let hits = 0;
  for (const [lat, lng] of pts) if (terr.lookup(lat, lng) >= 0) hits++;
  console.log(`territory lookups: ${(((performance.now() - t) / pts.length) * 1000).toFixed(2)} µs each (${hits} of 1M random points in a territory)`);
  let total = 0,
    vertices = 0;
  t = performance.now();
  landIndex.tiles.forEach((_, i) => {
    const m = tile(i);
    total += 1;
    vertices += m.polygons.X.length;
  });
  const tTiles = performance.now() - t;
  console.log(
    `land: all ${total} tiles decoded + indexed in ${(tTiles / 1000).toFixed(1)} s (${(tTiles / total).toFixed(1)} ms per tile, ${vertices} vertices)`,
  );
  t = performance.now();
  let land = 0;
  for (const [lat, lng] of pts) if (onLand(lat, lng)) land++;
  console.log(
    `land lookups (tiles loaded): ${(((performance.now() - t) / pts.length) * 1000).toFixed(2)} µs each (${(land / 1e4).toFixed(1)}% of random points on land)`,
  );
} else {
  console.log('usage: node scripts/geocoding-inspect.ts territories|land <w,s,e,n>|lookup <in> <out>|bench');
  process.exit(1);
}
