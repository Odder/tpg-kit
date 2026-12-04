// The fudge: the rules let a submission sit up to a couple of metres from
// where the photo was taken, and at this hash's scale that is a lot. Input
// cells are ~0.45 m² each, everywhere (sin φ × λ is an equal-area projection),
// so some 30 of them lie within 2 m of a spot, each its own hash: a photo is
// ~30 tries, not one. This finds every cell the allowance reaches, exactly,
// and writes the best as a coordinate that lands in the cell AND stays within
// the allowance, checked the way the sheet will read it.
//
// Cells here go by signed row and column, the map's grid before the sheet
// folds the signs into words: row i holds sin φ·2²⁴ ∈ [i, i+1], column j holds
// λ/180°·2²⁴ ∈ [j, j+1] (see cellWords).

import { IN_BITS, decodeOutput, hashWords, inputWords, type SheetHash } from './sheet';
import { EARTH_RADIUS_KM, centralAngle } from './invert';
import { nearestKm } from './search';
import { work } from './work';

const IN_SCALE = 2 ** IN_BITS;
const DEG = Math.PI / 180;
/** A cell's width, degrees of longitude. */
export const LNG_CELL = 180 / IN_SCALE;

/** The sheet's words for cell (i, j), and its side of the prime meridian. */
export function cellWords(i: number, j: number): { a: number; b: number; side: 1 | -1 } {
  // the map wraps at ±180°: column 2²⁴ is column −2²⁴
  const jw = j >= IN_SCALE ? j - 2 * IN_SCALE : j < -IN_SCALE ? j + 2 * IN_SCALE : j;
  return { a: i >= 0 ? IN_SCALE + i : -i - 1, b: jw >= 0 ? jw : -jw - 1, side: jw >= 0 ? 1 : -1 };
}

/** Latitude (degrees) of a row edge: sin φ = i·2⁻²⁴. */
export const rowEdge = (i: number) => Math.asin(Math.max(-1, Math.min(1, i / IN_SCALE))) / DEG;

/** A cell within reach of a spot, and where it hashes. */
export interface Reach {
  i: number;
  j: number;
  a: number;
  b: number;
  side: 1 | -1;
  /** From the spot to the cell's nearest point, km. */
  km: number;
  hashed: SheetHash;
}

/** Every cell with a point within `withinKm` of (lat, lng). */
export function cellsWithin(lat: number, lng: number, withinKm: number): Reach[] {
  const d = withinKm / EARTH_RADIUS_KM;
  const phi = lat * DEG;
  const lo = Math.max(-Math.PI / 2, phi - d);
  const hi = Math.min(Math.PI / 2, phi + d);
  const iLo = Math.max(-IN_SCALE, Math.floor(Math.sin(lo) * IN_SCALE) - 1);
  const iHi = Math.min(IN_SCALE - 1, Math.floor(Math.sin(hi) * IN_SCALE) + 1);
  // the reach in longitude is widest at the poleward edge
  const cosMax = Math.cos(Math.max(Math.abs(lo), Math.abs(hi)));
  const dLng = Math.sin(d) < cosMax ? Math.asin(Math.sin(d) / cosMax) / DEG : 180;
  // within reach of a pole every column would be: capped, nobody photographs one
  const span = Math.min(dLng / LNG_CELL, 2048);
  const jLo = Math.floor(lng / LNG_CELL - span) - 1;
  const jHi = Math.floor(lng / LNG_CELL + span) + 1;
  const out: Reach[] = [];
  for (let i = iLo; i <= iHi; i++) {
    // the cell's nearest point: the spot clamped into it (exact to nanometres at this size)
    const cLat = Math.min(rowEdge(i + 1), Math.max(rowEdge(i), lat));
    for (let j = jLo; j <= jHi; j++) {
      const cLng = Math.min((j + 1) * LNG_CELL, Math.max(j * LNG_CELL, lng));
      const km = centralAngle(lat, lng, cLat, cLng) * EARTH_RADIUS_KM;
      if (km > withinKm) continue;
      const w = cellWords(i, j);
      const { p, q } = hashWords(w.a, w.b);
      out.push({ i, j, ...w, km, hashed: decodeOutput(p, q) });
    }
  }
  work.hashed += out.length;
  return out;
}

/** Up to three numbers at `d` places nearest t, as text. */
function gridNear(t: number, d: number): string[] {
  const k = Math.round(t * 10 ** d);
  return [k - 1, k, k + 1].map((n) => (n / 10 ** d).toFixed(d));
}

