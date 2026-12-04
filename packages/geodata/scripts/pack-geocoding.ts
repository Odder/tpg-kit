/**
 * Packs the geometry scripts/build-geocoding.py made (its .cache/.../raw
 * folder) into the files the app loads, with the app's own encoder
 * (src/lib/geo/geocoder-format.ts), and checks every file decodes back to
 * exactly what went in. Run by build-geocoding.py; by hand:
 *     node scripts/pack-geocoding.ts .cache/geocoding/<release>/raw
 *
 * Writes public/data/geocoding/territories.bin, public/data/geocoding/land/
 * (index.json + one <content hash>.bin per tile; stale tiles are removed) and
 * src/lib/geo/geocoding-version.ts.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeGeoMap, encodeGeoMap, SCALE, type GeoPolygons, type RawFeature } from '../../geocoder/src/geocoder-format.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'data', 'geocoding');
const LAND = join(OUT, 'land');
const VERSION = join(ROOT, '..', 'geocoder', 'src', 'geocoding-version.ts');

/** The build script's interchange: see write_raw in build-geocoding.py. */
function readRaw(path: string): { step: number; features: RawFeature[] } {
  const buf = readFileSync(path);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (buf.toString('latin1', 0, 4) !== 'TRAW') throw new Error(`${path}: not a raw map`);
  const step = dv.getUint16(4, true);
  let o = 6;
  const u8 = () => dv.getUint8(o++);
  const u16 = () => {
    const v = dv.getUint16(o, true);
    o += 2;
    return v;
  };
  const u32 = () => {
    const v = dv.getUint32(o, true);
    o += 4;
    return v;
  };
  const features: RawFeature[] = [];
  for (let f = u32(); f > 0; f--) {
    const nc = u8();
    const claims = buf.toString('latin1', o, o + nc).match(/.{2}/g) ?? [];
    o += nc;
    const nn = u16();
    const name = buf.toString('utf8', o, o + nn);
    o += nn;
    const polygons: Int32Array[][] = [];
    for (let p = u32(); p > 0; p--) {
      const rings: Int32Array[] = [];
      for (let r = u32(); r > 0; r--) {
        const n = u32();
        const ring = new Int32Array(n * 2);
        for (let i = 0; i < n * 2; i++) ring[i] = dv.getInt32(o + 4 * i, true);
        o += 8 * n;
        rings.push(ring);
      }
      polygons.push(rings);
    }
    features.push({ claims, name, polygons });
  }
  return { step, features };
}

/** Decoded = original: same features, same rings (an island may start elsewhere), same direction. */
function verify(label: string, features: RawFeature[], step: number, g: GeoPolygons): void {
  const fail = (why: string) => {
    throw new Error(`${label}: decoded map differs (${why})`);
  };
  if (g.features.length !== features.length) fail('feature count');
  let p = 0;
  features.forEach((f, fi) => {
    if (g.features[fi].name !== f.name || g.features[fi].claims.join() !== f.claims.join()) fail(`feature ${fi}`);
    for (const poly of f.polygons) {
      if (g.polyFeature[p] !== fi || g.polyRings[p + 1] - g.polyRings[p] !== poly.length) fail(`polygon ${p}`);
      poly.forEach((ring, k) => {
        const r = g.polyRings[p] + k;
        const s = g.ringStart[r],
          n = ring.length / 2;
        if (g.ringStart[r + 1] - s !== n + 1) fail(`ring ${r} length`);
        if (g.scale !== SCALE / step) fail('grid step');
        const at = (i: number) => [g.X[s + i], g.Y[s + i]];
        let off = -1;
        for (let i = 0; i < n && off < 0; i++) {
          const [x, y] = at(i);
          if (x === ring[0] && y === ring[1]) off = i;
        }
        if (off < 0) fail(`ring ${r} start`);
        for (let i = 0; i < n; i++) {
          const [x, y] = at((off + i) % n);
          if (x !== ring[2 * i] || y !== ring[2 * i + 1]) fail(`ring ${r} vertex ${i}`);
        }
      });
      p++;
    }
  });
}

