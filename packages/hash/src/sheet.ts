// The hashed TPG's hash function, ported from its Google Sheet ("Hash function",
// the one tab of sheet 13Jz1bYYIpWnyN89lfMsOaH9SMwEJuoP-UW7SNe2-hDU). What the
// cells do, in order:
//
//   B2, C2   lat, lng                       — SPLIT(A2, ",")
//   D2       sin(π·lat/180)                 — latitude in an equal-area unit
//   E2       lng/180
//   G2…AE2   |D2| written out in 24 binary digits (H1…AE1 are ½, ¼, … 2⁻²⁴):
//            subtract 2⁻ᵏ while the rest is STRICTLY above it
//   AH2…BF2  the same for |E2|
//   G4:BD4   50 bits: [lat sign, lat bits 1–24, AF4, lng bits 1–24]
//   G6:BF9   per output bit, four positions in G4:BD4 …
//   G10:BF10 … whose bits are added mod 2
//   D10, E10 the output's sign × Σ bits 1–22 (bits 23 and 24 are computed
//            and never summed)
//   B10, C10 asin(D10)·180/π, E10·180       — the hashed submission
//
// Three things about it that matter for play:
//   - Every output bit is the XOR of four input bits: the hash is LINEAR over
//     GF(2) (plus a constant), so it can be inverted exactly — see invert.ts.
//   - AF4 is meant to be the longitude's sign, but reads IF(AD2<0,0,1) and AD2
//     (a latitude remainder) is never negative: it is always 1. The longitude's
//     sign never enters, so (lat, lng) and (lat, −lng) hash the same.
//   - The lowest input bits (2⁻²⁴: ~0.4 m of latitude, ~1.2 m of longitude at
//     the equator) feed the highest output bits: rounding a coordinate by a
//     few centimetres can move its hash by thousands of kilometres.
//
// Floating point: every step above is exact in doubles. Subtracting 2⁻ᵏ from a
// remainder in (2⁻ᵏ, 2⁻ᵏ⁺¹] is exact (Sterbenz), so the digits are the true
// digits of the double sin() returned; the sums of distinct powers of two are
// exact; asin and the ×180/π run in the sheet's own order. Only sin and asin
// themselves could differ from Google's by an ulp, which moves a digit only
// for an input within ~10⁻¹⁶ of a cell edge (see digitMargin).

import { work } from './work';

/** Rows 6–9 for output cells G…AE (lat sign, lat bits 1–24) then AH…BF (lng
 *  sign, lng bits 1–24): 1-based positions in G4:BD4. */
export const ROW6 = [
  7, 25, 5, 21, 22, 6, 23, 11, 13, 3, 48, 4, 28, 2, 12, 29, 18, 8, 42, 15, 24, 1, 37, 32, 39, 46, 26, 50, 40, 9, 30, 19, 20, 49, 45, 36, 27, 33, 16, 38, 17, 10,
  47, 14, 44, 41, 35, 31, 34, 43,
] as const;
export const ROW7 = [
  9, 43, 36, 17, 4, 5, 27, 35, 8, 29, 31, 26, 23, 41, 24, 18, 47, 10, 45, 3, 19, 2, 34, 14, 48, 20, 49, 7, 21, 50, 32, 46, 16, 39, 11, 33, 15, 40, 12, 22, 6,
  13, 42, 44, 37, 28, 1, 38, 25, 30,
] as const;
export const ROW8 = [
  24, 33, 2, 4, 11, 47, 17, 1, 30, 39, 42, 22, 6, 32, 8, 49, 5, 18, 7, 45, 29, 38, 20, 25, 36, 23, 12, 13, 41, 48, 37, 43, 44, 50, 40, 31, 10, 19, 21, 46, 16,
  35, 9, 28, 15, 26, 34, 14, 27, 3,
] as const;
export const ROW9 = [
  37, 48, 21, 22, 3, 34, 47, 4, 17, 12, 18, 16, 46, 20, 38, 32, 8, 29, 14, 11, 44, 33, 40, 43, 50, 31, 2, 39, 26, 28, 13, 42, 1, 10, 15, 23, 6, 36, 41, 30, 45,
  7, 49, 25, 19, 9, 27, 35, 24, 5,
] as const;

/** Binary digits per input coordinate, and how many of the output's are summed. */
export const IN_BITS = 24;
export const OUT_BITS = 22;
const IN_SCALE = 2 ** IN_BITS;
const OUT_SCALE = 2 ** OUT_BITS;
const OUT_MASK = OUT_SCALE - 1;

/** G4:BD4 position of AF4, the would-be longitude sign that is always 1. */
export const CONSTANT_POSITION = 26;

export interface SheetHash {
  lat: number;
  lng: number;
}

/**
 * The sheet, cell for cell — slow and literal, kept as the reference the fast
 * path is tested against.
 */
