/**
 * URL State Linking — encode/decode shareable page state as query params.
 *
 * Params: t (targets), f (polygon filter), o (overlay), v (view),
 *         m (map style), pr (projection), l (layer toggles)
 */
import { formatCoordinate, isValidCoordinate } from '@tpg-kit/geo';
import type { Coordinate, TargetMode } from '@tpg-kit/geo';

// ============================================================================
// Types
// ============================================================================

export interface URLTargetState {
  type: 'p' | 'l' | 'c';
  /** Each entry is one target's coords: [lat,lng] for point, [lat1,lng1,lat2,lng2] for line, [lat,lng,radius] for circle */
  entries: number[][];
}

export interface URLFilterState {
  mode: 'i' | 'o';
  mid: string;
}

export interface URLOverlayState {
  mid: string;
}

export interface URLViewState {
  lat: number;
  lng: number;
  zoom: number;
}

export interface URLState {
  targets?: URLTargetState;
  filter?: URLFilterState;
  overlay?: URLOverlayState;
  view?: URLViewState;
  style?: string;
  projection?: string;
  layers?: Record<string, boolean>;
  /** Players + their submission points (from an "Analyse this round" link). */
  players?: URLPlayer[];
  /** Player names to load by name from the data source (their full dataset). */
  playerNames?: string[];
  /** Scoring mode for /analysis (sc=c|m). The classic pages imply it by route. */
  scoring?: 'closest' | 'midpoint';
}

// ============================================================================
// Decode — parse URL search string into URLState
// ============================================================================

export function hasURLState(search: string): boolean {
  const params = new URLSearchParams(search);
  return (
    params.has('t') ||
    params.has('f') ||
    params.has('o') ||
    params.has('v') ||
    params.has('m') ||
    params.has('pr') ||
    params.has('l') ||
    params.has('pl') ||
    params.has('pn') ||
    params.has('sc')
  );
}

export function decodeURLState(search: string): URLState | null {
  const params = new URLSearchParams(search);
  const state: URLState = {};
  let found = false;

  // Targets:
  //   t=p:{packed} | t=l:{packed} | t=c:{packed} — base76-packed (compact)
  //   t=pL{lattice}                              — lattice-encoded points
  //   t=P:lat,lng;...                            — simple decimal points
  //   t=L:lat1,lng1,lat2,lng2;...                — simple decimal lines
  //   t=C:lat,lng,radius;...                     — simple decimal circles
  const t = params.get('t');
  if (t && t.length >= 2) {
    const head = t[0];
    if (head === 'P' || head === 'L' || head === 'C') {
      const type: 'p' | 'l' | 'c' = head === 'P' ? 'p' : head === 'L' ? 'l' : 'c';
      const body = t[1] === ':' ? t.substring(2) : t.substring(1);
      const entries = decodeTargetsSimple(type, body);
      if (entries.length > 0) {
        state.targets = { type, entries };
        found = true;
      }
    } else {
      const type = head as 'p' | 'l' | 'c';
      if (type === 'p' || type === 'l' || type === 'c') {
        const mode = t[1]; // ':' = direct, 'L' = lattice
        const encoded = t.substring(2);
        let entries: number[][];
        if (mode === 'L' && type === 'p') {
          entries = decodeLatticePoints(encoded);
        } else {
          entries = decodeTargetsPacked(type, encoded);
        }
        if (entries.length > 0) {
          state.targets = { type, entries };
          found = true;
        }
      }
    }
  }

  // Filter: f=i:mid or f=o:mid
  const f = params.get('f');
  if (f) {
    const colonIdx = f.indexOf(':');
    if (colonIdx >= 0) {
      const mode = f.substring(0, colonIdx) as 'i' | 'o';
      const mid = f.substring(colonIdx + 1);
      if ((mode === 'i' || mode === 'o') && mid) {
        state.filter = { mode, mid };
        found = true;
      }
    }
  }

  // Overlay: o=mid
  const o = params.get('o');
  if (o) {
    state.overlay = { mid: o };
    found = true;
  }

  // View: v=lat,lng,zoom
  const v = params.get('v');
  if (v) {
    const parts = v.split(',').map(Number);
    if (parts.length >= 3 && parts.every((n) => !isNaN(n))) {
      state.view = { lat: parts[0], lng: parts[1], zoom: parts[2] };
      found = true;
    }
  }

  // Style: m=dark
  const m = params.get('m');
  if (m) {
    state.style = m;
    found = true;
  }

  // Projection: pr=globe
  const pr = params.get('pr');
  if (pr) {
    state.projection = pr;
    found = true;
  }

  // Layers: l=points:0;paths:1
  const l = params.get('l');
  if (l) {
    const layers: Record<string, boolean> = {};
    const parts = l.split(';').filter(Boolean);
    for (const part of parts) {
      const [id, val] = part.split(':');
      if (id && (val === '0' || val === '1')) {
        layers[id] = val === '1';
      }
    }
    if (Object.keys(layers).length > 0) {
      state.layers = layers;
      found = true;
    }
  }

  // Players: pl={base64url JSON}
  if (params.has('pl')) {
    const players = decodeURLPlayers(search);
    if (players) {
      state.players = players;
      found = true;
    }
  }

  // Player names: pn={base64url JSON string[]}
  if (params.has('pn')) {
    const names = decodeURLPlayerNames(search);
    if (names) {
      state.playerNames = names;
      found = true;
    }
  }

  // Scoring: sc=c | sc=m
  const sc = params.get('sc');
  if (sc === 'c' || sc === 'm') {
    state.scoring = sc === 'm' ? 'midpoint' : 'closest';
    found = true;
  }

  return found ? state : null;
}

