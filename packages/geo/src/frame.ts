// Camera framing for maps of submissions around a target.
//
// Two problems a plain min/max box gets wrong:
//  - Longitude wraps. A box from the USA (−100) to Australia (+150) is 250° wide
//    "the long way", and the map's fit-bounds (which reads a >180° box as one
//    crossing the antimeridian) swings it round to centre on the Pacific. Here
//    the frame is the NARROWEST band of longitudes holding the points — across
//    the antimeridian when that's shorter — and points needing more than half
//    the globe get the whole-world view instead, centred on the target.
//  - Outliers. A Europe round where two people answered in America and
//    Australia shouldn't open on the whole planet. A round's first view is its
//    target(s) plus the core of the field; the few far-off submissions (judged
//    by their distance to the target, on a log scale) are left out of the
//    framing — still drawn, just off-screen until someone zooms out.
//
// The target is always in frame.

import type { Coordinate } from './types';

/** What a map's camera props take: a box to fit, or a point to fly to. */
export interface MapFrame {
  bounds: [Coordinate, Coordinate] | null;
  flyTo: { center: Coordinate; zoom: number } | null;
}

/** The whole world, centred on a longitude. */
export function worldFrame(lng = 15): MapFrame {
  return { bounds: null, flyTo: { center: { lat: 22, lng: wrapLng(lng) }, zoom: 1.2 } };
}

const wrapLng = (lng: number) => ((((lng + 180) % 360) + 360) % 360) - 180;
const clampLat = (lat: number) => Math.max(-80, Math.min(82, lat));

/** The narrowest band of longitudes holding every value: west, and its width (≤ 360). */
export function lngBand(lngs: number[]): { west: number; span: number } {
  const sorted = lngs.map(wrapLng).sort((a, b) => a - b);
  // The widest empty gap between neighbours (wrapping round) is what's left out.
  let gap = sorted[0] + 360 - sorted[sorted.length - 1];
  let west = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    const g = sorted[i] - sorted[i - 1];
    if (g > gap) {
      gap = g;
      west = sorted[i];
    }
  }
  return { west, span: 360 - gap };
}

/**
 * Frame a set of points: the narrowest longitude band (padded), or the whole
 * world — centred on `worldLng` — when the points need more than half of it.
 * `minPad` (degrees) keeps a tight cluster from zooming in too far.
 */
export function frameOf(points: Coordinate[], opts: { minPad?: number; worldLng?: number } = {}): MapFrame | null {
  if (points.length === 0) return null;
  const minPad = opts.minPad ?? 2;
  let minLat = 90,
    maxLat = -90;
  for (const c of points) {
    minLat = Math.min(minLat, c.lat);
    maxLat = Math.max(maxLat, c.lat);
  }
  const { west, span } = lngBand(points.map((p) => p.lng));
  const padLng = Math.max(minPad, span * 0.12);
  if (span + 2 * padLng >= 180) return worldFrame(opts.worldLng ?? west + span / 2);
  const padLat = Math.max(minPad, (maxLat - minLat) * 0.12);
  // West/east are given wrapped; a band that crosses the antimeridian comes out
  // with west > east, which the map's fit-bounds reads as exactly that.
  return {
    bounds: [
      { lat: clampLat(minLat - padLat), lng: wrapLng(west - padLng) },
      { lat: clampLat(maxLat + padLat), lng: wrapLng(west + span + padLng) },
    ],
    flyTo: null,
  };
}

// ─── The core of a field ─────────────────────────────────────

/** Anything this close to the target always counts as core — it's in any regional view anyway. */
const CORE_FLOOR_KM = 250;
/** Never leave out more than this share of the field: past it, the spread IS the story. */
const MAX_OUTLIER_SHARE = 0.25;

function quantile(sorted: number[], q: number): number {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/**
 * Which submissions are the core of the field (true) and which are far-off
 * outliers (false), from their distances to the target. An outlier sits past
 * the upper Tukey fence (Q3 + 1.5 × IQR) of log-distances — a log scale, since
 * distances spread multiplicatively — and further than CORE_FLOOR_KM. At most
 * MAX_OUTLIER_SHARE of the field is ever left out (the farthest first), and a
 * field of fewer than four keeps everyone.
 */
export function coreOfField(distancesKm: number[]): boolean[] {
  const keep = distancesKm.map(() => true);
  const finite = distancesKm.filter(Number.isFinite);
  if (finite.length < 4) return keep;
  const logs = finite.map((d) => Math.log1p(Math.max(0, d))).sort((a, b) => a - b);
  const q1 = quantile(logs, 0.25);
  const q3 = quantile(logs, 0.75);
  const fence = q3 + 1.5 * (q3 - q1);
  const outliers = distancesKm
    .map((d, i) => ({ d, i }))
    .filter(({ d }) => Number.isFinite(d) && d > CORE_FLOOR_KM && Math.log1p(d) > fence)
    .sort((a, b) => b.d - a.d)
    .slice(0, Math.floor(finite.length * MAX_OUTLIER_SHARE));
  for (const { i } of outliers) keep[i] = false;
  return keep;
}

/**
 * Frame a round (or several): its target geometry is always in, plus the core
 * of its field. `anchors` are the target points (a line's ends, a ring's
 * compass points); the world view, if needed, centres on them.
 */
export function fieldFrame(anchors: Coordinate[], field: { coord: Coordinate; distanceKm: number }[], opts: { minPad?: number } = {}): MapFrame | null {
  const keep = coreOfField(field.map((f) => f.distanceKm));
  const points = [...anchors, ...field.filter((_, i) => keep[i]).map((f) => f.coord)];
  const worldLng = anchors.length ? lngBand(anchors.map((a) => a.lng)) : null;
  return frameOf(points, { ...opts, ...(worldLng ? { worldLng: worldLng.west + worldLng.span / 2 } : {}) });
}
