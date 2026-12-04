use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};

const DEG_TO_RAD: f64 = std::f64::consts::PI / 180.0;
const RAD_TO_DEG: f64 = 180.0 / std::f64::consts::PI;

/// Minimum elevation above a face plane for a point to be considered visible.
/// Face normals are normalized, so this is in true (unit-sphere) units: a point
/// `s` radians from a face rises ~s²/8 above its plane — 1e-13 keeps points
/// ~10 m apart insertable while absorbing floating-point noise.
const VISIBILITY_EPS: f64 = 1e-13;

// ============================================================================
// FxHash — fast non-cryptographic hasher for integer keys (replaces SipHash)
// ============================================================================

struct FxHasher {
    hash: u64,
}

impl Default for FxHasher {
    fn default() -> Self {
        FxHasher { hash: 0 }
    }
}

impl FxHasher {
    #[inline]
    fn add(&mut self, word: u64) {
        self.hash = (self.hash.rotate_left(5) ^ word).wrapping_mul(0x517cc1b727220a95u64);
    }
}

impl Hasher for FxHasher {
    #[inline]
    fn write(&mut self, bytes: &[u8]) {
        let mut i = 0;
        while i + 8 <= bytes.len() {
            let word = u64::from_ne_bytes(bytes[i..i+8].try_into().unwrap());
            self.add(word);
            i += 8;
        }
        if i < bytes.len() {
            let mut word = 0u64;
            for &b in &bytes[i..] {
                word = (word << 8) | (b as u64);
            }
            self.add(word);
        }
    }

    #[inline]
    fn write_usize(&mut self, i: usize) {
        self.add(i as u64);
    }

    #[inline]
    fn finish(&self) -> u64 {
        self.hash
    }
}

type FxBuildHasher = BuildHasherDefault<FxHasher>;
type FxHashMap<K, V> = HashMap<K, V, FxBuildHasher>;

// Performance logging via web_sys::console
fn perf_log(msg: &str) {
    web_sys::console::log_1(&msg.into());
}

fn perf_now() -> f64 {
    js_sys::Date::now()
}

// ============================================================================
// Vec3 — unit sphere point
// ============================================================================

#[derive(Clone, Copy, Debug)]
struct Vec3 {
    x: f64,
    y: f64,
    z: f64,
}

impl Vec3 {
    fn new(x: f64, y: f64, z: f64) -> Self {
        Vec3 { x, y, z }
    }

    fn from_latlng(lat_deg: f64, lng_deg: f64) -> Self {
        let lat = lat_deg * DEG_TO_RAD;
        let lng = lng_deg * DEG_TO_RAD;
        let cos_lat = lat.cos();
        Vec3 {
            x: cos_lat * lng.cos(),
            y: cos_lat * lng.sin(),
            z: lat.sin(),
        }
    }

    fn to_lnglat(self) -> [f64; 2] {
        let lat = self.z.clamp(-1.0, 1.0).asin() * RAD_TO_DEG;
        let lng = self.y.atan2(self.x) * RAD_TO_DEG;
        [lng, lat]
    }

    fn dot(self, other: Vec3) -> f64 {
        self.x * other.x + self.y * other.y + self.z * other.z
    }

    fn cross(self, other: Vec3) -> Vec3 {
        Vec3 {
            x: self.y * other.z - self.z * other.y,
            y: self.z * other.x - self.x * other.z,
            z: self.x * other.y - self.y * other.x,
        }
    }

    fn len(self) -> f64 {
        (self.x * self.x + self.y * self.y + self.z * self.z).sqrt()
    }

    fn normalize(self) -> Vec3 {
        let l = self.len();
        if l < 1e-15 {
            return self;
        }
        Vec3 {
            x: self.x / l,
            y: self.y / l,
            z: self.z / l,
        }
    }

    fn sub(self, other: Vec3) -> Vec3 {
        Vec3::new(self.x - other.x, self.y - other.y, self.z - other.z)
    }