/**
 * The coordinate nearest (lat, lng), written at the fewest of the allowed
 * places, that lands in the cell and is no more than `withinKm` from the
 * spot. Null when there is none: a cell that only grazes the allowance can be
 * thinner there than the places' grid.
 */
export function writeNear(
  lat: number,
  lng: number,
  cell: Pick<Reach, 'i' | 'j' | 'a' | 'b'>,
  withinKm: number,
  decimals: readonly number[],
): { lat: string; lng: string; km: number; decimals: number } | null {
  const cLat = Math.min(rowEdge(cell.i + 1), Math.max(rowEdge(cell.i), lat));
  // in the spot's frame, which can run past ±180°; written inside it
  const cLng = Math.min((cell.j + 1) * LNG_CELL, Math.max(cell.j * LNG_CELL, lng));
  const wrap = cLng > 180 ? -360 : cLng < -180 ? 360 : 0;
  for (const d of [...decimals].sort((x, y) => x - y)) {
    const lats = gridNear(cLat, d).filter((s) => inputWords(parseFloat(s), 0).a === cell.a);
    const lngs = gridNear(cLng + wrap, d).filter((s) => inputWords(0, parseFloat(s)).b === cell.b);
    let best: { lat: string; lng: string; km: number } | null = null;
    for (const ls of lats) {
      for (const gs of lngs) {
        // the same digits on the other side of the meridian are the mirror cell, far away: distance tells
        const km = centralAngle(lat, lng, parseFloat(ls), parseFloat(gs)) * EARTH_RADIUS_KM;
        if (km <= withinKm && (!best || km < best.km)) best = { lat: ls, lng: gs, km };
      }
    }
    if (best) return { ...best, decimals: d };
  }
  return null;
}

/** The best submission for a photo at (lat, lng): one way of writing it within the fudge. */
export interface Fudged {
  text: { lat: string; lng: string };
  decimals: number;
  /** How far the written coordinate is from the photo, km. */
  movedKm: number;
  a: number;
  b: number;
  side: 1 | -1;
  hashed: SheetHash;
  /** Hashed distance to the nearest target, km. */
  km: number;
}

/**
 * The best hash a photo at (lat, lng) can be submitted as, moved up to
 * `withinKm` and written at one of the allowed places. `reach` (cellsWithin)
 * can be passed in: it doesn't depend on the targets.
 */
export function bestWithin(
  targets: readonly { lat: number; lng: number }[],
  lat: number,
  lng: number,
  withinKm: number,
  decimals: readonly number[],
  reach: readonly Reach[] = cellsWithin(lat, lng, withinKm),
): Fudged | null {
  const scored = reach.map((c) => ({ c, km: nearestKm(targets, c.hashed) })).sort((x, y) => x.km - y.km || x.c.km - y.c.km);
  for (const { c, km } of scored) {
    const w = writeNear(lat, lng, c, withinKm, decimals);
    if (w) return { text: { lat: w.lat, lng: w.lng }, decimals: w.decimals, movedKm: w.km, a: c.a, b: c.b, side: c.side, hashed: c.hashed, km };
  }
  return null;
}

/**
 * The place a photo has to be taken for a cell to be within the fudge: the
 * cell grown by the allowance (a rounded rectangle), as a GeoJSON ring — the
 * cell itself with no allowance.
 */
export function zoneRing(cell: { latMin: number; latMax: number; lngMin: number; lngMax: number }, withinKm: number): [number, number][] {
  if (!(withinKm > 0)) {
    return [
      [cell.lngMin, cell.latMin],
      [cell.lngMax, cell.latMin],
      [cell.lngMax, cell.latMax],
      [cell.lngMin, cell.latMax],
      [cell.lngMin, cell.latMin],
    ];
  }
  const r = withinKm / EARTH_RADIUS_KM / DEG;
  const corners: [number, number, number][] = [
    [cell.latMax, cell.lngMax, 0],
    [cell.latMax, cell.lngMin, 90],
    [cell.latMin, cell.lngMin, 180],
    [cell.latMin, cell.lngMax, 270],
  ];
  const ring: [number, number][] = [];
  for (const [la, lo, from] of corners) {
    const k = Math.cos(la * DEG);
    for (let s = 0; s <= 8; s++) {
      const t = (from + (s * 90) / 8) * DEG;
      ring.push([lo + (r * Math.cos(t)) / k, la + r * Math.sin(t)]);
    }
  }
  ring.push(ring[0]);
  return ring;
}
