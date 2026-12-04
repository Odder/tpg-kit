use wasm_bindgen::prelude::*;
use serde::{Deserialize, Serialize};
use std::cell::RefCell;
use rayon::prelude::*;

pub use wasm_bindgen_rayon::init_thread_pool;

mod csv;
pub use csv::parse_csv_bytes;

mod contours;
mod voronoi;

mod strategy;
pub use strategy::compute_strategy;

const EARTH_RADIUS_KM: f64 = 6371.0;

// ============================================================================
// Location Identification (Point-in-Polygon)
// ============================================================================

/// Country/region data extracted from GeoJSON
#[derive(Clone, Serialize, Deserialize, Default)]
pub struct CountryInfo {
    pub country_code: String,
    pub country_name: String,
}

/// A simple polygon (list of [lng, lat] coordinate pairs)
type Ring = Vec<[f64; 2]>;

/// A polygon with optional holes (outer ring + inner rings)
#[derive(Clone)]
struct Polygon {
    outer: Ring,
    holes: Vec<Ring>,
}

/// Bounding box for quick rejection
#[derive(Clone, Copy)]
struct BBox {
    min_lng: f64,
    max_lng: f64,
    min_lat: f64,
    max_lat: f64,
}

impl BBox {
    fn contains(&self, lng: f64, lat: f64) -> bool {
        lng >= self.min_lng && lng <= self.max_lng && lat >= self.min_lat && lat <= self.max_lat
    }

    fn from_ring(ring: &Ring) -> Self {
        let mut min_lng = f64::MAX;
        let mut max_lng = f64::MIN;
        let mut min_lat = f64::MAX;
        let mut max_lat = f64::MIN;

        for [lng, lat] in ring {
            min_lng = min_lng.min(*lng);
            max_lng = max_lng.max(*lng);
            min_lat = min_lat.min(*lat);
            max_lat = max_lat.max(*lat);
        }

        BBox { min_lng, max_lng, min_lat, max_lat }
    }
}

/// A country with its geometry (can have multiple polygons for multipolygon)
struct Country {
    info: CountryInfo,
    polygons: Vec<Polygon>,
    bbox: BBox,
}

/// Global storage for loaded country boundaries
thread_local! {
    static COUNTRIES: RefCell<Vec<Country>> = RefCell::new(Vec::new());
    static GRID_INDEX: RefCell<Option<GridIndex>> = RefCell::new(None);
}

/// Grid-based spatial index for fast lookups
struct GridIndex {
    cells: Vec<Vec<usize>>,  // Each cell contains indices of countries that intersect it
    cell_size: f64,
    num_cells_lng: usize,
    num_cells_lat: usize,
}

impl GridIndex {
    fn new(countries: &[Country], cell_size: f64) -> Self {
        let num_cells_lng = (360.0 / cell_size).ceil() as usize;
        let num_cells_lat = (180.0 / cell_size).ceil() as usize;
        let mut cells = vec![Vec::new(); num_cells_lng * num_cells_lat];

        // Add each country to all cells its bounding box intersects
        for (idx, country) in countries.iter().enumerate() {
            let min_cell_lng = ((country.bbox.min_lng + 180.0) / cell_size).floor() as usize;
            let max_cell_lng = ((country.bbox.max_lng + 180.0) / cell_size).floor() as usize;
            let min_cell_lat = ((country.bbox.min_lat + 90.0) / cell_size).floor() as usize;
            let max_cell_lat = ((country.bbox.max_lat + 90.0) / cell_size).floor() as usize;

            for cell_lng in min_cell_lng..=max_cell_lng.min(num_cells_lng - 1) {
                for cell_lat in min_cell_lat..=max_cell_lat.min(num_cells_lat - 1) {
                    let cell_idx = cell_lat * num_cells_lng + cell_lng;
                    if cell_idx < cells.len() {
                        cells[cell_idx].push(idx);
                    }
                }
            }
        }

        GridIndex { cells, cell_size, num_cells_lng, num_cells_lat }
    }

    fn get_candidates(&self, lng: f64, lat: f64) -> &[usize] {
        let cell_lng = ((lng + 180.0) / self.cell_size).floor() as usize;
        let cell_lat = ((lat + 90.0) / self.cell_size).floor() as usize;

        if cell_lng >= self.num_cells_lng || cell_lat >= self.num_cells_lat {
            return &[];
        }

        let cell_idx = cell_lat * self.num_cells_lng + cell_lng;
        if cell_idx < self.cells.len() {
            &self.cells[cell_idx]
        } else {
            &[]
        }
    }
}

/// Ray casting algorithm for point-in-polygon
fn point_in_ring(lng: f64, lat: f64, ring: &Ring) -> bool {
    if ring.len() < 3 {
        return false;
    }

    let mut inside = false;
    let n = ring.len();

    let mut j = n - 1;
    for i in 0..n {
        let [xi, yi] = ring[i];
        let [xj, yj] = ring[j];

        // Ray casting: count intersections with polygon edges
        if ((yi > lat) != (yj > lat)) && (lng < (xj - xi) * (lat - yi) / (yj - yi) + xi) {
            inside = !inside;
        }

        j = i;
    }

    inside
}

/// Check if point is inside a polygon (considering holes)
fn point_in_polygon(lng: f64, lat: f64, polygon: &Polygon) -> bool {
    // Must be inside outer ring
    if !point_in_ring(lng, lat, &polygon.outer) {
        return false;
    }

    // Must not be inside any hole
    for hole in &polygon.holes {
        if point_in_ring(lng, lat, hole) {
            return false;
        }
    }

    true
}

/// Load country boundaries from flattened GeoJSON data
/// Format: [num_countries, then for each country:
///   country_code_len, country_code_bytes..., country_name_len, country_name_bytes...,
///   num_polygons, then for each polygon:
///     num_rings, then for each ring:
///       num_coords, lng1, lat1, lng2, lat2, ...
/// ]
#[wasm_bindgen]
pub fn load_boundaries(data: &[u8]) -> bool {
    let result = parse_boundaries(data);

    match result {
        Ok(countries) => {
            let count = countries.len();

            // Build spatial index with 10-degree cells
            let grid = GridIndex::new(&countries, 10.0);

            COUNTRIES.with(|c| {
                *c.borrow_mut() = countries;
            });

            GRID_INDEX.with(|g| {
                *g.borrow_mut() = Some(grid);
            });

            web_sys::console::log_1(&format!("[WASM] Loaded {} countries with spatial index", count).into());
            true
        }
        Err(e) => {
            web_sys::console::error_1(&format!("[WASM] Failed to parse boundaries: {}", e).into());
            false
        }
    }
}