    fn add(self, other: Vec3) -> Vec3 {
        Vec3::new(self.x + other.x, self.y + other.y, self.z + other.z)
    }

    fn scale(self, s: f64) -> Vec3 {
        Vec3::new(self.x * s, self.y * s, self.z * s)
    }

    fn neg(self) -> Vec3 {
        Vec3::new(-self.x, -self.y, -self.z)
    }
}

// ============================================================================
// Output type
// ============================================================================

// Output is now a flat Vec<f64> for zero-copy transfer to JS.
// Format: [num_cells, point_index, set_id, num_coords, lng0, lat0, ..., num_neighbors, n0, n1, ...]

// ============================================================================
// Convex Hull (incremental) — Delaunay on sphere
// ============================================================================

/// A triangular face on the convex hull
#[derive(Clone)]
struct Face {
    /// Indices of the 3 vertices (in CCW order when viewed from outside)
    verts: [usize; 3],
    /// Outward-pointing normal (= circumcenter direction on unit sphere)
    normal: Vec3,
    /// Neighbor face index for each edge: neighbor[i] is across edge (verts[i], verts[(i+1)%3])
    neighbor: [usize; 3],
    /// Whether this face has been deleted (lazy deletion)
    deleted: bool,
}

struct ConvexHull {
    points: Vec<Vec3>,
    faces: Vec<Face>,
    /// A point guaranteed to be inside the hull, used for orienting face normals
    interior: Vec3,
    /// Edge map: (v0, v1) -> (face_index, edge_index) for O(1) neighbor lookup
    edge_map: FxHashMap<(usize, usize), (usize, usize)>,
}

impl ConvexHull {
    fn new(points: Vec<Vec3>) -> Self {
        ConvexHull {
            points,
            faces: Vec::new(),
            interior: Vec3::new(0.0, 0.0, 0.0),
            edge_map: FxHashMap::default(),
        }
    }

    /// Register a face's edges in the edge map and auto-link neighbors
    fn register_face(&mut self, fi: usize) {
        for ei in 0..3 {
            let v0 = self.faces[fi].verts[ei];
            let v1 = self.faces[fi].verts[(ei + 1) % 3];

            // Check if the opposite half-edge is already registered
            if let Some(&(other_fi, other_ei)) = self.edge_map.get(&(v1, v0)) {
                self.faces[fi].neighbor[ei] = other_fi;
                self.faces[other_fi].neighbor[other_ei] = fi;
            }

            self.edge_map.insert((v0, v1), (fi, ei));
        }
    }

    /// Unregister a face's edges from the edge map
    fn unregister_face(&mut self, fi: usize) {
        for ei in 0..3 {
            let v0 = self.faces[fi].verts[ei];
            let v1 = self.faces[fi].verts[(ei + 1) % 3];
            self.edge_map.remove(&(v0, v1));
        }
    }

    /// Create a face with vertices (a, b, c), ensuring the normal points
    /// AWAY from self.interior (outward from the hull).
    /// Swaps vertex winding if needed so verts are always CCW from outside.
    /// The normal IS normalized: visibility tests compare `(p - v0)·n` against
    /// a fixed epsilon, and with an unnormalized normal that product scales
    /// with triangle area — for dense datasets (small triangles) every point
    /// fell below the epsilon and was silently dropped from the hull.
    fn make_face(&self, a: usize, b: usize, c: usize) -> Face {
        let va = self.points[a];
        let vb = self.points[b];
        let vc = self.points[c];
        let ab = vb.sub(va);
        let ac = vc.sub(va);
        let n = ab.cross(ac).normalize();

        // Check if normal points away from interior
        let to_face = va.sub(self.interior);
        if n.dot(to_face) >= 0.0 {
            Face {
                verts: [a, b, c],
                normal: n,
                neighbor: [usize::MAX; 3],
                deleted: false,
            }
        } else {
            Face {
                verts: [a, c, b],
                normal: n.neg(),
                neighbor: [usize::MAX; 3],
                deleted: false,
            }
        }
    }