export function hashReference(lat: number, lng: number): SheetHash {
  const D2 = Math.sin((Math.PI * lat) / 180);
  const E2 = lng / 180;
  const F2 = D2 <= 0 ? -1 : 1;
  const G2 = D2 <= 0 ? -D2 : D2;
  const AH2 = E2 <= 0 ? -E2 : E2;
  /** Row 2's remainders (H2…AE2 or AI2…BF2) and row 4's digits from them. */
  const digits = (v: number): { rests: number[]; bits: number[] } => {
    const rests: number[] = [];
    const bits: number[] = [];
    let rest = v;
    let h = 0.5;
    for (let k = 0; k < IN_BITS; k++) {
      const next = rest > h ? rest - h : rest;
      bits.push(((rest - next) / h) % 2);
      rests.push(next);
      rest = next;
      h /= 2;
    }
    return { rests, bits };
  };
  const lat2 = digits(G2);
  const AD2 = lat2.rests[22]; // H2 is rests[0]
  const row4 = [F2 < 0 ? 0 : 1, ...lat2.bits, AD2 < 0 ? 0 : 1, ...digits(AH2).bits];
  const bit = (c: number) => (row4[ROW6[c] - 1] + row4[ROW7[c] - 1] + row4[ROW8[c] - 1] + row4[ROW9[c] - 1]) % 2;
  let latSum = 0;
  let lngSum = 0;
  let h = 0.5;
  for (let k = 1; k <= OUT_BITS; k++) {
    latSum += bit(k) * h;
    lngSum += bit(25 + k) * h;
    h /= 2;
  }
  const D10 = latSum * (bit(0) * 2 - 1);
  const E10 = lngSum * (bit(25) * 2 - 1);
  return { lat: (Math.asin(D10) * 180) / Math.PI, lng: E10 * 180 };
}

// ── the fast path: the same map as words and XOR tables ──
//
// Input words: A = latSign·2²⁴ + latDigits (digit 1 is bit 23), B = lngDigits.
// Output words: P = σ·2²² + U, Q = τ·2²² + V, where U and V are the 22 summed
// digits (digit 1 is bit 21) and σ, τ the output signs.

/**
 * The digits the sheet writes for v ∈ [0, 1] — the largest N with
 * N·2⁻²⁴ < v (strictly: a remainder equal to 2⁻ᵏ keeps digit k at 0, so
 * ½ comes out as 0.0111…1). v·2²⁴ is exact; v ≥ 1 is all ones.
 */
export function digits24(v: number): number {
  if (!(v > 0)) return 0;
  if (v >= 1) return IN_SCALE - 1;
  return Math.ceil(v * IN_SCALE) - 1;
}

/** The sheet's input bits for a coordinate. */
export function inputWords(lat: number, lng: number): { a: number; b: number } {
  const D2 = Math.sin((Math.PI * lat) / 180);
  const E2 = lng / 180;
  const sign = D2 <= 0 ? 0 : 1;
  return {
    a: sign * IN_SCALE + digits24(D2 <= 0 ? -D2 : D2),
    b: digits24(E2 <= 0 ? -E2 : E2),
  };
}

/** Where an output position (0-based column of G10:BF10) sits in P/Q, or null when unsummed. */
function outputSlot(c: number): { word: 0 | 1; bit: number } | null {
  if (c === 0) return { word: 0, bit: OUT_BITS };
  if (c <= OUT_BITS) return { word: 0, bit: OUT_BITS - c };
  if (c === 25) return { word: 1, bit: OUT_BITS };
  if (c >= 26 && c <= 25 + OUT_BITS) return { word: 1, bit: OUT_BITS - (c - 25) };
  return null;
}

/** The output toggles each G4:BD4 position causes, as [P, Q] masks. */
function positionMasks(): [number, number][] {
  const masks: [number, number][] = Array.from({ length: 51 }, () => [0, 0]);
  for (const row of [ROW6, ROW7, ROW8, ROW9]) {
    row.forEach((pos, c) => {
      const slot = outputSlot(c);
      if (slot) masks[pos][slot.word] ^= 1 << slot.bit;
    });
  }
  return masks;
}

/**
 * The 49 input bits as [P, Q] masks, in input-index order: 0 = lat sign,
 * 1…24 = lat digits 1…24, 25…48 = lng digits 1…24. Plus the constant AF4
 * contributes.
 */
export const INPUT_COLUMNS: readonly [number, number][] = (() => {
  const m = positionMasks();
  const cols: [number, number][] = [m[1]];
  for (let k = 1; k <= IN_BITS; k++) cols.push(m[k + 1]);
  for (let k = 1; k <= IN_BITS; k++) cols.push(m[k + 26]);
  return cols;
})();
export const CONSTANT_COLUMN: readonly [number, number] = positionMasks()[CONSTANT_POSITION];

/** Input index of word bit: A bit 24 is index 0, A bit 24−k is k, B bit 24−k is 24+k. */
export const aBitIndex = (bit: number) => IN_BITS - bit;
export const bBitIndex = (bit: number) => 2 * IN_BITS - bit;

