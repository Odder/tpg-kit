use rayon::prelude::*;
use serde::Serialize;

use geo::BooleanOps;
use geo::Coord;
use geo::LineString as GeoLineString;
use geo::MultiPolygon;
use geo::Polygon as GeoPolygon;

const EARTH_RADIUS_KM: f64 = 6371.0;
const DEG_TO_RAD: f64 = std::f64::consts::PI / 180.0;
const RAD_TO_DEG: f64 = 180.0 / std::f64::consts::PI;
/// Quarter circumference — beyond this, the doubled geodesic wraps past A's antipode
const MAX_AM_ANGULAR: f64 = 10007.0 / EARTH_RADIUS_KM;

#[derive(Serialize)]
pub struct ContourFeature {
    pub coords: Vec<[f64; 2]>,           // [lng, lat] pairs — exterior ring
    pub holes: Vec<Vec<[f64; 2]>>,       // interior rings (holes)
    pub threshold: f64,
    pub color: String,
    pub label: String,
    pub closed: bool,
}

// ─── Color / label helpers ──────────────────────────────────────────

/// Map a distance (km) to a green→yellow→orange→red hex color
fn contour_color(dist_km: f64) -> String {
    let t = (dist_km / 10000.0).clamp(0.0, 1.0);
    let stops: [[f64; 3]; 4] = [
        [0x22 as f64, 0xc5 as f64, 0x5e as f64], // green
        [0xea as f64, 0xb3 as f64, 0x08 as f64], // yellow
        [0xf9 as f64, 0x73 as f64, 0x16 as f64], // orange
        [0xef as f64, 0x44 as f64, 0x44 as f64], // red
    ];
    let scaled = t * (stops.len() - 1) as f64;
    let i = (scaled.floor() as usize).min(stops.len() - 2);
    let f = scaled - i as f64;
    let r = (stops[i][0] + f * (stops[i + 1][0] - stops[i][0])).round() as u8;
    let g = (stops[i][1] + f * (stops[i + 1][1] - stops[i][1])).round() as u8;
    let b = (stops[i][2] + f * (stops[i + 1][2] - stops[i][2])).round() as u8;
    format!("#{:02x}{:02x}{:02x}", r, g, b)
}

fn contour_label(threshold: f64) -> String {
    if threshold >= 1000.0 {
        let k = threshold / 1000.0;
        if (k - k.floor()).abs() < 0.001 {
            format!("{}k km", k as u64)
        } else {
            format!("{:.1}k km", k)
        }
    } else {
        format!("{} km", threshold as u64)
    }
}

// ─── Contour generation (ECEF doubling-map) ─────────────────────────