    /// Build the convex hull using randomized incremental construction with conflict lists.
    /// Expected O(n log n) time via conflict-driven point location instead of O(n²) full scan.
    fn build(&mut self) {
        let n = self.points.len();
        if n < 3 {
            return;
        }

        let t_build_start = perf_now();

        // Robust initial tetrahedron from coordinate-extreme points.
        // Clustered datasets put the first 4 input points nearly coplanar,
        // which makes the face-orientation test (against the interior point)
        // numerically fragile — pick a maximally spread tetrahedron instead.
        let mut extremes = [0usize; 6];
        for i in 1..n {
            let p = self.points[i];
            if p.x < self.points[extremes[0]].x { extremes[0] = i; }
            if p.x > self.points[extremes[1]].x { extremes[1] = i; }
            if p.y < self.points[extremes[2]].y { extremes[2] = i; }
            if p.y > self.points[extremes[3]].y { extremes[3] = i; }
            if p.z < self.points[extremes[4]].z { extremes[4] = i; }
            if p.z > self.points[extremes[5]].z { extremes[5] = i; }
        }

        // p0, p1 = farthest pair among the extremes
        let mut p0 = extremes[0];
        let mut p1 = extremes[1];
        let mut best_pair = -1.0f64;
        for i in 0..6 {
            for j in (i + 1)..6 {
                let d = self.points[extremes[i]].sub(self.points[extremes[j]]);
                let dd = d.dot(d);
                if dd > best_pair {
                    best_pair = dd;
                    p0 = extremes[i];
                    p1 = extremes[j];
                }
            }
        }
        if p0 == p1 || best_pair < 1e-20 {
            return;
        }

        // p2 = point farthest from the p0–p1 line
        let v01 = self.points[p1].sub(self.points[p0]);
        let mut p2 = usize::MAX;
        let mut best_line = 1e-20f64;
        for i in 0..n {
            if i == p0 || i == p1 {
                continue;
            }
            let c = v01.cross(self.points[i].sub(self.points[p0]));
            let dd = c.dot(c);
            if dd > best_line {
                best_line = dd;
                p2 = i;
            }
        }
        if p2 == usize::MAX {
            return;
        }

        let ab = self.points[p1].sub(self.points[p0]);
        let ac = self.points[p2].sub(self.points[p0]);
        let tri_normal = ab.cross(ac).normalize();

        // p3 = point farthest from the p0–p1–p2 plane
        let mut p3 = usize::MAX;
        let mut best_plane = 1e-12f64;
        for i in 0..n {
            if i == p0 || i == p1 || i == p2 {
                continue;
            }
            let d = self.points[i].sub(self.points[p0]).dot(tri_normal).abs();
            if d > best_plane {
                best_plane = d;
                p3 = i;
            }
        }
        if p3 == usize::MAX {
            return;
        }

        self.interior = self.points[p0]
            .add(self.points[p1])
            .add(self.points[p2])
            .add(self.points[p3])
            .scale(0.25);

        // Create initial tetrahedron
        self.edge_map.reserve(n * 8);
        self.faces.reserve(n * 3);
        let f0 = self.make_face(p0, p1, p2);
        let f1 = self.make_face(p0, p1, p3);
        let f2 = self.make_face(p0, p2, p3);
        let f3 = self.make_face(p1, p2, p3);
        self.faces.push(f0);
        self.faces.push(f1);
        self.faces.push(f2);
        self.faces.push(f3);
        for fi in 0..4 {
            self.register_face(fi);
        }

        // Shuffle remaining points for expected O(n log n) performance
        let mut order: Vec<usize> = (0..n)
            .filter(|&i| i != p0 && i != p1 && i != p2 && i != p3)
            .collect();
        {
            let mut rng: u64 = 0x517cc1b727220a95; // fixed seed for determinism
            for i in (1..order.len()).rev() {
                rng = rng.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
                let j = (rng >> 33) as usize % (i + 1);
                order.swap(i, j);
            }
        }

        // ---- Conflict list initialization ----
        // face_conflicts[fi] = list of uninserted point indices that can see face fi
        // point_face[pi]     = one face index that point pi can see (for BFS start)
        let mut face_conflicts: Vec<Vec<usize>> = Vec::with_capacity(n * 3);
        for _ in 0..4 {
            face_conflicts.push(Vec::new());
        }
        let mut point_face: Vec<usize> = vec![usize::MAX; n];

        // Assign each remaining point to its first visible initial face
        for &pi in &order {
            let p = self.points[pi];
            for fi in 0..4 {
                let face = &self.faces[fi];
                let d = p.sub(self.points[face.verts[0]]).dot(face.normal);
                if d > VISIBILITY_EPS {
                    face_conflicts[fi].push(pi);
                    point_face[pi] = fi;
                    break;
                }
            }
        }

        let t_init = perf_now();

        // ---- Incremental insertion with conflict-driven BFS ----
        // Reusable buffers
        let mut visible: Vec<usize> = Vec::new();
        let mut horizon: Vec<(usize, usize)> = Vec::new();
        let mut bfs_queue: Vec<usize> = Vec::new();
        let mut to_redistribute: Vec<usize> = Vec::new();
        let mut visible_flags: Vec<bool> = vec![false; n * 3];
        let mut insert_count = 0u32;

        for &pi in &order {
            let start_fi = point_face[pi];
            if start_fi == usize::MAX || self.faces[start_fi].deleted {
                insert_count += 1;
                continue;
            }

            let p = self.points[pi];

            // BFS from the known conflict face to find ALL visible faces
            visible.clear();
            bfs_queue.clear();

            // Ensure visible_flags is large enough
            if start_fi >= visible_flags.len() {
                visible_flags.resize(start_fi + 1, false);
            }

            visible_flags[start_fi] = true;
            visible.push(start_fi);
            bfs_queue.push(start_fi);

            while let Some(fi) = bfs_queue.pop() {
                for ei in 0..3 {
                    let ni = self.faces[fi].neighbor[ei];
                    if ni == usize::MAX {
                        continue;
                    }
                    if ni >= visible_flags.len() {
                        visible_flags.resize(ni + 1, false);
                    }
                    if visible_flags[ni] || self.faces[ni].deleted {
                        continue;
                    }
                    let nface = &self.faces[ni];
                    let d = p.sub(self.points[nface.verts[0]]).dot(nface.normal);
                    if d > VISIBILITY_EPS {
                        visible_flags[ni] = true;
                        visible.push(ni);
                        bfs_queue.push(ni);
                    }
                }
            }

            // Find horizon edges (boundary between visible and non-visible)
            horizon.clear();
            for &fi in &visible {
                for ei in 0..3 {
                    let neighbor = self.faces[fi].neighbor[ei];
                    if neighbor != usize::MAX
                        && (neighbor >= visible_flags.len() || !visible_flags[neighbor])
                    {
                        let v0 = self.faces[fi].verts[ei];
                        let v1 = self.faces[fi].verts[(ei + 1) % 3];
                        horizon.push((v0, v1));
                    }
                }
            }

            // Clear visible_flags (only the entries we set)
            for &fi in &visible {
                visible_flags[fi] = false;
            }

            if horizon.is_empty() {
                for &fi in &visible {
                    self.unregister_face(fi);
                    self.faces[fi].deleted = true;
                    face_conflicts[fi].clear();
                }
                insert_count += 1;
                continue;
            }

            let ordered_horizon = order_horizon_edges(&horizon);

            // Collect all conflict points from visible faces (except pi itself)
            to_redistribute.clear();
            for &fi in &visible {
                for &qi in &face_conflicts[fi] {
                    if qi != pi {
                        to_redistribute.push(qi);
                    }
                }
            }

            // Unregister + delete visible faces
            for &fi in &visible {
                self.unregister_face(fi);
                self.faces[fi].deleted = true;
                face_conflicts[fi].clear();
            }

            // Create new faces from horizon edges
            let base = self.faces.len();
            for &(v0, v1) in &ordered_horizon {
                let face = self.make_face(v0, v1, pi);
                self.faces.push(face);
                face_conflicts.push(Vec::new());
            }
            if self.faces.len() > visible_flags.len() {
                visible_flags.resize(self.faces.len() * 2, false);
            }
            for fi in base..self.faces.len() {
                self.register_face(fi);
            }

            // Redistribute conflict points to new faces
            let new_end = self.faces.len();
            for &qi in &to_redistribute {
                let q = self.points[qi];
                for fi in base..new_end {
                    let face = &self.faces[fi];
                    let d = q.sub(self.points[face.verts[0]]).dot(face.normal);
                    if d > VISIBILITY_EPS {
                        face_conflicts[fi].push(qi);
                        point_face[qi] = fi;
                        break;
                    }
                }
                // If no new face is visible, point is now interior (point_face stays stale — ok,
                // it will be caught by the deleted check at the top of the loop)
            }

            insert_count += 1;
        }

        let t_inserts = perf_now();

        // Free the edge_map (no longer needed — dualize uses face normals directly)
        self.edge_map.clear();
        self.edge_map.shrink_to_fit();

        // Count active faces for logging (skip compact — dualize already handles deleted faces)
        let active_faces = self.faces.iter().filter(|f| !f.deleted).count();

        perf_log(&format!(
            "[WASM HULL] Build: init={:.1}ms, inserts={:.1}ms ({} pts), active_faces={}",
            t_init - t_build_start, t_inserts - t_init, insert_count, active_faces
        ));
    }
}

