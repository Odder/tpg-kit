declare module 'geojson-vt' {
  export interface GeoJSONVTOptions {
    maxZoom?: number;
    indexMaxZoom?: number;
    indexMaxPoints?: number;
    tolerance?: number;
    extent?: number;
    buffer?: number;
    lineMetrics?: boolean;
    promoteId?: string | null;
    generateId?: boolean;
    debug?: number;
  }
  export type Options = GeoJSONVTOptions;

  /** A tile feature in tile coordinates: type 1 point, 2 line, 3 polygon.
   *  Points: geometry is [x, y][]; lines/polygons: one [x, y][] per line/ring. */
  export interface TileFeature {
    type: 1 | 2 | 3;
    geometry: [number, number][] | [number, number][][];
    tags: Record<string, unknown> | null;
    id?: number | string;
  }

  export interface Tile {
    features: TileFeature[];
    numPoints: number;
    numSimplified: number;
    numFeatures: number;
  }

  export interface GeoJSONVT {
    getTile(z: number, x: number, y: number): Tile | null;
  }

  export default function geojsonvt(data: GeoJSON.GeoJSON, options?: GeoJSONVTOptions): GeoJSONVT;
}