/// Generate contour points for one source at one threshold.
/// Returns (segments, had_antipodal_break).
fn generate_contour_segments(
    source_lat: f64,
    source_lng: f64,
    target_lat: f64,
    target_lng: f64,
    threshold: f64,
    num_points: u32,
) -> (Vec<Vec<[f64; 2]>>, bool) {
    // Precompute A (source) as ECEF unit vector
    let phi_a = source_lat * DEG_TO_RAD;
    let lam_a = source_lng * DEG_TO_RAD;
    let cos_phi_a = phi_a.cos();
    let ax = cos_phi_a * lam_a.cos();
    let ay = cos_phi_a * lam_a.sin();
    let az = phi_a.sin();

    // Precompute T (target) as ECEF unit vector + local frame
    let phi_t = target_lat * DEG_TO_RAD;
    let lam_t = target_lng * DEG_TO_RAD;
    let cos_phi_t = phi_t.cos();
    let sin_phi_t = phi_t.sin();
    let cos_lam_t = lam_t.cos();
    let sin_lam_t = lam_t.sin();

    let tx = cos_phi_t * cos_lam_t;
    let ty = cos_phi_t * sin_lam_t;
    let tz = sin_phi_t;

    // North unit vector at T (direction of increasing latitude)
    let nx = -sin_phi_t * cos_lam_t;
    let ny = -sin_phi_t * sin_lam_t;
    let nz = cos_phi_t;

    // East unit vector at T (direction of increasing longitude)
    let ex = -sin_lam_t;
    let ey = cos_lam_t;
    // ez = 0

    let angle_step = 2.0 * std::f64::consts::PI / num_points as f64;

    // Angular radius of the small circle around T
    let delta = threshold / EARTH_RADIUS_KM;
    let cos_delta = delta.cos();
    let sin_delta = delta.sin();

    let cos_max = MAX_AM_ANGULAR.cos();

    let mut segments: Vec<Vec<[f64; 2]>> = Vec::new();
    let mut current: Vec<[f64; 2]> = Vec::with_capacity(num_points as usize + 1);
    let mut had_antipodal_break = false;

    for i in 0..=num_points {
        let alpha = i as f64 * angle_step;
        let cos_alpha = alpha.cos();
        let sin_alpha = alpha.sin();

        // M = cos(δ)·T + sin(δ)·(cos(α)·N + sin(α)·E)
        let dx = cos_alpha * nx + sin_alpha * ex;
        let dy = cos_alpha * ny + sin_alpha * ey;
        let dz = cos_alpha * nz; // + sin_alpha * 0
        let mx = cos_delta * tx + sin_delta * dx;
        let my = cos_delta * ty + sin_delta * dy;
        let mz = cos_delta * tz + sin_delta * dz;

        // dot = A · M = cos(angular distance A↔M)
        let dot = ax * mx + ay * my + az * mz;

        // Skip if M is past quarter-circumference from A
        if dot < cos_max {
            if current.len() >= 2 {
                segments.push(std::mem::take(&mut current));
            } else {
                current.clear();
            }
            had_antipodal_break = true;
            continue;
        }

        // B = 2(A·M)·M − A  (the doubling map)
        let k = 2.0 * dot;
        let bx = k * mx - ax;
        let by = k * my - ay;
        let bz = k * mz - az;

        let b_lat = bz.clamp(-1.0, 1.0).asin() * RAD_TO_DEG;
        let b_lng = by.atan2(bx) * RAD_TO_DEG;

        // Break if consecutive B points jump too far in longitude
        if let Some(prev) = current.last() {
            let mut d_lng = (b_lng - prev[0]).abs();
            if d_lng > 180.0 {
                d_lng = 360.0 - d_lng;
            }
            if d_lng > 90.0 {
                if current.len() >= 2 {
                    segments.push(std::mem::take(&mut current));
                } else {
                    current.clear();
                }
            }
        }

        current.push([b_lng, b_lat]);
    }

    if current.len() >= 2 {
        segments.push(current);
    }

    // For a complete closed loop (no antipodal break), ensure the curve closes
    if !had_antipodal_break && segments.len() == 1 && segments[0].len() >= 3 {
        let first = segments[0][0];
        segments[0].push(first);
    }

    (segments, had_antipodal_break)
}

// ─── Antimeridian splitting ─────────────────────────────────────────