/// Order horizon edges into a connected loop
fn order_horizon_edges(edges: &[(usize, usize)]) -> Vec<(usize, usize)> {
    if edges.is_empty() {
        return vec![];
    }

    let mut ordered: Vec<(usize, usize)> = Vec::with_capacity(edges.len());
    let mut remaining: Vec<(usize, usize)> = edges.to_vec();

    ordered.push(remaining.swap_remove(0));

    while !remaining.is_empty() {
        let last_end = ordered.last().unwrap().1;
        let mut found = false;
        for i in 0..remaining.len() {
            if remaining[i].0 == last_end {
                ordered.push(remaining.swap_remove(i));
                found = true;
                break;
            }
        }
        if !found {
            // Can't complete the loop — hull may be degenerate
            ordered.extend(remaining.drain(..));
            break;
        }
    }

    ordered
}

// ============================================================================
// Voronoi Dualization
// ============================================================================

/// Dualization result: cells (ordered circumcenter rings) + neighbors per vertex.
struct DualResult {
    cells: Vec<Vec<Vec3>>,
    neighbors: Vec<Vec<usize>>,
}

/// For each input point, walk the ring of incident faces using neighbor links
/// to produce ordered circumcenters AND extract Delaunay neighbors — both in
/// a single O(degree) walk per vertex with no sorting or extra scans.
/// Normals are normalized here (deferred from make_face).
fn dualize(hull: &ConvexHull, num_points: usize) -> DualResult {
    // Build one starting face per vertex
    let mut vertex_face: Vec<usize> = vec![usize::MAX; num_points];
    for (fi, face) in hull.faces.iter().enumerate() {
        if face.deleted { continue; }
        for &vi in &face.verts {
            if vi < num_points && vertex_face[vi] == usize::MAX {
                vertex_face[vi] = fi;
            }
        }
    }

    let mut cells: Vec<Vec<Vec3>> = Vec::with_capacity(num_points);
    let mut neighbors: Vec<Vec<usize>> = Vec::with_capacity(num_points);

    for pi in 0..num_points {
        let start_fi = vertex_face[pi];
        if start_fi == usize::MAX {
            cells.push(Vec::new());
            neighbors.push(Vec::new());
            continue;
        }

        let mut ring: Vec<Vec3> = Vec::new();
        let mut nbrs: Vec<usize> = Vec::new();
        let mut cur_fi = start_fi;
        loop {
            let face = &hull.faces[cur_fi];
            ring.push(face.normal.normalize());

            // Find which position pi occupies in this face's verts
            let j = if face.verts[0] == pi { 0 }
                    else if face.verts[1] == pi { 1 }
                    else { 2 };

            // The two other vertices of this face are Delaunay neighbors of pi.
            // Each edge is shared by two faces, so each neighbor appears twice
            // across the full walk. Only add the "forward" neighbor to avoid duplicates:
            // the vertex at (j+1)%3 is the one we haven't seen from the previous face.
            let next_vert = face.verts[(j + 1) % 3];
            if next_vert < num_points {
                nbrs.push(next_vert);
            }

            // Walk to the next face around pi
            let next_fi = face.neighbor[(j + 2) % 3];

            if next_fi == usize::MAX || next_fi == start_fi {
                break;
            }
            if hull.faces[next_fi].deleted {
                break;
            }
            cur_fi = next_fi;

            // Safety valve against corrupt topology only — boundary vertices of
            // clustered datasets legitimately reach degrees in the hundreds
            // (their cells fan across the empty side of the sphere).
            if ring.len() > num_points {
                break;
            }
        }

        cells.push(ring);
        neighbors.push(nbrs);
    }

    DualResult { cells, neighbors }
}