fn parse_boundaries(data: &[u8]) -> Result<Vec<Country>, String> {
    let mut countries = Vec::new();
    let mut pos = 0;

    // Helper to read u32
    let read_u32 = |pos: &mut usize| -> Result<u32, String> {
        if *pos + 4 > data.len() {
            return Err("Unexpected end of data".to_string());
        }
        let val = u32::from_le_bytes([data[*pos], data[*pos + 1], data[*pos + 2], data[*pos + 3]]);
        *pos += 4;
        Ok(val)
    };

    // Helper to read f64
    let read_f64 = |pos: &mut usize| -> Result<f64, String> {
        if *pos + 8 > data.len() {
            return Err("Unexpected end of data".to_string());
        }
        let val = f64::from_le_bytes([
            data[*pos], data[*pos + 1], data[*pos + 2], data[*pos + 3],
            data[*pos + 4], data[*pos + 5], data[*pos + 6], data[*pos + 7],
        ]);
        *pos += 8;
        Ok(val)
    };

    // Helper to read string
    let read_string = |pos: &mut usize| -> Result<String, String> {
        let len = read_u32(pos)? as usize;
        if *pos + len > data.len() {
            return Err("Unexpected end of data".to_string());
        }
        let s = String::from_utf8(data[*pos..*pos + len].to_vec())
            .map_err(|e| format!("Invalid UTF-8: {}", e))?;
        *pos += len;
        Ok(s)
    };

    let num_countries = read_u32(&mut pos)? as usize;

    for _ in 0..num_countries {
        let country_code = read_string(&mut pos)?;
        let country_name = read_string(&mut pos)?;

        let num_polygons = read_u32(&mut pos)? as usize;
        let mut polygons = Vec::with_capacity(num_polygons);
        let mut overall_bbox = BBox {
            min_lng: f64::MAX,
            max_lng: f64::MIN,
            min_lat: f64::MAX,
            max_lat: f64::MIN,
        };

        for _ in 0..num_polygons {
            let num_rings = read_u32(&mut pos)? as usize;

            // First ring is outer, rest are holes
            let mut outer = Ring::new();
            let mut holes = Vec::new();

            for ring_idx in 0..num_rings {
                let num_coords = read_u32(&mut pos)? as usize;
                let mut ring = Ring::with_capacity(num_coords);

                for _ in 0..num_coords {
                    let lng = read_f64(&mut pos)?;
                    let lat = read_f64(&mut pos)?;
                    ring.push([lng, lat]);
                }

                if ring_idx == 0 {
                    let ring_bbox = BBox::from_ring(&ring);
                    overall_bbox.min_lng = overall_bbox.min_lng.min(ring_bbox.min_lng);
                    overall_bbox.max_lng = overall_bbox.max_lng.max(ring_bbox.max_lng);
                    overall_bbox.min_lat = overall_bbox.min_lat.min(ring_bbox.min_lat);
                    overall_bbox.max_lat = overall_bbox.max_lat.max(ring_bbox.max_lat);
                    outer = ring;
                } else {
                    holes.push(ring);
                }
            }

            polygons.push(Polygon { outer, holes });
        }

        countries.push(Country {
            info: CountryInfo { country_code, country_name },
            polygons,
            bbox: overall_bbox,
        });
    }

    Ok(countries)
}

/// Identify the country for a given coordinate
/// Returns: [country_code, country_name] or empty if not found
#[wasm_bindgen]
pub fn identify_location(lat: f64, lng: f64) -> JsValue {
    let result: Option<CountryInfo> = GRID_INDEX.with(|grid_ref| {
        let grid_opt = grid_ref.borrow();
        let grid = match grid_opt.as_ref() {
            Some(g) => g,
            None => return None,
        };

        let candidates = grid.get_candidates(lng, lat);

        COUNTRIES.with(|countries_ref| {
            let countries = countries_ref.borrow();

            for &idx in candidates {
                let country = &countries[idx];

                // Quick bbox check
                if !country.bbox.contains(lng, lat) {
                    continue;
                }

                // Check each polygon
                for polygon in &country.polygons {
                    if point_in_polygon(lng, lat, polygon) {
                        return Some(country.info.clone());
                    }
                }
            }

            None
        })
    });

    match result {
        Some(info) => serde_wasm_bindgen::to_value(&info).unwrap_or(JsValue::NULL),
        None => JsValue::NULL,
    }
}

/// Identify countries for multiple coordinates at once (batch operation)
/// Input: flat array [lat1, lng1, lat2, lng2, ...]
/// Returns: JSON array of results [{country_code, country_name} or null, ...]
#[wasm_bindgen]
pub fn identify_locations_batch(coords: &[f64]) -> JsValue {
    let num_points = coords.len() / 2;
    let mut results: Vec<Option<CountryInfo>> = Vec::with_capacity(num_points);

    GRID_INDEX.with(|grid_ref| {
        let grid_opt = grid_ref.borrow();
        let grid = match grid_opt.as_ref() {
            Some(g) => g,
            None => {
                // No grid loaded, return all nulls
                results.resize(num_points, None);
                return;
            }
        };

        COUNTRIES.with(|countries_ref| {
            let countries = countries_ref.borrow();

            for i in 0..num_points {
                let lat = coords[i * 2];
                let lng = coords[i * 2 + 1];

                let mut found: Option<CountryInfo> = None;

                let candidates = grid.get_candidates(lng, lat);
                for &idx in candidates {
                    let country = &countries[idx];

                    // Quick bbox check
                    if !country.bbox.contains(lng, lat) {
                        continue;
                    }

                    // Check each polygon
                    for polygon in &country.polygons {
                        if point_in_polygon(lng, lat, polygon) {
                            found = Some(country.info.clone());
                            break;
                        }
                    }

                    if found.is_some() {
                        break;
                    }
                }

                results.push(found);
            }
        });
    });

    serde_wasm_bindgen::to_value(&results).unwrap_or(JsValue::NULL)
}

/// Check if boundaries are loaded
#[wasm_bindgen]
pub fn are_boundaries_loaded() -> bool {
    COUNTRIES.with(|c| !c.borrow().is_empty())
}

/// Get number of loaded countries
#[wasm_bindgen]
pub fn get_country_count() -> usize {
    COUNTRIES.with(|c| c.borrow().len())
}

/// Get the number of threads in the rayon thread pool
#[wasm_bindgen]
pub fn get_thread_count() -> usize {
    rayon::current_num_threads()
}

#[derive(Clone, Copy, Serialize, Deserialize)]
pub struct Coordinate {
    pub lat: f64,
    pub lng: f64,
}

#[derive(Serialize, Deserialize)]
pub struct MidpointResult {
    pub midpoint: Coordinate,
    pub distance_to_target: f64,
    pub point_a_index: usize,
    pub point_b_index: usize,
}

#[derive(Serialize, Deserialize)]
pub struct BestPairResult {
    pub midpoint: Coordinate,
    pub distance_to_target: f64,
    pub point_a_index: usize,
    pub point_b_index: usize,
    pub distance_ab: f64,
}

fn to_radians(degrees: f64) -> f64 {
    degrees * std::f64::consts::PI / 180.0
}