// ============================================================================
// Encode — build query string from URLState
// ============================================================================

export function encodeURLState(state: URLState): string {
  // Build query string manually to avoid URLSearchParams percent-encoding our base76 chars
  const parts: string[] = [];

  if (state.targets && state.targets.entries.length > 0) {
    const { type, entries } = state.targets;
    // For point targets, try lattice encoding (may be shorter)
    const lattice = type === 'p' ? tryLatticeEncode(entries) : null;
    if (lattice) {
      parts.push(`t=${type}L${lattice}`);
    } else {
      parts.push(`t=${type}:${encodeTargetsPacked(state.targets)}`);
    }
  }

  if (state.filter) {
    parts.push(`f=${state.filter.mode}:${state.filter.mid}`);
  }

  if (state.overlay) {
    parts.push(`o=${state.overlay.mid}`);
  }

  if (state.view) {
    parts.push(`v=${roundCoord(state.view.lat)},${roundCoord(state.view.lng)},${Math.round(state.view.zoom * 10) / 10}`);
  }

  if (state.style) {
    parts.push(`m=${state.style}`);
  }

  if (state.projection) {
    parts.push(`pr=${state.projection}`);
  }

  if (state.layers && Object.keys(state.layers).length > 0) {
    const layerStr = Object.entries(state.layers)
      .map(([id, on]) => `${id}:${on ? '1' : '0'}`)
      .join(';');
    parts.push(`l=${layerStr}`);
  }

  if (state.players && state.players.length > 0) {
    parts.push(`pl=${encodeURLPlayers(state.players)}`);
  }

  if (state.playerNames && state.playerNames.length > 0) {
    parts.push(`pn=${encodeURLPlayerNames(state.playerNames)}`);
  }

  if (state.scoring) {
    parts.push(`sc=${state.scoring === 'midpoint' ? 'm' : 'c'}`);
  }

  return parts.length > 0 ? `?${parts.join('&')}` : '';
}

function roundCoord(n: number): string {
  return Number(n.toFixed(6)).toString();
}

// ============================================================================
// Base64url coordinate packing — direct base conversion, no binary intermediate
// ============================================================================
// Lat [-90,90] at 1e-6 → [0, 180_000_000] → 28 bits
// Lng [-180,180] at 1e-6 → [0, 360_000_000] → 29 bits
// Combined: latI * 360_000_001 + lngI → max 64_800_000_540_000_000 < 76^9 (84_590_643_846_578_176)
// → 9 chars per coord pair (vs ~15-20 plain text, ~1.67x input/output ratio)
//
// For 'l' (line): 2 coord pairs = 18 chars per entry
// For 'c' (circle): 1 coord pair + radius (2 chars, max 5775km) = 11 chars per entry
// 80 point targets: 720 chars

