// The golden cases for the radius tiler and its Worker handler, and how what they produce is
// pinned. The digests in tiles.golden.test.ts and worker.golden.test.ts are a recording of these
// same cases run through a reference implementation, over the geojson-vt and d3-delaunay this
// workspace resolves, its worker body run as a script with its globals (addEventListener,
// postMessage, createImageBitmap, ImageData) stubbed, a fresh copy per script. So a passing test says: the same
// points give the same outlines, deadzones, fields and tiles, byte for byte, and the same requests
// the same replies, transfer lists and errors, in the same order.
//
// Every input comes from a seed (mulberry32): points on the sphere, in clusters, across the
// antimeridian, near the poles, on a ring, repeated, on a grid; synthetic geojson-vt tiles. There
// are no literal coordinates. A digest is SHA-256 over the canonical text, written with the
// letters a-p for the hex digits 0-f.
//
// This file imports types only from the package, so a harness can run it against a reference
// implementation.

import { createHash } from 'node:crypto';
import type { Request, Response } from './messages';
import type { encodeTile } from './mvt';
import type { RadiusService } from './service';

// ─── Digests ─────────────────────────────────────────────────────────────────────────────────

const toLetters = (hex: string) => hex.replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[Number.parseInt(c, 16)]);
const sha = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
export const digest = (text: string): string => toLetters(sha(text));

const bits = (n: number) => {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, n);
  return Array.from(new Uint8Array(view.buffer), (b) => b.toString(16).padStart(2, '0')).join('');
};

/** A fake ImageBitmap: what was drawn into it, and how. */
export interface FakeBitmap {
  bitmap: number;
  width: number;
  height: number;
  pixels: string;
  options: string;
}
const isBitmap = (v: unknown): v is FakeBitmap => typeof v === 'object' && v !== null && 'bitmap' in v && 'pixels' in v;

/**
 * A bit-exact, order-keeping text for a value: every number as its IEEE-754 bits, a typed array
 * by its type, its length and the SHA-256 of its bytes, an object in its own key order.
 */