fn to_degrees(radians: f64) -> f64 {
    radians * 180.0 / std::f64::consts::PI
}

/// Calculate the haversine distance between two points in km
#[wasm_bindgen]
pub fn haversine_distance(lat1: f64, lng1: f64, lat2: f64, lng2: f64) -> f64 {
    let lat1_rad = to_radians(lat1);
    let lat2_rad = to_radians(lat2);
    let delta_lat = to_radians(lat2 - lat1);
    let delta_lng = to_radians(lng2 - lng1);

    let a = (delta_lat / 2.0).sin().powi(2)
        + lat1_rad.cos() * lat2_rad.cos() * (delta_lng / 2.0).sin().powi(2);
    let c = 2.0 * a.sqrt().asin();

    EARTH_RADIUS_KM * c
}

/// Calculate the geodesic midpoint between two points
#[wasm_bindgen]
pub fn geodesic_midpoint(lat1: f64, lng1: f64, lat2: f64, lng2: f64) -> Vec<f64> {
    let lat1_rad = to_radians(lat1);
    let lng1_rad = to_radians(lng1);
    let lat2_rad = to_radians(lat2);
    let lng2_rad = to_radians(lng2);

    // Convert to Cartesian
    let x1 = lat1_rad.cos() * lng1_rad.cos();
    let y1 = lat1_rad.cos() * lng1_rad.sin();
    let z1 = lat1_rad.sin();

    let x2 = lat2_rad.cos() * lng2_rad.cos();
    let y2 = lat2_rad.cos() * lng2_rad.sin();
    let z2 = lat2_rad.sin();

    // Average
    let x = (x1 + x2) / 2.0;
    let y = (y1 + y2) / 2.0;
    let z = (z1 + z2) / 2.0;

    // Convert back to lat/lng
    let lng = y.atan2(x);
    let hyp = (x * x + y * y).sqrt();
    let lat = z.atan2(hyp);

    vec![to_degrees(lat), to_degrees(lng)]
}

/// Find the best midpoint pair between two lists of points for a given target
/// Returns: [midpoint_lat, midpoint_lng, distance_to_target, point_a_index, point_b_index, distance_ab]
/// Uses rayon to parallelize the outer loop across threads.
#[wasm_bindgen]
pub fn find_best_pair(
    points_a: &[f64],  // [lat1, lng1, lat2, lng2, ...]
    points_b: &[f64],  // [lat1, lng1, lat2, lng2, ...]
    target_lat: f64,
    target_lng: f64,
    min_dist_km: f64,
) -> Vec<f64> {
    let num_a = points_a.len() / 2;
    let num_b = points_b.len() / 2;

    if num_a == 0 || num_b == 0 {
        return vec![];
    }

    // Precompute min distance threshold as squared chord distance
    let check_min_dist = min_dist_km > 0.0;
    let min_dist_sq_chord = if check_min_dist {
        2.0 - 2.0 * (min_dist_km / EARTH_RADIUS_KM).cos()
    } else {
        0.0
    };

    // Precompute Cartesian coordinates for all points
    let cart_a: Vec<CartesianPoint> = (0..num_a)
        .map(|i| CartesianPoint::from_lat_lng(points_a[i * 2], points_a[i * 2 + 1]))
        .collect();

    let cart_b: Vec<CartesianPoint> = (0..num_b)
        .map(|i| CartesianPoint::from_lat_lng(points_b[i * 2], points_b[i * 2 + 1]))
        .collect();

    let target_cart = CartesianPoint::from_lat_lng(target_lat, target_lng);

    // Parallel: each thread finds its local best, then reduce picks the global best
    // Returns Option<(sq_dist, idx_a, idx_b)>
    let best = (0..num_a)
        .into_par_iter()
        .filter_map(|i| {
            let pa = &cart_a[i];
            let mut best_sq_dist = f64::MAX;
            let mut best_j = 0;
            let mut found = false;

            for j in 0..num_b {
                let pb = &cart_b[j];

                if check_min_dist {
                    let sq_dist_ab = pa.squared_chord_distance(pb);
                    if sq_dist_ab < min_dist_sq_chord { continue; }
                }

                let mid = pa.midpoint_with(pb);
                let sq_dist = mid.squared_chord_distance(&target_cart);

                if sq_dist < best_sq_dist {
                    best_sq_dist = sq_dist;
                    best_j = j;
                    found = true;
                }
            }

            if found { Some((best_sq_dist, i, best_j)) } else { None }
        })
        .reduce_with(|a, b| if a.0 <= b.0 { a } else { b });

    let (_, best_idx_a, best_idx_b) = match best {
        Some(b) => b,
        None => return vec![],
    };

    // Compute actual values only for the best result
    let lat_a = points_a[best_idx_a * 2];
    let lng_a = points_a[best_idx_a * 2 + 1];
    let lat_b = points_b[best_idx_b * 2];
    let lng_b = points_b[best_idx_b * 2 + 1];

    let mid = cart_a[best_idx_a].midpoint_with(&cart_b[best_idx_b]);
    let (mid_lat, mid_lng) = mid.to_lat_lng();

    let dist_to_target = haversine_distance_inline(mid_lat, mid_lng, target_lat, target_lng);
    let dist_ab = haversine_distance_inline(lat_a, lng_a, lat_b, lng_b);

    vec![
        mid_lat,
        mid_lng,
        dist_to_target,
        best_idx_a as f64,
        best_idx_b as f64,
        dist_ab,
    ]
}

/// Fast inverse square root (Quake III style) for f64.
/// One Newton-Raphson iteration gives ~22 bits of precision (~1e-7 relative error).
/// Sufficient for unit-sphere normalization in distance ranking.
#[inline(always)]
fn fast_inv_sqrt(x: f64) -> f64 {
    let half_x = 0.5 * x;
    let i = 0x5fe6eb50c7b537a9u64 - (x.to_bits() >> 1);
    let y = f64::from_bits(i);
    y * (1.5 - half_x * y * y)
}

/// Precomputed 3D Cartesian coordinates for a point
#[derive(Clone, Copy)]
struct CartesianPoint {
    x: f64,
    y: f64,
    z: f64,
}

impl CartesianPoint {
    #[inline(always)]
    fn from_lat_lng(lat: f64, lng: f64) -> Self {
        let lat_rad = to_radians(lat);
        let lng_rad = to_radians(lng);
        let cos_lat = lat_rad.cos();
        CartesianPoint {
            x: cos_lat * lng_rad.cos(),
            y: cos_lat * lng_rad.sin(),
            z: lat_rad.sin(),
        }
    }

    /// Geodesic midpoint - average then normalize back onto unit sphere
    #[inline(always)]
    fn midpoint_with(&self, other: &CartesianPoint) -> CartesianPoint {
        let x = self.x + other.x;
        let y = self.y + other.y;
        let z = self.z + other.z;
        let len_sq = x * x + y * y + z * z;
        if len_sq < 1e-20 {
            // Antipodal points - midpoint is undefined, return arbitrary point
            return CartesianPoint { x: 1.0, y: 0.0, z: 0.0 };
        }
        let inv_len = fast_inv_sqrt(len_sq);
        CartesianPoint {
            x: x * inv_len,
            y: y * inv_len,
            z: z * inv_len,
        }
    }