// 76-char URL-safe alphabet: all survive URLSearchParams round-trip without encoding
const ENC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.~!()*,:/@$;';
const DEC: Record<string, number> = {};
for (let i = 0; i < ENC.length; i++) DEC[ENC[i]] = i;

const BASE = BigInt(ENC.length); // 76n
const LNG_RANGE = 360_000_001n;
const COORD_LEN = 9;

/** Encode a single coord pair as 9 chars */
function encodeCoord(lat: number, lng: number): string {
  const latI = BigInt(Math.round((lat + 90) * 1e6));
  const lngI = BigInt(Math.round((lng + 180) * 1e6));
  let n = latI * LNG_RANGE + lngI;
  const chars: string[] = [];
  for (let i = 0; i < COORD_LEN; i++) {
    chars.push(ENC[Number(n % BASE)]);
    n = n / BASE;
  }
  return chars.reverse().join('');
}

/** Decode 9 chars back to [lat, lng] */
function decodeCoord(s: string): [number, number] {
  let n = 0n;
  for (let i = 0; i < COORD_LEN; i++) {
    n = n * BASE + BigInt(DEC[s[i]] ?? 0);
  }
  const lngI = Number(n % LNG_RANGE);
  const latI = Number(n / LNG_RANGE);
  return [latI / 1e6 - 90, lngI / 1e6 - 180];
}

/** Encode a uint16 as 2 chars (76^2 = 5776, plenty for radius in km) */
function encodeUint(v: number): string {
  const n = Math.round(Math.min(5775, Math.max(0, v)));
  return ENC[Math.floor(n / 76)] + ENC[n % 76];
}

function decodeUint(s: string): number {
  return (DEC[s[0]] ?? 0) * 76 + (DEC[s[1]] ?? 0);
}

const UINT_CHARS = 2;

function encodeTargetsPacked(targets: URLTargetState): string {
  const { type, entries } = targets;
  let out = '';
  for (const e of entries) {
    if (type === 'p' && e.length >= 2) {
      out += encodeCoord(e[0], e[1]);
    } else if (type === 'l' && e.length >= 4) {
      out += encodeCoord(e[0], e[1]);
      out += encodeCoord(e[2], e[3]);
    } else if (type === 'c' && e.length >= 2) {
      out += encodeCoord(e[0], e[1]);
      out += encodeUint(e[2] ?? 500);
    }
  }
  return out;
}

/**
 * Decode simple decimal-coordinate targets (uppercase P/L/C type identifier).
 * Format: entries separated by ';', numbers within an entry separated by ','.
 *   P → lat,lng        | L → lat1,lng1,lat2,lng2 | C → lat,lng,radiusKm
 * Invalid entries (bad numbers, out-of-range coords) are silently skipped.
 */
function decodeTargetsSimple(type: 'p' | 'l' | 'c', body: string): number[][] {
  const entries: number[][] = [];
  const expected = type === 'p' ? 2 : type === 'l' ? 4 : 3;

  for (const raw of body.split(';')) {
    const part = raw.trim();
    if (!part) continue;
    const nums = part.split(',').map((s) => Number(s.trim()));
    if (nums.length < expected || nums.some((n) => !Number.isFinite(n))) continue;

    if (type === 'p') {
      if (!isValidCoordinate(nums[0], nums[1])) continue;
      entries.push([nums[0], nums[1]]);
    } else if (type === 'l') {
      if (!isValidCoordinate(nums[0], nums[1]) || !isValidCoordinate(nums[2], nums[3])) continue;
      entries.push([nums[0], nums[1], nums[2], nums[3]]);
    } else {
      if (!isValidCoordinate(nums[0], nums[1])) continue;
      const radius = Math.max(0, nums[2]);
      entries.push([nums[0], nums[1], radius]);
    }
  }

  return entries;
}