export function canon(v: unknown): string {
  if (v === null) return 'null';
  if (v === undefined) return 'undef';
  if (typeof v === 'number') return `n:${bits(v)}`;
  if (typeof v === 'string') return `s:${JSON.stringify(v)}`;
  if (typeof v === 'boolean') return `b:${v}`;
  if (ArrayBuffer.isView(v)) {
    const bytes = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
    return `${v.constructor.name}#${v.byteLength}:${sha(bytes)}`;
  }
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .map((k) => `${JSON.stringify(k)}:${canon(o[k])}`)
      .join(',')}}`;
  }
  return `?${typeof v}`;
}

/** mulberry32: a small seeded generator. */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ─── Point sets ──────────────────────────────────────────────────────────────────────────────

export interface PointSet {
  name: string;
  /** lat, lng pairs */
  latlng: Float64Array;
}

/** Uniform on the sphere. */
function sphere(rand: () => number, n: number): Float64Array {
  const a = new Float64Array(2 * n);
  for (let i = 0; i < n; i++) {
    a[2 * i] = (Math.asin(2 * rand() - 1) * 180) / Math.PI;
    a[2 * i + 1] = rand() * 360 - 180;
  }
  return a;
}

/** `n` points around `k` centres, `spread` degrees across. */
function cluster(rand: () => number, n: number, k: number, spread: number): Float64Array {
  const c = sphere(rand, k);
  const a = new Float64Array(2 * n);
  for (let i = 0; i < n; i++) {
    const j = Math.floor(rand() * k);
    a[2 * i] = Math.max(-89.9, Math.min(89.9, c[2 * j] + (rand() - 0.5) * spread));
    let lng = c[2 * j + 1] + (rand() - 0.5) * spread;
    if (lng > 180) lng -= 360;
    if (lng < -180) lng += 360;
    a[2 * i + 1] = lng;
  }
  return a;
}

/** The corpus's point sets: every shape the engine treats differently. */
export function pointSets(rand: () => number): PointSet[] {
  const sets: PointSet[] = [];
  for (const n of [1, 2, 3, 10, 60, 400, 3000]) sets.push({ name: `sphere${n}`, latlng: sphere(rand, n) });
  sets.push({ name: 'clusters', latlng: cluster(rand, 2000, 6, 8) });
  sets.push({ name: 'tight', latlng: cluster(rand, 500, 2, 0.05) });
  const am = new Float64Array(2 * 80);
  for (let i = 0; i < 80; i++) {
    am[2 * i] = (rand() - 0.5) * 40;
    am[2 * i + 1] = rand() < 0.5 ? 178 + 2 * rand() : -180 + 2 * rand();
  }
  sets.push({ name: 'antimeridian', latlng: am });
  const pole = new Float64Array(2 * 60);
  for (let i = 0; i < 60; i++) {
    pole[2 * i] = (i % 2 ? 1 : -1) * (80 + 10 * rand());
    pole[2 * i + 1] = rand() * 360 - 180;
  }
  sets.push({ name: 'poles', latlng: pole });
  const ring: number[] = [];
  const [clat, clng] = [rand() * 60 - 30, rand() * 300 - 150];
  for (let k = 0; k < 40; k++) ring.push(clat + 5 * Math.sin((k / 40) * 2 * Math.PI), clng + 7 * Math.cos((k / 40) * 2 * Math.PI));
  sets.push({ name: 'ring', latlng: new Float64Array(ring) });
  const dup = sphere(rand, 5);
  sets.push({ name: 'duplicates', latlng: new Float64Array([...dup, ...dup, ...dup]) });
  const grid: number[] = [];
  for (let la = -60; la <= 60; la += 10) for (let ln = -170; ln <= 170; ln += 20) grid.push(la, ln);
  sets.push({ name: 'grid', latlng: new Float64Array(grid) });
  return sets;
}

/** The Web Mercator tile z/x/y over a point. */
function tileOf(lat: number, lng: number, z: number): [number, number] {
  const s = 2 ** z;
  const sl = Math.sin((Math.max(-85.05, Math.min(85.05, lat)) * Math.PI) / 180);
  return [Math.floor(((lng + 180) / 360) * s), Math.floor((0.5 - Math.log((1 + sl) / (1 - sl)) / (4 * Math.PI)) * s)];
}

/** Every tile at z0-3, and at z4-12 the tiles around a few of the points (wrapped in x). */
function tileList(latlng: Float64Array, rand: () => number): [number, number, number][] {
  const list: [number, number, number][] = [];
  for (let z = 0; z <= 3; z++) for (let x = 0; x < 2 ** z; x++) for (let y = 0; y < 2 ** z; y++) list.push([z, x, y]);
  const n = latlng.length / 2;
  for (let p = 0; p < Math.min(n, 4); p++) {
    const i = Math.floor(rand() * n);
    for (let z = 4; z <= 12; z += 2) {
      const s = 2 ** z;
      const [tx, ty] = tileOf(latlng[2 * i], latlng[2 * i + 1], z);
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++) {
          const y = ty + dy;
          if (y >= 0 && y < s) list.push([z, (((tx + dx) % s) + s) % s, y]);
        }
    }
  }
  return list;
}

// ─── Corpus 1: whole services ────────────────────────────────────────────────────────────────

export const RADII_KM = [1, 20, 150, 600, 2500, 7000];

/**
 * One service through every point set: an outline at each radius and its tiles, the deadzones,
 * then their regions and those tiles. The canonical text per point set (in the service's call
 * order, so the tileset ids and the caches are part of it), and the count of what was asked.
 */
export function serviceCorpus(Service: typeof RadiusService): { sections: Record<string, string>; counts: Record<string, number> } {
  const rand = rng(35);
  const s = new Service();
  const sections: Record<string, string> = {};
  const counts = { tilesets: 0, tilesAsked: 0, tiles: 0, featureless: 0, bytes: 0 };
  const tiles = (ts: string, latlng: Float64Array, lines: string[]) => {
    for (const [z, x, y] of tileList(latlng, rand)) {
      counts.tilesAsked++;
      const t = s.tile(ts, z, x, y);
      if (t) {
        counts.tiles++;
        counts.bytes += t.length;
        if (t.length === 15) counts.featureless++;
      }
      lines.push(`${z}/${x}/${y} ${t ? `${t.length}:${sha(t)}` : 'null'}`);
    }
  };
  for (const set of pointSets(rand)) {
    const lines: string[] = [];
    for (const r of RADII_KM) {
      const info = s.outline(set.name, set.latlng.slice(), r);
      counts.tilesets++;
      lines.push(`outline ${r} ${canon(info)}`);
      tiles(info.tileset, set.latlng, lines);
    }
    const zones = s.deadzones(set.name, set.latlng.slice(), 6);
    lines.push(`deadzones ${canon(zones)}`);
    if (zones.length) {
      const items = zones.map((z) => ({ face: z.face, lat: z.lat, lng: z.lng, levelKm: Math.max(1, z.saddleKm + z.persistenceKm / 2) }));
      const info = s.regions(set.name, set.latlng.slice(), items);
      counts.tilesets++;
      lines.push(`regions ${canon(info)}`);
      tiles(info.tileset, set.latlng, lines);
    }
    sections[set.name] = lines.join('\n');
  }
  return { sections, counts };
}

// ─── Corpus 1b: the vertex budget of the tile indexes ────────────────────────────────────────

export const BUDGET_RADII_KM = [5, 10, 20, 30, 40, 50, 60, 70, 80];

/**
 * 20,000 points, so every outline reaches the engine's vertex budget (about 530,000 vertices), at
 * 9 radii: the eighth crosses the 4 million vertices the service's tile indexes may hold while 8
 * tilesets are still allowed, so the oldest goes for its vertices, not the count; then the first
 * radius again, which is built anew. After each outline, every tileset so far is asked for its z0
 * tile (null once dropped). The canonical text per outline: no other case crosses that budget.
 */
export function budgetCorpus(Service: typeof RadiusService): { sections: Record<string, string>; counts: Record<string, number> } {
  const rand = rng(81);
  const n = 20_000;
  const latlng = new Float64Array(2 * n);
  for (let i = 0; i < n; i++) {
    latlng[2 * i] = (Math.asin(2 * rand() - 1) * 180) / Math.PI;
    latlng[2 * i + 1] = rand() * 360 - 180;
  }
  const s = new Service();
  const sections: Record<string, string> = {};
  const counts = { outlines: 0, vertices: 0, tilesAsked: 0, dropped: 0 };
  const seen: string[] = [];
  for (const r of [...BUDGET_RADII_KM, BUDGET_RADII_KM[0]]) {
    const info = s.outline('budget', latlng.slice(), r);
    counts.outlines++;
    counts.vertices += info.vertices;
    if (!seen.includes(info.tileset)) seen.push(info.tileset);
    const lines = [`outline ${r} ${canon(info)}`];
    for (const ts of seen) {
      const t = s.tile(ts, 0, 0, 0);
      counts.tilesAsked++;
      if (!t) counts.dropped++;
      lines.push(`${ts} 0/0/0 ${t ? `${t.length}:${sha(t)}` : 'null'}`);
    }
    sections[`${counts.outlines}: ${r} km`] = lines.join('\n');
  }
  return { sections, counts };
}

// ─── Corpus 2: encodeTile on synthetic geojson-vt tiles ─────────────────────────────────────

type Tile = Parameters<typeof encodeTile>[0];

/**
 * Tiles of every shape encodeTile meets or could: points (dropped), lines and polygons with
 * closed, open and collapsing rings, empty parts, long rings that grow the writer far past its
 * first 1 KB, far-off coordinates (big varints), tags that are true, false, strings, numbers,
 * missing or null, and odd layer names and extents. The canonical text per block of cases.
 */
export function encodeCorpus(encode: typeof encodeTile, cases = 3000, block = 500): { sections: Record<string, string>; counts: Record<string, number> } {
  const rand = rng(36);
  const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
  const tagPool: (() => Record<string, unknown> | null | undefined)[] = [
    () => undefined,
    () => null,
    () => ({}),
    () => ({ stroke: true }),
    () => ({ stroke: false }),
    () => ({ a: true, b: true }),
    () => ({ b: true, a: true }),
    () => ({ k: 'x', stroke: true }),
    () => ({ n: 1, z: true }),
    () => ({ [`k${int(0, 300)}`]: true }),
    () => ({ é: true, ключ: true }),
  ];
  const sections: Record<string, string> = {};
  const counts = { cases: 0, bytes: 0, largest: 0, empty: 0 };
  let lines: string[] = [];
  for (let c = 0; c < cases; c++) {
    const features: unknown[] = [];
    const nf = int(0, c % 50 === 0 ? 300 : 12);
    for (let f = 0; f < nf; f++) {
      const type = int(1, 3);
      const parts: number[][][] = [];
      const np = int(0, 4);
      for (let p = 0; p < np; p++) {
        const len = rand() < 0.015 ? int(1500, 12000) : int(0, 9);
        const ring: number[][] = [];
        for (let k = 0; k < len; k++) ring.push(rand() < 0.01 ? [int(-2e6, 2e6), int(-2e6, 2e6)] : [int(-600, 4700), int(-600, 4700)]);
        if (type === 3 && ring.length > 1 && rand() < 0.7) ring.push([...ring[0]]);
        parts.push(ring);
      }
      features.push({ type, geometry: type === 1 ? parts.flat() : parts, tags: tagPool[int(0, tagPool.length - 1)]() });
    }
    const tile = { features, numPoints: 0, numSimplified: 0, numFeatures: nf } as unknown as Tile;
    const layer = ['radius', 'l', 'ключи', ''][int(0, 3)];
    const extent = [4096, 512, 8192, 1][int(0, 3)];
    const bytes = encode(tile, layer, extent);
    counts.cases++;
    counts.bytes += bytes.length;
    counts.largest = Math.max(counts.largest, bytes.length);
    if (!nf) counts.empty++;
    lines.push(`${c} ${bytes.length}:${sha(bytes)} own=${bytes.byteOffset === 0 && bytes.buffer.byteLength === bytes.length}`);
    if ((c + 1) % block === 0 || c === cases - 1) {
      sections[`cases ${c + 1 - lines.length}-${c}`] = lines.join('\n');
      lines = [];
    }
  }
  return { sections, counts };
}

// ─── The handler's scripts ───────────────────────────────────────────────────────────────────

/** A request without its id (the script numbers them), or one with an op nobody knows. */
type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never;
export type Body = WithoutId<Request> | { op: 'nope' };

export type ImageMode = 'none' | 'ok' | 'reject' | 'reject-string' | 'imagedata-throws';

export interface Script {
  name: string;
  images: ImageMode;
  /** Each step's requests go in together, then everything they started settles. */
  steps: ((replies: Response<FakeBitmap>[]) => Body[])[];
}

/** The image calls a handler gets: they fail as a browser's do when called with a `this`. */
export interface FakeImages {
  ImageData: new (data: Uint8ClampedArray<ArrayBuffer>, width: number, height: number) => unknown;
  createImageBitmap(image: unknown, options: unknown): Promise<FakeBitmap>;
}

export function fakeImages(mode: ImageMode, log: string[]): FakeImages | undefined {
  if (mode === 'none') return undefined;
  let made = 0;
  let drawn = 0;
  class ImageData {
    data: Uint8ClampedArray<ArrayBuffer>;
    width: number;
    height: number;
    constructor(data: Uint8ClampedArray<ArrayBuffer>, width: number, height: number) {
      made++;
      if (mode === 'imagedata-throws' && made % 2 === 0) throw new Error('fake ImageData refused');
      if (data.length !== width * height * 4) throw new RangeError('fake ImageData: wrong size');
      this.data = data;
      this.width = width;
      this.height = height;
    }
  }
  function createImageBitmap(this: unknown, image: unknown, options: unknown): Promise<FakeBitmap> {
    if (this !== undefined) throw new TypeError('Illegal invocation');
    const n = ++drawn;
    const img = image as ImageData;
    if (!(img instanceof ImageData)) return Promise.reject(new TypeError('not an ImageData'));
    log.push(`createImageBitmap #${n} ${img.width}x${img.height} ${JSON.stringify(options)}`);
    const settle = async (): Promise<FakeBitmap> => {
      for (let k = 0; k < n % 3; k++) await Promise.resolve();
      if (mode === 'reject' && n % 2 === 0) throw new Error(`fake bitmap ${n} failed`);
      if (mode === 'reject-string' && n % 2 === 0) throw `fake bitmap ${n} refused`;
      return {
        bitmap: n,
        width: img.width,
        height: img.height,
        pixels: `${img.data.length}:${sha(new Uint8Array(img.data.buffer))}`,
        options: JSON.stringify(options),
      };
    };
    return settle();
  }
  return { ImageData, createImageBitmap };
}