    /// Squared chord distance (monotonic with geodesic distance on unit sphere)
    /// chord² = 4 * sin²(θ/2) where θ is geodesic angle
    #[inline(always)]
    fn squared_chord_distance(&self, other: &CartesianPoint) -> f64 {
        let dx = self.x - other.x;
        let dy = self.y - other.y;
        let dz = self.z - other.z;
        dx * dx + dy * dy + dz * dz
    }

    /// Convert back to lat/lng
    #[inline(always)]
    fn to_lat_lng(&self) -> (f64, f64) {
        let lng = self.y.atan2(self.x);
        let hyp = (self.x * self.x + self.y * self.y).sqrt();
        let lat = self.z.atan2(hyp);
        (to_degrees(lat), to_degrees(lng))
    }
}

/// Find the top N midpoints sorted by distance to target
/// Returns flat array: [mid_lat, mid_lng, dist_to_target, idx_a, idx_b, dist_ab, ...]
/// Uses rayon to parallelize the outer loop across threads.
///
/// Adaptively selects between two strategies:
/// - **Threshold** (small N): per-thread top-N buffers with threshold pruning — fast when
///   the threshold converges quickly and prunes most pairs.
/// - **Bulk** (large N): each thread collects all metrics, single select_nth on merged
///   results — avoids compaction overhead when most pairs would pass the threshold anyway.
#[wasm_bindgen]
pub fn find_top_midpoints(
    points_a: &[f64],
    points_b: &[f64],
    target_lat: f64,
    target_lng: f64,
    limit: usize,
    min_dist_km: f64,
) -> Vec<f64> {
    let num_a = points_a.len() / 2;
    let num_b = points_b.len() / 2;

    if num_a == 0 || num_b == 0 || limit == 0 {
        return vec![];
    }

    let total_combinations = num_a * num_b;
    let use_bulk = limit >= total_combinations / 5;

    if use_bulk {
        find_top_midpoints_bulk(points_a, points_b, target_lat, target_lng, limit, min_dist_km, num_a, num_b)
    } else {
        find_top_midpoints_threshold(points_a, points_b, target_lat, target_lng, limit, min_dist_km, num_a, num_b)
    }
}

/// Bulk strategy: collect ALL metrics in parallel, single select_nth + sort.
/// Optimal when limit is a large fraction of total combinations.
fn find_top_midpoints_bulk(
    points_a: &[f64],
    points_b: &[f64],
    target_lat: f64,
    target_lng: f64,
    limit: usize,
    min_dist_km: f64,
    num_a: usize,
    num_b: usize,
) -> Vec<f64> {
    let check_min_dist = min_dist_km > 0.0;
    let min_dist_sq_chord = if check_min_dist {
        2.0 - 2.0 * (min_dist_km / EARTH_RADIUS_KM).cos()
    } else {
        0.0
    };

    let cart_a: Vec<CartesianPoint> = (0..num_a)
        .map(|i| CartesianPoint::from_lat_lng(points_a[i * 2], points_a[i * 2 + 1]))
        .collect();

    let cart_b: Vec<CartesianPoint> = (0..num_b)
        .map(|i| CartesianPoint::from_lat_lng(points_b[i * 2], points_b[i * 2 + 1]))
        .collect();

    let target_cart = CartesianPoint::from_lat_lng(target_lat, target_lng);
    let tx = target_cart.x;
    let ty = target_cart.y;
    let tz = target_cart.z;

    let cmp =
        |a: &(f64, usize, usize), b: &(f64, usize, usize)| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal);

    // Each thread collects ALL metrics for its slice — no compaction, no threshold
    let mut results: Vec<(f64, usize, usize)> = (0..num_a)
        .into_par_iter()
        .fold(
            || Vec::<(f64, usize, usize)>::with_capacity(num_b),
            |mut results, i| {
                let pa = unsafe { cart_a.get_unchecked(i) };
                let ax = pa.x;
                let ay = pa.y;
                let az = pa.z;

                if check_min_dist {
                    for j in 0..num_b {
                        let pb = unsafe { cart_b.get_unchecked(j) };
                        let dax = ax - pb.x;
                        let day = ay - pb.y;
                        let daz = az - pb.z;
                        if dax * dax + day * day + daz * daz < min_dist_sq_chord { continue; }

                        let mx = ax + pb.x;
                        let my = ay + pb.y;
                        let mz = az + pb.z;
                        let dot = mx * tx + my * ty + mz * tz;
                        let len_sq = mx * mx + my * my + mz * mz;
                        let metric = -(dot * dot.abs()) / len_sq;
                        results.push((metric, i, j));
                    }
                } else {
                    for j in 0..num_b {
                        let pb = unsafe { cart_b.get_unchecked(j) };
                        let mx = ax + pb.x;
                        let my = ay + pb.y;
                        let mz = az + pb.z;
                        let dot = mx * tx + my * ty + mz * tz;
                        let len_sq = mx * mx + my * my + mz * mz;
                        let metric = -(dot * dot.abs()) / len_sq;
                        results.push((metric, i, j));
                    }
                }

                results
            },
        )
        .reduce(
            || Vec::new(),
            |mut a, b| {
                a.extend(b);
                a
            },
        );

    // Single select_nth + sort on the full result set
    if results.len() > limit {
        results.select_nth_unstable_by(limit - 1, cmp);
        results.truncate(limit);
    }
    results.sort_by(cmp);

    // Compute actual lat/lng and distances for final results
    let mut output = Vec::with_capacity(results.len() * 6);
    for (_, idx_a, idx_b) in results {
        let lat_a = points_a[idx_a * 2];
        let lng_a = points_a[idx_a * 2 + 1];
        let lat_b = points_b[idx_b * 2];
        let lng_b = points_b[idx_b * 2 + 1];

        let mid = cart_a[idx_a].midpoint_with(&cart_b[idx_b]);
        let (mid_lat, mid_lng) = mid.to_lat_lng();

        let dist_to_target = haversine_distance_inline(mid_lat, mid_lng, target_lat, target_lng);
        let dist_ab = haversine_distance_inline(lat_a, lng_a, lat_b, lng_b);

        output.push(mid_lat);
        output.push(mid_lng);
        output.push(dist_to_target);
        output.push(idx_a as f64);
        output.push(idx_b as f64);
        output.push(dist_ab);
    }

    output
}