function decodeTargetsPacked(type: 'p' | 'l' | 'c', encoded: string): number[][] {
  const entries: number[][] = [];
  const charsPerEntry = type === 'p' ? COORD_LEN : type === 'l' ? COORD_LEN * 2 : COORD_LEN + UINT_CHARS;

  for (let i = 0; i + charsPerEntry <= encoded.length; i += charsPerEntry) {
    if (type === 'p') {
      const [lat, lng] = decodeCoord(encoded.substring(i, i + COORD_LEN));
      entries.push([lat, lng]);
    } else if (type === 'l') {
      const [lat1, lng1] = decodeCoord(encoded.substring(i, i + COORD_LEN));
      const [lat2, lng2] = decodeCoord(encoded.substring(i + COORD_LEN, i + COORD_LEN * 2));
      entries.push([lat1, lng1, lat2, lng2]);
    } else {
      const [lat, lng] = decodeCoord(encoded.substring(i, i + COORD_LEN));
      const radius = decodeUint(encoded.substring(i + COORD_LEN, i + COORD_LEN + UINT_CHARS));
      entries.push([lat, lng, radius]);
    }
  }

  return entries;
}

// ============================================================================
// Lattice encoding — separate lat/lng optimisation with plausibility screen
// ============================================================================

const B = 76;
const LOG_B = Math.log(B);

/** Get all divisors of n (up to a reasonable limit) */
function getDivisors(n: number): number[] {
  const divs: number[] = [];
  const limit = Math.min(Math.ceil(Math.sqrt(n)), 100_000);
  for (let i = 1; i <= limit; i++) {
    if (n % i === 0) {
      divs.push(i);
      if (i !== n / i) divs.push(n / i);
    }
  }
  return divs;
}

interface StrideResult {
  N: number;
  K: number;
  D: number;
  product: number; // K * D
  chars: number; // ceil(log_B(product))
  minK: number; // min quotient (needed for encoding offset)
  rotation: number; // residue rotation offset
}

/**
 * Find optimal stride N for a set of integer values.
 * Implements plausibility screen + exact breakpoint search per the lattice paper.
 */
function optimiseStride(values: number[]): StrideResult | null {
  const n = values.length;
  if (n === 0) return null;

  const sorted = values.slice().sort((a, b) => a - b);
  const vmin = sorted[0];
  const vmax = sorted[n - 1];
  const W = vmax - vmin;

  if (W === 0) return { N: 1, K: 1, D: 1, product: 1, chars: 1, minK: vmin, rotation: 0 };

  // Fallback: relative encoding from min
  const c0 = Math.ceil(Math.log(W + 1) / LOG_B);
  const target = Math.pow(B, c0 - 1);
  const alpha = target / W;

  // Plausibility screen: if alpha < 0.05, lattice almost certainly can't save a char
  if (alpha < 0.05) return null;

  // Build candidate set: divisors of all pairwise differences
  const diffSet = new Set<number>();
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const d = sorted[j] - sorted[i];
      if (d > 0) diffSet.add(d);
    }
  }

  const candidates = new Set<number>();
  for (const d of diffSet) {
    for (const div of getDivisors(d)) {
      if (div >= 1 && div <= W) candidates.add(div);
    }
  }

  // Also add quotient breakpoints for vmin and vmax
  for (const x of [vmin, vmax]) {
    if (x <= 0) continue;
    const sqrtX = Math.ceil(Math.sqrt(x));
    for (let q = 1; q <= sqrtX && q <= 100_000; q++) {
      const N = Math.floor(x / q);
      if (N >= 1 && N <= W) candidates.add(N);
      if (N + 1 <= W) candidates.add(N + 1);
    }
  }

  let bestProduct = W + 1; // fallback = relative encoding
  let bestN = 1,
    bestK = W + 1,
    bestD = 1,
    bestMinK = vmin,
    bestRotation = 0;

  for (const N of candidates) {
    // Compute quotients
    const qmin = Math.floor(vmin / N);
    const qmax = Math.floor(vmax / N);
    const K = qmax - qmin + 1;

    // Prune: if K alone exceeds best, skip
    if (K >= bestProduct) continue;

    // Compute residues
    const residues: number[] = [];
    for (const v of sorted) {
      residues.push(v % N);
    }

    // Circular span
    const resSorted = residues.slice().sort((a, b) => a - b);
    let maxGap = N - resSorted[n - 1] + resSorted[0];
    let gapEnd = resSorted[0];
    for (let i = 1; i < n; i++) {
      const gap = resSorted[i] - resSorted[i - 1];
      if (gap > maxGap) {
        maxGap = gap;
        gapEnd = resSorted[i];
      }
    }
    const D = N - maxGap + 1;
    const P = K * D;

    if (P < bestProduct) {
      bestProduct = P;
      bestN = N;
      bestK = K;
      bestD = D;
      bestMinK = qmin;
      bestRotation = gapEnd;

      // Early exit if we crossed the threshold
      if (P < target) break;
    }
  }

  const chars = Math.ceil(Math.log(bestProduct) / LOG_B);
  // Only worth it if we save at least 1 char vs fallback
  if (chars >= c0) return null;

  return { N: bestN, K: bestK, D: bestD, product: bestProduct, chars, minK: bestMinK, rotation: bestRotation };
}