/** Where a transfer list's entries sit in the reply (by identity). */
function transferNames(msg: unknown, transfer: readonly unknown[]): string[] {
  const o = msg as Record<string, unknown>;
  return transfer.map((t) => {
    for (const k of Object.keys(o)) {
      const v = o[k];
      if (v === t) return isBitmap(t) ? `image ${k}` : `value ${k}`;
      if (ArrayBuffer.isView(v) && v.buffer === t) return `buffer of ${k}`;
    }
    return `? ${canon(t)}`;
  });
}

/** What a handler is made of: createRadiusHandler, or a reference worker body under stubs. */
export type MakeHandler = (post: (data: Response<FakeBitmap>, transfer?: unknown[]) => void, images: FakeImages | undefined) => (req: Request) => void;

const settle = async () => {
  for (let k = 0; k < 4; k++) await new Promise((r) => setTimeout(r, 0));
};

/**
 * Runs a script: every request, every reply with its transfer list (detached once posted, as
 * postMessage does), every bitmap drawn, in order. Returns the canonical text and the reply count.
 */
export async function runScript(make: MakeHandler, script: Script): Promise<{ text: string; replies: number }> {
  const log: string[] = [];
  const replies: Response<FakeBitmap>[] = [];
  const handle = make(
    (data, transfer = []) => {
      log.push(`reply ${canon(data)} transfer=[${transferNames(data, transfer).join('; ')}]`);
      replies.push(data);
      const buffers = transfer.filter((t): t is ArrayBuffer => t instanceof ArrayBuffer);
      if (buffers.length) structuredClone(buffers, { transfer: buffers });
    },
    fakeImages(script.images, log),
  );
  let id = 1;
  for (const step of script.steps) {
    for (const body of step(replies)) {
      const req = { ...body, id: id++ } as Request;
      log.push(`request ${canon(req)}`);
      try {
        handle(req);
      } catch (err) {
        log.push(`threw ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    await settle();
    log.push('--');
  }
  return { text: log.join('\n'), replies: replies.length };
}

/** The last reply that carries an outline or a field: its tileset. */
const lastTileset = (replies: Response<FakeBitmap>[], kind: 'outline' | 'field'): string => {
  for (let i = replies.length - 1; i >= 0; i--) {
    const r = replies[i] as Record<string, unknown>;
    if (kind in r) return (r[kind] as { tileset: string }).tileset;
  }
  return 'none';
};
const lastDeadzones = (replies: Response<FakeBitmap>[]) => {
  for (let i = replies.length - 1; i >= 0; i--) {
    const r = replies[i];
    if ('deadzones' in r) return r.deadzones;
  }
  return [];
};

const at = (tileset: string, ...zxy: [number, number, number][]): Body[] => zxy.map(([z, x, y]) => ({ op: 'tile', tileset, z, x, y }));
const fieldAt = (tileset: string, ...zxy: [number, number, number][]): Body[] => zxy.map(([z, x, y]) => ({ op: 'field-tile', tileset, z, x, y }));

/** The handler's scripts. */
export function scripts(): Script[] {
  const rand = rng(41);
  const a = sphere(rand, 50);
  const b = cluster(rand, 300, 3, 6);
  const small = Array.from({ length: 10 }, (_, i) => sphere(rand, 3 + (i % 5)));
  const [plat, plng] = [a[0], a[1]];
  const [pz5x, pz5y] = tileOf(plat, plng, 5);
  const near = (z: number): [number, number, number] => [z, ...tileOf(plat, plng, z)];

  const basics: Script['steps'] = [
    () => [{ op: 'outline', key: 'a', latlng: a.slice(), radiusKm: 400 }],
    (r) =>
      at(lastTileset(r, 'outline'), [0, 0, 0], [1, 0, 0], [1, 1, 0], [1, 0, 1], [2, 1, 1], near(4), near(7), near(11), [5, pz5x, pz5y]).concat(
        at('nope', [0, 0, 0]),
      ),
    () => [
      { op: 'field', key: 'a', latlng: a.slice() },
      { op: 'field', key: 'a', latlng: a.slice() },
    ],
    (r) => fieldAt(lastTileset(r, 'field'), [0, 0, 0], [1, 1, 0], near(4)).concat(fieldAt('f99', [0, 0, 0])),
    () => [
      { op: 'deadzones', key: 'a', latlng: a.slice(), limit: 5 },
      { op: 'deadzones', key: 'a', latlng: a.slice(), limit: 3 },
      { op: 'deadzones', key: 'a', latlng: a.slice(), limit: 8 },
    ],
    (r) => [
      {
        op: 'regions',
        key: 'a',
        latlng: a.slice(),
        items: lastDeadzones(r).map((z) => ({ face: z.face, lat: z.lat, lng: z.lng, levelKm: z.saddleKm + z.persistenceKm / 2 })),
      },
    ],
    (r) => at(lastTileset(r, 'outline'), [0, 0, 0], [1, 0, 0], [1, 1, 0], near(3), near(6)),
    () => [
      { op: 'outline', key: 'b', latlng: b.slice(), radiusKm: 50 },
      { op: 'outline', key: 'a', latlng: a.slice(), radiusKm: 400 },
    ],
    (r) => at(lastTileset(r, 'outline'), [0, 0, 0], near(5)),
    () => [{ op: 'nope' }, { op: 'outline', key: 'a', latlng: a.slice(), radiusKm: 401 }],
  ];

  const imageSteps: Script['steps'] = [
    () => [
      { op: 'outline', key: 'a', latlng: a.slice(), radiusKm: 300 },
      { op: 'field', key: 'a', latlng: a.slice() },
    ],
    (r) => [
      ...fieldAt(lastTileset(r, 'field'), [0, 0, 0]),
      ...at(lastTileset(r, 'outline'), [0, 0, 0]),
      ...fieldAt(lastTileset(r, 'field'), [1, 0, 0], [1, 1, 1], near(6)),
      { op: 'outline', key: 'a', latlng: a.slice(), radiusKm: 300 },
      ...fieldAt(lastTileset(r, 'field'), [2, 1, 1]),
    ],
    () => fieldAt('gone', [0, 0, 0]),
    (r) => fieldAt(lastTileset(r, 'field'), [3, 2, 3], [3, 5, 2]),
  ];

  return [
    { name: 'outlines, fields, deadzones and regions, as pixels', images: 'none', steps: basics },
    { name: 'the same with ImageBitmaps', images: 'ok', steps: basics },
    { name: 'bitmaps finishing out of order between other replies', images: 'ok', steps: imageSteps },
    { name: 'bitmaps that fail', images: 'reject', steps: imageSteps },
    { name: 'bitmaps that fail with a string', images: 'reject-string', steps: imageSteps },
    { name: 'an ImageData that refuses', images: 'imagedata-throws', steps: imageSteps },
    {
      name: 'evictions: tilesets past 8, fields past 2',
      images: 'none',
      steps: [
        () => small.map((p, i) => ({ op: 'outline', key: `s${i}`, latlng: p.slice(), radiusKm: 100 + 10 * i })),
        () => Array.from({ length: 11 }, (_, i) => at(`t${i + 1}`, [0, 0, 0])).flat(),
        () => small.slice(0, 3).map((p, i) => ({ op: 'field', key: `s${i}`, latlng: p.slice() })),
        (r) => [...fieldAt('f11', [0, 0, 0]), ...fieldAt('f12', [0, 0, 0]), ...fieldAt(lastTileset(r, 'field'), [0, 0, 0])],
        () => [{ op: 'field', key: 's0', latlng: small[0].slice() }],
        (r) => fieldAt(lastTileset(r, 'field'), [0, 0, 0]),
        // More point sets than the 4 graphs the service keeps: no reply shows a graph rebuilt, only
        // that the answers stay the same.
        () => small.slice(0, 6).map((p, i) => ({ op: 'deadzones', key: `s${i}`, latlng: p.slice(), limit: 2 })),
        () => [
          { op: 'outline', key: 's0', latlng: small[0].slice(), radiusKm: 100 },
          { op: 'outline', key: 's9', latlng: small[9].slice(), radiusKm: 190 },
        ],
      ],
    },
    {
      name: 'odd inputs and errors',
      images: 'none',
      steps: [
        () => [
          { op: 'outline', key: 'empty', latlng: new Float64Array(0), radiusKm: 100 },
          { op: 'field', key: 'empty', latlng: new Float64Array(0) },
          { op: 'deadzones', key: 'empty', latlng: new Float64Array(0), limit: 3 },
        ],
        (r) => [...fieldAt(lastTileset(r, 'field'), [0, 0, 0]), ...at(lastTileset(r, 'outline'), [0, 0, 0])],
        () => [
          { op: 'outline', key: 'pole', latlng: Float64Array.of(90, 0), radiusKm: 500 },
          { op: 'outline', key: 'odd', latlng: Float64Array.of(10, 20, 30), radiusKm: 100 },
          { op: 'outline', key: 'nan', latlng: Float64Array.of(Number.NaN, 5, 10, 20), radiusKm: 100 },
          { op: 'outline', key: 'a', latlng: a.slice(), radiusKm: 0 },
          { op: 'outline', key: 'a', latlng: a.slice(), radiusKm: -5 },
        ],
        (r) => at(lastTileset(r, 'outline'), [0, 0, 0], [25, 0, 0], [3, -1, 2], [3, 9, 2], [2, 1, 9]),
        () => [
          { op: 'deadzones', key: 'a', latlng: a.slice(), limit: 0 },
          { op: 'regions', key: 'a', latlng: a.slice(), items: [] },
          { op: 'regions', key: 'a', latlng: a.slice(), items: [{ face: 1e9, lat: 0, lng: 0, levelKm: 100 }] },
          { op: 'regions', key: 'a', latlng: a.slice(), items: [{ face: -1, lat: 0, lng: 0, levelKm: 100 }] },
        ],
        () => fieldAt('t1', [0, 0, 0]),
      ],
    },
  ];
}
