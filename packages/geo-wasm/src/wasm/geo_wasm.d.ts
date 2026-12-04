/* tslint:disable */
/* eslint-disable */

/**
 * Check if boundaries are loaded
 */
export function are_boundaries_loaded(): boolean;

/**
 * Calculate all midpoints between two point lists (no target, just compute midpoints)
 * Returns flat array: [mid_lat, mid_lng, idx_a, idx_b, dist_ab, ...]
 * Uses Cartesian precomputation and Rayon parallelism for performance.
 */
export function compute_all_midpoints(points_a: Float64Array, points_b: Float64Array): Float64Array;

/**
 * Output layout:
 * `[num_results, iterations_run, converged_flag,
 *   (member_index, current_points, future_points_sum, total_expected_points)…]`
 *
 * `report_cb` is called once at the end of the compute with a serialized
 * `StrategyReport` object — see the `build_report` doc for what's in it.
 */
export function compute_strategy(member_counts: Uint32Array, current_distances: Float64Array, enabled_mask: Uint8Array, has_points_mask: Uint8Array, pool_distances: Float64Array, config: any, progress_cb: Function, report_cb: Function): Float64Array;

/**
 * Compute spherical Voronoi diagram for a set of points.
 * Input: flat array [lat, lng, set_id, lat, lng, set_id, ...]
 * Returns flat Float64Array for zero-copy transfer:
 * [num_cells, point_index, set_id, num_coords, lng0, lat0, ..., num_neighbors, n0, n1, ..., ...]
 */
export function compute_voronoi(points: Float64Array): Float64Array;

/**
 * Find the best midpoint pair between two lists of points for a given target
 * Returns: [midpoint_lat, midpoint_lng, distance_to_target, point_a_index, point_b_index, distance_ab]
 * Uses rayon to parallelize the outer loop across threads.
 */
export function find_best_pair(points_a: Float64Array, points_b: Float64Array, target_lat: number, target_lng: number, min_dist_km: number): Float64Array;

/**
 * Batch closest-distance computation.
 * points: flat [lat, lng, ...] — the source points
 * targets: flat [lat, lng, ...] — the target centers
 * target_line_ends: flat [lat, lng, ...] — line end coords (NaN if no line end)
 * mode: 0=point, 1=line, 2=circle
 * circle_radius_km: radius for circle mode
 * Returns flat [distance, matchedTargetIndex, ...] — 2 values per point
 */
export function find_closest_distances(points: Float64Array, targets: Float64Array, target_line_ends: Float64Array, mode: number, circle_radius_km: number): Float64Array;

/**
 * Find the top N midpoints sorted by distance to target
 * Returns flat array: [mid_lat, mid_lng, dist_to_target, idx_a, idx_b, dist_ab, ...]
 * Uses rayon to parallelize the outer loop across threads.
 *
 * Adaptively selects between two strategies:
 * - **Threshold** (small N): per-thread top-N buffers with threshold pruning — fast when
 *   the threshold converges quickly and prunes most pairs.
 * - **Bulk** (large N): each thread collects all metrics, single select_nth on merged
 *   results — avoids compaction overhead when most pairs would pass the threshold anyway.
 */
export function find_top_midpoints(points_a: Float64Array, points_b: Float64Array, target_lat: number, target_lng: number, limit: number, min_dist_km: number): Float64Array;

/**
 * Generate merged contour features for multiple source points.
 * Returns serialized Vec<ContourFeature> via serde-wasm-bindgen.
 *
 * Each threshold is processed in parallel with rayon. For each threshold,
 * individual "egg" contours per source are generated using the ECEF doubling-map,
 * then overlapping closed polygons are merged via geo::BooleanOps::union().
 */
export function generate_merged_contours(sources: Float64Array, target_lat: number, target_lng: number, thresholds: Float64Array, num_points: number): any;

/**
 * Calculate the geodesic midpoint between two points
 */
export function geodesic_midpoint(lat1: number, lng1: number, lat2: number, lng2: number): Float64Array;

/**
 * Get number of loaded countries
 */
export function get_country_count(): number;

/**
 * Get the number of threads in the rayon thread pool
 */
export function get_thread_count(): number;

/**
 * Calculate the haversine distance between two points in km
 */
export function haversine_distance(lat1: number, lng1: number, lat2: number, lng2: number): number;

/**
 * Identify the country for a given coordinate
 * Returns: [country_code, country_name] or empty if not found
 */
export function identify_location(lat: number, lng: number): any;