/** Encode a number in the given number of base-76 chars */
function encodeFixedWidth(value: number, width: number): string {
  let n = BigInt(Math.max(0, Math.round(value)));
  const chars: string[] = [];
  for (let i = 0; i < width; i++) {
    chars.push(ENC[Number(n % BASE)]);
    n = n / BASE;
  }
  return chars.reverse().join('');
}

/** Decode a fixed-width base-76 number */
function decodeFixedWidth(s: string, offset: number, width: number): number {
  let n = 0n;
  for (let i = 0; i < width; i++) {
    n = n * BASE + BigInt(DEC[s[offset + i]] ?? 0);
  }
  return Number(n);
}

/**
 * Try lattice encoding for point targets. Returns null if direct is shorter.
 *
 * Format: "L" prefix (to distinguish from direct) + header + body
 *
 * Header per dimension (lat then lng):
 *   - charWidth: 1 char (the per-point char count for this dimension, 1-9)
 *   - If charWidth < directChars (i.e. optimised):
 *       N:        5 chars (stride, max 76^5 = 2.5e9, plenty for coord range)
 *       minK:     charWidth chars (quotient offset)
 *       rotation: 5 chars (residue rotation, max = N)
 *       D:        5 chars (residue span)
 *
 * Body: per point = latWidth + lngWidth chars
 *   encoded value = (k - minK) * D + ((v mod N - rotation + N) mod N)
 */
function tryLatticeEncode(entries: number[][]): string | null {
  if (entries.length < 4) return null;

  const lats = entries.map((e) => Math.round((e[0] + 90) * 1e6));
  const lngs = entries.map((e) => Math.round((e[1] + 180) * 1e6));

  const latResult = optimiseStride(lats);
  const lngResult = optimiseStride(lngs);
  if (!latResult && !lngResult) return null;

  const LAT_DIRECT = 5; // ceil(log76(180_000_001))
  const LNG_DIRECT = 5;

  const latW = latResult ? latResult.chars : LAT_DIRECT;
  const lngW = lngResult ? lngResult.chars : LNG_DIRECT;
  const perCoord = latW + lngW;

  // Header: 1 (latW) + 1 (lngW) + params per optimised dim
  // All header params use PARAM_CHARS (5) for consistency — minK can be large
  const PARAM_CHARS = 5;
  let header = 2;
  if (latResult) header += PARAM_CHARS * 4; // N + minK + rotation + D
  if (lngResult) header += PARAM_CHARS * 4;

  const latticeTotal = header + entries.length * perCoord;
  const directTotal = entries.length * COORD_LEN;

  if (latticeTotal >= directTotal) return null;

  // Encode
  let out = '';
  out += ENC[latW];
  out += ENC[lngW];

  if (latResult) {
    out += encodeFixedWidth(latResult.N, PARAM_CHARS);
    out += encodeFixedWidth(latResult.minK, PARAM_CHARS);
    out += encodeFixedWidth(latResult.rotation, PARAM_CHARS);
    out += encodeFixedWidth(latResult.D, PARAM_CHARS);
  }
  if (lngResult) {
    out += encodeFixedWidth(lngResult.N, PARAM_CHARS);
    out += encodeFixedWidth(lngResult.minK, PARAM_CHARS);
    out += encodeFixedWidth(lngResult.rotation, PARAM_CHARS);
    out += encodeFixedWidth(lngResult.D, PARAM_CHARS);
  }

  for (let i = 0; i < entries.length; i++) {
    // Lat
    if (latResult) {
      const k = Math.floor(lats[i] / latResult.N) - latResult.minK;
      const r = ((lats[i] % latResult.N) - latResult.rotation + latResult.N) % latResult.N;
      out += encodeFixedWidth(k * latResult.D + r, latW);
    } else {
      out += encodeFixedWidth(lats[i], latW);
    }
    // Lng
    if (lngResult) {
      const k = Math.floor(lngs[i] / lngResult.N) - lngResult.minK;
      const r = ((lngs[i] % lngResult.N) - lngResult.rotation + lngResult.N) % lngResult.N;
      out += encodeFixedWidth(k * lngResult.D + r, lngW);
    } else {
      out += encodeFixedWidth(lngs[i], lngW);
    }
  }

  return out;
}