/// Threshold strategy: per-thread top-N with threshold pruning and batched compaction.
/// Optimal when limit is small relative to total combinations.
fn find_top_midpoints_threshold(
    points_a: &[f64],
    points_b: &[f64],
    target_lat: f64,
    target_lng: f64,
    limit: usize,
    min_dist_km: f64,
    num_a: usize,
    num_b: usize,
) -> Vec<f64> {
    let check_min_dist = min_dist_km > 0.0;
    let min_dist_sq_chord = if check_min_dist {
        2.0 - 2.0 * (min_dist_km / EARTH_RADIUS_KM).cos()
    } else {
        0.0
    };

    let cart_a: Vec<CartesianPoint> = (0..num_a)
        .map(|i| CartesianPoint::from_lat_lng(points_a[i * 2], points_a[i * 2 + 1]))
        .collect();

    let cart_b: Vec<CartesianPoint> = (0..num_b)
        .map(|i| CartesianPoint::from_lat_lng(points_b[i * 2], points_b[i * 2 + 1]))
        .collect();

    let target_cart = CartesianPoint::from_lat_lng(target_lat, target_lng);
    let tx = target_cart.x;
    let ty = target_cart.y;
    let tz = target_cart.z;

    // Top-N tracking with batched compaction for amortized performance.
    // Each rayon thread maintains its own local top-N buffer with threshold pruning,
    // then results are merged in the reduce step.
    let buffer_size = limit.max(1024).min(65536);
    let compact_at = limit + buffer_size;

    let cmp =
        |a: &(f64, usize, usize), b: &(f64, usize, usize)| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal);

    // Inner loop body extracted as a macro to avoid duplicating it for the
    // min-distance vs no-min-distance code paths.
    // Ranking metric: -dot(mid, target)² / |mid|² (lower = closer, no sqrt).
    // The threshold check uses algebraic rearrangement to avoid division:
    //   -(dot²/len_sq) < threshold  ⟺  dot² > neg_threshold * len_sq
    // Division only happens for the few pairs that pass the check.
    macro_rules! inner_loop {
        ($results:expr, $neg_threshold:expr, $i:expr, $ax:expr, $ay:expr, $az:expr,
         $pb:expr, $j:expr) => {{
            let mx = $ax + $pb.x;
            let my = $ay + $pb.y;
            let mz = $az + $pb.z;

            let dot = mx * tx + my * ty + mz * tz;
            let dot_sq = dot * dot;
            let len_sq = mx * mx + my * my + mz * mz;

            // Threshold check without division (multiply-only)
            if dot_sq > $neg_threshold * len_sq {
                // Signed metric: -dot*|dot|/len_sq preserves hemisphere.
                // Same hemisphere (dot>0) → negative score (closer to 0 = better).
                // Opposite hemisphere (dot<0) → positive score (always worse).
                let metric = -(dot * dot.abs()) / len_sq;
                $results.push((metric, $i, $j));
                if $results.len() >= compact_at {
                    $results.select_nth_unstable_by(limit - 1, |a, b| {
                        a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal)
                    });
                    $results.truncate(limit);
                    // neg_threshold = -max(metrics) ; metrics are negative so max is least negative
                    $neg_threshold = -$results.iter().map(|r| r.0).fold(f64::NEG_INFINITY, f64::max);
                }
            }
        }};
    }

    let mut results = (0..num_a)
        .into_par_iter()
        .fold(
            // neg_threshold starts at -f64::MAX so that neg_threshold * len_sq is always
            // negative, making dot² > negative always true (all pairs pass initially).
            || (Vec::<(f64, usize, usize)>::with_capacity(compact_at + 1), -f64::MAX),
            |(mut results, mut neg_threshold), i| {
                // SAFETY: i is in 0..num_a and cart_a has exactly num_a elements
                let pa = unsafe { cart_a.get_unchecked(i) };
                let ax = pa.x;
                let ay = pa.y;
                let az = pa.z;

                // Two separate loops: eliminates branch on check_min_dist
                // from the hot inner loop
                if check_min_dist {
                    for j in 0..num_b {
                        let pb = unsafe { cart_b.get_unchecked(j) };
                        let dax = ax - pb.x;
                        let day = ay - pb.y;
                        let daz = az - pb.z;
                        if dax * dax + day * day + daz * daz < min_dist_sq_chord { continue; }
                        inner_loop!(results, neg_threshold, i, ax, ay, az, pb, j);
                    }
                } else {
                    for j in 0..num_b {
                        let pb = unsafe { cart_b.get_unchecked(j) };
                        inner_loop!(results, neg_threshold, i, ax, ay, az, pb, j);
                    }
                }

                (results, neg_threshold)
            },
        )
        .reduce(
            || (Vec::new(), -f64::MAX),
            |(mut a_results, _), (b_results, _)| {
                a_results.extend(b_results);
                if a_results.len() > limit {
                    a_results.select_nth_unstable_by(limit - 1, cmp);
                    a_results.truncate(limit);
                }
                let neg_threshold = if a_results.is_empty() {
                    -f64::MAX
                } else {
                    -a_results.iter().map(|r| r.0).fold(f64::NEG_INFINITY, f64::max)
                };
                (a_results, neg_threshold)
            },
        )
        .0;

    // Final sort
    results.sort_by(cmp);
    results.truncate(limit);

    // Now compute actual lat/lng and distances only for the final results
    let mut output = Vec::with_capacity(results.len() * 6);
    for (_, idx_a, idx_b) in results {
        let lat_a = points_a[idx_a * 2];
        let lng_a = points_a[idx_a * 2 + 1];
        let lat_b = points_b[idx_b * 2];
        let lng_b = points_b[idx_b * 2 + 1];

        let mid = cart_a[idx_a].midpoint_with(&cart_b[idx_b]);
        let (mid_lat, mid_lng) = mid.to_lat_lng();

        let dist_to_target = haversine_distance_inline(mid_lat, mid_lng, target_lat, target_lng);
        let dist_ab = haversine_distance_inline(lat_a, lng_a, lat_b, lng_b);

        output.push(mid_lat);
        output.push(mid_lng);
        output.push(dist_to_target);
        output.push(idx_a as f64);
        output.push(idx_b as f64);
        output.push(dist_ab);
    }

    output
}

