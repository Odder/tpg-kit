/**
 * The OpenStreetMap maps the host generator samples countries and land from
 * (countries.ts, osm-sampling.ts): the geocoder's country map, the country
 * list's files and the coastline. An injected capability (D31): the app
 * installs them from the geocoder with setOsmMaps, in every thread that draws.
 * Nothing here fetches. With none installed, a draw over land, water or
 * countries fails, as it does when the maps can't load.
 */

import type { LandCheck } from '@tpg-kit/geo';

export type { LandCheck };

/** What the OpenStreetMap side reads of a map index (the geocoder's GeocoderIndex is one). */
export interface MapIndex {
  readonly features: readonly { readonly claims: readonly string[]; readonly name: string }[];
  /** Index into `features` of the feature containing the point, or -1. */
  lookup(lat: number, lng: number): number;
  /** The polygon containing the point, or -1. */
  lookupPolygon(lat: number, lng: number): number;
  readonly data: {
    readonly X: ArrayLike<number>;
    readonly Y: ArrayLike<number>;
    readonly scale: number;
    readonly ringStart: ArrayLike<number>;
    readonly polyRings: ArrayLike<number>;
    readonly polyFeature: ArrayLike<number>;
    readonly bbox: ArrayLike<number>;
  };
}

export interface OsmMaps {
  /** The country map (territories.bin), indexed. */
  territories(): Promise<MapIndex>;
  /** The country list's info (countries.json), parsed. */
  countriesInfo(): Promise<unknown>;
  /** A map file the info names (the countries' light land shapes), indexed. */
  map(file: string): Promise<MapIndex>;
  /** The synchronous land test; null when the coastline can't be loaded. */
  landCheck(): Promise<LandCheck | null>;
  /** Load the precise coastline for these boxes, if it's at most `max` tiles; true when they're all in. */
  preloadLandTiles(boxes: ReadonlyArray<readonly [number, number, number, number]>, max?: number): Promise<boolean>;
  /** Load the precise coastline at these points. */
  loadLandFor(points: ReadonlyArray<{ lat: number; lng: number }>): Promise<void>;
  /** On land by the precise coastline; null where its tile isn't loaded. */
  preciseLandAt(lat: number, lng: number): boolean | null;
}

let installed: OsmMaps | null = null;

/** Install the maps (null: none). Install before the first draw: what loaded stays loaded. */
export function setOsmMaps(maps: OsmMaps | null): void {
  installed = maps;
}

/** The installed maps. Throws when there are none. */
export function osmMaps(): OsmMaps {
  if (!installed) throw new Error('The OpenStreetMap maps are not installed (setOsmMaps).');
  return installed;
}
