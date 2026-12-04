// A geocoding map file (the compact format, or GeoJSON for the Delusional
// map) fetched and indexed: what the worker does, and the main thread when
// there is no worker.

import { decodeGeoMap, isGeoMap } from './geocoder-format';
import { indexPolygons, polygonsFromGeoJSON, type GeoGrid, type GeocoderData } from './geocoder-index';
import type { FetchLike } from './platform';

export async function fetchMapData(url: string, grid: GeoGrid | undefined, fetch: FetchLike): Promise<GeocoderData> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const polygons = isGeoMap(bytes) ? decodeGeoMap(bytes) : polygonsFromGeoJSON(JSON.parse(new TextDecoder().decode(bytes)) as GeoJSON.FeatureCollection);
  return indexPolygons(polygons, grid);
}
