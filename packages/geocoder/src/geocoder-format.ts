/**
 * The geocoder's compact map format ('TGEO', format 1): the country map
 * (public/data/geocoding/territories.bin) and the coastline tiles
 * (public/data/geocoding/land/*.bin) both ship in it. Encoder and decoder are
 * this one module: scripts/build-geocoding.py makes the geometry and
 * scripts/pack-geocoding.ts encodes it with encodeGeoMap, so the two can't
 * drift apart. No imports: Node runs the packer straight from this file.
 *
 * Lossless on its grid: coordinates are integers, degrees x 100000 / step,
 * where the step (in the header) sets the grid (1 = 1e-5 degrees, 1.1 m).
 * The tricks:
 *  - Topology. A border two areas share is stored once. Rings are cut where
 *    three or more sides meet (junctions); each piece (an arc) is stored the
 *    first time a ring walks it, and later rings point back to it, forwards
 *    or backwards. A ring with no junction (an island) is one arc starting at
 *    its smallest vertex, so an enclave and the hole it leaves are one arc.
 *  - Deltas. An arc is its first vertex, then the step to each next vertex.
 *    Arcs chain: one starts where the one before it ended, and a ring's last
 *    arc ends where the ring began, so neither vertex is stored again.
 *  - Entropy coding. Every number goes through LZMA's adaptive binary range
 *    coder. A number is its magnitude class (bit length, a 5-bit tree), the
 *    two bits below its leading one and its sign, each coded with a
 *    probability learnt in context (how big and which way the last step went,
 *    shared border or not); the remaining low bits are stored as they are.
 *    The decoder learns the same probabilities from what it has decoded, so
 *    no tables ship.
 * The header carries a checksum of the decoded vertices, so a damaged
 * download fails loudly instead of quietly misplacing a border.
 *
 * Layout, little endian:
 *    0  'TGEO'   4  u8 format (1)   5  u32 checksum (FNV-1a over every
 *    feature's claims and name, as UTF-8 bytes, then the decoded x, y
 *    integers as u32, every ring closed, in order)   9  u32 vertices
 *    (rings closed)   13  u32 rings   17  u32 polygons   21  u32 arc vertices
 *   25  u16 grid step (in 1e-5 degrees)
 *   27  the range-coded stream, to the end:
 *       feature count; per feature: claims (ISO alpha-2 codes run together,
 *       as a string), name (UTF-8 string: length, bytes)
 *       per feature: polygon count; per polygon: ring count; per ring: arc
 *       count - 1; per arc: new? (bit)
 *         new:  shared (bit: walked by more than one ring), vertex count - 2,
 *               first vertex (the ring's first arc only, as a step from the
 *               last vertex decoded), then the steps (the ring's last arc
 *               leaves out its last, the ring's first vertex)
 *         seen: arc index (in order of first appearance), reversed (bit)
 * Probabilities are 11-bit, start at 1/2 and move 1/32 of the way per bit.
 */

/** Polygons as flat arrays: what a decoded map is, and what the index takes. */
export interface GeoPolygons {
  features: { claims: string[]; name: string }[];
  /**
   * Vertices, ring after ring, every ring closed (last = first), in units of
   * 1 / scale degrees: grid integers from this format (half the memory of
   * degrees, and exact), degrees (scale 1) from GeoJSON.
   */
  X: Int32Array | Float64Array;
  Y: Int32Array | Float64Array;
  /** Units per degree. */
  scale: number;
  /** Ring r's vertices are ringStart[r] .. ringStart[r + 1] - 1. */
  ringStart: Int32Array;
  /** Polygon p's rings are polyRings[p] .. polyRings[p + 1] - 1 (outer ring first). */
  polyRings: Int32Array;
  polyFeature: Int32Array;
}

/** What the packer encodes: rings are open (no closing vertex), x, y interleaved, degrees x SCALE / step. */
export interface RawFeature {
  claims: string[];
  name: string;
  polygons: Int32Array[][];
}

export const SCALE = 100_000;
const MAGIC = [0x54, 0x47, 0x45, 0x4f]; // 'TGEO'
const FORMAT = 1;
const HEADER = 27;

