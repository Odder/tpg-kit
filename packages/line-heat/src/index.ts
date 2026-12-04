// @tpg-kit/line-heat: where a lines TPG's lines go. Many rounds drawn with the real generator
// (@tpg-kit/targets) in a pool of Workers the app makes, added up on a grid: line traffic, the
// odds of a line within r, and the typical gap to the nearest line (D37: the handler and the
// client are here, the Worker's entry is the app's).
export {
  createLineHeatClient,
  type HeatRun,
  type HeatRunCallbacks,
  type LineHeatClient,
  type LineHeatClientOptions,
  type LineHeatWorker,
} from './client';
export { createLineHeatHandler, type LineHeatPost, type LineHeatRequest, type LineHeatResponse } from './worker';
export {
  EARTH_RADIUS_KM,
  WITHIN_KM,
  addRound,
  addSums,
  cellAreaKm2,
  cellAt,
  cellCentres,
  depositSegment,
  emptySums,
  fieldContext,
  fieldPlan,
  gridEast,
  gridFor,
  gridNorth,
  nearestField,
  nearestKm,
  prepareSegment,
  type FieldContext,
  type FieldPlan,
  type HeatGrid,
  type HeatSums,
  type PreparedSegment,
  type RoundLine,
} from './grid';
export { drawAreaMean, gapOf, quantile, readoutAt, trafficOf, withinOf, type HeatMetric, type HeatReadout } from './stats';
export { europeanLines, presets, type LineTpg } from './presets';