/** Decode lattice-encoded point targets */
function decodeLatticePoints(encoded: string): number[][] {
  let pos = 0;
  const latW = DEC[encoded[pos++]] ?? 5;
  const lngW = DEC[encoded[pos++]] ?? 5;

  const LAT_DIRECT = 5;
  const LNG_DIRECT = 5;
  const PARAM_CHARS = 5;

  const latOpt = latW < LAT_DIRECT;
  const lngOpt = lngW < LNG_DIRECT;

  let latN = 0,
    latMinK = 0,
    latRotation = 0,
    latD = 0;
  if (latOpt) {
    latN = decodeFixedWidth(encoded, pos, PARAM_CHARS);
    pos += PARAM_CHARS;
    latMinK = decodeFixedWidth(encoded, pos, PARAM_CHARS);
    pos += PARAM_CHARS;
    latRotation = decodeFixedWidth(encoded, pos, PARAM_CHARS);
    pos += PARAM_CHARS;
    latD = decodeFixedWidth(encoded, pos, PARAM_CHARS);
    pos += PARAM_CHARS;
  }

  let lngN = 0,
    lngMinK = 0,
    lngRotation = 0,
    lngD = 0;
  if (lngOpt) {
    lngN = decodeFixedWidth(encoded, pos, PARAM_CHARS);
    pos += PARAM_CHARS;
    lngMinK = decodeFixedWidth(encoded, pos, PARAM_CHARS);
    pos += PARAM_CHARS;
    lngRotation = decodeFixedWidth(encoded, pos, PARAM_CHARS);
    pos += PARAM_CHARS;
    lngD = decodeFixedWidth(encoded, pos, PARAM_CHARS);
    pos += PARAM_CHARS;
  }

  const entries: number[][] = [];
  const perCoord = latW + lngW;
  // Both widths 0: a point would take no characters and the loop never end. Decode none.
  if (perCoord === 0) return entries;

  while (pos + perCoord <= encoded.length) {
    // Decode lat
    const latPacked = decodeFixedWidth(encoded, pos, latW);
    pos += latW;
    let lat: number;
    if (latOpt) {
      const k = Math.floor(latPacked / latD);
      const r = latPacked % latD;
      lat = (k + latMinK) * latN + ((r + latRotation) % latN);
    } else {
      lat = latPacked;
    }

    // Decode lng
    const lngPacked = decodeFixedWidth(encoded, pos, lngW);
    pos += lngW;
    let lng: number;
    if (lngOpt) {
      const k = Math.floor(lngPacked / lngD);
      const r = lngPacked % lngD;
      lng = (k + lngMinK) * lngN + ((r + lngRotation) % lngN);
    } else {
      lng = lngPacked;
    }

    entries.push([lat / 1e6 - 90, lng / 1e6 - 180]);
  }

  return entries;
}