// Per context: magnitude-class tree (32) + 2-bit mantissa trees (32 classes x 4).
const STRIDE = 160;
// One context each, for the counts and the rest.
const N_FEATURES = 0,
  N_BYTES = 1,
  BYTE = 2,
  N_POLYS = 3,
  N_RINGS = 4,
  N_ARCS = 5,
  N_VERTICES = 6,
  ARC_REF = 7,
  START_X = 8,
  START_Y = 9;
const NEW = 0,
  SHARED = 1,
  REVERSED = 2,
  START_SX = 3,
  START_SY = 4;

class Model {
  ints = new Uint16Array(STRIDE * 10).fill(1024);
  /** (shared, class of the last dx, class of the last dy). */
  x = new Uint16Array(STRIDE * 512).fill(1024);
  /** (shared, class of the last dy, class of this dx). */
  y = new Uint16Array(STRIDE * 512).fill(1024);
  /** (shared, sign of the last dx, sign of the last dy). */
  sx = new Uint16Array(18).fill(1024);
  /** (shared, sign of the last dy, of the last dx, of this dx). */
  sy = new Uint16Array(54).fill(1024);
  bits = new Uint16Array(5).fill(1024);
}

/** Encoder and decoder share every model step: the encoder is given the bits, the decoder returns them. */
interface Coder {
  bit(p: Uint16Array, i: number, b: number): number;
  raw(n: number, v: number): number;
}

class Encoder implements Coder {
  private low = 0; // up to 2^33: plain arithmetic, not bitwise
  private range = 0xffffffff;
  private cache = 0;
  private pending = 1;
  private out = new Uint8Array(1 << 16);
  private size = 0;

  private push(b: number) {
    if (this.size === this.out.length) {
      const grown = new Uint8Array(this.out.length * 2);
      grown.set(this.out);
      this.out = grown;
    }
    this.out[this.size++] = b;
  }

  private shift() {
    if (this.low < 0xff000000 || this.low >= 0x100000000) {
      const carry = this.low >= 0x100000000 ? 1 : 0;
      let temp = this.cache;
      do {
        this.push((temp + carry) & 0xff);
        temp = 0xff;
      } while (--this.pending !== 0);
      this.cache = Math.floor(this.low / 0x1000000) & 0xff;
    }
    this.pending++;
    this.low = (this.low % 0x1000000) * 256;
  }

  bit(p: Uint16Array, i: number, b: number): number {
    const q = p[i];
    const bound = (this.range >>> 11) * q;
    if (b) {
      this.low += bound;
      this.range -= bound;
      p[i] = q - (q >> 5);
    } else {
      this.range = bound;
      p[i] = q + ((2048 - q) >> 5);
    }
    if (this.range < 0x1000000) {
      this.range *= 256;
      this.shift();
    }
    return b;
  }

  raw(n: number, v: number): number {
    for (let s = n - 1; s >= 0; s--) {
      this.range = this.range >>> 1;
      if ((v >>> s) & 1) this.low += this.range;
      if (this.range < 0x1000000) {
        this.range *= 256;
        this.shift();
      }
    }
    return v;
  }

  finish(): Uint8Array {
    for (let i = 0; i < 5; i++) this.shift();
    return this.out.subarray(0, this.size);
  }
}

class Decoder implements Coder {
  private range = 0xffffffff;
  private code = 0;
  private buf: Uint8Array;
  private pos: number;

  constructor(buf: Uint8Array, start: number) {
    this.buf = buf;
    this.pos = start;
    for (let i = 0; i < 5; i++) this.code = ((this.code << 8) | this.next()) >>> 0;
  }

  private next(): number {
    return this.pos < this.buf.length ? this.buf[this.pos++] : (this.pos++, 0);
  }

  bit(p: Uint16Array, i: number): number {
    const q = p[i];
    const bound = (this.range >>> 11) * q;
    let b: number;
    if (this.code < bound) {
      this.range = bound;
      p[i] = q + ((2048 - q) >> 5);
      b = 0;
    } else {
      this.code -= bound;
      this.range -= bound;
      p[i] = q - (q >> 5);
      b = 1;
    }
    if (this.range < 0x1000000) {
      this.range = (this.range << 8) >>> 0;
      this.code = ((this.code << 8) | this.next()) >>> 0;
    }
    return b;
  }

