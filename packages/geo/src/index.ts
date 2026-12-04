/// <reference path="./radius/geojson-vt.d.ts" />
// The geojson-vt declarations the radius tiler compiles against, referenced here so every program
// that compiles this package has them.

export type {
  ClosestGroup,
  ClosestGroupMember,
  ClosestPlayer,
  ClosestPointResult,
  Coordinate,
  CombinationResult,
  PlayerData,
  PlayerLeaderboardResult,
  Point,
  ReflectionResult,
  TargetMode,
  Team,
  TeamLeaderboardResult,
} from './types';
export type { PointOccurrence } from './occurrence';
export type { WasmVoronoiCell } from './voronoi-cell';
export {
  setGeoBackend,
  type ClosestDistances,
  type ComputeBackend,
  type DelusionalKernels,
  type GeoBackend,
  type GpuKernels,
  type WasmKernels,
} from './backend';
export {
  convertDistance,
  formatDistance,
  getDistanceUnitLabel,
  getSmallDistanceUnit,
  kmFromDisplay,
  type DistanceFormatOptions,
  type DistanceUnit,
  type PrecisionMode,
} from './distance-format';
export {
  ANTIPODAL_THRESHOLD_KM,
  MAX_DISTANCE_KM,
  batchClosestDistances,
  calculateAllReflections,
  calculateReflection,
  findBestPair,
  findNearestReflection,
  findTopMidpoints,
  findTopMidpointsAsync,
  getBearing,
  getDestination,
  getDistance,
  getDistanceToCircle,
  getDistanceToLineSegment,
  getDistanceToTarget,
  getDistanceToTargets,
  getDistancesToAllTargets,
  getMidpoint,
  type DistanceToTargetResult,
} from './calculations';
export { getAntipode } from './antipode';
export { circleRing, circleSegments, type RingChord } from './circle-ring';
export { CONTINENT_NAMES, COUNTRY_TO_CONTINENT, continentForCountry, type ContinentCode } from './continent-map';
export { generateClosestContours } from './contour-closest';
export {
  coordinateInputText,
  distance,
  extractCoordinates,
  formatCoordinate,
  formatValue,
  googleEarthUrl,
  googleMapsUrl,
  isValidCoordinate,
  normalizeLng,
  parseCoordinate,
  peakFinderUrl,
  round6,
  streetViewUrl,
  withoutUrls,
} from './coord-utils';
export { countryCodeToFlag, getCountryName } from './country-names';
export { coreOfField, fieldFrame, frameOf, lngBand, worldFrame, type MapFrame } from './frame';
export { greatCircleSegments, type ArcSegmentOptions } from './great-circle';
export { FULL_PLUS_CODE, decodePlusCode, plusCode, plusCodeUrl } from './plus-code';
export {
  coordsEqual,
  countDuplicates,
  createPoint,
  deduplicateByProximity,
  deduplicatePoints,
  filterPointsInBounds,
  findPointByCoords,
  getBounds,
  getCoordKey,
  getPointKey,
  groupPointsByLocation,
  oneLine,
  toCoordinate,
} from './points';
export {
  clampRingToPolarThreshold,
  createPolarCap,
  crossesAntimeridian,
  encirclesPole,
  fixPolarRing,
  fixPolygonGeometry,
  hasPolarVertices,
  splitRingAtAntimeridian,
} from './polygon-fix';
export { PolygonIndex, buildPolygonIndex, classifyPoints, extractPolygons, filterPointsByInsideSet } from './polygon-utils';
export {
  adjustForAntimeridian,
  countAntimeridianCrossings,
  detectPole,
  generateOutlineSegments,
  interpolateGreatCircle,
  interpolateGreatCircleSegment,
  printSpherePolygonStats,
  resetSpherePolygonStats,
  slerp,
  spherePolygonStats,
  splitAtAntimeridian,
  toCartesian,
  toLatLng,
  toSpherePolygon,
  type LngLat,
  type SpherePolygonMetadata,
  type SpherePolygonOptions,
  type SpherePolygonResult,
  type Vec3,
} from './sphere-polygon';
export {
  buildCellGeometry,
  densifyRing,
  unwrapRing,
  voronoiCellsToGeoJSON,
  type CellGeometry,
  type VoronoiGeoJSONOptions,
} from './voronoi-render';
export {
  FIELD_ENCODING,
  FIELD_MAX_KM,
  FIELD_TILE_MAXZOOM,
  FIELD_TILE_SIZE,
  RADIUS_TILE_EXTENT,
  RADIUS_TILE_LAYER,
  RADIUS_TILE_MAXZOOM,
} from './radius/constants';
export { buildVoronoiField, findDeadzones, regionSites, type Deadzone, type VoronoiField } from './radius/deadzones';
export {
  buildRadiusGraph,
  geometryBuffers,
  keepPolygonsContaining,
  pointInRing,
  radiusContours,
  type RadiusGeometry,
  type RadiusGraph,
  type RadiusOptions,
} from './radius/engine';
export { decodeField, fieldTile, type FieldTile } from './radius/field';
export { radiusGeoJSON } from './radius/geojson';
export { encodeTile } from './radius/mvt';
export { RadiusService, type FieldInfo, type OutlineInfo, type RegionRequest } from './radius/service';
// The radius Worker's message handler (D37); the tpgradius:// client is @tpg-kit/maplibre's.
export { createRadiusHandler, type RadiusImages, type RadiusPost } from './radius/worker';
export type { Request as RadiusRequest, Response as RadiusResponse } from './radius/messages';
export {
  haversineDistance,
  isPointOnLand,
  loadLandPolygon,
  randomSpherePoint,
  runClosestCoverageSimulation,
  runClosestDistanceSimulation,
  runClosestGauntletSimulation,
  runClosestTPGSimulation,
  runCoverageSimulation,
  runDistanceSimulation,
  runDistanceSimulationPerTeam,
  runGauntletSimulation,
  runTPGSimulation,
  setLandLoader,
  type CoverageSimulationResult,
  type DistanceSimulationResult,
  type GauntletSimulationResult,
  type LandCheck,
  type MidpointWithId,
  type PointWithId,
  type ProgressCallback,
  type TPGSimulationResult,
} from './simulation';
