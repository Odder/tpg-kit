/**
 * The host generator's OpenStreetMap side: country areas it can sample, built
 * on the country map (exact borders, lib/geo/territories.ts) and the coastline
 * (lib/geo/land.ts). A candidate point is in a country when the country map
 * puts it in one of that country's areas (its own, or a disputed one it
 * claims) AND it's on land.
 *
 * Land tests are synchronous (the sampler can't wait): precise where the
 * coastline tile is loaded, the coarse coastline (within 500 m) elsewhere.
 * `preload` fetches the precise tiles for a small selection up front, and
 * `precise` re-checks a finished draw's targets against the precise tiles.
 *
 * The generator imports this on demand, so Fair Draw (frozen on Natural
 * Earth) and its offline verifier never run it.
 */

import type { Coordinate } from '@tpg-kit/base';
import { osmMaps, type LandCheck } from './osm-maps';
import type { CountryArea } from './areas';
import { loadCountryAreas } from './countries';

type Bbox = [number, number, number, number];

export interface OsmPart {
  /** The polygon's box, degrees. */
  bbox: Bbox;
  /** In this very polygon, and on land. */
  contains: (c: Coordinate) => boolean;
}

export interface OsmSampling {
  areas: CountryArea[];
  land: LandCheck;
  /** In one of the area's territories, and on land. */
  containsFor(area: CountryArea): (c: Coordinate) => boolean;
  /** One part per polygon of the area's territories. */
  partsFor(area: CountryArea): OsmPart[];
  /** Load the precise coastline for these boxes, if it's at most `max` tiles. */
  preload(boxes: ReadonlyArray<Bbox>, max?: number): Promise<boolean>;
  /** Load the precise coastline at these points; then: on land? (null where it couldn't load). */
  precise(points: ReadonlyArray<Coordinate>): Promise<(c: Coordinate) => boolean | null>;
}

let loading: Promise<OsmSampling> | null = null;

export function loadOsmSampling(): Promise<OsmSampling> {
  loading ??= (async (): Promise<OsmSampling> => {
    const maps = osmMaps();
    const [terr, land, areas] = await Promise.all([maps.territories(), maps.landCheck(), loadCountryAreas()]);
    if (!land) throw new Error('Could not load the coastline — check your connection and try again.');
    const d = terr.data;
    const polygonsOf = new Map<number, number[]>();
    for (let p = 0; p < d.polyFeature.length; p++) {
      const list = polygonsOf.get(d.polyFeature[p]);
      if (list) list.push(p);
      else polygonsOf.set(d.polyFeature[p], [p]);
    }
    return {
      areas,
      land,
      containsFor(area) {
        const own = new Set(area.territories ?? []);
        return (c) => {
          const f = terr.lookup(c.lat, c.lng);
          return f >= 0 && own.has(f) && land(c.lat, c.lng);
        };
      },
      partsFor(area) {
        const parts: OsmPart[] = [];
        for (const t of area.territories ?? []) {
          for (const p of polygonsOf.get(t) ?? []) {
            const o = p * 4;
            parts.push({
              bbox: [d.bbox[o] / d.scale, d.bbox[o + 1] / d.scale, d.bbox[o + 2] / d.scale, d.bbox[o + 3] / d.scale],
              contains: (c) => terr.lookupPolygon(c.lat, c.lng) === p && land(c.lat, c.lng),
            });
          }
        }
        return parts;
      },
      preload: (boxes, max) => maps.preloadLandTiles(boxes, max),
      async precise(points) {
        await maps.loadLandFor(points);
        return (c) => maps.preciseLandAt(c.lat, c.lng);
      },
    };
  })().catch((err) => {
    loading = null;
    throw err;
  });
  return loading;
}