/**
 * Identify countries for multiple coordinates at once (batch operation)
 * Input: flat array [lat1, lng1, lat2, lng2, ...]
 * Returns: JSON array of results [{country_code, country_name} or null, ...]
 */
export function identify_locations_batch(coords: Float64Array): any;

export function initThreadPool(num_threads: number): Promise<any>;

/**
 * Load country boundaries from flattened GeoJSON data
 * Format: [num_countries, then for each country:
 *   country_code_len, country_code_bytes..., country_name_len, country_name_bytes...,
 *   num_polygons, then for each polygon:
 *     num_rings, then for each ring:
 *       num_coords, lng1, lat1, lng2, lat2, ...
 * ]
 */
export function load_boundaries(data: Uint8Array): boolean;

/**
 * Parse a CSV file from raw bytes, returning a flat Vec<f64> of [lat, lng, lat, lng, ...].
 * Detects columns from headers or by analyzing data. Validates coordinate ranges.
 */
export function parse_csv_bytes(data: Uint8Array): Float64Array;

export class wbg_rayon_PoolBuilder {
  private constructor();
  free(): void;
  [Symbol.dispose](): void;
  numThreads(): number;
  build(): void;
  receiver(): number;
}

export function wbg_rayon_start_worker(receiver: number): void;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
  readonly are_boundaries_loaded: () => number;
  readonly compute_all_midpoints: (a: number, b: number, c: number, d: number) => [number, number];
  readonly compute_strategy: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: any, l: any, m: any) => [number, number];
  readonly compute_voronoi: (a: number, b: number) => any;
  readonly find_best_pair: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => [number, number];
  readonly find_closest_distances: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => [number, number];
  readonly find_top_midpoints: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => [number, number];
  readonly generate_merged_contours: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => any;
  readonly geodesic_midpoint: (a: number, b: number, c: number, d: number) => [number, number];
  readonly get_country_count: () => number;
  readonly identify_location: (a: number, b: number) => any;
  readonly identify_locations_batch: (a: number, b: number) => any;
  readonly load_boundaries: (a: number, b: number) => number;
  readonly parse_csv_bytes: (a: number, b: number) => [number, number];
  readonly haversine_distance: (a: number, b: number, c: number, d: number) => number;
  readonly get_thread_count: () => number;
  readonly __wbg_wbg_rayon_poolbuilder_free: (a: number, b: number) => void;
  readonly initThreadPool: (a: number) => any;
  readonly wbg_rayon_poolbuilder_build: (a: number) => void;
  readonly wbg_rayon_poolbuilder_numThreads: (a: number) => number;
  readonly wbg_rayon_poolbuilder_receiver: (a: number) => number;
  readonly wbg_rayon_start_worker: (a: number) => void;
  readonly memory: WebAssembly.Memory;
  readonly __wbindgen_malloc: (a: number, b: number) => number;
  readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
  readonly __wbindgen_exn_store: (a: number) => void;
  readonly __externref_table_alloc: () => number;
  readonly __wbindgen_externrefs: WebAssembly.Table;
  readonly __wbindgen_free: (a: number, b: number, c: number) => void;
  readonly __wbindgen_thread_destroy: (a?: number, b?: number, c?: number) => void;
  readonly __wbindgen_start: (a: number) => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
* Instantiates the given `module`, which can either be bytes or
* a precompiled `WebAssembly.Module`.
*
* @param {{ module: SyncInitInput, memory?: WebAssembly.Memory, thread_stack_size?: number }} module - Passing `SyncInitInput` directly is deprecated.
* @param {WebAssembly.Memory} memory - Deprecated.
*
* @returns {InitOutput}
*/
export function initSync(module: { module: SyncInitInput, memory?: WebAssembly.Memory, thread_stack_size?: number } | SyncInitInput, memory?: WebAssembly.Memory): InitOutput;

/**
* If `module_or_path` is {RequestInfo} or {URL}, makes a request and
* for everything else, calls `WebAssembly.instantiate` directly.
*
* @param {{ module_or_path: InitInput | Promise<InitInput>, memory?: WebAssembly.Memory, thread_stack_size?: number }} module_or_path - Passing `InitInput` directly is deprecated.
* @param {WebAssembly.Memory} memory - Deprecated.
*
* @returns {Promise<InitOutput>}
*/
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput>, memory?: WebAssembly.Memory, thread_stack_size?: number } | InitInput | Promise<InitInput>, memory?: WebAssembly.Memory): Promise<InitOutput>;
