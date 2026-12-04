/**
 * The penalty field — one red language for everywhere the draw is pushed away
 * from, whatever is doing the pushing.
 *
 * The map used to speak two contradictory dialects: red meant "no-pick zone"
 * but ALSO "most likely" on the bias heatmap. Now there is a single rule —
 * **red = less likely, solid red = never** — and region weights, carried-over
 * rounds and soft zones all render into it.
 *
 * The colour never varies; only opacity does, and that is what makes overlaps
 * honest. Alpha compositing leaves the background showing through at
 * (1−a₁)(1−a₂), so with `opacity = 1 − weight` two overlapping penalties
 * multiply to exactly `w₁ × w₂` — the same arithmetic the sampler runs. Two
 * 30% zones on top of each other really do read as 9%. No blending fudge, and
 * nothing to keep in sync: the picture is the calculation.
 */

import { destination as turfDestination, point as turfPoint } from '@turf/turf';
import { distance, normalizeLng } from '@tpg-kit/geo';
import type { Coordinate } from '@tpg-kit/base';
import type { CurveShape } from './types';

/** The one colour of the field. Same red as every other "not here" on the map. */
export const PENALTY_COLOR = '#ef4444';

/**
 * A hard block is the one place the exact alpha is dropped. Blocked is blocked,
 * so its opacity carries no information, and at full strength it hides the
 * coastline underneath — exactly what you need to see when judging whether a
 * zone has landed somewhere sensible. It keeps a hard outline on top, so it
 * still reads as a wall rather than a strong tint. Soft zones stay exact,
 * because there the alpha IS the information.
 */
const BLOCK_OPACITY = 0.8;

/** Radial steps a soft zone fades over. Enough to read as a gradient, few
 *  enough that a dozen zones stay cheap to render. */
const FALLOFF_BANDS = 8;

/** A circular carry-over mask, as the map needs it. */
export interface FieldZone {
  center: Coordinate;
  radiusKm: number;
  /** Odds multiplier at the centre: 0 = blocked, 1 = no effect. */
  weight: number;
  /** How the penalty fades out to the radius (soft zones only). */
  falloff?: CurveShape;
}

/** Same curve vocabulary as the scoring formula and the sampler. */
function applyShape(frac: number, shape: CurveShape = 'linear'): number {
  const f = Math.max(0, Math.min(1, frac));
  switch (shape) {
    case 'squared':
      return f * f;
    case 'rooted':
      return Math.sqrt(f);
    case 'log':
      return Math.log1p(f * (Math.E - 1));
    default:
      return f;
  }
}

/** Ring segment count — more for bigger circles, capped. */
function segments(radiusKm: number): number {
  return Math.min(128, Math.max(48, Math.round(radiusKm / 100) * 8));
}

/** Half the way round the sphere `distance` measures on — the furthest any two
 *  points can be, and so the radius at which a disc swallows the world. */
const ANTIPODAL_KM = Math.PI * 6371;

/** The whole world as a ring, for a disc that has grown past both poles. */
const WORLD_RING: number[][] = [
  [-180, -90],
  [180, -90],
  [180, 90],
  [-180, 90],
  [-180, -90],
];

/**
 * The points at `radiusKm` around `center`, longitudes kept CONTINUOUS rather
 * than wrapped to ±180 — a ring that crosses the antimeridian and gets
 * normalized smears a band right across the map.
 */
function walk(center: Coordinate, radiusKm: number): number[][] {
  const n = segments(radiusKm);
  const origin = turfPoint([center.lng, center.lat]);
  const out: number[][] = [];
  let prevLng: number | null = null;
  for (let i = 0; i <= n; i++) {
    const d = turfDestination(origin, radiusKm, (i / n) * 360 - 180, { units: 'kilometers' });
    let [lng, lat] = d.geometry.coordinates;
    if (prevLng !== null) {
      // Unwrap: keep each step within a half-turn of the last one.
      while (lng - prevLng > 180) lng -= 360;
      while (prevLng - lng > 180) lng += 360;
    }
    prevLng = lng;
    out.push([lng, lat]);
  }
  return out;
}

/** Is the pole inside a disc of this radius? Exact — no projection involved. */
const enclosesPole = (center: Coordinate, radiusKm: number, north: boolean) => distance(center, { lat: north ? 90 : -90, lng: center.lng }) <= radiusKm;