const hash = (b: Uint8Array | string) => createHash('sha1').update(b).digest('hex');

function pack(label: string, raw: string): Uint8Array {
  const { step, features } = readRaw(raw);
  const bytes = encodeGeoMap(features, step);
  verify(label, features, step, decodeGeoMap(bytes));
  return bytes;
}

const rawDir = resolve(process.argv[2] ?? '');
const t0 = Date.now();
mkdirSync(LAND, { recursive: true });

const territories = pack('territories', join(rawDir, 'territories.raw'));
writeFileSync(join(OUT, 'territories.bin'), territories);
console.log(`[pack] territories.bin: ${(territories.length / 1e6).toFixed(2)} MB`);

const manifest = JSON.parse(readFileSync(join(rawDir, 'manifest.json'), 'utf8'));
const files = new Set<string>();
let total = 0,
  largest = 0;
const tiles = manifest.tiles.map((t: { x: number; y: number; size: number; raw: string }) => {
  const bytes = pack(t.raw, join(rawDir, t.raw));
  const file = `${hash(bytes).slice(0, 12)}.bin`;
  writeFileSync(join(LAND, file), bytes);
  files.add(file);
  total += bytes.length;
  largest = Math.max(largest, bytes.length);
  return [t.x, t.y, t.size, file];
});
// The coarse coastline (within 500 m): the fallback while a tile loads, or offline.
const coarse = pack('coarse', join(rawDir, 'coarse.raw'));
const coarseFile = `coarse-${hash(coarse).slice(0, 12)}.bin`;
writeFileSync(join(LAND, coarseFile), coarse);
files.add(coarseFile);
console.log(`[pack] coarse coastline: ${(coarse.length / 1e6).toFixed(2)} MB`);
for (const f of readdirSync(LAND)) if (f.endsWith('.bin') && !files.has(f)) rmSync(join(LAND, f));
const index = JSON.stringify({
  format: 1,
  release: manifest.release,
  toleranceM: manifest.tolerance_m,
  coarseToleranceM: manifest.coarse_tolerance_m,
  coarse: coarseFile,
  cells: manifest.cells,
  tiles,
});
writeFileSync(join(LAND, 'index.json'), index + '\n');
console.log(`[pack] land: ${tiles.length} tiles, ${(total / 1e6).toFixed(1)} MB, largest ${(largest / 1e3).toFixed(0)} kB`);

// Each country's land, light (the host generator's map shapes), and the
// metrics it can weight by.
const countryShapes = pack('countries', join(rawDir, 'countries.raw'));
const shapesFile = `countries-${hash(countryShapes).slice(0, 12)}.bin`;
for (const f of readdirSync(OUT)) if (/^countries-.*\.bin$/.test(f) && f !== shapesFile) rmSync(join(OUT, f));
writeFileSync(join(OUT, shapesFile), countryShapes);
const countries = JSON.stringify({
  format: 1,
  release: manifest.release,
  shapes: shapesFile,
  landKm2: JSON.parse(readFileSync(join(rawDir, 'land-km2.json'), 'utf8')),
  metrics: JSON.parse(readFileSync(join(rawDir, 'metrics.json'), 'utf8')),
});
writeFileSync(join(OUT, 'countries.json'), countries + '\n');
console.log(`[pack] countries: ${(countryShapes.length / 1e6).toFixed(2)} MB of shapes, ${(countries.length / 1e3).toFixed(0)} kB of metrics`);

writeFileSync(
  VERSION,
  [
    '// Generated by scripts/pack-geocoding.ts: content hashes put on the URLs, so',
    "// rebuilt maps get past the service worker's 30-day /data/ cache. Don't edit.",
    `export const TERRITORIES_VERSION = '${hash(territories).slice(0, 10)}';`,
    `export const LAND_INDEX_VERSION = '${hash(index).slice(0, 10)}';`,
    `export const COUNTRIES_INFO_VERSION = '${hash(countries).slice(0, 10)}';`,
    '',
  ].join('\n'),
);
console.log(`[pack] done in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