  raw(n: number): number {
    let v = 0;
    for (let s = 0; s < n; s++) {
      this.range = this.range >>> 1;
      let b = 0;
      if (this.code >= this.range) {
        this.code -= this.range;
        b = 1;
      }
      v = (v << 1) | b;
      if (this.range < 0x1000000) {
        this.range = (this.range << 8) >>> 0;
        this.code = ((this.code << 8) | this.next()) >>> 0;
      }
    }
    return v >>> 0;
  }
}

const bitLength = (a: number) => (a === 0 ? 0 : 32 - Math.clz32(a));

/** An unsigned number below 2^31 (`a` is ignored when decoding). */
function uint(c: Coder, p: Uint16Array, base: number, a: number): number {
  let k = bitLength(a);
  let node = 1;
  for (let s = 4; s >= 0; s--) node = (node << 1) | c.bit(p, base + node, (k >> s) & 1);
  k = node - 32;
  if (k === 0) return 0;
  const m = k - 1;
  const top = m >= 2 ? 2 : m;
  const low = m - top;
  let hi = 0;
  if (top) {
    let n = 1;
    const tb = base + 32 + k * 4;
    for (let s = top - 1; s >= 0; s--) n = (n << 1) | c.bit(p, tb + n, (a >>> (low + s)) & 1);
    hi = n - (1 << top);
  }
  const lo = low ? c.raw(low, a & ((1 << low) - 1)) : 0;
  return (1 << m) | (hi << low) | lo;
}

function int(c: Coder, p: Uint16Array, base: number, signs: Uint16Array, si: number, v: number): number {
  const a = uint(c, p, base, v < 0 ? -v : v);
  return a && c.bit(signs, si, v < 0 ? 1 : 0) ? -a : a;
}

const cls = (k: number) => (k < 15 ? k : 15);
const sign = (v: number) => (v > 0 ? 2 : v < 0 ? 0 : 1);

/**
 * `count` steps from (x, y), into out[o..]. Encoding reads the targets from
 * `src` (x, y interleaved, from index s); decoding passes src = null.
 */
function steps(c: Coder, M: Model, shared: number, x: number, y: number, count: number, out: Int32Array, o: number, src: Int32Array | null, s: number): void {
  let kx0 = 0,
    ky0 = 0,
    sx0 = 1,
    sy0 = 1;
  const kb = shared * 256,
    sb = shared * 3;
  for (let i = 0; i < count; i++) {
    let dx = 0,
      dy = 0;
    if (src) {
      dx = src[s + 2 * i] - x;
      dy = src[s + 2 * i + 1] - y;
    }
    dx = int(c, M.x, (kb + cls(kx0) * 16 + cls(ky0)) * STRIDE, M.sx, (sb + sx0) * 3 + sy0, dx);
    const kx = bitLength(dx < 0 ? -dx : dx),
      sx = sign(dx);
    dy = int(c, M.y, (kb + cls(ky0) * 16 + cls(kx)) * STRIDE, M.sy, ((sb + sy0) * 3 + sx0) * 3 + sx, dy);
    x += dx;
    y += dy;
    out[o + 2 * i] = x;
    out[o + 2 * i + 1] = y;
    kx0 = kx;
    ky0 = bitLength(dy < 0 ? -dy : dy);
    sx0 = sx;
    sy0 = sign(dy);
  }
}

function str(c: Coder, M: Model, s: string | null): string {
  const bytes = s === null ? null : new TextEncoder().encode(s);
  const n = uint(c, M.ints, N_BYTES * STRIDE, bytes ? bytes.length : 0);
  if (n > MAX_STRING) throw new Error('geocoding map is damaged (string)');
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = uint(c, M.ints, BYTE * STRIDE, bytes ? bytes[i] : 0);
  return new TextDecoder().decode(out);
}

// Bounds a damaged file hits long before it could spin on a garbage count.
const MAX_STRING = 4096;
const MAX_FEATURES = 1 << 20;