/// Unwrap longitudes to be continuous, split at ±180° boundaries, normalize.
/// NOTE: This is a line-string splitter — not used for contour output.
/// Contour rings use `normalize_ring` instead (no splitting needed).
#[allow(dead_code)]
fn split_at_antimeridian(points: &[[f64; 2]]) -> Vec<Vec<[f64; 2]>> {
    if points.len() < 2 {
        return vec![points.to_vec()];
    }

    // Step 1: Unwrap longitudes to be continuous
    let mut unwrapped: Vec<[f64; 2]> = Vec::with_capacity(points.len());
    unwrapped.push(points[0]);
    let mut offset = 0.0_f64;
    for i in 1..points.len() {
        let prev_lng = unwrapped[i - 1][0];
        let mut curr_lng = points[i][0] + offset;
        let diff = curr_lng - prev_lng;
        if diff.is_finite() && diff.abs() > 180.0 {
            let shift = (diff / 360.0).round() * 360.0;
            curr_lng -= shift;
            offset -= shift;
        }
        unwrapped.push([curr_lng, points[i][1]]);
    }

    // Step 2: Split at every ±180° boundary in unwrapped space
    let mut segments: Vec<Vec<[f64; 2]>> = Vec::new();
    let mut current: Vec<[f64; 2]> = vec![unwrapped[0]];

    for i in 1..unwrapped.len() {
        let prev_lng = unwrapped[i - 1][0];
        let curr_lng = unwrapped[i][0];
        let prev_lat = unwrapped[i - 1][1];
        let curr_lat = unwrapped[i][1];

        let lo = prev_lng.min(curr_lng);
        let hi = prev_lng.max(curr_lng);

        // Find the first odd multiple of 180 strictly inside (lo, hi)
        let k_min = ((lo / 180.0 - 1.0) / 2.0).ceil() as i64;
        let boundary = (2 * k_min + 1) as f64 * 180.0;

        if boundary > lo + 0.0001 && boundary < hi - 0.0001 {
            // Interpolate crossing
            let t = (boundary - prev_lng) / (curr_lng - prev_lng);
            let cross_lat = prev_lat + t * (curr_lat - prev_lat);

            current.push([boundary, cross_lat]);
            segments.push(std::mem::take(&mut current));
            current = vec![[boundary, cross_lat]];
        }

        current.push([curr_lng, curr_lat]);
    }

    if !current.is_empty() {
        segments.push(current);
    }

    // Step 3: Normalize each segment's longitudes to [-180, 180]
    segments
        .iter()
        .map(|seg| {
            if seg.is_empty() {
                return seg.clone();
            }
            let mid_idx = seg.len() / 2;
            let ref_lng = seg[mid_idx][0];
            let shift = (ref_lng / 360.0).round() * 360.0;
            seg.iter()
                .map(|[lng, lat]| {
                    let mut norm = lng - shift;
                    if norm < -180.0 {
                        norm = -180.0;
                    }
                    if norm > 180.0 {
                        norm = 180.0;
                    }
                    [norm, *lat]
                })
                .collect()
        })
        .collect()
}

/// Unwrap longitudes within a ring so they are continuous (no ±360 jumps).
/// After unwrapping, consecutive points differ by at most 180° in longitude.
/// Coordinates may fall outside [-180, 180].
fn unwrap_ring(ring: &mut Vec<[f64; 2]>) {
    for i in 1..ring.len() {
        if !ring[i][0].is_finite() || !ring[i - 1][0].is_finite() {
            continue;
        }
        let diff = ring[i][0] - ring[i - 1][0];
        if diff.abs() > 180.0 {
            ring[i][0] -= (diff / 360.0).round() * 360.0;
        }
    }
}

/// Normalize all points in a set of rings to be within ±180° of a center
/// longitude. This puts all rings into a common coordinate space centered
/// on the target, preventing the antimeridian from cutting through contours
/// during planar polygon union.
fn center_rings(rings: &mut [Vec<[f64; 2]>], center_lng: f64) {
    if !center_lng.is_finite() {
        return;
    }
    for ring in rings.iter_mut() {
        for pt in ring.iter_mut() {
            if !pt[0].is_finite() {
                continue;
            }
            let diff = pt[0] - center_lng;
            if diff.abs() > 180.0 {
                pt[0] -= (diff / 360.0).round() * 360.0;
            }
        }
    }
}

// ─── Ring normalization ─────────────────────────────────────────────

/// Normalize a continuous (unwrapped) ring by shifting all longitudes
/// by a multiple of 360° so the ring is roughly centered.
/// Coordinates may remain outside [-180, 180] — MapLibre handles wrapping.
fn normalize_ring(ring: &[[f64; 2]]) -> Vec<[f64; 2]> {
    if ring.is_empty() {
        return vec![];
    }
    // Use the mean longitude to decide the shift
    let sum_lng: f64 = ring.iter().map(|p| p[0]).sum();
    let mean_lng = sum_lng / ring.len() as f64;
    let shift = (mean_lng / 360.0).round() * 360.0;
    ring.iter()
        .map(|[lng, lat]| [lng - shift, *lat])
        .collect()
}

// ─── Polygon helpers ────────────────────────────────────────────────