/// Greedy graph coloring using 8 colors. Returns color index per vertex.
fn graph_color(neighbors: &[Vec<usize>], num_points: usize) -> Vec<u8> {
    let mut colors: Vec<u8> = vec![255; num_points];

    for i in 0..num_points {
        if neighbors[i].is_empty() {
            colors[i] = 0;
            continue;
        }
        // Bitmask of used colors among neighbors (up to 8 colors)
        let mut used: u8 = 0;
        for &ni in &neighbors[i] {
            if colors[ni] != 255 {
                used |= 1 << colors[ni];
            }
        }
        // First available color (trailing zeros = first unset bit)
        colors[i] = (!used).trailing_zeros() as u8;
        if colors[i] >= 8 { colors[i] = 0; } // fallback
    }

    colors
}

// ============================================================================
// Vertex Conversion
// ============================================================================

// Vertex conversion is now inlined in the flat-array packing loop.

// ============================================================================
// Main Entry Point
// ============================================================================

struct InputPoint {
    set_id: u32,
    original_index: u32,
}

pub fn compute_spherical_voronoi(
    points_flat: &[f64],
) -> Vec<f64> {
    let stride = 3;
    let n = points_flat.len() / stride;

    if n < 3 {
        return vec![];
    }

    let t_start = perf_now();

    // Parse input points
    let mut inputs: Vec<InputPoint> = Vec::with_capacity(n);
    let mut positions: Vec<Vec3> = Vec::with_capacity(n);

    for i in 0..n {
        let lat = points_flat[i * stride];
        let lng = points_flat[i * stride + 1];
        let set_id = points_flat[i * stride + 2] as u32;
        let pos = Vec3::from_latlng(lat, lng);
        inputs.push(InputPoint {
            set_id,
            original_index: i as u32,
        });
        positions.push(pos);
    }

    let t_parse = perf_now();

    // Deduplicate near-coincident points using sort+sweep (O(n log n))
    let epsilon = 1e-7;
    let eps_sq = epsilon * epsilon;
    let mut keep: Vec<bool> = vec![true; n];

    // Sort indices by z coordinate for sweep-line dedup
    let mut sorted: Vec<usize> = (0..n).collect();
    sorted.sort_unstable_by(|&a, &b| {
        positions[a].z.partial_cmp(&positions[b].z).unwrap_or(std::cmp::Ordering::Equal)
    });

    for i in 0..sorted.len() {
        let si = sorted[i];
        if !keep[si] { continue; }
        let pz = positions[si].z;
        for j in (i + 1)..sorted.len() {
            let sj = sorted[j];
            if positions[sj].z - pz > epsilon { break; } // sorted — no more candidates
            if !keep[sj] { continue; }
            let d = positions[si].sub(positions[sj]);
            if d.dot(d) < eps_sq {
                keep[sj] = false;
            }
        }
    }

    let kept_indices: Vec<usize> = (0..n).filter(|&i| keep[i]).collect();
    let kept_positions: Vec<Vec3> = kept_indices.iter().map(|&i| positions[i]).collect();
    let kept_count = kept_positions.len();

    let t_dedup = perf_now();

    if kept_count < 3 {
        return vec![];
    }

    perf_log(&format!(
        "[WASM VORONOI] {} input → {} after dedup (parse: {:.1}ms, dedup: {:.1}ms)",
        n, kept_count, t_parse - t_start, t_dedup - t_parse
    ));

    // Build convex hull (= spherical Delaunay triangulation)
    let mut hull = ConvexHull::new(kept_positions);
    hull.build();

    let t_hull = perf_now();
    perf_log(&format!(
        "[WASM VORONOI] Convex hull: {:.1}ms ({} faces, {} points)",
        t_hull - t_dedup, hull.faces.len(), kept_count
    ));

    if hull.faces.is_empty() {
        return vec![];
    }

    // Dualize to get Voronoi cells + Delaunay neighbors in a single walk
    let dual = dualize(&hull, kept_count);

    let t_dual = perf_now();

    // Graph coloring in WASM (greedy, 8 colors, bitmask-based)
    let color_indices = graph_color(&dual.neighbors, kept_count);

    let t_color = perf_now();
    perf_log(&format!(
        "[WASM VORONOI] Dualize+neighbors: {:.1}ms, Graph color: {:.1}ms",
        t_dual - t_hull, t_color - t_dual
    ));

    // Pack results into a flat f64 array for zero-copy transfer to JS.
    // Format: [num_cells, ...per_cell_data]
    // Per cell: [point_index, set_id, color_index, num_coords, lng0, lat0, ..., num_neighbors, n0, n1, ...]
    let mut flat: Vec<f64> = Vec::with_capacity(n * 20);
    let mut num_cells: usize = 0;
    flat.push(0.0); // placeholder for num_cells

    for ki in 0..kept_count {
        let cell_verts = &dual.cells[ki];
        if cell_verts.len() < 3 {
            continue;
        }

        let orig_idx = kept_indices[ki];
        let input = &inputs[orig_idx];

        flat.push(input.original_index as f64);
        flat.push(input.set_id as f64);
        flat.push(color_indices[ki] as f64);

        // Coords
        flat.push(cell_verts.len() as f64);
        for v in cell_verts {
            let ll = v.to_lnglat();
            flat.push(ll[0]);
            flat.push(ll[1]);
        }

        // Neighbors (mapped back to original indices)
        let neighbors = &dual.neighbors[ki];
        flat.push(neighbors.len() as f64);
        for &ni in neighbors {
            flat.push(kept_indices[ni] as f64);
        }

        num_cells += 1;
    }
    flat[0] = num_cells as f64;

    let t_convert = perf_now();
    perf_log(&format!(
        "[WASM VORONOI] Flatten: {:.1}ms, TOTAL: {:.1}ms ({} cells, {} f64s)",
        t_convert - t_color,
        t_convert - t_start,
        num_cells,
        flat.len()
    ));

    flat
}
