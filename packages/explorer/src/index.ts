// The Explorer engine: the tracker index as one table of submissions, a query over
// it, and the ways a selection is listed and summarised. Pure — the page owns
// the map and the boundary lookup.

export * from './table';
export * from './places';
export * from './query';
export * from './lenses';
export * from './focus';
export * from './search';
export * from './colour';
export * from './url';
export * from './csv';
// The tiles: the tiler and its worker's message handler (D37). The tile client, with its
// `tpgexplorer://` protocol, comes with @tpg-kit/maplibre.
export { PointTiler, TILE_EXTENT, TILE_LAYER, type PaintVersion } from './tiles/tiler';
export { createTileHandler, type TilePost } from './tiles/worker';
export type { Request as TileRequest, Response as TileResponse } from './tiles/messages';