fn is_closed(coords: &[[f64; 2]]) -> bool {
    if coords.len() < 4 {
        return false;
    }
    let first = coords[0];
    let last = coords[coords.len() - 1];
    (first[0] - last[0]).abs() < 0.001 && (first[1] - last[1]).abs() < 0.001
}

/// Compute the signed area of a ring using the shoelace formula.
/// Positive = CCW, Negative = CW (in standard 2D math convention where y points up).
fn signed_area(ring: &[[f64; 2]]) -> f64 {
    let n = ring.len();
    if n < 3 {
        return 0.0;
    }
    let mut area = 0.0;
    for i in 0..n {
        let j = (i + 1) % n;
        // x = lng, y = lat
        area += ring[i][0] * ring[j][1];
        area -= ring[j][0] * ring[i][1];
    }
    area * 0.5
}

/// Ensure a closed ring is wound counter-clockwise.
/// The geo crate's BooleanOps requires exterior rings to be CCW.
fn make_ccw(ring: &Vec<[f64; 2]>) -> Vec<[f64; 2]> {
    if signed_area(ring) < 0.0 {
        // Ring is CW — reverse to make CCW
        let mut ccw = ring.clone();
        ccw.reverse();
        ccw
    } else {
        ring.clone()
    }
}

// ─── Self-intersection detection ────────────────────────────────────

/// 2D cross product of vectors (b-a) × (c-a)
#[inline]
fn cross2d(a: &[f64; 2], b: &[f64; 2], c: &[f64; 2]) -> f64 {
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
}

/// Check if segments (p1→p2) and (p3→p4) properly cross each other
/// (not just touch at endpoints).
#[inline]
fn segments_cross(p1: &[f64; 2], p2: &[f64; 2], p3: &[f64; 2], p4: &[f64; 2]) -> bool {
    let d1 = cross2d(p3, p4, p1);
    let d2 = cross2d(p3, p4, p2);
    let d3 = cross2d(p1, p2, p3);
    let d4 = cross2d(p1, p2, p4);
    // Segments cross iff the endpoints of each are on opposite sides of the other
    ((d1 > 0.0 && d2 < 0.0) || (d1 < 0.0 && d2 > 0.0))
        && ((d3 > 0.0 && d4 < 0.0) || (d3 < 0.0 && d4 > 0.0))
}

/// Check if a closed ring is "simple" (no self-intersections).
/// Self-intersecting rings (bowtie/figure-8 shapes) produce garbage
/// when passed to geo::BooleanOps::union().
fn is_simple_ring(ring: &[[f64; 2]]) -> bool {
    let n = ring.len();
    if n < 4 {
        return false;
    }
    // n-1 edges: edge i goes from ring[i] to ring[i+1]
    let edges = n - 1;
    for i in 0..edges {
        // Only check non-adjacent edges (skip i+1 which shares a vertex)
        for j in (i + 2)..edges {
            // For a closed ring, the first and last edges are adjacent — skip
            if i == 0 && j == edges - 1 {
                continue;
            }
            if segments_cross(&ring[i], &ring[i + 1], &ring[j], &ring[j + 1]) {
                return false;
            }
        }
    }
    true
}

// ─── Polygon union ──────────────────────────────────────────────────

/// Convert a ring of [lng, lat] points into a geo::Polygon with CCW winding.
fn ring_to_geo_polygon(ring: &Vec<[f64; 2]>) -> GeoPolygon<f64> {
    let ccw_ring = make_ccw(ring);
    let line_string = GeoLineString::new(
        ccw_ring
            .iter()
            .map(|[lng, lat]| Coord { x: *lng, y: *lat })
            .collect(),
    );
    GeoPolygon::new(line_string, vec![])
}

/// A polygon from the union: exterior ring + optional hole rings.
struct PolygonRings {
    exterior: Vec<[f64; 2]>,
    holes: Vec<Vec<[f64; 2]>>,
}