// ============================================================================
// Apply decoded state
// ============================================================================

export interface ApplyTargetsOptions {
  type: 'p' | 'l' | 'c';
  entries: number[][];
}

/** Convert URL target type to TargetMode */
export function urlTypeToTargetMode(type: 'p' | 'l' | 'c'): TargetMode {
  switch (type) {
    case 'p':
      return 'point';
    case 'l':
      return 'line';
    case 'c':
      return 'circle';
  }
}

/** Convert TargetMode to URL type */
export function targetModeToUrlType(mode: TargetMode): 'p' | 'l' | 'c' {
  switch (mode) {
    case 'point':
      return 'p';
    case 'line':
      return 'l';
    case 'circle':
      return 'c';
  }
}

/** Build bulk import entries from URL target data */
export function urlTargetsToImportEntries(targets: URLTargetState): { input: string; lineEndInput: string }[] {
  return targets.entries.map((coords) => {
    if (targets.type === 'l' && coords.length >= 4) {
      return {
        input: formatCoordinate(coords[0], coords[1], 6),
        lineEndInput: formatCoordinate(coords[2], coords[3], 6),
      };
    }
    if (targets.type === 'c' && coords.length >= 2) {
      return {
        input: formatCoordinate(coords[0], coords[1], 6),
        lineEndInput: '',
      };
    }
    // Point
    return {
      input: formatCoordinate(coords[0], coords[1], 6),
      lineEndInput: '',
    };
  });
}

/** Build My Maps URL from mid */
export function midToMyMapsUrl(mid: string): string {
  return `https://www.google.com/maps/d/view?mid=${mid}`;
}

// ============================================================================
// Players + submissions (pl=) — for "Analyse this round" deep links
// ============================================================================
// Carries a flat list of players, each with one or more coordinate points, as a
// base64url-encoded compact JSON array: [[name, [[lat,lng],...]], ...]. The
// closest tool injects these as players; the midpoint tool pairs them into teams
// (two consecutive players = one team).

export interface URLPlayer {
  name: string;
  points: Coordinate[];
}

function base64urlEncode(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64urlDecode(s: string): string {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

const round6 = (n: number) => Number(n.toFixed(6));

export function encodeURLPlayers(players: URLPlayer[]): string {
  const compact = players.map((p) => [p.name, p.points.map((c) => [round6(c.lat), round6(c.lng)])]);
  return base64urlEncode(JSON.stringify(compact));
}

/** Decode the `pl=` param into players, or null if absent/invalid. */
export function decodeURLPlayers(search: string): URLPlayer[] | null {
  const param = new URLSearchParams(search).get('pl');
  if (!param) return null;
  try {
    const arr = JSON.parse(base64urlDecode(param));
    if (!Array.isArray(arr)) return null;
    const out: URLPlayer[] = [];
    for (const e of arr) {
      const name = typeof e?.[0] === 'string' ? e[0] : '';
      const rawPts = Array.isArray(e?.[1]) ? e[1] : [];
      const points: Coordinate[] = [];
      for (const c of rawPts) {
        const lat = Number(c?.[0]);
        const lng = Number(c?.[1]);
        if (isValidCoordinate(lat, lng)) points.push({ lat, lng });
      }
      if (name && points.length > 0) out.push({ name, points });
    }
    return out.length > 0 ? out : null;
  } catch {
    return null;
  }
}

/** Encode a list of player names as the `pn` param (base64url JSON). */
export function encodeURLPlayerNames(names: string[]): string {
  return base64urlEncode(JSON.stringify(names));
}

/** Decode the `pn` param into player names, or null if absent/invalid. */
export function decodeURLPlayerNames(search: string): string[] | null {
  const param = new URLSearchParams(search).get('pn');
  if (!param) return null;
  try {
    const arr = JSON.parse(base64urlDecode(param));
    if (!Array.isArray(arr)) return null;
    const names = arr.filter((n): n is string => typeof n === 'string' && n.trim().length > 0);
    return names.length > 0 ? names : null;
  } catch {
    return null;
  }
}
