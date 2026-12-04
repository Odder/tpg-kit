import type { Coordinate } from '@tpg-kit/base';

// ========== Generation ==========

/** Where random targets may land. */
export type GenArea = 'world' | 'land' | 'water' | 'countries' | 'custom';

/** Shape of what gets generated — parity with the target modes on the player pages. */
export type GenTargetMode = 'point' | 'line' | 'circle';

/**
 * How a line's two endpoints are chosen (line mode only):
 * - 'endpoints': both ends sampled in the area.
 * - 'midpoint': the midpoint is sampled; ends derived from a length + direction.
 * - 'fixed': one end is a fixed geographic anchor (round-robin over the anchor
 *   set — a set of one = every line shares that point), the other end sampled.
 * - 'pairs': every line is a unique pair drawn from the anchor set (no sampling).
 * - 'intersect': every line PASSES THROUGH the anchors — the anchor is interior,
 *   never an endpoint. Through 1 point per line (round-robin; one end sampled,
 *   the other continues past the anchor) or through a unique pair of points
 *   (extends beyond both) — see `lineIntersectCount`.
 */
export type GenLineAnchor = 'endpoints' | 'midpoint' | 'fixed' | 'pairs' | 'intersect';

/** A fixed geographic point for 'fixed' / 'pairs' / 'intersect' line anchoring. */
export interface LineAnchorPoint {
  lat: number;
  lng: number;
  /** Optional human label (reverse-geocoded or hand-typed). */
  label?: string;
}

/** How sampling is biased across a dataset's regions. */
export type BiasMode = 'none' | 'property' | 'manual';

/** How a raw metric value is normalized to 0–1 before weighting. */
export type BiasScale = 'linear' | 'log' | 'rank';

/**
 * How points spread across an area that has discrete regions (countries / the
 * shapes of a custom overlay):
 * - 'area':   every km² is equally likely (big regions get proportionally more).
 * - 'region': every included region is equally likely, then uniform within it
 *             (small and large regions get the same share of points).
 */
export type SamplingMode = 'area' | 'region';

/**
 * A spatial mask. By default it's a "don't pick here" zone (`mode: 'exclude'`),
 * but a drawn polygon can also be an "only pick here" area (`mode: 'include'`):
 * when any include masks exist, points must fall inside one of them.
 *
 * A third mode, 'discourage', is soft: points inside are still allowed, just
 * less likely — `weight` at the very centre, fading back to normal at the edge
 * along `falloff`. Overlapping discourage zones multiply.
 */
export interface ExclusionZone {
  id: string;
  kind: 'circle' | 'geojson' | 'polygon';
  enabled: boolean;
  /** 'exclude' (default) discards points inside; 'include' keeps only points
   *  inside; 'discourage' merely lowers their odds (see `weight`). */
  mode?: 'include' | 'exclude' | 'discourage';
  /** Optional label shown in the list. */
  name?: string;
  /**
   * Where this zone came from. Absent = the host made it by hand (it shows in
   * the no-pick list and is theirs to edit). 'carryOver' = materialized from
   * an earlier round by the carry-over rule — derived, read-only, and rebuilt
   * on every draw, so it never lives in a saved generator.
   */
  source?: 'carryOver';
  // kind === 'circle'
  center?: Coordinate;
  radiusKm?: number;
  // kind === 'geojson'
  geoJson?: string;
  // kind === 'polygon' (drawn on the map)
  path?: Coordinate[];
  // mode === 'discourage'
  /** Odds multiplier at the centre: 0 = never, 1 = no effect. Default 0.2. */
  weight?: number;
  /** How the penalty fades from the centre out to the edge. Circles only —
   *  a polygon has no natural distance, so it penalizes flatly. */
  falloff?: CurveShape;
}

/** A per-region sampling weight multiplier (1 = neutral). */
export interface RegionWeight {
  key: string;
  weight: number;
}

/**
 * How hard a carry-over carve-out pushes the draw away from a recent round.
 * 'block' rules the area out entirely; 'discourage' only lowers its odds.
 */
export type CarryOverStrength = 'off' | 'block' | 'discourage';

/**
 * Carry recent rounds forward as a constraint on this one — "don't send us
 * back where we just were".
 *
 * This is a RECIPE, not a result: it names how far back to look and how hard to
 * push, and the concrete carve-outs are materialized against the round timeline
 * at draw time (see lib/host/carry-over.ts). That keeps a saved generator
 * portable — it means the same thing in any competition — while the round a
 * draw actually avoided stays reconstructible from the rounds either side of it.
 *
 * Distance carve-outs become circular masks; region ones become per-region
 * weights, so the sampler needs no special knowledge of round history.
 */
export interface CarryOverSettings {
  /** How many earlier rounds carry forward. 0 = the whole rule is off. */
  lookback: number;
  /** How the radius around each carried target applies. Default 'off'. */
  radius?: CarryOverStrength;
  /** That radius, km. */
  radiusKm?: number;
  /** How the region each carried target landed in applies. Default 'off'. */
  region?: CarryOverStrength;
  /** 'discourage': the odds multiplier at the very centre (0–1). Default 0.2. */
  minWeight?: number;
  /** 'discourage': how the penalty fades out to the radius. Default 'linear'. */
  falloff?: CurveShape;
}