/// Extract polygons (exterior + holes) from a MultiPolygon result.
fn extract_polygons(mp: &MultiPolygon<f64>) -> Vec<PolygonRings> {
    let mut output: Vec<PolygonRings> = Vec::new();
    for poly in &mp.0 {
        let outer: Vec<[f64; 2]> = poly.exterior().coords().map(|c| [c.x, c.y]).collect();
        if outer.len() < 2 {
            continue;
        }
        let holes: Vec<Vec<[f64; 2]>> = poly
            .interiors()
            .iter()
            .map(|hole| hole.coords().map(|c| [c.x, c.y]).collect())
            .filter(|h: &Vec<[f64; 2]>| h.len() >= 2)
            .collect();
        output.push(PolygonRings { exterior: outer, holes });
    }
    output
}

/// Union multiple closed polygon rings using the geo crate's BooleanOps.
///
/// Uses balanced tree reduction: pairwise union at each level so every
/// operand is a valid non-overlapping MultiPolygon. O(N · log(k)) total
/// where k = number of rings, N = points per ring.
///
/// Returns polygons with their holes preserved (not flattened).
fn union_polygons(rings: &[Vec<[f64; 2]>]) -> Option<Vec<PolygonRings>> {
    if rings.is_empty() {
        return None;
    }
    if rings.len() == 1 {
        return Some(vec![PolygonRings {
            exterior: make_ccw(&rings[0]),
            holes: vec![],
        }]);
    }

    // Start with each polygon as its own valid MultiPolygon
    let mut current: Vec<MultiPolygon<f64>> = rings
        .iter()
        .map(|ring| MultiPolygon::new(vec![ring_to_geo_polygon(ring)]))
        .collect();

    // Tree reduction: pairwise union until one result remains
    // Each level halves the count; each union's operands are valid (non-overlapping)
    while current.len() > 1 {
        let mut next = Vec::with_capacity((current.len() + 1) / 2);
        let mut i = 0;
        while i + 1 < current.len() {
            next.push(current[i].union(&current[i + 1]));
            i += 2;
        }
        // Odd one out — carry forward unchanged
        if i < current.len() {
            let last = std::mem::replace(&mut current[i], MultiPolygon::new(vec![]));
            next.push(last);
        }
        current = next;
    }

    current
        .into_iter()
        .next()
        .map(|mp| extract_polygons(&mp))
}

// ─── Main entry point ───────────────────────────────────────────────

/// Process one threshold: generate contours for all sources, union closed ones.
///
/// Contour rings are unwrapped and centered around the target longitude before
/// union so that the planar BooleanOps don't break at the antimeridian.
/// Splitting back to [-180, 180] happens only after the union.
fn process_threshold(
    sources: &[(f64, f64)],
    target_lat: f64,
    target_lng: f64,
    threshold: f64,
    num_points: u32,
) -> Vec<ContourFeature> {
    let color = contour_color(threshold);
    let label = contour_label(threshold);

    let mut all_rings: Vec<Vec<[f64; 2]>> = Vec::new();

    for &(src_lat, src_lng) in sources {
        let (segments, _) = generate_contour_segments(
            src_lat, src_lng, target_lat, target_lng, threshold, num_points,
        );

        // Merge all segments from this source into one contour by connecting
        // across gaps (the gaps are antipodal/degenerate zones we cut out).
        let mut contour: Vec<[f64; 2]> = Vec::new();
        for seg in segments {
            contour.extend(seg);
        }
        if contour.len() < 3 {
            continue;
        }

        // Close the contour by connecting the last point back to the first
        if !is_closed(&contour) {
            let first = contour[0];
            contour.push(first);
        }

        // Unwrap longitudes to be continuous within this ring.
        // Coordinates may go outside [-180, 180] — that's intentional.
        unwrap_ring(&mut contour);

        all_rings.push(contour);
    }

    if all_rings.is_empty() {
        return Vec::new();
    }

    // Normalize all rings to be centered around the target longitude.
    // This prevents the antimeridian (±180°) from cutting through contour
    // polygons during the planar union operation.
    center_rings(&mut all_rings, target_lng);

    // Classify rings into simple (union-safe) and complex (self-intersecting)
    let mut simple_rings: Vec<Vec<[f64; 2]>> = Vec::new();
    let mut complex_rings: Vec<Vec<[f64; 2]>> = Vec::new();

    for ring in all_rings {
        if is_closed(&ring) && is_simple_ring(&ring) {
            simple_rings.push(ring);
        } else if is_closed(&ring) {
            complex_rings.push(ring);
        }
    }

    // Union only simple (non-self-intersecting) closed polygons
    let mut union_output: Vec<PolygonRings> = Vec::new();

    if simple_rings.len() > 1 {
        match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            union_polygons(&simple_rings)
        })) {
            Ok(Some(polys)) => {
                union_output = polys;
            }
            _ => {
                // Union failed — fall back to individual polygon outlines
                for ring in &simple_rings {
                    union_output.push(PolygonRings {
                        exterior: make_ccw(ring),
                        holes: vec![],
                    });
                }
            }
        }
    } else if simple_rings.len() == 1 {
        union_output.push(PolygonRings {
            exterior: make_ccw(&simple_rings[0]),
            holes: vec![],
        });
    }

    // Normalize rings for GeoJSON output.
    // Don't split at the antimeridian — keep rings continuous and let
    // MapLibre handle wrapping. All rings of a polygon share the same
    // shift so holes align with their exterior.
    let mut features: Vec<ContourFeature> = Vec::new();

    for poly in union_output {
        let exterior = normalize_ring(&poly.exterior);
        let holes: Vec<Vec<[f64; 2]>> = poly
            .holes
            .iter()
            .map(|h| normalize_ring(h))
            .collect();
        let ring_closed = is_closed(&exterior);
        features.push(ContourFeature {
            coords: exterior,
            holes,
            threshold,
            color: color.clone(),
            label: label.clone(),
            closed: ring_closed,
        });
    }

    // Self-intersecting rings — render individually (no union, no holes)
    for ring in complex_rings {
        let normalized = normalize_ring(&ring);
        let ring_closed = is_closed(&normalized);
        features.push(ContourFeature {
            coords: normalized,
            holes: vec![],
            threshold,
            color: color.clone(),
            label: label.clone(),
            closed: ring_closed,
        });
    }

    features
}

