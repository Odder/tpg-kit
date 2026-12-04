// Reverse geocoding (which country is a point in?), land or sea, and the maps the
// target generator draws from. The app installs the platform first
// (setGeocoderPlatform, D31); see README.md.

export { setGeocoderPlatform, type FetchLike, type FetchResponse, type GeocoderPlatform, type GeocodingSource } from './platform';
export { createGeocoderClient, type GeocoderClient, type WorkerLike } from './client';
export type { GeocoderWorkerReply, GeocoderWorkerRequest } from './worker-protocol';
export { createGeocoderHandler, type GeocoderPost } from './worker';

export { geocode, geocodeMany, geocoderReady, loadGeocoder, placeName, type Place } from './geocoder';
export {
  cellState,
  landAt,
  landCell,
  landVersion,
  loadLandCheck,
  loadLandFor,
  parseLandIndex,
  preciseLandAt,
  preloadLandTiles,
  tileGrid,
  type LandCheck,
} from './land';
export { loadTerritories, territoriesUrl } from './territories';
export { osmMaps } from './osm-maps';
export { loadMap } from './geocoder-load';
export { fetchMapData } from './geocoder-fetch';
export { COUNTRIES_INFO_VERSION, LAND_INDEX_VERSION, TERRITORIES_VERSION } from './geocoding-version';

export {
  buildGeocoderData,
  buildGeocoderIndex,
  featureOf,
  geocoderFromData,
  geocoderTransferables,
  indexPolygons,
  polygonsFromGeoJSON,
  polygonsToGeoJSON,
  WORLD_GRID,
  type GeocoderData,
  type GeocoderIndex,
  type GeoFeature,
  type GeoGrid,
} from './geocoder-index';
export { decodeGeoMap, encodeGeoMap, isGeoMap, SCALE, type GeoPolygons, type RawFeature } from './geocoder-format';