export interface GenerationSettings {
  area: GenArea;
  /** ISO 3166-1 alpha-2 codes; used when area === 'countries'. */
  countryCodes: string[];
  /** Raw GeoJSON text (FeatureCollection / Feature / Polygon); used when area === 'custom'. */
  customGeoJson: string;
  /** Display name for the loaded custom GeoJSON (filename or "pasted"). */
  customGeoJsonName: string;
  targetMode: GenTargetMode;
  /** Number of points (or lines) to generate. */
  targetCount: number;
  /** Minimum great-circle distance between generated targets, km. 0 = off. */
  minSeparationKm: number;

  // ─── Optional constraints (all default to "off"/neutral) ───

  /**
   * Each new target must land within this many km of at least one already-placed
   * target (keeps a round clustered). 0 / undefined = off.
   */
  maxSeparationKm?: number;
  /** How points spread across regions (defaults to 'area'). */
  samplingMode?: SamplingMode;
  /** Region keys (country key / custom-shape key) to leave out of sampling. */
  excludedRegions?: string[];
  /** Per-region weight multipliers — only entries that differ from 1 are stored. */
  regionWeights?: RegionWeight[];
  /** "Don't pick here" zones — points (and line endpoints) inside any are rejected. */
  exclusions?: ExclusionZone[];
  /**
   * Keep this round away from the ones just before it. Materialized into
   * `exclusions` / `regionWeights` at draw time — see CarryOverSettings.
   */
  carryOver?: CarryOverSettings;
  /** Line mode: a line must cross at least this many distinct regions. 0 = off. */
  minRegionsTouched?: number;
  /** Line mode: a line may cross at most this many distinct regions. 0 = off. */
  maxRegionsTouched?: number;

  // ─── Dataset / type / bias (the four-stage model) ───

  /** Custom dataset: sample OUTSIDE the polygons instead of inside (legacy of datasetScope). */
  sampleOutside?: boolean;
  /**
   * How the dataset regions relate to sampling:
   * - 'inside' (default): only inside the regions.
   * - 'outside': only outside them (open water).
   * - 'all': sample everywhere; the regions only provide bias (weighted by which
   *   region a point lands in). Handy with drawn include areas.
   */
  datasetScope?: 'inside' | 'outside' | 'all';
  /** Line mode: discard the line unless at least this many km of it cross land. 0 = off. */
  minLineLandKm?: number;
  /**
   * Line mode: discard any line whose great-circle path leaves the dataset
   * regions at all (e.g. crosses water between two land regions). The whole
   * line must stay within the boundary polygons. false / undefined = off.
   */
  lineKeepWithinRegions?: boolean;
  /**
   * Line mode: no two generated lines may cross. Lines that merely touch at a
   * shared endpoint (fixed/pairs anchors) are allowed. false / undefined = off.
   */
  lineNoIntersect?: boolean;
  /** Circle mode: the (single, shared) circle radius in km. */
  circleRadiusKm?: number;
  /** Line mode: great-circle length bounds, km (0 = off). */
  minLineLengthKm?: number;
  maxLineLengthKm?: number;
  /**
   * Line mode: what's sampled as the source of truth.
   * - 'endpoints' (default): both ends sampled in the area; constraints on the line.
   * - 'midpoint': the midpoint is sampled (weighted/separated); ends derived from a
   *   length (the line-length range) and a random direction.
   * - 'fixed' / 'pairs' / 'intersect': use fixed geographic anchors (see `lineAnchorPoints`).
   */
  lineAnchor?: GenLineAnchor;
  /** Line mode: fixed geographic points used by 'fixed' / 'pairs' / 'intersect' anchoring. */
  lineAnchorPoints?: LineAnchorPoint[];
  /** Line mode, 'intersect' anchoring: anchor points each line passes through (default 1). */
  lineIntersectCount?: 1 | 2;
  /** How sampling is biased across regions (defaults to 'none'). */
  biasMode?: BiasMode;
  /** Numeric feature property to bias by (e.g. 'pop_est') when biasMode === 'property'. */
  biasProperty?: string;
  /** Contrast exponent applied to the normalized value: 0 = off (uniform). Default 1. */
  biasStrength?: number;
  /** How the raw value is normalized to 0–1 (default 'linear'). */
  biasScale?: BiasScale;
  /** Minimum weight the least-favored region keeps (0–1; 1 = uniform). Default 0.05. */
  biasFloor?: number;
  /** Trim outliers to the 5–95th percentile before scaling. Default false. */
  biasClamp?: boolean;
  /** Favor LOW values instead of high (e.g. low life expectancy → high weight). */
  biasInvert?: boolean;
}

/**
 * A named, reusable generator configuration. A context keeps a library of
 * these; rounds record which one produced their targets (via the snapshot's
 * `generatorId`), so per-generator history — coverage, seeds — can accumulate.
 * Edited in place, by id (`generators[{ id }].settings`): there is no editing
 * buffer that could end up holding another generator's settings.
 */
export interface NamedGenerator {
  id: string;
  name: string;
  settings: GenerationSettings;
}

export interface GeneratedTarget {
  coord: Coordinate;
  /** Second endpoint when generated in line mode. */
  lineEnd?: Coordinate;
  /** Circle radius in km when generated in circle mode. */
  radius?: number;
  /** Reverse-geocoded "🇺🇸 USA" — filled in asynchronously when available. */
  location?: string;
  lineEndLocation?: string;
}

/** How a 0–1 closeness/place fraction is mapped to points. */
export type CurveShape = 'linear' | 'squared' | 'rooted' | 'log';