/**
 * A geodesic disc as polygon rings.
 *
 * A disc that reaches over a pole is the case worth spelling out. Walking
 * bearings 0→360 traces a curve whose longitude drifts a full turn instead of
 * closing, so joining its ends produces a ring that encloses everything EXCEPT
 * the disc — the map fills in the inverse, with the pole punched out. The fix
 * is to stop pretending it's a loop: run the curve, then climb to the pole
 * line, sweep across it, and come back down. That polygon is the polar cap,
 * which is what the disc actually is up there.
 *
 * Past BOTH poles there's no cap left to draw — what's outside the disc is a
 * small disc around the antipode, so the world gets that as a hole instead.
 */
function discRings(center: Coordinate, radiusKm: number): number[][][] {
  const north = enclosesPole(center, radiusKm, true);
  const south = enclosesPole(center, radiusKm, false);

  if (north && south) {
    const leftover = ANTIPODAL_KM - radiusKm;
    if (leftover <= 0) return [WORLD_RING]; // the disc is the whole sphere
    // Everything further than `radiusKm` from the centre is exactly everything
    // within `leftover` of the antipode — and that disc holds neither pole.
    const anti = { lat: -center.lat, lng: normalizeLng(center.lng + 180) };
    const hole = [...walk(anti, leftover)];
    hole[hole.length - 1] = hole[0];
    return [WORLD_RING, hole.reverse()];
  }

  const points = walk(center, radiusKm);
  if (!north && !south) {
    points[points.length - 1] = points[0]; // an ordinary ring closes on itself
    return [points];
  }

  // Cap it at the pole: up, across the top, and back down to the start.
  const poleLat = north ? 90 : -90;
  const first = points[0];
  const last = points[points.length - 1];
  return [[...points, [last[0], poleLat], [first[0], poleLat], first]];
}

const feature = (rings: number[][][], opacity: number): GeoJSON.Feature => ({
  type: 'Feature',
  properties: { opacity },
  geometry: { type: 'Polygon', coordinates: rings },
});

/**
 * One zone as fill features. A block is a single disc; a soft zone is a stack
 * of ANNULI — donuts, not nested discs, because nested discs would composite
 * against each other and darken the middle far past what the weight says.
 */
export function zoneFeatures(zone: FieldZone): GeoJSON.Feature[] {
  if (!(zone.radiusKm > 0)) return [];
  const w = Math.max(0, Math.min(1, zone.weight));
  if (w >= 1) return []; // no effect, nothing to draw
  if (w <= 0) return [feature(discRings(zone.center, zone.radiusKm), BLOCK_OPACITY)];

  const out: GeoJSON.Feature[] = [];
  for (let i = 0; i < FALLOFF_BANDS; i++) {
    const inner = (i / FALLOFF_BANDS) * zone.radiusKm;
    const outer = ((i + 1) / FALLOFF_BANDS) * zone.radiusKm;
    // Weight at the band's midpoint — what the sampler would apply there.
    const mid = (inner + outer) / 2;
    const local = w + (1 - w) * applyShape(mid / zone.radiusKm, zone.falloff);
    const opacity = 1 - local;
    if (opacity <= 0.01) continue;

    const outerRings = discRings(zone.center, outer);
    if (i === 0) {
      out.push(feature(outerRings, opacity));
      continue;
    }
    const innerRings = discRings(zone.center, inner);
    // A band is the outer disc with the inner one punched out — including when
    // both are polar caps, where the difference is the ring around the pole.
    // Once either side has grown past both poles there's no annulus left to
    // describe, so the outer disc stands alone rather than drawing nonsense.
    const rings = outerRings.length === 1 && innerRings.length === 1 ? [outerRings[0], [...innerRings[0]].reverse()] : outerRings;
    out.push(feature(rings, opacity));
  }
  return out;
}

/** Every zone's fills, in one list — they composite to the combined field. */
export function fieldFeatures(zones: FieldZone[]): GeoJSON.Feature[] {
  return zones.flatMap(zoneFeatures);
}

/**
 * A weighted region as a fill. `norm` is its share of the heaviest region
 * (1 = the most likely place to land, 0 = never), so the penalty — and the
 * red — is what's left over.
 */
export function regionPenaltyFeature(region: GeoJSON.Feature, norm: number): GeoJSON.Feature | null {
  const opacity = 1 - Math.max(0, Math.min(1, norm));
  if (opacity <= 0.01) return null;
  return { ...region, properties: { ...(region.properties ?? {}), opacity } };
}