// 8-bit chunk tables: hashing is seven lookups.
const CHUNK_P = new Int32Array(7 * 256);
const CHUNK_Q = new Int32Array(7 * 256);
(() => {
  const chunkCol = (chunk: number, bit: number): [number, number] | null => {
    // chunks 0–3: A bits 0–7, 8–15, 16–23, 24; chunks 4–6: B bits 0–7, 8–15, 16–23
    if (chunk < 4) {
      const b = chunk * 8 + bit;
      return b <= IN_BITS ? INPUT_COLUMNS[aBitIndex(b)] : null;
    }
    const b = (chunk - 4) * 8 + bit;
    return b < IN_BITS ? INPUT_COLUMNS[bBitIndex(b)] : null;
  };
  for (let chunk = 0; chunk < 7; chunk++) {
    for (let v = 0; v < 256; v++) {
      let p = 0;
      let q = 0;
      for (let bit = 0; bit < 8; bit++) {
        if (!(v & (1 << bit))) continue;
        const col = chunkCol(chunk, bit);
        if (!col) continue;
        p ^= col[0];
        q ^= col[1];
      }
      CHUNK_P[chunk * 256 + v] = p;
      CHUNK_Q[chunk * 256 + v] = q;
    }
  }
})();

/** Output words for input words — the whole hash, minus the trigonometry. */
export function hashWords(a: number, b: number): { p: number; q: number } {
  const a3 = a >= IN_SCALE ? 1 : 0;
  const i0 = a & 255;
  const i1 = 256 + ((a >>> 8) & 255);
  const i2 = 512 + ((a >>> 16) & 255);
  const i4 = 1024 + (b & 255);
  const i5 = 1280 + ((b >>> 8) & 255);
  const i6 = 1536 + ((b >>> 16) & 255);
  const p = CONSTANT_COLUMN[0] ^ CHUNK_P[i0] ^ CHUNK_P[i1] ^ CHUNK_P[i2] ^ CHUNK_P[768 + a3] ^ CHUNK_P[i4] ^ CHUNK_P[i5] ^ CHUNK_P[i6];
  const q = CONSTANT_COLUMN[1] ^ CHUNK_Q[i0] ^ CHUNK_Q[i1] ^ CHUNK_Q[i2] ^ CHUNK_Q[768 + a3] ^ CHUNK_Q[i4] ^ CHUNK_Q[i5] ^ CHUNK_Q[i6];
  return { p, q };
}

/** The coordinate output words stand for — B10 and C10. */
export function decodeOutput(p: number, q: number): SheetHash {
  const D10 = ((p & OUT_MASK) / OUT_SCALE) * ((p >>> OUT_BITS) & 1 ? 1 : -1);
  const E10 = ((q & OUT_MASK) / OUT_SCALE) * ((q >>> OUT_BITS) & 1 ? 1 : -1);
  return { lat: (Math.asin(D10) * 180) / Math.PI, lng: E10 * 180 };
}

/** The hashed submission for a coordinate, exactly as the sheet computes it. */
export function hashCoord(lat: number, lng: number): SheetHash {
  work.hashed++;
  const { a, b } = inputWords(lat, lng);
  const { p, q } = hashWords(a, b);
  return decodeOutput(p, q);
}

/** A number as the sheet's CONCATENATE writes it: 15 significant digits. */
export function sheetNumber(x: number): string {
  if (x === 0) return '0';
  return String(Number(x.toPrecision(15)));
}

/** A10: the hashed coordinates as the sheet shows them. */
export function sheetOutput(h: SheetHash): string {
  return `${sheetNumber(h.lat)},${sheetNumber(h.lng)}`;
}

/**
 * How far (in units of the input's own value, 0…1) the coordinate sits from
 * the nearest edge of its digit cell, for latitude and longitude. Under ~1e-15
 * a one-ulp difference in sin() between this browser and Google's could
 * change a digit; anything sane is many orders above that.
 */
export function digitMargin(lat: number, lng: number): { lat: number; lng: number } {
  const s = Math.abs(Math.sin((Math.PI * lat) / 180));
  const e = Math.abs(lng / 180);
  const margin = (v: number) => {
    const x = v * IN_SCALE;
    const f = x - Math.floor(x);
    return Math.min(f, 1 - f) / IN_SCALE;
  };
  return { lat: margin(s), lng: margin(e) };
}

/**
 * The fewest decimals both coordinates can be rounded to and still hash the
 * same — at that many decimals and every finer count up to 10. 11 when even
 * 10 decimals change it (a coordinate on a cell edge).
 */
export function decimalsNeeded(lat: number, lng: number): number {
  const { a, b } = inputWords(lat, lng);
  let need = 11;
  for (let d = 10; d >= 0; d--) {
    const f = 10 ** d;
    const r = inputWords(Math.round(lat * f) / f, Math.round(lng * f) / f);
    if (r.a !== a || r.b !== b) break;
    need = d;
  }
  return need;
}