/// Reduction strategy: narrow A to most promising candidates, then deep-scan B.
///
/// Algorithm:
///   1. For each a in A, find the single best b in B using a division-free
///      cross-multiplication comparison.  O(|A|·|B|) with a lean inner loop.
///   2. Sort the |A| best-per-a results and keep the top N (the "reduced A").
///   3. For each a at rank r in reduced A, find the top (N − r) b's by scanning
///      all of B with threshold pruning (same algebraic trick as v1).
///      This focuses more exploration on the a's with the most promising best-b.
///   4. Merge all step-3 results, sort, and take the top N.
///   5. Post-process: compute actual coordinates and haversine distances.
///
/// Key optimisation: since a, b are unit-sphere points we decompose
///   dot(mid, target) = dot(a, target) + dot(b, target)   (precompute dot_b once)
///   |mid|²           = 2 + 2·dot(a, b)                   (just one dot product)
///   |a − b|²         = 2 − 2·dot(a, b)                   (reuses same dot_ab)
/// This eliminates the midpoint vector (mx, my, mz) from the inner loop entirely.
fn find_top_midpoints_threshold2(
    points_a: &[f64],
    points_b: &[f64],
    target_lat: f64,
    target_lng: f64,
    limit: usize,
    min_dist_km: f64,
    num_a: usize,
    num_b: usize,
) -> Vec<f64> {
    let check_min_dist = min_dist_km > 0.0;
    let min_dist_sq_chord = if check_min_dist {
        2.0 - 2.0 * (min_dist_km / EARTH_RADIUS_KM).cos()
    } else {
        0.0
    };
    // Min-dist via dot product:  |a-b|² = 2 - 2·dot_ab  <  min_dist_sq_chord
    //  ⟺  dot_ab  >  1 - min_dist_sq_chord/2
    let max_dot_ab = 1.0 - min_dist_sq_chord / 2.0;

    let cart_a: Vec<CartesianPoint> = (0..num_a)
        .map(|i| CartesianPoint::from_lat_lng(points_a[i * 2], points_a[i * 2 + 1]))
        .collect();

    let cart_b: Vec<CartesianPoint> = (0..num_b)
        .map(|i| CartesianPoint::from_lat_lng(points_b[i * 2], points_b[i * 2 + 1]))
        .collect();

    let target_cart = CartesianPoint::from_lat_lng(target_lat, target_lng);
    let tx = target_cart.x;
    let ty = target_cart.y;
    let tz = target_cart.z;

    // Precompute dot(b, target) for every b — reused in both step 1 and step 3.
    let dot_b_target: Vec<f64> = cart_b.iter()
        .map(|p| p.x * tx + p.y * ty + p.z * tz)
        .collect();

    let cmp = |a: &(f64, usize, usize), b: &(f64, usize, usize)| {
        a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal)
    };

    // ── Step 1: For each a, find the single best b (division-free) ──
    //
    // Per pair the inner loop computes only:
    //   dot_ab  = a · b            (3 muls + 2 adds)
    //   dot     = dot_a + dot_b[j] (1 add, precomputed)
    //   len_sq  = 2 + 2·dot_ab     (1 fma)
    //   s       = dot · |dot|       (1 mul + 1 abs)
    //   cross-multiply comparison   (2 muls + 1 cmp)
    let best_per_a: Vec<(f64, usize, usize)> = (0..num_a)
        .into_par_iter()
        .filter_map(|i| {
            // SAFETY: i is in 0..num_a and cart_a has exactly num_a elements
            let pa = unsafe { cart_a.get_unchecked(i) };
            let (ax, ay, az) = (pa.x, pa.y, pa.z);
            let dot_a = ax * tx + ay * ty + az * tz;

            // Sentinel: any real candidate beats NEG_INFINITY.
            // NEG_INFINITY * len_sq = -INF (for len_sq > 0), so s > -INF is always true.
            let mut best_j: usize = 0;
            let mut best_s: f64 = f64::NEG_INFINITY;
            let mut best_len_sq: f64 = 1.0;

            macro_rules! check_best {
                ($j:expr, $dot_ab:expr) => {{
                    let dot = dot_a + unsafe { *dot_b_target.get_unchecked($j) };
                    let len_sq = 2.0 + 2.0 * $dot_ab;
                    let s = dot * dot.abs();
                    if s * best_len_sq > best_s * len_sq {
                        best_j = $j;
                        best_s = s;
                        best_len_sq = len_sq;
                    }
                }};
            }

            if check_min_dist {
                for j in 0..num_b {
                    let pb = unsafe { cart_b.get_unchecked(j) };
                    let dot_ab = ax * pb.x + ay * pb.y + az * pb.z;
                    if dot_ab > max_dot_ab { continue; }
                    check_best!(j, dot_ab);
                }
            } else {
                for j in 0..num_b {
                    let pb = unsafe { cart_b.get_unchecked(j) };
                    let dot_ab = ax * pb.x + ay * pb.y + az * pb.z;
                    check_best!(j, dot_ab);
                }
            }

            if best_s > f64::NEG_INFINITY {
                Some((-best_s / best_len_sq, i, best_j))
            } else {
                None
            }
        })
        .collect();

    // ── Step 2: Sort best-per-a and keep top N → "reduced A" ──
    let mut reduced_a = best_per_a;
    reduced_a.sort_unstable_by(cmp);
    reduced_a.truncate(limit);

    if reduced_a.is_empty() {
        return vec![];
    }

    // ── Step 3: Deep-scan ALL of B for each a in reduced A ──
    //
    // Rank r gets top (limit − r) b's.  The best a's get more candidates explored.
    // Re-scans all of B, so the best b from step 1 is naturally included.
    //
    // Uses v1's algebraic threshold trick to prune bad pairs without division:
    //   dot² > neg_threshold · len_sq
    // Seeded from step 2's N-th best metric so the threshold starts tight.
    let seed_threshold = if reduced_a.len() >= limit {
        reduced_a[limit - 1].0
    } else {
        f64::MAX
    };

    let step3_results: Vec<Vec<(f64, usize, usize)>> = reduced_a
        .par_iter()
        .enumerate()
        .map(|(rank, &(_, idx_a, _))| {
            let k = limit - rank;
            // SAFETY: idx_a was produced by step 1 from 0..num_a
            let pa = unsafe { cart_a.get_unchecked(idx_a) };
            let (ax, ay, az) = (pa.x, pa.y, pa.z);
            let dot_a = ax * tx + ay * ty + az * tz;

            let buffer_size = k.max(256).min(16384);
            let compact_at = k + buffer_size;
            let mut candidates: Vec<(f64, usize)> = Vec::with_capacity(compact_at + 1);
            let mut neg_threshold = if seed_threshold < f64::MAX {
                -seed_threshold
            } else {
                -f64::MAX
            };

            macro_rules! deep_scan {
                ($j:expr, $dot_ab:expr) => {{
                    let dot = dot_a + unsafe { *dot_b_target.get_unchecked($j) };
                    let dot_sq = dot * dot;
                    let len_sq = 2.0 + 2.0 * $dot_ab;
                    if dot_sq > neg_threshold * len_sq {
                        let metric = -(dot * dot.abs()) / len_sq;
                        candidates.push((metric, $j));
                        if candidates.len() >= compact_at {
                            candidates.select_nth_unstable_by(k - 1, |a, b| {
                                a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal)
                            });
                            candidates.truncate(k);
                            neg_threshold =
                                -candidates.iter().map(|r| r.0).fold(f64::NEG_INFINITY, f64::max);
                        }
                    }
                }};
            }

            if check_min_dist {
                for j in 0..num_b {
                    let pb = unsafe { cart_b.get_unchecked(j) };
                    let dot_ab = ax * pb.x + ay * pb.y + az * pb.z;
                    if dot_ab > max_dot_ab { continue; }
                    deep_scan!(j, dot_ab);
                }
            } else {
                for j in 0..num_b {
                    let pb = unsafe { cart_b.get_unchecked(j) };
                    let dot_ab = ax * pb.x + ay * pb.y + az * pb.z;
                    deep_scan!(j, dot_ab);
                }
            }

            // Final selection
            if candidates.len() > k {
                candidates.select_nth_unstable_by(k - 1, |a, b| {
                    a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal)
                });
                candidates.truncate(k);
            }

            candidates.into_iter().map(|(m, j)| (m, idx_a, j)).collect()
        })
        .collect();

    // ── Step 4: Merge all step-3 results, sort, take top N ──
    let total: usize = step3_results.iter().map(|v| v.len()).sum();
    let mut all_results: Vec<(f64, usize, usize)> = Vec::with_capacity(total);
    for batch in step3_results {
        all_results.extend(batch);
    }
    all_results.sort_unstable_by(cmp);
    all_results.truncate(limit);

    // ── Step 5: Post-process — actual coordinates and haversine distances ──
    let mut output = Vec::with_capacity(all_results.len() * 6);
    for (_, idx_a, idx_b) in all_results {
        let lat_a = points_a[idx_a * 2];
        let lng_a = points_a[idx_a * 2 + 1];
        let lat_b = points_b[idx_b * 2];
        let lng_b = points_b[idx_b * 2 + 1];

        let mid = cart_a[idx_a].midpoint_with(&cart_b[idx_b]);
        let (mid_lat, mid_lng) = mid.to_lat_lng();

        let dist_to_target = haversine_distance_inline(mid_lat, mid_lng, target_lat, target_lng);
        let dist_ab = haversine_distance_inline(lat_a, lng_a, lat_b, lng_b);

        output.push(mid_lat);
        output.push(mid_lng);
        output.push(dist_to_target);
        output.push(idx_a as f64);
        output.push(idx_b as f64);
        output.push(dist_ab);
    }

    output
}

