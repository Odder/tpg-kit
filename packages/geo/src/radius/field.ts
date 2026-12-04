// The distance field — how far every place is from its nearest point — drawn
// pixel by pixel into elevation tiles, for a colour-relief layer to colour on
// the GPU (moving the colour limits then costs no recomputation).
//
// A pixel's nearest point is found by walking the spherical Delaunay graph:
// a point's Voronoi cell is bounded by its Delaunay neighbours alone, so a
// point that isn't the nearest always has a neighbour that is nearer, and the
// greedy walk ends exactly at the nearest one. Starting from the pixel next
// door's, that is a handful of dot products a pixel at any dataset size.

import type { RadiusGraph } from './engine';
import { FIELD_ENCODING, FIELD_MAX_KM, FIELD_TILE_SIZE } from './constants';

const EARTH_RADIUS_KM = 6371.0088;
const UNITS_PER_KM = 1 / FIELD_ENCODING.blueFactor;
const MAX_UNITS = Math.round(FIELD_MAX_KM * UNITS_PER_KM);

export interface FieldTile {
  /** RGBA, size × size, rows top down: each pixel's distance (at its centre)
   *  to the nearest point, packed per FIELD_ENCODING, alpha opaque. */
  pixels: Uint8ClampedArray<ArrayBuffer>;
  /** The last pixel's nearest point — a good start for the next tile. */
  site: number;
}

/** Web Mercator tile z/x/y of the field of `g` (which must have a point). */
export function fieldTile(g: RadiusGraph, z: number, x: number, y: number, size = FIELD_TILE_SIZE, start = 0): FieldTile {
  const { x: X, y: Y, z: Z } = g;
  const pixels = new Uint8ClampedArray(size * size * 4);
  const world = size * 2 ** z;
  const cosLng = new Float64Array(size);
  const sinLng = new Float64Array(size);
  for (let i = 0; i < size; i++) {
    const lam = ((x * size + i + 0.5) / world) * 2 * Math.PI - Math.PI;
    cosLng[i] = Math.cos(lam);
    sinLng[i] = Math.sin(lam);
  }

  let rowStart = Math.min(Math.max(0, start), g.n - 1);
  let o = 0;
  for (let j = 0; j < size; j++) {
    const phi = Math.atan(Math.sinh(Math.PI * (1 - (2 * (y * size + j + 0.5)) / world)));
    const cl = Math.cos(phi);
    const sl = Math.sin(phi);
    // each row starts from the one above's first pixel, not the far end of it
    let s = rowStart;
    for (let i = 0; i < size; i++) {
      const qx = cl * cosLng[i];
      const qy = cl * sinLng[i];
      s = nearest(g, qx, qy, sl, s);
      if (i === 0) rowStart = s;
      // the chord, not acos of the dot product: exact at street scale too
      const dx = qx - X[s];
      const dy = qy - Y[s];
      const dz = sl - Z[s];
      const km = arcFromHalfChord(Math.sqrt(dx * dx + dy * dy + dz * dz) / 2) * 2 * EARTH_RADIUS_KM;
      const u = Math.min(MAX_UNITS, Math.round(km * UNITS_PER_KM));
      pixels[o] = u >>> 16;
      pixels[o + 1] = (u >>> 8) & 255;
      pixels[o + 2] = u & 255;
      pixels[o + 3] = 255;
      o += 4;
    }
  }
  return { pixels, site: rowStart };
}

/** Distance (km) a field pixel holds. */
export function decodeField(r: number, g: number, b: number): number {
  return r * FIELD_ENCODING.redFactor + g * FIELD_ENCODING.greenFactor + b * FIELD_ENCODING.blueFactor;
}

/**
 * asin(h). Math.asin is half a pixel's cost, so under ~1600 km its series
 * stands in — the first left-out term is under 1e-11 rad (a few µm).
 */
function arcFromHalfChord(h: number): number {
  if (h >= 0.125) return Math.asin(Math.min(1, h));
  const h2 = h * h;
  return h * (1 + h2 * (1 / 6 + h2 * (3 / 40 + h2 * (5 / 112 + h2 * (35 / 1152)))));
}

/** Nearest point to the unit vector q, walking from point s. */
function nearest(g: RadiusGraph, qx: number, qy: number, qz: number, s: number): number {
  const { x: X, y: Y, z: Z, adjStart, adj } = g;
  let best = qx * X[s] + qy * Y[s] + qz * Z[s];
  for (;;) {
    let next = s;
    for (let e = adjStart[s], end = adjStart[s + 1]; e < end; e++) {
      const k = adj[e];
      const d = qx * X[k] + qy * Y[k] + qz * Z[k];
      if (d > best) {
        best = d;
        next = k;
      }
    }
    if (next === s) return s;
    s = next;
  }
}