const fnv = (h: number, v: number) => Math.imul(h ^ v, 16777619) >>> 0;

/** The checksum's start: every feature's claims and name. */
function featuresHash(features: { claims: string[]; name: string }[]): number {
  let h = 2166136261;
  const utf8 = new TextEncoder();
  for (const f of features) {
    for (const b of utf8.encode(f.claims.join(''))) h = fnv(h, b);
    h = fnv(h, 0x100); // separators, so "AB" + "C" isn't "A" + "BC"
    for (const b of utf8.encode(f.name)) h = fnv(h, b);
    h = fnv(h, 0x101);
  }
  return h;
}

// ─── Encoding ───────────────────────────────────────────────────────────────

// A point as one number: x + 2^25 and y + 2^24 are positive and below 2^26 /
// 2^25, so the key stays below 2^51 (exact in a double).
const keyOf = (x: number, y: number) => (x + 0x2000000) * 0x2000000 + (y + 0x1000000);

/** Encode a map. Rings must have at least 3 vertices, open, on the integer grid. */
export function encodeGeoMap(features: RawFeature[], step = 1): Uint8Array {
  // Junctions: points whose neighbours differ between the rings through them.
  const first = new Map<number, number>(); // point -> its first neighbour pair, as one key
  const junction = new Set<number>();
  const pairs = new Map<number, number>(); // the pair's two keys, kept to compare
  const ringKeys: Float64Array[] = [];
  for (const f of features)
    for (const poly of f.polygons)
      for (const r of poly) {
        const n = r.length / 2;
        const ks = new Float64Array(n);
        for (let i = 0; i < n; i++) ks[i] = keyOf(r[2 * i], r[2 * i + 1]);
        ringKeys.push(ks);
        for (let i = 0; i < n; i++) {
          const a = ks[(i + n - 1) % n],
            b = ks[(i + 1) % n];
          const lo = a < b ? a : b,
            hi = a < b ? b : a;
          const k = ks[i];
          const seen = first.get(k);
          if (seen === undefined) {
            first.set(k, lo);
            pairs.set(k, hi);
          } else if (seen !== lo || pairs.get(k) !== hi) {
            junction.add(k);
          }
        }
      }

  // Each ring as pieces: [ring index, vertex offsets into the ring (cyclic)].
  type Piece = { ring: number; idx: number[] };
  const ringPieces: Piece[][] = [];
  ringKeys.forEach((ks, ring) => {
    const n = ks.length;
    const cuts: number[] = [];
    for (let i = 0; i < n; i++) if (junction.has(ks[i])) cuts.push(i);
    if (cuts.length === 0) {
      let m = 0;
      for (let i = 1; i < n; i++) if (ks[i] < ks[m]) m = i;
      const idx: number[] = [];
      for (let i = 0; i <= n; i++) idx.push((m + i) % n);
      ringPieces.push([{ ring, idx }]);
      return;
    }
    const pieces: Piece[] = [];
    for (let j = 0; j < cuts.length; j++) {
      const s = cuts[j],
        e = cuts[(j + 1) % cuts.length];
      const len = e > s ? e - s : e - s + n;
      const idx: number[] = [];
      for (let i = 0; i <= len; i++) idx.push((s + i) % n);
      pieces.push({ ring, idx });
    }
    ringPieces.push(pieces);
  });

  // Arcs by content: a piece and its reverse are the same arc.
  const keysOf = (p: Piece) => p.idx.map((i) => ringKeys[p.ring][i]);
  const canonical = (ks: number[]) => {
    const n = ks.length;
    for (let i = 0; i < n; i++) {
      const f = ks[i],
        b = ks[n - 1 - i];
      if (f !== b) return f < b ? ks : ks.slice().reverse();
    }
    return ks;
  };
  const idOf = (ks: number[]) => ks.join(',');
  const uses = new Map<string, number>();
  for (const pieces of ringPieces)
    for (const p of pieces) {
      const id = idOf(canonical(keysOf(p)));
      uses.set(id, (uses.get(id) ?? 0) + 1);
    }

  const c = new Encoder();
  const M = new Model();
  uint(c, M.ints, N_FEATURES * STRIDE, features.length);
  for (const f of features) {
    str(c, M, f.claims.join(''));
    str(c, M, f.name);
  }
  const arcs = new Map<string, { index: number; forward: string }>();
  let cx = 0,
    cy = 0,
    h = featuresHash(features);
  let vertices = 0,
    rings = 0,
    polygons = 0,
    arcVertices = 0,
    r = 0;
  for (const f of features) {
    uint(c, M.ints, N_POLYS * STRIDE, f.polygons.length);
    polygons += f.polygons.length;
    for (const poly of f.polygons) {
      uint(c, M.ints, N_RINGS * STRIDE, poly.length);
      rings += poly.length;
      for (const ring of poly) {
        const pieces = ringPieces[r++];
        uint(c, M.ints, N_ARCS * STRIDE, pieces.length - 1);
        pieces.forEach((p, j) => {
          const ks = keysOf(p);
          const id = idOf(canonical(ks));
          const seen = arcs.get(id);
          if (!c.bit(M.bits, NEW, seen ? 0 : 1)) {
            uint(c, M.ints, ARC_REF * STRIDE, seen!.index);
            c.bit(M.bits, REVERSED, seen!.forward === ks.join(',') ? 0 : 1);
          } else {
            arcs.set(id, { index: arcs.size, forward: ks.join(',') });
            arcVertices += p.idx.length;
            const shared = c.bit(M.bits, SHARED, (uses.get(id) ?? 0) > 1 ? 1 : 0);
            uint(c, M.ints, N_VERTICES * STRIDE, p.idx.length - 2);
            const pts = new Int32Array(p.idx.length * 2);
            p.idx.forEach((i, t) => {
              pts[2 * t] = ring[2 * i];
              pts[2 * t + 1] = ring[2 * i + 1];
            });
            if (j === 0) {
              int(c, M.ints, START_X * STRIDE, M.bits, START_SX, pts[0] - cx);
              int(c, M.ints, START_Y * STRIDE, M.bits, START_SY, pts[1] - cy);
            }
            const last = j === pieces.length - 1;
            const count = p.idx.length - (last ? 2 : 1);
            const out = new Int32Array(count * 2);
            steps(c, M, shared, pts[0], pts[1], count, out, 0, pts, 2);
          }
          // The decoder's view: the ring is its pieces, each after the first
          // without its first vertex.
          for (let t = j === 0 ? 0 : 1; t < p.idx.length; t++) {
            const i = p.idx[t];
            h = fnv(fnv(h, ring[2 * i]), ring[2 * i + 1]);
          }
          const end = p.idx[p.idx.length - 1];
          cx = ring[2 * end];
          cy = ring[2 * end + 1];
        });
        vertices += 1 + pieces.reduce((s, p) => s + p.idx.length - 1, 0);
      }
    }
  }
  const stream = c.finish();
  const out = new Uint8Array(HEADER + stream.length);
  out.set(MAGIC, 0);
  out[4] = FORMAT;
  const dv = new DataView(out.buffer);
  [h, vertices, rings, polygons, arcVertices].forEach((v, i) => dv.setUint32(5 + 4 * i, v, true));
  dv.setUint16(25, step, true);
  out.set(stream, HEADER);
  return out;
}