/// Inline haversine distance calculation
#[inline(always)]
fn haversine_distance_inline(lat1: f64, lng1: f64, lat2: f64, lng2: f64) -> f64 {
    let lat1_rad = to_radians(lat1);
    let lat2_rad = to_radians(lat2);
    let delta_lat = to_radians(lat2 - lat1);
    let delta_lng = to_radians(lng2 - lng1);

    let a = (delta_lat * 0.5).sin().powi(2)
        + lat1_rad.cos() * lat2_rad.cos() * (delta_lng * 0.5).sin().powi(2);
    let c = 2.0 * a.sqrt().asin();

    EARTH_RADIUS_KM * c
}

/// Calculate all midpoints between two point lists (no target, just compute midpoints)
/// Returns flat array: [mid_lat, mid_lng, idx_a, idx_b, dist_ab, ...]
/// Uses Cartesian precomputation and Rayon parallelism for performance.
#[wasm_bindgen]
pub fn compute_all_midpoints(
    points_a: &[f64],
    points_b: &[f64],
) -> Vec<f64> {
    let num_a = points_a.len() / 2;
    let num_b = points_b.len() / 2;

    if num_a == 0 || num_b == 0 {
        return vec![];
    }

    // Precompute Cartesian coordinates for all points
    let cart_a: Vec<CartesianPoint> = (0..num_a)
        .map(|i| CartesianPoint::from_lat_lng(points_a[i * 2], points_a[i * 2 + 1]))
        .collect();

    let cart_b: Vec<CartesianPoint> = (0..num_b)
        .map(|i| CartesianPoint::from_lat_lng(points_b[i * 2], points_b[i * 2 + 1]))
        .collect();

    // Parallel: each thread computes its slice of A points, then flatten
    (0..num_a)
        .into_par_iter()
        .fold(
            || Vec::<f64>::with_capacity(num_b * 5),
            |mut chunk, i| {
                let pa = &cart_a[i];
                for j in 0..num_b {
                    let pb = &cart_b[j];
                    let mid = pa.midpoint_with(pb);
                    let (mid_lat, mid_lng) = mid.to_lat_lng();
                    let dist_ab = haversine_distance_inline(
                        points_a[i * 2], points_a[i * 2 + 1],
                        points_b[j * 2], points_b[j * 2 + 1],
                    );
                    chunk.push(mid_lat);
                    chunk.push(mid_lng);
                    chunk.push(i as f64);
                    chunk.push(j as f64);
                    chunk.push(dist_ab);
                }
                chunk
            },
        )
        .reduce(
            || Vec::new(),
            |mut a, b| {
                a.extend(b);
                a
            },
        )
}

// ============================================================================
// Closest Distance (batch)
// ============================================================================

/// Distance from a point to a great-circle arc segment, clamped to [start, end].
/// All inputs in radians. Returns distance in km.
///
/// Pure 3D vector math (project onto the segment's great-circle plane, clamp
/// to the arc) — mirrors the JS `getDistanceToLineSegment`. The classic
/// bearing-based cross-track formula it replaces degenerates at the poles and
/// its acos can go NaN for near-antipodal endpoints (pole-to-pole targets).
#[inline(always)]
fn distance_to_line_segment_rad(
    p_lat: f64, p_lng: f64,
    s_lat: f64, s_lng: f64,
    e_lat: f64, e_lng: f64,
) -> f64 {
    #[inline(always)]
    fn to_vec(lat: f64, lng: f64) -> [f64; 3] {
        [lat.cos() * lng.cos(), lat.cos() * lng.sin(), lat.sin()]
    }
    #[inline(always)]
    fn cross(a: &[f64; 3], b: &[f64; 3]) -> [f64; 3] {
        [
            a[1] * b[2] - a[2] * b[1],
            a[2] * b[0] - a[0] * b[2],
            a[0] * b[1] - a[1] * b[0],
        ]
    }
    #[inline(always)]
    fn dot(a: &[f64; 3], b: &[f64; 3]) -> f64 {
        a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
    }
    #[inline(always)]
    fn norm(a: &[f64; 3]) -> f64 {
        dot(a, a).sqrt()
    }
    /// Angle between unit vectors — atan2-based, stable at 0 and π.
    #[inline(always)]
    fn angle(a: &[f64; 3], b: &[f64; 3]) -> f64 {
        norm(&cross(a, b)).atan2(dot(a, b))
    }

    let a = to_vec(s_lat, s_lng);
    let b = to_vec(e_lat, e_lng);
    let p = to_vec(p_lat, p_lng);

    let d_ab = angle(&a, &b);
    // Degenerate: start == end → point target
    if d_ab < 1e-12 {
        return angle(&a, &p) * EARTH_RADIUS_KM;
    }

    // Great-circle plane normal; exactly-antipodal endpoints leave the circle
    // undefined — pick a deterministic plane (same fallback as the JS side).
    let mut n = cross(&a, &b);
    let mut n_len = norm(&n);
    if n_len < 1e-12 {
        let k = if a[2].abs() < 0.99 { [0.0, 0.0, 1.0] } else { [1.0, 0.0, 0.0] };
        n = cross(&a, &k);
        n_len = norm(&n);
    }
    let n_hat = [n[0] / n_len, n[1] / n_len, n[2] / n_len];

    // Project P onto the plane → nearest point on the FULL circle.
    let h = dot(&p, &n_hat);
    let q = [p[0] - h * n_hat[0], p[1] - h * n_hat[1], p[2] - h * n_hat[2]];
    let q_len = norm(&q);
    if q_len < 1e-12 {
        // P is the circle's pole: every circle point is exactly 90° away.
        return std::f64::consts::FRAC_PI_2 * EARTH_RADIUS_KM;
    }
    let q_hat = [q[0] / q_len, q[1] / q_len, q[2] / q_len];

    // On the arc iff the on-circle angles A→Q→B add up to A→B.
    if angle(&a, &q_hat) + angle(&q_hat, &b) <= d_ab + 1e-9 {
        return angle(&p, &q_hat) * EARTH_RADIUS_KM;
    }

    // Projection outside the segment — nearer endpoint.
    (angle(&p, &a).min(angle(&p, &b))) * EARTH_RADIUS_KM
}