/// Generate merged contour features for multiple sources.
/// Each threshold is processed in parallel with rayon.
pub fn generate_merged_contours_impl(
    sources: &[f64],    // flat [lat, lng, ...] for N sources
    target_lat: f64,
    target_lng: f64,
    thresholds: &[f64], // distance thresholds in km
    num_points: u32,     // angular resolution (e.g. 360)
) -> Vec<ContourFeature> {
    // Parse sources from flat array
    let source_count = sources.len() / 2;
    let source_pairs: Vec<(f64, f64)> = (0..source_count)
        .map(|i| (sources[i * 2], sources[i * 2 + 1]))
        .collect();

    if source_pairs.is_empty() || thresholds.is_empty() {
        return Vec::new();
    }

    // Single source fast path — no union needed
    if source_pairs.len() == 1 {
        let (src_lat, src_lng) = source_pairs[0];
        return thresholds
            .iter()
            .flat_map(|&threshold| {
                let color = contour_color(threshold);
                let label = contour_label(threshold);
                let (segments, _) = generate_contour_segments(
                    src_lat, src_lng, target_lat, target_lng, threshold, num_points,
                );

                // Merge all segments into one contour, connecting across gaps
                let mut contour: Vec<[f64; 2]> = Vec::new();
                for seg in segments {
                    contour.extend(seg);
                }
                if contour.len() < 3 {
                    return Vec::new();
                }
                if !is_closed(&contour) {
                    let first = contour[0];
                    contour.push(first);
                }

                // Unwrap longitudes so the ring is continuous, then normalize
                unwrap_ring(&mut contour);
                let normalized = normalize_ring(&contour);
                let closed = is_closed(&normalized);
                vec![ContourFeature {
                    coords: normalized,
                    holes: vec![],
                    threshold,
                    color: color.clone(),
                    label: label.clone(),
                    closed,
                }]
            })
            .collect();
    }

    // Multi-source: process each threshold in parallel with rayon
    thresholds
        .par_iter()
        .flat_map(|&threshold| {
            process_threshold(&source_pairs, target_lat, target_lng, threshold, num_points)
        })
        .collect()
}