// ─── Decoding ───────────────────────────────────────────────────────────────

export function isGeoMap(buf: Uint8Array): boolean {
  return buf.length >= HEADER && MAGIC.every((b, i) => buf[i] === b);
}

/** Decode a map. Throws on a file that isn't one, or whose vertices don't add up. */
export function decodeGeoMap(buf: Uint8Array): GeoPolygons {
  if (!isGeoMap(buf)) throw new Error('not a geocoding map');
  if (buf[4] !== FORMAT) throw new Error(`geocoding map format ${buf[4]}, expected ${FORMAT}`);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const [checksum, nVertices, nRings, nPolygons, nArcVertices] = [5, 9, 13, 17, 21].map((o) => dv.getUint32(o, true));
  const step = dv.getUint16(25, true);
  if (step === 0) throw new Error('geocoding map is damaged (grid step)');
  const c: Coder = new Decoder(buf, HEADER);
  const M = new Model();

  const features: GeoPolygons['features'] = [];
  const nFeatures = uint(c, M.ints, N_FEATURES * STRIDE, 0);
  if (nFeatures > MAX_FEATURES) throw new Error('geocoding map is damaged (counts)');
  for (let f = 0; f < nFeatures; f++) {
    const joined = str(c, M, null);
    const claims = joined.match(/.{2}/g) ?? [];
    features.push({ claims, name: str(c, M, null) });
  }

  const X = new Int32Array(nVertices);
  const Y = new Int32Array(nVertices);
  const ringStart = new Int32Array(nRings + 1);
  const polyRings = new Int32Array(nPolygons + 1);
  const polyFeature = new Int32Array(nPolygons);
  const arcXY = new Int32Array(nArcVertices * 2);
  const arcStart: number[] = [0];
  let v = 0,
    r = 0,
    p = 0,
    cx = 0,
    cy = 0;
  const fail = () => new Error('geocoding map is damaged (counts)');

  for (let f = 0; f < nFeatures; f++) {
    const np = uint(c, M.ints, N_POLYS * STRIDE, 0);
    if (np > nPolygons - p) throw fail();
    for (let i = 0; i < np; i++) {
      if (p >= nPolygons) throw fail();
      polyFeature[p] = f;
      const nr = uint(c, M.ints, N_RINGS * STRIDE, 0);
      if (nr > nRings - r) throw fail();
      for (let k = 0; k < nr; k++) {
        if (r >= nRings) throw fail();
        const start = v;
        const na = uint(c, M.ints, N_ARCS * STRIDE, 0) + 1;
        if (na > nVertices - v) throw fail();
        for (let j = 0; j < na; j++) {
          let a0: number,
            a1: number,
            reversed = false;
          if (!c.bit(M.bits, NEW, 0)) {
            const a = uint(c, M.ints, ARC_REF * STRIDE, 0);
            if (a + 1 >= arcStart.length) throw fail();
            a0 = arcStart[a];
            a1 = arcStart[a + 1];
            reversed = c.bit(M.bits, REVERSED, 0) === 1;
          } else {
            const shared = c.bit(M.bits, SHARED, 0);
            const n = uint(c, M.ints, N_VERTICES * STRIDE, 0) + 2;
            a0 = arcStart[arcStart.length - 1];
            a1 = a0 + n;
            if (a1 > nArcVertices) throw fail();
            if (j === 0) {
              cx += int(c, M.ints, START_X * STRIDE, M.bits, START_SX, 0);
              cy += int(c, M.ints, START_Y * STRIDE, M.bits, START_SY, 0);
            }
            arcXY[2 * a0] = cx;
            arcXY[2 * a0 + 1] = cy;
            const last = j === na - 1;
            steps(c, M, shared, cx, cy, n - (last ? 2 : 1), arcXY, 2 * a0 + 2, null, 0);
            if (last) {
              // The ring's last arc ends where the ring began (this arc's own
              // start when it is the ring's only arc).
              arcXY[2 * a1 - 2] = j === 0 ? cx : X[start];
              arcXY[2 * a1 - 1] = j === 0 ? cy : Y[start];
            }
            arcStart.push(a1);
          }
          // Copy into the ring; arcs after the first skip their first vertex.
          const len = a1 - a0;
          for (let t = j === 0 ? 0 : 1; t < len; t++) {
            const s = reversed ? a1 - 1 - t : a0 + t;
            if (v >= nVertices) throw fail();
            X[v] = arcXY[2 * s];
            Y[v] = arcXY[2 * s + 1];
            v++;
          }
          cx = X[v - 1];
          cy = Y[v - 1];
        }
        ringStart[++r] = v;
      }
      polyRings[++p] = r;
    }
  }
  if (v !== nVertices || r !== nRings || p !== nPolygons) throw fail();

  let h = featuresHash(features);
  for (let i = 0; i < nVertices; i++) h = fnv(fnv(h, X[i]), Y[i]);
  if (h !== checksum) throw new Error('geocoding map is damaged (checksum)');
  return { features, X, Y, scale: SCALE / step, ringStart, polyRings, polyFeature };
}