/// Batch closest-distance computation.
/// points: flat [lat, lng, ...] — the source points
/// targets: flat [lat, lng, ...] — the target centers
/// target_line_ends: flat [lat, lng, ...] — line end coords (NaN if no line end)
/// mode: 0=point, 1=line, 2=circle
/// circle_radius_km: radius for circle mode
/// Returns flat [distance, matchedTargetIndex, ...] — 2 values per point
#[wasm_bindgen]
pub fn find_closest_distances(
    points: &[f64],
    targets: &[f64],
    target_line_ends: &[f64],
    mode: u8,
    circle_radius_km: f64,
) -> Vec<f64> {
    let num_points = points.len() / 2;
    let num_targets = targets.len() / 2;

    if num_points == 0 || num_targets == 0 {
        return vec![];
    }

    // Pre-convert all coordinates to radians for line mode
    struct TargetData {
        lat: f64,
        lng: f64,
        line_end_lat: f64,
        line_end_lng: f64,
        has_line_end: bool,
    }

    let target_data: Vec<TargetData> = (0..num_targets).map(|i| {
        let lat = to_radians(targets[i * 2]);
        let lng = to_radians(targets[i * 2 + 1]);
        let le_lat_raw = target_line_ends[i * 2];
        let le_lng_raw = target_line_ends[i * 2 + 1];
        let has_line_end = !le_lat_raw.is_nan() && !le_lng_raw.is_nan();
        TargetData {
            lat,
            lng,
            line_end_lat: if has_line_end { to_radians(le_lat_raw) } else { 0.0 },
            line_end_lng: if has_line_end { to_radians(le_lng_raw) } else { 0.0 },
            has_line_end,
        }
    }).collect();

    // Pre-convert points to radians (for line mode) and degrees (for haversine)
    struct PointData {
        lat_deg: f64,
        lng_deg: f64,
        lat_rad: f64,
        lng_rad: f64,
    }

    let point_data: Vec<PointData> = (0..num_points).map(|i| {
        let lat_deg = points[i * 2];
        let lng_deg = points[i * 2 + 1];
        PointData {
            lat_deg,
            lng_deg,
            lat_rad: to_radians(lat_deg),
            lng_rad: to_radians(lng_deg),
        }
    }).collect();

    // Also store target degrees for haversine calls
    let target_deg: Vec<(f64, f64)> = (0..num_targets).map(|i| {
        (targets[i * 2], targets[i * 2 + 1])
    }).collect();

    let results: Vec<(f64, usize)> = (0..num_points)
        .into_par_iter()
        .map(|i| {
            let p = &point_data[i];
            let mut best_dist = f64::MAX;
            let mut best_idx: usize = 0;

            for j in 0..num_targets {
                let dist = match mode {
                    1 => {
                        // Line mode
                        let t = &target_data[j];
                        if t.has_line_end {
                            distance_to_line_segment_rad(
                                p.lat_rad, p.lng_rad,
                                t.lat, t.lng,
                                t.line_end_lat, t.line_end_lng,
                            )
                        } else {
                            // No line end → point distance
                            haversine_distance_inline(
                                p.lat_deg, p.lng_deg,
                                target_deg[j].0, target_deg[j].1,
                            )
                        }
                    }
                    2 => {
                        // Circle mode
                        let d = haversine_distance_inline(
                            p.lat_deg, p.lng_deg,
                            target_deg[j].0, target_deg[j].1,
                        );
                        (d - circle_radius_km).abs()
                    }
                    _ => {
                        // Point mode (0 or default)
                        haversine_distance_inline(
                            p.lat_deg, p.lng_deg,
                            target_deg[j].0, target_deg[j].1,
                        )
                    }
                };

                if dist < best_dist {
                    best_dist = dist;
                    best_idx = j;
                }
            }

            (best_dist, best_idx)
        })
        .collect();

    // Flatten to output
    let mut output = Vec::with_capacity(num_points * 2);
    for (dist, idx) in results {
        output.push(dist);
        output.push(idx as f64);
    }
    output
}

// ============================================================================
// Contour Generation + Polygon Union
// ============================================================================

/// Generate merged contour features for multiple source points.
/// Returns serialized Vec<ContourFeature> via serde-wasm-bindgen.
///
/// Each threshold is processed in parallel with rayon. For each threshold,
/// individual "egg" contours per source are generated using the ECEF doubling-map,
/// then overlapping closed polygons are merged via geo::BooleanOps::union().
#[wasm_bindgen]
pub fn generate_merged_contours(
    sources: &[f64],    // flat [lat, lng, ...] for N sources
    target_lat: f64,
    target_lng: f64,
    thresholds: &[f64], // distance thresholds in km
    num_points: u32,     // angular resolution (e.g. 360)
) -> JsValue {
    let result = contours::generate_merged_contours_impl(
        sources, target_lat, target_lng, thresholds, num_points,
    );
    serde_wasm_bindgen::to_value(&result).unwrap_or(JsValue::NULL)
}

// ============================================================================
// Spherical Voronoi
// ============================================================================

/// Compute spherical Voronoi diagram for a set of points.
/// Input: flat array [lat, lng, set_id, lat, lng, set_id, ...]
/// Returns flat Float64Array for zero-copy transfer:
/// [num_cells, point_index, set_id, num_coords, lng0, lat0, ..., num_neighbors, n0, n1, ..., ...]
#[wasm_bindgen]
pub fn compute_voronoi(
    points: &[f64],
) -> js_sys::Float64Array {
    let result = voronoi::compute_spherical_voronoi(points);
    let arr = js_sys::Float64Array::new_with_length(result.len() as u32);
    arr.copy_from(&result);
    arr
}
