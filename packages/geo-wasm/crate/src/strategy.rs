//! Group-mode strategy compute: the JS reference algorithm, in Rust.
//!
//! Algorithm: Tier 2.5 with depth-4 lookahead — sequential best-response
//! fictitious play at round 1 (time-averaged), depth-2/3/4 nested mini-FP for
//! the top-K candidates, Hungarian smart-everyone fallback in the deep future.
//! See `docs/group-mode-strategy.md` for the full description.
//!
//! Honesty contract vs. the JS reference: identical algorithm, identical sample
//! counts, identical CRN structure (sharedFutures and sharedRound{2,3,4}Seeds
//! are pre-sampled from the same mulberry32 stream and shared across candidates,
//! so all candidates see the same sampled futures). The one deliberate
//! divergence is how nested `hungarian_future_value` calls draw their seeds:
//! the JS threads a single shared `rand` closure through the entire run, which
//! makes the per-call sample order depend on the order in which candidates are
//! processed — incompatible with parallelism. Instead, each Hungarian call site
//! gets a deterministic sub-seed derived from
//! `(samplingSeed, candidate, r2_idx, r3_idx, r4_idx)` via FNV-1a. This keeps
//! results deterministic and preserves CRN across candidates (same nested
//! position → same sampled futures), so score *differences* — what CRN is
//! actually buying us — stay variance-reduced.
//!
//! Performance notes (vs. the first, direct translation):
//!   * Eligibility lists are stored as `u32` bitmasks instead of `Vec<u32>`.
//!     `filter_excluding` is now `mask & !(1 << idx)` and per-team eligibility
//!     tables are stack-allocated `[u32; MAX_TEAMS]`. Eliminates the heaviest
//!     allocation site (was tens of millions of small `Vec`s per run).
//!   * `min_distance_assignment` and `best_points_assignment` use stack arrays
//!     and a `u32` "used" bitmask instead of `Vec<bool>`/`Vec<i32>` — these are
//!     called millions of times in the deep refine.
//!   * `smart_opponent_dists_for_future` writes into a reusable
//!     `OppDistsBuffer` (heap-backed `Vec<Vec<f64>>` cleared and refilled, never
//!     reallocated). `hungarian_future_value` and the refine closures own a
//!     per-task `Scratch` that holds the buffer plus a reusable points-matrix
//!     and seed sequence.
//!   * `with_min_len` on the 2000-sample par_iter so rayon doesn't shred the
//!     work into tiny per-sample tasks.

use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::*;

// Hard caps. The bitmask refactor needs `MAX_MEMBERS <= 32` (u32 mask). Stack
// arrays of size `MAX_TEAMS` show up in nested per-round eligibility tables —
// 64 is comfortable for any realistic competition.
const MAX_MEMBERS: usize = 32;
const MAX_TEAMS: usize = 64;

/// Softmax temperature (in points) for converting per-opponent depth-2 scores
/// into a probability distribution over their candidates. Lower = sharper.
/// At T=0.2:
///   - Top member 1 pt ahead of next → 99.3% / 0.7%
///   - Top member 0.5 pt ahead → 92% / 8%
///   - Top member 0.1 pt ahead → 62% / 38%
///   - Tied → 50/50
const SOFTMAX_TEMPERATURE: f64 = 0.2;

/// Members with softmax probability below this are dropped from the
/// distribution (and the remaining probabilities renormalized). Keeps the
/// joint enumeration tractable by ignoring negligibly-likely picks.
const PROB_THRESHOLD: f64 = 0.01;

/// Maximum joint-combination count for exact enumeration. Above this, the
/// rank distribution falls back to importance-sampled Monte Carlo over the
/// same softmax distribution. 4096 = ~12 uncertain opponents with 2 picks
/// each, more than realistic.
const MAX_ENUMERATION_COMBOS: usize = 4096;

/// Sample count for the Monte Carlo fallback when joint-enumeration would
/// blow up. Same role as NUM_ROUND1_MC_SAMPLES.
const NUM_ROUND1_MC_SAMPLES: usize = 2048;

/// Per-opponent probability distribution over their candidate members.
/// Each entry is `(member_index, probability)`. Singletons are deterministic
/// picks (probability 1.0); 2+ entries indicate uncertainty surviving the
/// softmax filter.
type OppPickDistribution = Vec<(u32, f64)>;

// ─── PRNG ────────────────────────────────────────────────────────────────────

/// mulberry32 — bit-compatible with the `createRng` in `strategyWorker.ts`.
/// `wrapping_mul` matches JS `Math.imul` (32-bit signed multiply, low bits).
#[derive(Clone, Copy)]
struct Mulberry32 {
    state: u32,
}

impl Mulberry32 {
    #[inline(always)]
    fn new(seed: u32) -> Self {
        Self { state: seed }
    }

    #[inline(always)]
    fn next_u32(&mut self) -> u32 {
        self.state = self.state.wrapping_add(0x6d2b79f5);
        let t = self.state;
        let mut r = (t ^ (t >> 15)).wrapping_mul(1 | t);
        r = r.wrapping_add((r ^ (r >> 7)).wrapping_mul(61 | r)) ^ r;
        r ^ (r >> 14)
    }

    #[inline(always)]
    fn next_f64(&mut self) -> f64 {
        (self.next_u32() as f64) / 4_294_967_296.0
    }

    /// Sample a usize in `[0, max)`. Matches JS `Math.floor(rand() * max)`.
    #[inline(always)]
    fn next_index(&mut self, max: usize) -> usize {
        (self.next_f64() * (max as f64)) as usize
    }
}

/// Deterministic sub-seed derivation for nested CRN positions. FNV-1a 64-bit
/// folded to 32. Used so each `hungarian_future_value` call site can have its
/// own RNG without serializing the whole compute behind one rand stream.
#[inline]
fn derive_seed(parts: &[u32]) -> u32 {
    let mut h: u64 = 0xcbf29ce484222325;
    for &p in parts {
        h ^= p as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    ((h ^ (h >> 32)) & 0xffff_ffff) as u32
}

// ─── Eligibility bitmasks ────────────────────────────────────────────────────

type EligibleMask = u32;

#[inline(always)]
fn mask_remove(m: EligibleMask, idx: usize) -> EligibleMask {
    m & !(1u32 << idx)
}

#[inline(always)]
fn mask_count(m: EligibleMask) -> usize {
    m.count_ones() as usize
}

#[inline(always)]
fn mask_first(m: EligibleMask) -> usize {
    m.trailing_zeros() as usize
}

/// Iterator over set bits, low to high. Matches the order JS uses for its
/// `for (const idx of eligible)` loops on the `eligible: number[]` arrays
/// (which are pushed low-to-high during `build_eligible`).
struct MaskIter(u32);

impl Iterator for MaskIter {
    type Item = usize;
    #[inline(always)]
    fn next(&mut self) -> Option<usize> {
        if self.0 == 0 {
            return None;
        }
        let i = self.0.trailing_zeros() as usize;
        self.0 &= self.0 - 1;
        Some(i)
    }
}

#[inline(always)]
fn iter_mask(m: EligibleMask) -> MaskIter {
    MaskIter(m)
}

// ─── Config ──────────────────────────────────────────────────────────────────

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StrategyConfig {
    my_team_index: u32,
    pool_size: u32,
    num_future_samples: u32,
    sampling_seed: u32,
    max_iterations: u32,
    refinement_k: u32,
    round2_samples: u32,
    round3_samples: u32,
    round4_samples: u32,
    inner_fp_iterations: u32,
    inner_hungarian_samples: u32,
    lookahead_depth: u8,
    /// Compute mode: 0 = "deep" (depth-4 nested FP + softmax-enumerated round-1),
    /// 1 = "monteCarlo" (full-game playthrough simulation with greedy opponents).
    /// Defaults to 0 if missing on the JS side.
    #[serde(default)]
    algorithm: u8,
}


// ─── Game data view ──────────────────────────────────────────────────────────

/// Immutable view over the precomputed distance arrays. All hot-path accesses
/// go through this — slice math is centralised here so the rest of the code
/// reads almost identically to the TS reference.
struct Game<'a> {
    num_teams: usize,
    member_counts: &'a [u32],
    team_starts: Vec<usize>,
    current_distances: &'a [f64],
    enabled: &'a [u8],
    has_points: &'a [u8],
    pool_distances: &'a [f64],
    pool_size: usize,
}

impl<'a> Game<'a> {
    fn new(
        member_counts: &'a [u32],
        current_distances: &'a [f64],
        enabled: &'a [u8],
        has_points: &'a [u8],
        pool_distances: &'a [f64],
        pool_size: usize,
    ) -> Self {
        let num_teams = member_counts.len();
        let mut team_starts = Vec::with_capacity(num_teams);
        let mut acc = 0usize;
        for &c in member_counts {
            team_starts.push(acc);
            acc += c as usize;
        }
        Self {
            num_teams,
            member_counts,
            team_starts,
            current_distances,
            enabled,
            has_points,
            pool_distances,
            pool_size,
        }
    }

    #[inline(always)]
    fn member_count(&self, team: usize) -> usize {
        self.member_counts[team] as usize
    }

    #[inline(always)]
    fn global_idx(&self, team: usize, member: usize) -> usize {
        self.team_starts[team] + member
    }

    #[inline(always)]
    fn member_pool(&self, team: usize, member: usize) -> &[f64] {
        let g = self.global_idx(team, member);
        &self.pool_distances[g * self.pool_size..(g + 1) * self.pool_size]
    }

    #[inline(always)]
    fn member_current(&self, team: usize, member: usize) -> f64 {
        self.current_distances[self.global_idx(team, member)]
    }

    #[inline(always)]
    fn is_eligible(&self, team: usize, member: usize) -> bool {
        let g = self.global_idx(team, member);
        self.enabled[g] != 0 && self.has_points[g] != 0
    }
}

/// Build the per-team eligibility bitmasks. The result is a stack-friendly
/// `[EligibleMask; MAX_TEAMS]`; only the first `game.num_teams` slots are valid.
fn build_eligible(game: &Game) -> [EligibleMask; MAX_TEAMS] {
    let mut out = [0u32; MAX_TEAMS];
    for t in 0..game.num_teams {
        let mut mask: EligibleMask = 0;
        for m in 0..game.member_count(t) {
            if game.is_eligible(t, m) {
                mask |= 1u32 << m;
            }
        }
        out[t] = mask;
    }
    out
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

#[inline(always)]
fn points_for_rank(rank: u32, num_teams: u32) -> f64 {
    if rank > num_teams {
        0.0
    } else {
        (num_teams + 1 - rank) as f64
    }
}

/// Number of values in a sorted-ascending slice strictly less than `value`.
/// Matches JS `countLessThan` (insertion point of the first element ≥ value).
#[inline(always)]
fn count_less_than(sorted_asc: &[f64], value: f64) -> usize {
    sorted_asc.partition_point(|x| *x < value)
}

/// Most-frequently occurring value. Ties resolved to first-seen, matching JS.
fn mode_of(values: &[u32]) -> u32 {
    if values.is_empty() {
        return 0;
    }
    // History buckets are tiny (≤ ~10 entries), linear scan beats hashing.
    let mut counts: [(u32, u32); 32] = [(0, 0); 32];
    let mut len = 0usize;
    let mut best_val = values[0];
    let mut best_count = 0u32;
    for &v in values {
        let mut found = false;
        for i in 0..len {
            if counts[i].0 == v {
                counts[i].1 += 1;
                if counts[i].1 > best_count {
                    best_count = counts[i].1;
                    best_val = v;
                }
                found = true;
                break;
            }
        }
        if !found && len < counts.len() {
            counts[len] = (v, 1);
            len += 1;
            if 1 > best_count {
                best_count = 1;
                best_val = v;
            }
        }
    }
    best_val
}

/// Sort a slice of f64 ascending. `total_cmp` gives a strict total order
/// (handles NaN without panicking).
#[inline]
fn sort_asc(values: &mut [f64]) {
    values.sort_unstable_by(|a, b| a.total_cmp(b));
}

// ─── Softmax + joint enumeration ─────────────────────────────────────────────

/// Convert raw scores to a probability distribution via softmax with the
/// global `SOFTMAX_TEMPERATURE`. Members below `PROB_THRESHOLD` are dropped
/// and the rest renormalized. Returns sorted by descending probability.
fn softmax_distribution(scores: &[(u32, f64)]) -> OppPickDistribution {
    if scores.is_empty() {
        return Vec::new();
    }
    let max_score = scores
        .iter()
        .map(|(_, s)| *s)
        .fold(f64::NEG_INFINITY, f64::max);

    // Subtracting max before exp prevents overflow without changing the result.
    let mut weighted: Vec<(u32, f64)> = scores
        .iter()
        .map(|(idx, s)| (*idx, ((s - max_score) / SOFTMAX_TEMPERATURE).exp()))
        .collect();
    let sum: f64 = weighted.iter().map(|(_, w)| *w).sum();
    if sum <= 0.0 {
        return Vec::new();
    }
    for (_, w) in weighted.iter_mut() {
        *w /= sum;
    }

    // Drop tiny tails and renormalize.
    weighted.retain(|(_, p)| *p >= PROB_THRESHOLD);
    let sum2: f64 = weighted.iter().map(|(_, p)| *p).sum();
    if sum2 > 0.0 {
        for (_, p) in weighted.iter_mut() {
            *p /= sum2;
        }
    }
    // Sort by descending probability so callers can rely on first() = mode.
    weighted.sort_by(|a, b| b.1.total_cmp(&a.1));
    weighted
}

/// Iterate over the joint product of opponent picks. For each combination,
/// `callback(picks_per_uncertain_opp, joint_probability)` is called once.
///
/// `uncertain_opps` is the list of team indices whose distributions have ≥2
/// entries (the only ones that contribute to enumeration). `picks` passed to
/// the callback is parallel to `uncertain_opps` — `picks[i]` is the chosen
/// member for `uncertain_opps[i]`.
///
/// If the cartesian-product size exceeds `MAX_ENUMERATION_COMBOS`, falls back
/// to importance-sampled Monte Carlo (drawing each opponent independently from
/// its softmax distribution, with uniform sample weight).
fn iterate_joint_combinations(
    uncertain_opps: &[usize],
    distribution: &[OppPickDistribution],
    rng: &mut Mulberry32,
    mut callback: impl FnMut(&[u32], f64),
) {
    let n = uncertain_opps.len();
    if n == 0 {
        callback(&[], 1.0);
        return;
    }

    let lens: Vec<usize> = uncertain_opps
        .iter()
        .map(|&t| distribution[t].len())
        .collect();
    let total: usize = lens.iter().product();

    if total <= MAX_ENUMERATION_COMBOS {
        // Exact enumeration.
        let mut indices = vec![0usize; n];
        let mut combo = vec![0u32; n];
        loop {
            let mut joint_prob = 1.0;
            for i in 0..n {
                let (member, prob) = distribution[uncertain_opps[i]][indices[i]];
                combo[i] = member;
                joint_prob *= prob;
            }
            callback(&combo, joint_prob);

            // Increment indices (mixed-radix counter)
            let mut k = 0;
            loop {
                indices[k] += 1;
                if indices[k] < lens[k] {
                    break;
                }
                indices[k] = 0;
                k += 1;
                if k >= n {
                    return;
                }
            }
        }
    } else {
        // Importance-sampled Monte Carlo over the same distribution.
        let weight = 1.0 / NUM_ROUND1_MC_SAMPLES as f64;
        let mut combo = vec![0u32; n];
        for _ in 0..NUM_ROUND1_MC_SAMPLES {
            for i in 0..n {
                let dist = &distribution[uncertain_opps[i]];
                let r = rng.next_f64();
                let mut cumsum = 0.0;
                let mut picked = dist[0].0;
                for &(member, prob) in dist {
                    cumsum += prob;
                    if r < cumsum {
                        picked = member;
                        break;
                    }
                }
                combo[i] = picked;
            }
            callback(&combo, weight);
        }
    }
}

// ─── Assignment algorithms (stack-allocated) ─────────────────────────────────

/// Brute-force max-points assignment with branch-and-bound. The JS reference's
/// `bestPointsAssignment`. `points_matrix` is row-major.
/// Stack arrays + a `u32` used-mask, no heap allocations.
fn best_points_assignment(points_matrix: &[f64], rows: usize, cols: usize) -> f64 {
    if rows == 0 || cols == 0 {
        return 0.0;
    }
    let n = rows.min(cols);
    if n == 0 {
        return 0.0;
    }

    let mut row_max = [f64::NEG_INFINITY; MAX_MEMBERS];
    for i in 0..rows {
        let row_off = i * cols;
        let mut m = f64::NEG_INFINITY;
        for j in 0..cols {
            let v = points_matrix[row_off + j];
            if v > m {
                m = v;
            }
        }
        row_max[i] = m;
    }

    let mut suffix_max = [0.0_f64; MAX_MEMBERS + 1];
    for i in (0..rows).rev() {
        suffix_max[i] = suffix_max[i + 1] + row_max[i];
    }

    let mut used_mask: u32 = 0;
    let mut best = f64::NEG_INFINITY;

    fn recurse(
        row: usize,
        n: usize,
        cols: usize,
        running: f64,
        best: &mut f64,
        points_matrix: &[f64],
        suffix_max: &[f64],
        used_mask: &mut u32,
    ) {
        if row == n {
            if running > *best {
                *best = running;
            }
            return;
        }
        // Suffix-max prune: if even taking the best of every remaining row
        // wouldn't beat the current best, give up.
        if running + suffix_max[row] - suffix_max[n] <= *best {
            return;
        }

        let row_off = row * cols;
        for c in 0..cols {
            let bit = 1u32 << c;
            if *used_mask & bit != 0 {
                continue;
            }
            *used_mask |= bit;
            recurse(
                row + 1,
                n,
                cols,
                running + points_matrix[row_off + c],
                best,
                points_matrix,
                suffix_max,
                used_mask,
            );
            *used_mask &= !bit;
        }
    }

    recurse(
        0,
        n,
        cols,
        0.0,
        &mut best,
        points_matrix,
        &suffix_max,
        &mut used_mask,
    );

    if best == f64::NEG_INFINITY {
        0.0
    } else {
        best
    }
}

/// Brute-force min-distance assignment, writing per-member round indices into
/// `out` (`-1` for unused members). The JS reference's `minDistanceAssignment`,
/// but stack-allocated. Caller looks at `out[..rows]`.
fn min_distance_assignment_into(
    cost_matrix: &[f64],
    rows: usize,
    cols: usize,
    out: &mut [i32; MAX_MEMBERS],
) {
    for slot in out.iter_mut().take(rows) {
        *slot = -1;
    }
    if rows == 0 || cols == 0 {
        return;
    }

    let mut used_mask: u32 = 0;
    let mut current = [-1i32; MAX_MEMBERS];
    let mut best = [-1i32; MAX_MEMBERS];
    let mut best_cost = f64::INFINITY;

    fn recurse(
        round: usize,
        cols: usize,
        rows: usize,
        running: f64,
        best_cost: &mut f64,
        cost_matrix: &[f64],
        used_mask: &mut u32,
        current: &mut [i32; MAX_MEMBERS],
        best: &mut [i32; MAX_MEMBERS],
    ) {
        if round == cols {
            if running < *best_cost {
                *best_cost = running;
                best[..rows].copy_from_slice(&current[..rows]);
            }
            return;
        }
        if running >= *best_cost {
            return;
        }

        for m in 0..rows {
            let bit = 1u32 << m;
            if *used_mask & bit != 0 {
                continue;
            }
            let c = cost_matrix[m * cols + round];
            if running + c >= *best_cost {
                continue;
            }
            *used_mask |= bit;
            current[m] = round as i32;
            recurse(
                round + 1,
                cols,
                rows,
                running + c,
                best_cost,
                cost_matrix,
                used_mask,
                current,
                best,
            );
            current[m] = -1;
            *used_mask &= !bit;
        }
    }

    recurse(
        0,
        cols,
        rows,
        0.0,
        &mut best_cost,
        cost_matrix,
        &mut used_mask,
        &mut current,
        &mut best,
    );

    out[..rows].copy_from_slice(&best[..rows]);
}

// ─── Scratch buffers ─────────────────────────────────────────────────────────

/// Output buffer for `smart_opponent_dists_for_future`. The inner per-round
/// `Vec<f64>`s are cleared and refilled across calls but never reallocated
/// once they hit their working size — that's the whole point.
struct OppDistsBuffer {
    rounds: Vec<Vec<f64>>,
}

impl OppDistsBuffer {
    fn new() -> Self {
        Self {
            rounds: Vec::with_capacity(MAX_MEMBERS),
        }
    }

    /// Ensure there are at least `future_rounds` per-round buckets, all
    /// cleared. Grows the outer Vec as needed (one-shot, then reused).
    #[inline]
    fn prepare(&mut self, future_rounds: usize) {
        while self.rounds.len() < future_rounds {
            self.rounds.push(Vec::with_capacity(MAX_TEAMS));
        }
        for r in 0..future_rounds {
            self.rounds[r].clear();
        }
    }

    #[inline(always)]
    fn push(&mut self, round: usize, value: f64) {
        self.rounds[round].push(value);
    }

    #[inline]
    fn sort_all(&mut self, future_rounds: usize) {
        for r in 0..future_rounds {
            sort_asc(&mut self.rounds[r]);
        }
    }

    #[inline(always)]
    fn round(&self, r: usize) -> &[f64] {
        &self.rounds[r]
    }
}

/// Per-task scratch threaded down through the hot path. Created once per
/// rayon task / sequential call, reused across all inner ops.
struct Scratch {
    opp_dists: OppDistsBuffer,
    points_matrix: Vec<f64>,
    seed_seq: Vec<usize>,
}

impl Scratch {
    fn new() -> Self {
        Self {
            opp_dists: OppDistsBuffer::new(),
            points_matrix: Vec::with_capacity(MAX_MEMBERS * MAX_MEMBERS),
            seed_seq: Vec::with_capacity(MAX_MEMBERS),
        }
    }
}

// ─── Smart opponents ─────────────────────────────────────────────────────────

/// For a sampled future seed sequence, compute each opponent's optimal
/// min-distance assignment and write per-round sorted distance arrays into
/// `out`. The JS reference's `smartOpponentDistsForFuture`. Stack-allocates the
/// per-opponent cost matrix and assignment buffer; no heap allocations.
fn smart_opponent_dists_for_future(
    competing_teams: &[usize],
    eligible_by_team: &[EligibleMask],
    my_team: usize,
    seed_seq: &[usize],
    game: &Game,
    out: &mut OppDistsBuffer,
) {
    let future_rounds = seed_seq.len();
    out.prepare(future_rounds);

    // Stack-allocated working buffers. cost_matrix is up to 32x32 doubles = 8KB
    // per stack frame, which is fine — this function isn't itself recursive.
    let mut cost_matrix = [0.0_f64; MAX_MEMBERS * MAX_MEMBERS];
    let mut assignment = [-1i32; MAX_MEMBERS];

    for &team_idx in competing_teams {
        if team_idx == my_team {
            continue;
        }
        let mask = eligible_by_team[team_idx];
        if mask == 0 {
            continue;
        }

        let rows = mask_count(mask);
        let cols = future_rounds;

        // Build the cost matrix row-by-row for this opponent.
        let mut row_idx = 0;
        for mem_idx in iter_mask(mask) {
            let pool = game.member_pool(team_idx, mem_idx);
            let row_off = row_idx * cols;
            for r in 0..cols {
                cost_matrix[row_off + r] = pool[seed_seq[r]];
            }
            row_idx += 1;
        }

        min_distance_assignment_into(&cost_matrix, rows, cols, &mut assignment);

        for mi in 0..rows {
            let r = assignment[mi];
            if r >= 0 {
                out.push(r as usize, cost_matrix[mi * cols + r as usize]);
            }
        }
    }

    out.sort_all(future_rounds);
}

// ─── Hungarian future ────────────────────────────────────────────────────────

/// Hungarian smart-everyone future value. Opponents play optimal min-distance,
/// I play optimal max-points. The JS reference's `hungarianFutureValue` but with
/// per-call-site seed (see module docs for the CRN rationale).
#[allow(clippy::too_many_arguments)]
fn hungarian_future_value(
    my_team: usize,
    my_eligible: EligibleMask,
    competing_teams: &[usize],
    eligible_by_team: &[EligibleMask],
    seed: u32,
    pool_size: usize,
    num_future_rounds: usize,
    num_samples: usize,
    num_teams_in_field: u32,
    game: &Game,
    scratch: &mut Scratch,
) -> f64 {
    let my_count = mask_count(my_eligible);
    if my_count == 0 || num_future_rounds == 0 {
        return 0.0;
    }

    let mut rng = Mulberry32::new(seed);
    let mut total = 0.0;

    // Reuse points_matrix and seed_seq across samples.
    let pm_size = my_count * num_future_rounds;
    scratch.points_matrix.clear();
    scratch.points_matrix.resize(pm_size, 0.0);
    scratch.seed_seq.clear();
    scratch.seed_seq.resize(num_future_rounds, 0);

    for _ in 0..num_samples {
        for r in 0..num_future_rounds {
            scratch.seed_seq[r] = rng.next_index(pool_size);
        }

        smart_opponent_dists_for_future(
            competing_teams,
            eligible_by_team,
            my_team,
            &scratch.seed_seq,
            game,
            &mut scratch.opp_dists,
        );

        let mut mi = 0;
        for mem_idx in iter_mask(my_eligible) {
            let pool = game.member_pool(my_team, mem_idx);
            let row_off = mi * num_future_rounds;
            for r in 0..num_future_rounds {
                let my_dist = pool[scratch.seed_seq[r]];
                let opp_dists = scratch.opp_dists.round(r);
                // Match the JS reference: hungarianFutureValue uses the
                // configured field size (num_teams_in_field), not opp_dists.len() + 1.
                // (scoreAllCandidatesDepth1 uses fieldSize there — JS is inconsistent.
                // Matching it keeps the inconsistency.)
                let my_rank = 1 + count_less_than(opp_dists, my_dist) as u32;
                scratch.points_matrix[row_off + r] = points_for_rank(my_rank, num_teams_in_field);
            }
            mi += 1;
        }

        total += best_points_assignment(&scratch.points_matrix, my_count, num_future_rounds);
    }

    total / num_samples as f64
}

// ─── Mini fictitious play ────────────────────────────────────────────────────

/// Mini-FP at a single round with reduced rosters. Returns the equilibrium
/// submission for each competing team (`-1` if a team has no eligible members).
/// The JS reference's `miniFp`. Stack-returned `[i32; MAX_TEAMS]` — caller looks at
/// `out[t]` for team `t`.
#[allow(clippy::too_many_arguments)]
fn mini_fp(
    reduced_eligible: &[EligibleMask],
    competing_teams: &[usize],
    current_seed_idx: usize,
    iterations: usize,
    seed_base: u32,
    pool_size: usize,
    num_future_rounds: usize,
    num_future_samples: usize,
    num_teams_in_field: u32,
    game: &Game,
    scratch: &mut Scratch,
) -> [i32; MAX_TEAMS] {
    let mut submissions = [-1i32; MAX_TEAMS];

    // Greedy initialization at the round seed.
    for &t in competing_teams {
        let mask = reduced_eligible[t];
        if mask == 0 {
            continue;
        }
        let mut best_idx = mask_first(mask);
        let mut best_dist = game.member_pool(t, best_idx)[current_seed_idx];
        for idx in iter_mask(mask) {
            if idx == best_idx {
                continue;
            }
            let d = game.member_pool(t, idx)[current_seed_idx];
            if d < best_dist {
                best_dist = d;
                best_idx = idx;
            }
        }
        submissions[t] = best_idx as i32;
    }

    // Stack scratch for inner sorted opponent dists.
    let mut sorted_opp_buf = [0.0_f64; MAX_TEAMS];
    let mut future_eligible = [0u32; MAX_TEAMS];

    for iter in 0..iterations {
        let mut any_change = false;
        for &team in competing_teams {
            let mask = reduced_eligible[team];
            if mask == 0 {
                continue;
            }

            // Build sorted opponent dists at the current seed from current submissions.
            let mut opp_count = 0;
            for &other in competing_teams {
                if other == team {
                    continue;
                }
                let sub = submissions[other];
                if sub < 0 {
                    continue;
                }
                sorted_opp_buf[opp_count] = game.member_pool(other, sub as usize)[current_seed_idx];
                opp_count += 1;
            }
            sort_asc(&mut sorted_opp_buf[..opp_count]);
            let sorted_opp = &sorted_opp_buf[..opp_count];

            // Score each candidate.
            let mut best_idx = mask_first(mask);
            let mut best_score = f64::NEG_INFINITY;
            for candidate_idx in iter_mask(mask) {
                let my_dist = game.member_pool(team, candidate_idx)[current_seed_idx];
                let my_rank = 1 + count_less_than(sorted_opp, my_dist) as u32;
                let my_points = points_for_rank(my_rank, num_teams_in_field);

                // Round-N+1 future value with this candidate consumed.
                // Each opponent's future roster excludes the member they're
                // CURRENTLY submitting at round N so the future Hungarian
                // doesn't double-count it.
                let future_value = if num_future_rounds > 0 {
                    let my_round_next = mask_remove(mask, candidate_idx);
                    for slot in future_eligible.iter_mut().take(game.num_teams) {
                        *slot = 0;
                    }
                    future_eligible[team] = my_round_next;
                    for &o in competing_teams {
                        if o == team {
                            continue;
                        }
                        let opp_curr = reduced_eligible[o];
                        let opp_sub = submissions[o];
                        future_eligible[o] = if opp_sub < 0 {
                            opp_curr
                        } else {
                            mask_remove(opp_curr, opp_sub as usize)
                        };
                    }
                    let leaf_seed = derive_seed(&[
                        seed_base,
                        iter as u32,
                        team as u32,
                        candidate_idx as u32,
                        0xa17d9a3b,
                    ]);
                    hungarian_future_value(
                        team,
                        my_round_next,
                        competing_teams,
                        &future_eligible,
                        leaf_seed,
                        pool_size,
                        num_future_rounds,
                        num_future_samples,
                        num_teams_in_field,
                        game,
                        scratch,
                    )
                } else {
                    0.0
                };

                let score = my_points + future_value;
                if score > best_score {
                    best_score = score;
                    best_idx = candidate_idx;
                }
            }

            if submissions[team] != best_idx as i32 {
                submissions[team] = best_idx as i32;
                any_change = true;
            }
        }
        if !any_change {
            break;
        }
    }

    submissions
}

// ─── Phase 1: depth-1 scoring ────────────────────────────────────────────────

#[derive(Clone, Copy)]
struct ScoredCandidate {
    member_index: u32,
    current_points: f64,
    expected_future_points_sum: f64,
    total_expected_points: f64,
}

fn sorted_opponent_dists_current(
    my_team: usize,
    competing_teams: &[usize],
    submissions: &[i32],
    game: &Game,
) -> Vec<f64> {
    let mut dists: Vec<f64> = Vec::with_capacity(competing_teams.len());
    for &other in competing_teams {
        if other == my_team {
            continue;
        }
        let sub = submissions[other];
        if sub < 0 {
            continue;
        }
        dists.push(game.member_current(other, sub as usize));
    }
    sort_asc(&mut dists);
    dists
}

/// Score every eligible candidate of `team` against the given current-round
/// opponent profile. The JS reference's `scoreAllCandidatesDepth1`. The per-sample
/// opponent-dist precompute is parallelized via rayon (with `with_min_len` to
/// avoid per-sample task overhead) and the candidate loop is also parallelized.
#[allow(clippy::too_many_arguments)]
fn score_all_candidates_depth1(
    team: usize,
    eligible: EligibleMask,
    sorted_opp_current: &[f64],
    competing_teams: &[usize],
    eligible_by_team: &[EligibleMask],
    current_submission: &[i32],
    shared_futures: &[Vec<usize>],
    num_teams_in_field: u32,
    game: &Game,
) -> Vec<ScoredCandidate> {
    // Every team plans over the same remaining rounds: the shared futures' length, which is my
    // team's. A team with more eligible members than that fields its best ones.
    let horizon = shared_futures.first().map_or(0, Vec::len);
    let future_rounds = mask_count(eligible).saturating_sub(1).min(horizon);

    // Build opponents' future-eligible mask table once. Each opponent's mask
    // excludes the member they're currently submitting at the current round.
    let mut other_eligible = [0u32; MAX_TEAMS];
    for &t in competing_teams {
        if t == team {
            continue;
        }
        let full = eligible_by_team[t];
        let opp_sub = current_submission[t];
        other_eligible[t] = if opp_sub < 0 {
            full
        } else {
            mask_remove(full, opp_sub as usize)
        };
    }

    // Per-sample opponent dists. Independent across samples — parallelized via
    // rayon. To eliminate the per-sample Vec<Vec<f64>> allocations the first
    // translation made (millions per phase-1 run), the precomputed table is laid out as
    // ONE flat Vec<f64> with a parallel counts Vec. Each (sample, round) cell
    // gets a fixed `MAX_TEAMS`-slot slice; `counts[s * future_rounds + r]` says
    // how many of those slots are populated. Total: 2 allocations for the whole
    // precompute, regardless of sample count.
    let num_samples = shared_futures.len();
    let stride = future_rounds * MAX_TEAMS;
    let (flat_dists, dist_counts): (Vec<f64>, Vec<u32>) = if future_rounds > 0 && num_samples > 0 {
        let mut flat = vec![0.0_f64; num_samples * stride];
        let mut counts = vec![0u32; num_samples * future_rounds];

        // par_chunks_mut + zip + for_each_init: each parallel task fills its
        // own (flat_chunk, count_chunk) pair using a thread-local OppDistsBuffer.
        // `with_min_len(64)` chunks samples so rayon doesn't shred 2000 samples
        // into 2000 individual tasks.
        flat.par_chunks_mut(stride)
            .zip(counts.par_chunks_mut(future_rounds))
            .zip(shared_futures.par_iter())
            .with_min_len(64)
            .for_each_init(
                OppDistsBuffer::new,
                |buf, ((flat_chunk, count_chunk), seed_seq)| {
                    smart_opponent_dists_for_future(
                        competing_teams,
                        &other_eligible,
                        team,
                        seed_seq,
                        game,
                        buf,
                    );
                    for r in 0..future_rounds {
                        let opps = buf.round(r);
                        let n = opps.len();
                        let slot_off = r * MAX_TEAMS;
                        flat_chunk[slot_off..slot_off + n].copy_from_slice(opps);
                        count_chunk[r] = n as u32;
                    }
                },
            );

        (flat, counts)
    } else {
        (Vec::new(), Vec::new())
    };

    // Score each candidate. Independent — par_iter. The flat opp-dist table is
    // shared (immutable) across all candidate tasks.
    let candidate_indices: Vec<usize> = iter_mask(eligible).collect();
    let mut out: Vec<ScoredCandidate> = candidate_indices
        .par_iter()
        .map(|&candidate_idx| {
            let my_dist_current = game.member_current(team, candidate_idx);
            let current_rank = 1 + count_less_than(sorted_opp_current, my_dist_current) as u32;
            let current_points = points_for_rank(current_rank, num_teams_in_field);

            let mut future_sum = 0.0;
            if future_rounds > 0 && num_samples > 0 {
                let my_remaining = mask_remove(eligible, candidate_idx);
                let my_remaining_count = mask_count(my_remaining);

                let mut points_matrix = vec![0.0_f64; my_remaining_count * future_rounds];
                // More members than rounds (a bigger team, under my horizon).
                let wide = my_remaining_count > future_rounds;
                let mut transposed = if wide {
                    vec![0.0_f64; my_remaining_count * future_rounds]
                } else {
                    Vec::new()
                };
                let mut sample_sum = 0.0;
                for (s, seed_seq) in shared_futures.iter().enumerate() {
                    let sample_off = s * stride;
                    let counts_off = s * future_rounds;

                    let mut mi = 0;
                    for mem_idx in iter_mask(my_remaining) {
                        let pool = game.member_pool(team, mem_idx);
                        let row_off = mi * future_rounds;
                        for r in 0..future_rounds {
                            let my_future_dist = pool[seed_seq[r]];
                            let opp_count = dist_counts[counts_off + r] as usize;
                            let opp_off = sample_off + r * MAX_TEAMS;
                            let opp_dists = &flat_dists[opp_off..opp_off + opp_count];
                            // scoreAllCandidatesDepth1 uses field_size (=opp_dists.len()+1)
                            // here, distinct from the inner Hungarian which uses
                            // num_teams_in_field. Match the JS reference exactly.
                            let field_size = (opp_count + 1) as u32;
                            let my_rank = 1 + count_less_than(opp_dists, my_future_dist) as u32;
                            points_matrix[row_off + r] = points_for_rank(my_rank, field_size);
                        }
                        mi += 1;
                    }

                    sample_sum += if wide {
                        // best_points_assignment gives every row a column, so it would place
                        // only the first members. Search the transpose: each round gets its
                        // best member, and the rest sit out.
                        for r in 0..future_rounds {
                            for m in 0..my_remaining_count {
                                transposed[r * my_remaining_count + m] =
                                    points_matrix[m * future_rounds + r];
                            }
                        }
                        best_points_assignment(&transposed, future_rounds, my_remaining_count)
                    } else {
                        best_points_assignment(&points_matrix, my_remaining_count, future_rounds)
                    };
                }
                future_sum = sample_sum / num_samples as f64;
            }

            ScoredCandidate {
                member_index: candidate_idx as u32,
                current_points,
                expected_future_points_sum: future_sum,
                total_expected_points: current_points + future_sum,
            }
        })
        .collect();

    out.sort_by(|a, b| b.total_expected_points.total_cmp(&a.total_expected_points));
    out
}

fn average_history(history: &[Vec<ScoredCandidate>]) -> Vec<ScoredCandidate> {
    if history.is_empty() {
        return Vec::new();
    }
    if history.len() == 1 {
        return history[0].clone();
    }

    let mut accum: Vec<(u32, f64, f64, f64, u32)> = Vec::new();
    for iter in history {
        for cand in iter {
            let mut found = false;
            for entry in accum.iter_mut() {
                if entry.0 == cand.member_index {
                    entry.1 += cand.current_points;
                    entry.2 += cand.expected_future_points_sum;
                    entry.3 += cand.total_expected_points;
                    entry.4 += 1;
                    found = true;
                    break;
                }
            }
            if !found {
                accum.push((
                    cand.member_index,
                    cand.current_points,
                    cand.expected_future_points_sum,
                    cand.total_expected_points,
                    1,
                ));
            }
        }
    }

    let mut out: Vec<ScoredCandidate> = accum
        .into_iter()
        .map(|(idx, c, f, t, n)| {
            let n_f = n as f64;
            ScoredCandidate {
                member_index: idx,
                current_points: c / n_f,
                expected_future_points_sum: f / n_f,
                total_expected_points: t / n_f,
            }
        })
        .collect();
    out.sort_by(|a, b| b.total_expected_points.total_cmp(&a.total_expected_points));
    out
}

// ─── Phase 2: depth-2/3/4 refinement ─────────────────────────────────────────

struct RefinedScore {
    current_points: f64,
    future_points_sum: f64,
}

/// Round-1 scoring shared by all refinement depths. Returns
/// (round_1_points, my_round_2_eligible_mask, round_2_eligible_by_team).
///
/// `round1_sampled_profiles` is a set of sampled opponent submission tables
/// drawn from the phase-1 FP history (each opponent independently). Round-1
/// points are averaged across these profiles, so the displayed `currentPoints`
/// reflects the *expected* score across plausible opponent moves rather than
/// the score against a single deterministic best-response. The round-2 reduced
/// roster still uses `consensus_opponent_profile` (the mode of FP history)
/// because randomizing it would require running mini-FP per sample per
/// candidate — way too expensive.
fn refine_round1_setup(
    candidate_idx: u32,
    my_team: usize,
    my_eligible: EligibleMask,
    competing_teams: &[usize],
    eligible_by_team: &[EligibleMask],
    consensus_opponent_profile: &[i32],
    round1_sampled_profiles: &[[i32; MAX_TEAMS]],
    num_teams_in_field: u32,
    game: &Game,
) -> (f64, EligibleMask, [EligibleMask; MAX_TEAMS]) {
    let my_round1_dist = game.member_current(my_team, candidate_idx as usize);

    // Probabilistic round-1 points: average over the sampled opponent profiles.
    // Falls back to the consensus profile if no samples were built.
    let round1_points = if round1_sampled_profiles.is_empty() {
        let sorted_opp_round1 = sorted_opponent_dists_current(
            my_team,
            competing_teams,
            consensus_opponent_profile,
            game,
        );
        let round1_rank = 1 + count_less_than(&sorted_opp_round1, my_round1_dist) as u32;
        points_for_rank(round1_rank, num_teams_in_field)
    } else {
        let mut total = 0.0;
        let mut sorted_buf = [0.0_f64; MAX_TEAMS];
        for profile in round1_sampled_profiles {
            let mut count = 0;
            for &opp in competing_teams {
                if opp == my_team {
                    continue;
                }
                let sub = profile[opp];
                if sub < 0 {
                    continue;
                }
                sorted_buf[count] = game.member_current(opp, sub as usize);
                count += 1;
            }
            sort_asc(&mut sorted_buf[..count]);
            let rank = 1 + count_less_than(&sorted_buf[..count], my_round1_dist) as u32;
            total += points_for_rank(rank, num_teams_in_field);
        }
        total / round1_sampled_profiles.len() as f64
    };

    let my_round2_eligible = mask_remove(my_eligible, candidate_idx as usize);

    let mut round2_eligible_by_team = [0u32; MAX_TEAMS];
    round2_eligible_by_team[my_team] = my_round2_eligible;
    for &opp in competing_teams {
        if opp == my_team {
            continue;
        }
        let opp_eligible = eligible_by_team[opp];
        let opp_submitted = consensus_opponent_profile[opp];
        round2_eligible_by_team[opp] = if opp_submitted < 0 {
            opp_eligible
        } else {
            mask_remove(opp_eligible, opp_submitted as usize)
        };
    }

    (round1_points, my_round2_eligible, round2_eligible_by_team)
}

/// Build the sorted list of opponent distances at a given seed from a
/// submission table. Used by all refinement depths.
fn sorted_opponent_dists_at_seed(
    my_team: usize,
    competing_teams: &[usize],
    submissions: &[i32; MAX_TEAMS],
    seed_idx: usize,
    game: &Game,
    out: &mut [f64; MAX_TEAMS],
) -> usize {
    let mut count = 0;
    for &opp in competing_teams {
        if opp == my_team {
            continue;
        }
        let sub = submissions[opp];
        if sub < 0 {
            continue;
        }
        out[count] = game.member_pool(opp, sub as usize)[seed_idx];
        count += 1;
    }
    sort_asc(&mut out[..count]);
    count
}

/// Build the eligibility mask table for the next round, removing each
/// opponent's submission from the previous round.
fn next_round_eligible(
    my_team: usize,
    my_next_eligible: EligibleMask,
    competing_teams: &[usize],
    prev_eligible: &[EligibleMask],
    submissions: &[i32; MAX_TEAMS],
) -> [EligibleMask; MAX_TEAMS] {
    let mut out = [0u32; MAX_TEAMS];
    out[my_team] = my_next_eligible;
    for &opp in competing_teams {
        if opp == my_team {
            continue;
        }
        let opp_sub = submissions[opp];
        let reduced = prev_eligible[opp];
        out[opp] = if opp_sub < 0 {
            reduced
        } else {
            mask_remove(reduced, opp_sub as usize)
        };
    }
    out
}

#[allow(clippy::too_many_arguments)]
fn refine_candidate_depth2(
    candidate_idx: u32,
    candidate_slot: usize,
    my_team: usize,
    my_eligible: EligibleMask,
    competing_teams: &[usize],
    eligible_by_team: &[EligibleMask],
    consensus_opponent_profile: &[i32],
    round1_sampled_profiles: &[[i32; MAX_TEAMS]],
    base_seed: u32,
    pool_size: usize,
    shared_round2_seeds: &[usize],
    inner_fp_iterations: usize,
    inner_hungarian_samples: usize,
    num_teams_in_field: u32,
    game: &Game,
) -> RefinedScore {
    let (round1_points, my_round2_eligible, round2_eligible_by_team) = refine_round1_setup(
        candidate_idx,
        my_team,
        my_eligible,
        competing_teams,
        eligible_by_team,
        consensus_opponent_profile,
        round1_sampled_profiles,
        num_teams_in_field,
        game,
    );

    if my_round2_eligible == 0 {
        return RefinedScore {
            current_points: round1_points,
            future_points_sum: 0.0,
        };
    }

    let round3_rounds = mask_count(my_round2_eligible).saturating_sub(1);

    let total_round2_plus: f64 = shared_round2_seeds
        .par_iter()
        .enumerate()
        .map_init(Scratch::new, |scratch, (s2, &round2_seed_idx)| {
            let mini_fp_seed =
                derive_seed(&[base_seed, candidate_slot as u32, s2 as u32, 0x6b1f0c2d]);
            let round2_submissions = mini_fp(
                &round2_eligible_by_team,
                competing_teams,
                round2_seed_idx,
                inner_fp_iterations,
                mini_fp_seed,
                pool_size,
                round3_rounds,
                inner_hungarian_samples,
                num_teams_in_field,
                game,
                scratch,
            );

            let mut sorted_buf = [0.0_f64; MAX_TEAMS];
            let opp_count = sorted_opponent_dists_at_seed(
                my_team,
                competing_teams,
                &round2_submissions,
                round2_seed_idx,
                game,
                &mut sorted_buf,
            );

            let my_round2_sub = round2_submissions[my_team];
            if my_round2_sub < 0 {
                return 0.0;
            }
            let my_round2_dist =
                game.member_pool(my_team, my_round2_sub as usize)[round2_seed_idx];
            let round2_rank =
                1 + count_less_than(&sorted_buf[..opp_count], my_round2_dist) as u32;
            let round2_points = points_for_rank(round2_rank, num_teams_in_field);

            let round3_plus_value = if round3_rounds > 0 {
                let my_round3_eligible =
                    mask_remove(my_round2_eligible, my_round2_sub as usize);
                let round3_eligible_by_team = next_round_eligible(
                    my_team,
                    my_round3_eligible,
                    competing_teams,
                    &round2_eligible_by_team,
                    &round2_submissions,
                );
                let leaf_seed =
                    derive_seed(&[base_seed, candidate_slot as u32, s2 as u32, 0x9b3a2f01]);
                hungarian_future_value(
                    my_team,
                    my_round3_eligible,
                    competing_teams,
                    &round3_eligible_by_team,
                    leaf_seed,
                    pool_size,
                    round3_rounds,
                    inner_hungarian_samples,
                    num_teams_in_field,
                    game,
                    scratch,
                )
            } else {
                0.0
            };

            round2_points + round3_plus_value
        })
        .sum();

    let avg_round2_plus = total_round2_plus / shared_round2_seeds.len() as f64;
    RefinedScore {
        current_points: round1_points,
        future_points_sum: avg_round2_plus,
    }
}

#[allow(clippy::too_many_arguments)]
fn refine_candidate_depth3(
    candidate_idx: u32,
    candidate_slot: usize,
    my_team: usize,
    my_eligible: EligibleMask,
    competing_teams: &[usize],
    eligible_by_team: &[EligibleMask],
    consensus_opponent_profile: &[i32],
    round1_sampled_profiles: &[[i32; MAX_TEAMS]],
    base_seed: u32,
    pool_size: usize,
    shared_round2_seeds: &[usize],
    shared_round3_seeds: &[Vec<usize>],
    inner_fp_iterations: usize,
    inner_hungarian_samples: usize,
    num_teams_in_field: u32,
    game: &Game,
) -> RefinedScore {
    let (round1_points, my_round2_eligible, round2_eligible_by_team) = refine_round1_setup(
        candidate_idx,
        my_team,
        my_eligible,
        competing_teams,
        eligible_by_team,
        consensus_opponent_profile,
        round1_sampled_profiles,
        num_teams_in_field,
        game,
    );

    if my_round2_eligible == 0 {
        return RefinedScore {
            current_points: round1_points,
            future_points_sum: 0.0,
        };
    }

    let round3_rounds = mask_count(my_round2_eligible).saturating_sub(1);

    let total_round2_plus: f64 = shared_round2_seeds
        .par_iter()
        .enumerate()
        .map_init(Scratch::new, |scratch, (s2, &round2_seed_idx)| {
            let mini_fp_seed =
                derive_seed(&[base_seed, candidate_slot as u32, s2 as u32, 0x6b1f0c2d]);
            let round2_submissions = mini_fp(
                &round2_eligible_by_team,
                competing_teams,
                round2_seed_idx,
                inner_fp_iterations,
                mini_fp_seed,
                pool_size,
                round3_rounds,
                inner_hungarian_samples,
                num_teams_in_field,
                game,
                scratch,
            );

            let mut sorted_buf = [0.0_f64; MAX_TEAMS];
            let opp_count = sorted_opponent_dists_at_seed(
                my_team,
                competing_teams,
                &round2_submissions,
                round2_seed_idx,
                game,
                &mut sorted_buf,
            );

            let my_round2_sub = round2_submissions[my_team];
            if my_round2_sub < 0 {
                return 0.0;
            }
            let my_round2_dist =
                game.member_pool(my_team, my_round2_sub as usize)[round2_seed_idx];
            let round2_rank =
                1 + count_less_than(&sorted_buf[..opp_count], my_round2_dist) as u32;
            let round2_points = points_for_rank(round2_rank, num_teams_in_field);

            let my_round3_eligible =
                mask_remove(my_round2_eligible, my_round2_sub as usize);
            if my_round3_eligible == 0 {
                return round2_points;
            }

            let round3_eligible_by_team = next_round_eligible(
                my_team,
                my_round3_eligible,
                competing_teams,
                &round2_eligible_by_team,
                &round2_submissions,
            );

            let round4_rounds = mask_count(my_round3_eligible).saturating_sub(1);
            let r3_seeds = shared_round3_seeds
                .get(s2)
                .map(|v| v.as_slice())
                .unwrap_or(&[]);

            let mut total_round3_plus = 0.0;
            for (s3, &round3_seed_idx) in r3_seeds.iter().enumerate() {
                let mini_fp_seed3 = derive_seed(&[
                    base_seed,
                    candidate_slot as u32,
                    s2 as u32,
                    s3 as u32,
                    0x4d75c1e9,
                ]);
                let round3_submissions = mini_fp(
                    &round3_eligible_by_team,
                    competing_teams,
                    round3_seed_idx,
                    inner_fp_iterations,
                    mini_fp_seed3,
                    pool_size,
                    round4_rounds,
                    inner_hungarian_samples,
                    num_teams_in_field,
                    game,
                    scratch,
                );

                let mut sorted_buf3 = [0.0_f64; MAX_TEAMS];
                let opp_count3 = sorted_opponent_dists_at_seed(
                    my_team,
                    competing_teams,
                    &round3_submissions,
                    round3_seed_idx,
                    game,
                    &mut sorted_buf3,
                );

                let my_round3_sub = round3_submissions[my_team];
                if my_round3_sub < 0 {
                    continue;
                }
                let my_round3_dist =
                    game.member_pool(my_team, my_round3_sub as usize)[round3_seed_idx];
                let round3_rank =
                    1 + count_less_than(&sorted_buf3[..opp_count3], my_round3_dist) as u32;
                let round3_points = points_for_rank(round3_rank, num_teams_in_field);

                let round4_plus_value = if round4_rounds > 0 {
                    let my_round4_eligible =
                        mask_remove(my_round3_eligible, my_round3_sub as usize);
                    let round4_eligible_by_team = next_round_eligible(
                        my_team,
                        my_round4_eligible,
                        competing_teams,
                        &round3_eligible_by_team,
                        &round3_submissions,
                    );
                    let leaf_seed = derive_seed(&[
                        base_seed,
                        candidate_slot as u32,
                        s2 as u32,
                        s3 as u32,
                        0x2c3e0a17,
                    ]);
                    hungarian_future_value(
                        my_team,
                        my_round4_eligible,
                        competing_teams,
                        &round4_eligible_by_team,
                        leaf_seed,
                        pool_size,
                        round4_rounds,
                        inner_hungarian_samples,
                        num_teams_in_field,
                        game,
                        scratch,
                    )
                } else {
                    0.0
                };

                total_round3_plus += round3_points + round4_plus_value;
            }

            let r3_count = r3_seeds.len();
            let avg_round3_plus = if r3_count > 0 {
                total_round3_plus / r3_count as f64
            } else {
                0.0
            };
            round2_points + avg_round3_plus
        })
        .sum();

    let avg_round2_plus = total_round2_plus / shared_round2_seeds.len() as f64;
    RefinedScore {
        current_points: round1_points,
        future_points_sum: avg_round2_plus,
    }
}

#[allow(clippy::too_many_arguments)]
fn refine_candidate_depth4(
    candidate_idx: u32,
    candidate_slot: usize,
    my_team: usize,
    my_eligible: EligibleMask,
    competing_teams: &[usize],
    eligible_by_team: &[EligibleMask],
    consensus_opponent_profile: &[i32],
    round1_sampled_profiles: &[[i32; MAX_TEAMS]],
    base_seed: u32,
    pool_size: usize,
    shared_round2_seeds: &[usize],
    shared_round3_seeds: &[Vec<usize>],
    shared_round4_seeds: &[Vec<Vec<usize>>],
    inner_fp_iterations: usize,
    inner_hungarian_samples: usize,
    num_teams_in_field: u32,
    game: &Game,
) -> RefinedScore {
    let (round1_points, my_round2_eligible, round2_eligible_by_team) = refine_round1_setup(
        candidate_idx,
        my_team,
        my_eligible,
        competing_teams,
        eligible_by_team,
        consensus_opponent_profile,
        round1_sampled_profiles,
        num_teams_in_field,
        game,
    );

    if my_round2_eligible == 0 {
        return RefinedScore {
            current_points: round1_points,
            future_points_sum: 0.0,
        };
    }

    let round3_rounds = mask_count(my_round2_eligible).saturating_sub(1);

    let total_round2_plus: f64 = shared_round2_seeds
        .par_iter()
        .enumerate()
        .map_init(Scratch::new, |scratch, (s2, &round2_seed_idx)| {
            let mini_fp_seed2 =
                derive_seed(&[base_seed, candidate_slot as u32, s2 as u32, 0x6b1f0c2d]);
            let round2_submissions = mini_fp(
                &round2_eligible_by_team,
                competing_teams,
                round2_seed_idx,
                inner_fp_iterations,
                mini_fp_seed2,
                pool_size,
                round3_rounds,
                inner_hungarian_samples,
                num_teams_in_field,
                game,
                scratch,
            );

            let mut sorted_buf = [0.0_f64; MAX_TEAMS];
            let opp_count = sorted_opponent_dists_at_seed(
                my_team,
                competing_teams,
                &round2_submissions,
                round2_seed_idx,
                game,
                &mut sorted_buf,
            );

            let my_round2_sub = round2_submissions[my_team];
            if my_round2_sub < 0 {
                return 0.0;
            }
            let my_round2_dist =
                game.member_pool(my_team, my_round2_sub as usize)[round2_seed_idx];
            let round2_rank =
                1 + count_less_than(&sorted_buf[..opp_count], my_round2_dist) as u32;
            let round2_points = points_for_rank(round2_rank, num_teams_in_field);

            let my_round3_eligible =
                mask_remove(my_round2_eligible, my_round2_sub as usize);
            if my_round3_eligible == 0 {
                return round2_points;
            }

            let round3_eligible_by_team = next_round_eligible(
                my_team,
                my_round3_eligible,
                competing_teams,
                &round2_eligible_by_team,
                &round2_submissions,
            );

            let round4_rounds = mask_count(my_round3_eligible).saturating_sub(1);
            let r3_seeds = shared_round3_seeds
                .get(s2)
                .map(|v| v.as_slice())
                .unwrap_or(&[]);

            let mut total_round3_plus = 0.0;
            for (s3, &round3_seed_idx) in r3_seeds.iter().enumerate() {
                let mini_fp_seed3 = derive_seed(&[
                    base_seed,
                    candidate_slot as u32,
                    s2 as u32,
                    s3 as u32,
                    0x4d75c1e9,
                ]);
                let round3_submissions = mini_fp(
                    &round3_eligible_by_team,
                    competing_teams,
                    round3_seed_idx,
                    inner_fp_iterations,
                    mini_fp_seed3,
                    pool_size,
                    round4_rounds,
                    inner_hungarian_samples,
                    num_teams_in_field,
                    game,
                    scratch,
                );

                let mut sorted_buf3 = [0.0_f64; MAX_TEAMS];
                let opp_count3 = sorted_opponent_dists_at_seed(
                    my_team,
                    competing_teams,
                    &round3_submissions,
                    round3_seed_idx,
                    game,
                    &mut sorted_buf3,
                );

                let my_round3_sub = round3_submissions[my_team];
                if my_round3_sub < 0 {
                    continue;
                }
                let my_round3_dist =
                    game.member_pool(my_team, my_round3_sub as usize)[round3_seed_idx];
                let round3_rank =
                    1 + count_less_than(&sorted_buf3[..opp_count3], my_round3_dist) as u32;
                let round3_points = points_for_rank(round3_rank, num_teams_in_field);

                let my_round4_eligible =
                    mask_remove(my_round3_eligible, my_round3_sub as usize);
                if my_round4_eligible == 0 {
                    total_round3_plus += round3_points;
                    continue;
                }

                let round4_eligible_by_team = next_round_eligible(
                    my_team,
                    my_round4_eligible,
                    competing_teams,
                    &round3_eligible_by_team,
                    &round3_submissions,
                );

                let round5_rounds = mask_count(my_round4_eligible).saturating_sub(1);
                let r4_seeds = shared_round4_seeds
                    .get(s2)
                    .and_then(|v| v.get(s3))
                    .map(|v| v.as_slice())
                    .unwrap_or(&[]);

                let mut total_round4_plus = 0.0;
                for (s4, &round4_seed_idx) in r4_seeds.iter().enumerate() {
                    let mini_fp_seed4 = derive_seed(&[
                        base_seed,
                        candidate_slot as u32,
                        s2 as u32,
                        s3 as u32,
                        s4 as u32,
                        0x1f8e7b03,
                    ]);
                    let round4_submissions = mini_fp(
                        &round4_eligible_by_team,
                        competing_teams,
                        round4_seed_idx,
                        inner_fp_iterations,
                        mini_fp_seed4,
                        pool_size,
                        round5_rounds,
                        inner_hungarian_samples,
                        num_teams_in_field,
                        game,
                        scratch,
                    );

                    let mut sorted_buf4 = [0.0_f64; MAX_TEAMS];
                    let opp_count4 = sorted_opponent_dists_at_seed(
                        my_team,
                        competing_teams,
                        &round4_submissions,
                        round4_seed_idx,
                        game,
                        &mut sorted_buf4,
                    );

                    let my_round4_sub = round4_submissions[my_team];
                    if my_round4_sub < 0 {
                        continue;
                    }
                    let my_round4_dist =
                        game.member_pool(my_team, my_round4_sub as usize)[round4_seed_idx];
                    let round4_rank =
                        1 + count_less_than(&sorted_buf4[..opp_count4], my_round4_dist) as u32;
                    let round4_points = points_for_rank(round4_rank, num_teams_in_field);

                    let round5_plus_value = if round5_rounds > 0 {
                        let my_round5_eligible =
                            mask_remove(my_round4_eligible, my_round4_sub as usize);
                        let round5_eligible_by_team = next_round_eligible(
                            my_team,
                            my_round5_eligible,
                            competing_teams,
                            &round4_eligible_by_team,
                            &round4_submissions,
                        );
                        let leaf_seed = derive_seed(&[
                            base_seed,
                            candidate_slot as u32,
                            s2 as u32,
                            s3 as u32,
                            s4 as u32,
                            0xe1d27aff,
                        ]);
                        hungarian_future_value(
                            my_team,
                            my_round5_eligible,
                            competing_teams,
                            &round5_eligible_by_team,
                            leaf_seed,
                            pool_size,
                            round5_rounds,
                            inner_hungarian_samples,
                            num_teams_in_field,
                            game,
                            scratch,
                        )
                    } else {
                        0.0
                    };

                    total_round4_plus += round4_points + round5_plus_value;
                }

                let r4_count = r4_seeds.len();
                let avg_round4_plus = if r4_count > 0 {
                    total_round4_plus / r4_count as f64
                } else {
                    0.0
                };
                total_round3_plus += round3_points + avg_round4_plus;
            }

            let r3_count = r3_seeds.len();
            let avg_round3_plus = if r3_count > 0 {
                total_round3_plus / r3_count as f64
            } else {
                0.0
            };
            round2_points + avg_round3_plus
        })
        .sum();

    let avg_round2_plus = total_round2_plus / shared_round2_seeds.len() as f64;
    RefinedScore {
        current_points: round1_points,
        future_points_sum: avg_round2_plus,
    }
}

// ─── Strategy report (transparency / debugging) ──────────────────────────────

/// Per-team data exposed in the strategy report. Indices are global (over the
/// full team list, not just competing teams). Names live on the JS side and are
/// resolved by index there.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TeamReport {
    /// Fraction of phase-1 FP iterations where this team submitted each member.
    /// Length = team's `member_count`. Sums to 1 if the team competed, 0 vec
    /// otherwise.
    submission_freqs: Vec<f64>,
    /// Best distance (km) from each member's points to the current target.
    /// Length = team's `member_count`. Infinity for ineligible members.
    /// Lets the modal show *why* FP picks who it picks — closest member first.
    member_distances: Vec<f64>,
    /// Mode of FP history (member index), or `-1` if non-competing / no history.
    consensus_pick: i32,
    /// Average points this team would score across the sampled round-1 games,
    /// assuming my team plays the top recommendation. (Lets the user see "Bob's
    /// team is expected to score ~6 points".)
    expected_points: f64,
    /// Distribution of ranks across the sampled games (length =
    /// num_teams_in_field). `rank_distribution[i]` is the fraction of games
    /// where this team ended at rank `i+1`.
    rank_distribution: Vec<f64>,
}

/// Per-candidate detail for my team. Lets the user see WHY a candidate's
/// expected points came out the way they did — e.g. "80% rank 5, 20% rank 4".
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MyCandidateReport {
    member_index: u32,
    /// Distribution of ranks across the sampled round-1 games for this
    /// candidate (length = num_teams_in_field).
    rank_distribution: Vec<f64>,
}

/// One representative game where each opponent plays its consensus pick and I
/// play my top recommendation. Useful for the "what does an average round look
/// like" view in the modal.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AverageGame {
    /// `submissions[t]` = the member index team `t` is submitting, or `-1`.
    submissions: Vec<i32>,
    /// `ranks[t]` = the resulting rank (1-based), or `0` if not playing.
    ranks: Vec<u32>,
    /// `points[t]` = the resulting points for team `t`.
    points: Vec<f64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct StrategyReport {
    teams: Vec<TeamReport>,
    my_candidates: Vec<MyCandidateReport>,
    average_game: Option<AverageGame>,
    my_team_index: u32,
    num_teams_in_field: u32,
    num_round1_samples: u32,
    iterations_run: u32,
}

#[allow(clippy::too_many_arguments)]
fn build_report(
    game: &Game,
    my_team: usize,
    competing_teams: &[usize],
    num_teams_in_field: u32,
    opp_pick_distribution: &[OppPickDistribution],
    my_history_last: Option<i32>,
    consensus_opponent_profile: &[i32],
    my_round1_exact: &[f64],
    my_rank_distributions: &[Vec<f64>],
    depth1_ranking: &[ScoredCandidate],
    iterations_run: u32,
    num_round1_evaluations: u32,
    sampling_seed: u32,
) -> StrategyReport {
    // ─── Per-team submission frequencies + member distances ─────────────
    // submission_freqs comes straight from `opp_pick_distribution` — softmax
    // probabilities over depth-2 scores (or singleton at the consensus pick
    // for converged opponents). For depth-1-only runs everything is a
    // singleton.
    let mut team_reports: Vec<TeamReport> = Vec::with_capacity(game.num_teams);
    for t in 0..game.num_teams {
        let n_members = game.member_count(t);
        let mut freqs = vec![0.0_f64; n_members];
        if t != my_team {
            for &(m, p) in &opp_pick_distribution[t] {
                let mi = m as usize;
                if mi < n_members {
                    freqs[mi] = p;
                }
            }
        }

        let member_distances: Vec<f64> =
            (0..n_members).map(|m| game.member_current(t, m)).collect();

        team_reports.push(TeamReport {
            submission_freqs: freqs,
            member_distances,
            consensus_pick: consensus_opponent_profile[t],
            expected_points: 0.0,
            rank_distribution: vec![0.0; num_teams_in_field as usize],
        });
    }

    // ─── Per-team expected points + rank distribution (re-enumerate) ───
    // Same joint enumeration we did to compute my_round1_exact, but this pass
    // also computes ranks for OTHER teams (not just mine). Uses the
    // post-refinement top recommendation as "what I'd play". Re-running the
    // enumeration here keeps build_report self-contained and uses the latest
    // refined top instead of the depth-1 top.
    let my_pick: i32 = depth1_ranking
        .first()
        .map(|c| c.member_index as i32)
        .or(my_history_last)
        .unwrap_or(-1);

    if my_pick >= 0 {
        let uncertain_opps: Vec<usize> = competing_teams
            .iter()
            .copied()
            .filter(|&t| t != my_team && opp_pick_distribution[t].len() > 1)
            .collect();

        let mut team_rank_acc: Vec<Vec<f64>> = (0..game.num_teams)
            .map(|_| vec![0.0_f64; num_teams_in_field as usize])
            .collect();
        let mut team_expected_acc: Vec<f64> = vec![0.0; game.num_teams];
        let mut report_rng = Mulberry32::new(derive_seed(&[sampling_seed, 0xfeed_face]));

        iterate_joint_combinations(
            &uncertain_opps,
            opp_pick_distribution,
            &mut report_rng,
            |combo, joint_prob| {
                let mut entries: Vec<(usize, f64)> =
                    Vec::with_capacity(num_teams_in_field as usize);
                for &t in competing_teams {
                    let pick: i32 = if t == my_team {
                        my_pick
                    } else if let Some(combo_idx) = uncertain_opps.iter().position(|&u| u == t) {
                        combo[combo_idx] as i32
                    } else if let Some(&(m, _)) = opp_pick_distribution[t].first() {
                        m as i32
                    } else {
                        -1
                    };
                    if pick >= 0 {
                        entries.push((t, game.member_current(t, pick as usize)));
                    }
                }
                entries.sort_by(|a, b| a.1.total_cmp(&b.1));
                for (rank_idx, &(t, _)) in entries.iter().enumerate() {
                    if rank_idx < num_teams_in_field as usize {
                        team_rank_acc[t][rank_idx] += joint_prob;
                        team_expected_acc[t] +=
                            points_for_rank((rank_idx + 1) as u32, num_teams_in_field) * joint_prob;
                    }
                }
            },
        );

        for t in 0..game.num_teams {
            team_reports[t].rank_distribution = team_rank_acc[t].clone();
            team_reports[t].expected_points = team_expected_acc[t];
        }
    }

    // ─── Per-my-candidate rank distribution + currentPoints ─────────────
    // Both already computed via enumeration in compute_strategy and passed in.
    let mut my_candidates_report: Vec<MyCandidateReport> = Vec::with_capacity(depth1_ranking.len());
    for cand in depth1_ranking {
        let idx = cand.member_index as usize;
        let dist = if idx < my_rank_distributions.len() && !my_rank_distributions[idx].is_empty() {
            my_rank_distributions[idx].clone()
        } else {
            vec![0.0; num_teams_in_field as usize]
        };
        my_candidates_report.push(MyCandidateReport {
            member_index: cand.member_index,
            rank_distribution: dist,
        });
    }
    // Suppress unused warning when my_round1_exact is unused at this point
    // (the candidates table reads currentPoints from depth1_ranking, which was
    // already overridden with the exact value in compute_strategy).
    let _ = my_round1_exact;

    // ─── Average game (one representative round) ────────────────────────
    let average_game = if my_pick >= 0 {
        let mut submissions = vec![-1i32; game.num_teams];
        for &t in competing_teams {
            submissions[t] = if t == my_team {
                my_pick
            } else {
                consensus_opponent_profile[t]
            };
        }

        let mut entries: Vec<(usize, f64)> = Vec::new();
        for &t in competing_teams {
            let sub = submissions[t];
            if sub >= 0 {
                entries.push((t, game.member_current(t, sub as usize)));
            }
        }
        entries.sort_by(|a, b| a.1.total_cmp(&b.1));

        let mut ranks = vec![0u32; game.num_teams];
        let mut points = vec![0.0_f64; game.num_teams];
        for (rank_idx, &(t, _)) in entries.iter().enumerate() {
            let rank = (rank_idx + 1) as u32;
            ranks[t] = rank;
            points[t] = points_for_rank(rank, num_teams_in_field);
        }

        Some(AverageGame {
            submissions,
            ranks,
            points,
        })
    } else {
        None
    };

    StrategyReport {
        teams: team_reports,
        my_candidates: my_candidates_report,
        average_game,
        my_team_index: my_team as u32,
        num_teams_in_field,
        num_round1_samples: num_round1_evaluations,
        iterations_run,
    }
}

// ─── Top-level run ───────────────────────────────────────────────────────────

/// Output layout:
/// `[num_results, iterations_run, converged_flag,
///   (member_index, current_points, future_points_sum, total_expected_points)…]`
///
/// `report_cb` is called once at the end of the compute with a serialized
/// `StrategyReport` object — see the `build_report` doc for what's in it.
#[wasm_bindgen]
pub fn compute_strategy(
    member_counts: &[u32],
    current_distances: &[f64],
    enabled_mask: &[u8],
    has_points_mask: &[u8],
    pool_distances: &[f64],
    config: JsValue,
    progress_cb: &js_sys::Function,
    report_cb: &js_sys::Function,
) -> Vec<f64> {
    let cfg: StrategyConfig = match serde_wasm_bindgen::from_value(config) {
        Ok(c) => c,
        Err(_) => return vec![0.0, 0.0, 1.0],
    };

    // Hard limits — the bitmask refactor needs members ≤ 32 and the stack
    // arrays need teams ≤ MAX_TEAMS. Bail out cleanly if exceeded.
    if member_counts.len() > MAX_TEAMS {
        return vec![0.0, 0.0, 1.0];
    }
    for &c in member_counts {
        if c as usize > MAX_MEMBERS {
            return vec![0.0, 0.0, 1.0];
        }
    }

    let game = Game::new(
        member_counts,
        current_distances,
        enabled_mask,
        has_points_mask,
        pool_distances,
        cfg.pool_size as usize,
    );

    let my_team = cfg.my_team_index as usize;
    if my_team >= game.num_teams {
        return vec![0.0, 0.0, 1.0];
    }

    let eligible_by_team = build_eligible(&game);
    let my_eligible = eligible_by_team[my_team];
    if my_eligible == 0 {
        return vec![0.0, 0.0, 1.0];
    }

    let competing_teams: Vec<usize> = (0..game.num_teams)
        .filter(|&t| eligible_by_team[t] != 0)
        .collect();
    let num_teams_in_field = competing_teams.len() as u32;

    // An empty seed pool has no future rounds to draw. Deep mode's refinement and Monte
    // Carlo's report would read pool rows that aren't there, so those runs bail out like the
    // other inputs the kernel can't use. A run that never reaches them still answers.
    if cfg.pool_size == 0 && mask_count(my_eligible) > 1 {
        let deep_refines = cfg.max_iterations > 0
            && cfg.lookahead_depth >= 2
            && cfg.refinement_k > 0
            && cfg.round2_samples > 0;
        if cfg.algorithm == 1 || deep_refines {
            return vec![0.0, 0.0, 1.0];
        }
    }

    // Dispatch on algorithm. The deep path stays inline below; the MC path is
    // delegated to a separate function.
    if cfg.algorithm == 1 {
        return compute_strategy_monte_carlo(
            &cfg,
            &game,
            my_team,
            my_eligible,
            &eligible_by_team,
            &competing_teams,
            num_teams_in_field,
            progress_cb,
            report_cb,
        );
    }

    let mut top_rng = Mulberry32::new(cfg.sampling_seed);
    let future_rounds_for_me = mask_count(my_eligible).saturating_sub(1);
    let pool_size = cfg.pool_size as usize;

    // Pre-sample shared depth-1 future seed sequences (CRN, identical to JS).
    let mut shared_futures: Vec<Vec<usize>> = Vec::new();
    if future_rounds_for_me > 0 && pool_size > 0 {
        for _ in 0..cfg.num_future_samples {
            let mut sample = Vec::with_capacity(future_rounds_for_me);
            for _ in 0..future_rounds_for_me {
                sample.push(top_rng.next_index(pool_size));
            }
            shared_futures.push(sample);
        }
    }

    // ─── Greedy initialization at the current target seed ───────────────
    let mut current_submission = [-1i32; MAX_TEAMS];
    for &t in &competing_teams {
        let mask = eligible_by_team[t];
        let mut best_idx = mask_first(mask);
        let mut best_dist = game.member_current(t, best_idx);
        for idx in iter_mask(mask) {
            if idx == best_idx {
                continue;
            }
            let d = game.member_current(t, idx);
            if d < best_dist {
                best_dist = d;
                best_idx = idx;
            }
        }
        current_submission[t] = best_idx as i32;
    }

    // ─── Phase 1: depth-1 fictitious play ───────────────────────────────
    let mut my_history: Vec<Vec<ScoredCandidate>> = Vec::new();
    let mut opp_history: Vec<Vec<u32>> = vec![Vec::new(); game.num_teams];
    let mut iterations_run: u32 = 0;
    let mut converged = false;

    for iter in 0..cfg.max_iterations as usize {
        let mut any_change = false;

        for &team in &competing_teams {
            let eligible = eligible_by_team[team];
            let sorted_opp =
                sorted_opponent_dists_current(team, &competing_teams, &current_submission, &game);
            let ranked = score_all_candidates_depth1(
                team,
                eligible,
                &sorted_opp,
                &competing_teams,
                &eligible_by_team,
                &current_submission,
                &shared_futures,
                num_teams_in_field,
                &game,
            );
            if let Some(best) = ranked.first() {
                if current_submission[team] != best.member_index as i32 {
                    current_submission[team] = best.member_index as i32;
                    any_change = true;
                }
            }
        }

        iterations_run = (iter as u32) + 1;

        // Snapshot my team against the end-of-iteration profile (for averaging).
        let sorted_opp_me =
            sorted_opponent_dists_current(my_team, &competing_teams, &current_submission, &game);
        let my_snapshot = score_all_candidates_depth1(
            my_team,
            my_eligible,
            &sorted_opp_me,
            &competing_teams,
            &eligible_by_team,
            &current_submission,
            &shared_futures,
            num_teams_in_field,
            &game,
        );
        my_history.push(my_snapshot);

        for &opp in &competing_teams {
            if opp == my_team {
                continue;
            }
            let sub = current_submission[opp];
            if sub >= 0 {
                opp_history[opp].push(sub as u32);
            }
        }

        report_progress(
            progress_cb,
            0,
            iterations_run,
            cfg.max_iterations,
            !any_change,
        );

        if !any_change {
            converged = true;
            break;
        }
    }

    let mut depth1_ranking = average_history(&my_history);

    // Mode-of-history opponent profile (depth-1). Will be replaced per-opponent
    // by the depth-2 winner inside the phase-2 block below — opponents that
    // oscillated in FP but have a clear depth-2 best response get their pick
    // resolved to the depth-2 winner (the "simulations against simulations"
    // step). For depth-1-only runs we just keep the FP mode.
    let mut consensus_opponent_profile = [-1i32; MAX_TEAMS];
    for &opp in &competing_teams {
        if opp == my_team {
            continue;
        }
        let history = &opp_history[opp];
        if !history.is_empty() {
            consensus_opponent_profile[opp] = mode_of(history) as i32;
        } else {
            consensus_opponent_profile[opp] = current_submission[opp];
        }
    }

    // `opp_pick_distribution[t]` is the probability distribution over team `t`'s
    // candidate picks. Singleton = deterministic pick; multi-element = real
    // uncertainty (softmax over depth-2 lookahead scores).
    //
    // Initialized to a deterministic distribution at the depth-1 consensus pick
    // per opponent. The phase-2 block below replaces this with the softmax
    // distribution over depth-2 scores for opponents that oscillated in FP.
    // This default also serves as the fallback for depth-1-only runs.
    let mut opp_pick_distribution: Vec<OppPickDistribution> =
        vec![Vec::new(); game.num_teams];
    for &opp in &competing_teams {
        if opp == my_team {
            continue;
        }
        if consensus_opponent_profile[opp] >= 0 {
            opp_pick_distribution[opp].push((consensus_opponent_profile[opp] as u32, 1.0));
        }
    }

    // Per-candidate exact round-1 expected points and rank distributions,
    // computed via joint enumeration over `opp_pick_distribution`. Indexed by
    // member index. `my_round1_exact[m]` is `None` until phase 2 fills it in.
    let mut my_round1_exact: Vec<f64> = vec![0.0; MAX_MEMBERS];
    let mut my_rank_distributions: Vec<Vec<f64>> = vec![Vec::new(); MAX_MEMBERS];
    // Number of joint combinations actually evaluated (or `NUM_ROUND1_MC_SAMPLES`
    // if we hit the MC fallback). Surfaced in the report.
    let mut num_round1_evaluations: u32 = 0;

    // ─── Phase 2: refinement on top K ───────────────────────────────────
    if future_rounds_for_me > 0
        && cfg.refinement_k > 0
        && cfg.lookahead_depth >= 2
        && !depth1_ranking.is_empty()
    {
        let k = (cfg.refinement_k as usize).min(depth1_ranking.len());

        // Pre-sample CRN seeds. shared_round2_seeds is needed by both the
        // opponent depth-2 tiebreaker and my team's refinement loop, so it
        // sits at the top of the block.
        let mut shared_round2_seeds: Vec<usize> = Vec::with_capacity(cfg.round2_samples as usize);
        for _ in 0..cfg.round2_samples {
            shared_round2_seeds.push(top_rng.next_index(pool_size));
        }
        let mut shared_round3_seeds: Vec<Vec<usize>> = Vec::new();
        if cfg.lookahead_depth >= 3 {
            for _ in 0..cfg.round2_samples {
                let mut inner = Vec::with_capacity(cfg.round3_samples as usize);
                for _ in 0..cfg.round3_samples {
                    inner.push(top_rng.next_index(pool_size));
                }
                shared_round3_seeds.push(inner);
            }
        }
        let mut shared_round4_seeds: Vec<Vec<Vec<usize>>> = Vec::new();
        if cfg.lookahead_depth >= 4 {
            for _ in 0..cfg.round2_samples {
                let mut r3_layer: Vec<Vec<usize>> = Vec::with_capacity(cfg.round3_samples as usize);
                for _ in 0..cfg.round3_samples {
                    let mut r4_layer = Vec::with_capacity(cfg.round4_samples as usize);
                    for _ in 0..cfg.round4_samples {
                        r4_layer.push(top_rng.next_index(pool_size));
                    }
                    r3_layer.push(r4_layer);
                }
                shared_round4_seeds.push(r3_layer);
            }
        }

        let refinement_base_seed = derive_seed(&[cfg.sampling_seed, 0xb1c0a577]);

        // ─── Depth-2 opponent tiebreaker (softmax) ───────────────────
        // For each opponent that oscillated in depth-1 FP, run depth-2
        // refinement from THAT opponent's perspective and compute a softmax
        // probability distribution over their candidates. Smooth weighting
        // (no arbitrary epsilon cliff) — a 1-pt gap collapses to ~99/1, a
        // 0.1-pt gap stays around 62/38, and true ties stay 50/50.
        //
        // Converged teams skip the refinement; their distribution is the
        // singleton at the consensus member.
        let empty_round1_profiles: Vec<[i32; MAX_TEAMS]> = Vec::new();

        for &opp in &competing_teams {
            if opp == my_team {
                continue;
            }
            let opp_eligible = eligible_by_team[opp];
            let opp_count = mask_count(opp_eligible);
            if opp_count == 0 {
                continue;
            }

            // Count distinct members in this opponent's FP history. If they
            // converged, skip the depth-2 work — `opp_pick_distribution[opp]`
            // was pre-initialized to a singleton at their consensus pick.
            let history = &opp_history[opp];
            let mut seen = [false; MAX_MEMBERS];
            let mut distinct = 0u32;
            for &sub in history {
                let s = sub as usize;
                if s < MAX_MEMBERS && !seen[s] {
                    seen[s] = true;
                    distinct += 1;
                }
            }
            if distinct <= 1 {
                continue;
            }

            // Score each eligible member with depth-2 from this opponent's
            // POV. `candidate_slot = opp` gives each opponent its own seed
            // sub-stream so the sampling is decorrelated across opponents.
            let mut scores: Vec<(u32, f64)> = Vec::with_capacity(opp_count);
            for member_idx in iter_mask(opp_eligible) {
                let refined = refine_candidate_depth2(
                    member_idx as u32,
                    opp,
                    opp,
                    opp_eligible,
                    &competing_teams,
                    &eligible_by_team,
                    &consensus_opponent_profile,
                    &empty_round1_profiles,
                    refinement_base_seed,
                    pool_size,
                    &shared_round2_seeds,
                    cfg.inner_fp_iterations as usize,
                    cfg.inner_hungarian_samples as usize,
                    num_teams_in_field,
                    &game,
                );
                let total = refined.current_points + refined.future_points_sum;
                scores.push((member_idx as u32, total));
            }

            opp_pick_distribution[opp] = softmax_distribution(&scores);
        }

        // Update consensus_opponent_profile to use the highest-probability
        // pick per opponent (first element after softmax sort = argmax). My
        // team's refinement loop below uses this for its round-2+ reduced
        // roster setup.
        for &opp in &competing_teams {
            if opp == my_team {
                continue;
            }
            if let Some(&(top_member, _)) = opp_pick_distribution[opp].first() {
                consensus_opponent_profile[opp] = top_member as i32;
            }
        }

        // ─── Exact round-1 expected points + rank distributions ─────
        // Identify uncertain opponents (those with multi-element softmax
        // distributions) and enumerate the joint product of their picks. For
        // each combination we compute the resulting opponent ordering once
        // and rank every one of MY eligible candidates against it. The joint
        // probability weights the rank histogram. Falls back to importance
        // sampling if the cartesian product blows past MAX_ENUMERATION_COMBOS.
        let uncertain_opps: Vec<usize> = competing_teams
            .iter()
            .copied()
            .filter(|&t| t != my_team && opp_pick_distribution[t].len() > 1)
            .collect();
        let total_combinations: usize = uncertain_opps
            .iter()
            .map(|&t| opp_pick_distribution[t].len())
            .product::<usize>()
            .max(1);
        num_round1_evaluations = if total_combinations <= MAX_ENUMERATION_COMBOS {
            total_combinations as u32
        } else {
            NUM_ROUND1_MC_SAMPLES as u32
        };

        // Per-member distance and rank-distribution buffers for my team.
        let mut my_dist_per_member = [0.0_f64; MAX_MEMBERS];
        let mut my_eligible_indices: Vec<usize> = Vec::with_capacity(MAX_MEMBERS);
        for cand in iter_mask(my_eligible) {
            my_dist_per_member[cand] = game.member_current(my_team, cand);
            my_eligible_indices.push(cand);
            my_rank_distributions[cand] = vec![0.0; num_teams_in_field as usize];
            my_round1_exact[cand] = 0.0;
        }

        let mut profile_rng =
            Mulberry32::new(derive_seed(&[cfg.sampling_seed, 0xc0c0c001]));

        iterate_joint_combinations(
            &uncertain_opps,
            &opp_pick_distribution,
            &mut profile_rng,
            |combo, joint_prob| {
                // Build the sorted opponent distance buffer for this combo.
                let mut opp_dists_buf = [0.0_f64; MAX_TEAMS];
                let mut opp_count = 0;
                for &opp in &competing_teams {
                    if opp == my_team {
                        continue;
                    }
                    // Find this opponent's pick: from `combo` if uncertain,
                    // else the singleton in their distribution.
                    let pick: i32 = if let Some(combo_idx) =
                        uncertain_opps.iter().position(|&t| t == opp)
                    {
                        combo[combo_idx] as i32
                    } else if let Some(&(m, _)) = opp_pick_distribution[opp].first() {
                        m as i32
                    } else {
                        -1
                    };
                    if pick < 0 {
                        continue;
                    }
                    opp_dists_buf[opp_count] = game.member_current(opp, pick as usize);
                    opp_count += 1;
                }
                sort_asc(&mut opp_dists_buf[..opp_count]);
                let opp_dists = &opp_dists_buf[..opp_count];

                // Rank every eligible candidate of my team against this combo
                // and accumulate the weighted contribution.
                for &cand in &my_eligible_indices {
                    let my_d = my_dist_per_member[cand];
                    let rank_idx = count_less_than(opp_dists, my_d);
                    let rank = (rank_idx + 1) as u32;
                    if rank_idx < num_teams_in_field as usize {
                        my_rank_distributions[cand][rank_idx] += joint_prob;
                    }
                    my_round1_exact[cand] +=
                        points_for_rank(rank, num_teams_in_field) * joint_prob;
                }
            },
        );

        // Refinement uses an empty round1 profile list so refine_round1_setup
        // falls back to the consensus path internally; we then OVERRIDE the
        // current_points with the exact value computed via enumeration above.
        // The refinement is still doing the real work for the round-2+ value.
        let empty_for_refine: Vec<[i32; MAX_TEAMS]> = Vec::new();
        for i in 0..k {
            let candidate = depth1_ranking[i];

            report_progress(progress_cb, 1, (i as u32) + 1, k as u32, false);

            let refined = match cfg.lookahead_depth {
                4 => refine_candidate_depth4(
                    candidate.member_index,
                    i,
                    my_team,
                    my_eligible,
                    &competing_teams,
                    &eligible_by_team,
                    &consensus_opponent_profile,
                    &empty_for_refine,
                    refinement_base_seed,
                    pool_size,
                    &shared_round2_seeds,
                    &shared_round3_seeds,
                    &shared_round4_seeds,
                    cfg.inner_fp_iterations as usize,
                    cfg.inner_hungarian_samples as usize,
                    num_teams_in_field,
                    &game,
                ),
                3 => refine_candidate_depth3(
                    candidate.member_index,
                    i,
                    my_team,
                    my_eligible,
                    &competing_teams,
                    &eligible_by_team,
                    &consensus_opponent_profile,
                    &empty_for_refine,
                    refinement_base_seed,
                    pool_size,
                    &shared_round2_seeds,
                    &shared_round3_seeds,
                    cfg.inner_fp_iterations as usize,
                    cfg.inner_hungarian_samples as usize,
                    num_teams_in_field,
                    &game,
                ),
                _ => refine_candidate_depth2(
                    candidate.member_index,
                    i,
                    my_team,
                    my_eligible,
                    &competing_teams,
                    &eligible_by_team,
                    &consensus_opponent_profile,
                    &empty_for_refine,
                    refinement_base_seed,
                    pool_size,
                    &shared_round2_seeds,
                    cfg.inner_fp_iterations as usize,
                    cfg.inner_hungarian_samples as usize,
                    num_teams_in_field,
                    &game,
                ),
            };

            // Override current_points with the exact softmax-enumeration value.
            // refined.current_points was computed against the consensus profile
            // as a fallback; the exact value already accounts for all
            // probability-weighted opponent combinations.
            let exact_round1 = my_round1_exact[candidate.member_index as usize];
            depth1_ranking[i] = ScoredCandidate {
                member_index: candidate.member_index,
                current_points: exact_round1,
                expected_future_points_sum: refined.future_points_sum,
                total_expected_points: exact_round1 + refined.future_points_sum,
            };
        }

        depth1_ranking.sort_by(|a, b| {
            b.total_expected_points
                .total_cmp(&a.total_expected_points)
        });
    }

    // ─── Build and emit the strategy report ─────────────────────────────
    let my_history_last: Option<i32> = depth1_ranking
        .first()
        .map(|c| c.member_index as i32);
    let report = build_report(
        &game,
        my_team,
        &competing_teams,
        num_teams_in_field,
        &opp_pick_distribution,
        my_history_last,
        &consensus_opponent_profile,
        &my_round1_exact,
        &my_rank_distributions,
        &depth1_ranking,
        iterations_run,
        num_round1_evaluations,
        cfg.sampling_seed,
    );
    if let Ok(report_js) = serde_wasm_bindgen::to_value(&report) {
        let _ = report_cb.call1(&JsValue::NULL, &report_js);
    }

    // ─── Pack output ────────────────────────────────────────────────────
    let mut out = Vec::with_capacity(3 + depth1_ranking.len() * 4);
    out.push(depth1_ranking.len() as f64);
    out.push(iterations_run as f64);
    out.push(if converged { 1.0 } else { 0.0 });
    for r in &depth1_ranking {
        out.push(r.member_index as f64);
        out.push(r.current_points);
        out.push(r.expected_future_points_sum);
        out.push(r.total_expected_points);
    }
    out
}

#[inline]
fn report_progress(cb: &js_sys::Function, phase: u32, step: u32, total: u32, converged: bool) {
    let _ = cb.call4(
        &JsValue::NULL,
        &JsValue::from(phase),
        &JsValue::from(step),
        &JsValue::from(total),
        &JsValue::from(if converged { 1u32 } else { 0u32 }),
    );
}

// ─── Monte Carlo compute path ────────────────────────────────────────────────

/// Greedy per-round assignment: for each round in order, pick the closest
/// unused member. `cost_matrix` is row-major (rows × cols). Writes
/// `assignment[round] = member_idx_in_rows` (or `usize::MAX`) for each round.
fn greedy_round_assign(
    cost_matrix: &[f64],
    rows: usize,
    cols: usize,
    assignment: &mut [usize; MAX_MEMBERS],
) {
    for slot in assignment.iter_mut().take(cols) {
        *slot = usize::MAX;
    }
    let mut used: u32 = 0;
    for round in 0..cols {
        let mut best_member = usize::MAX;
        let mut best_dist = f64::INFINITY;
        for mi in 0..rows {
            if used & (1 << mi) != 0 {
                continue;
            }
            let d = cost_matrix[mi * cols + round];
            if d < best_dist {
                best_dist = d;
                best_member = mi;
            }
        }
        if best_member != usize::MAX {
            assignment[round] = best_member;
            used |= 1u32 << best_member;
        }
    }
}

/// Iterative best-response Monte Carlo. The "MC vs MC" mode where every team
/// independently runs its own MC search to optimise its own points, all
/// against each other.
///
/// Algorithm:
/// 1. Initialize each team's round-0 policy via greedy (closest eligible member).
/// 2. For `MC_BR_ITERATIONS` iterations, **Gauss-Seidel** update across teams:
///    For each team T (in `competing_teams` order):
///      For each of T's eligible candidates C:
///        Run `MC_BR_SIMS` simulations where T plays C at round 0, every other
///        team plays its CURRENT policy at round 0, all teams play greedy for
///        the future rounds (constrained by their round-0 pick).
///        Score T's total points across the sims.
///      Update T's policy to the argmax candidate immediately — so later
///      teams in the same iteration see the new pick (true FP semantics).
/// 3. Track each team's policy across iterations + my team's per-candidate
///    score across iterations.
/// 4. Output: my team's per-candidate score averaged across all iterations
///    (handles non-convergence the same way deep-mode `average_history` does).
///
/// Cost: ~10 iters × 20 teams × 6 candidates × 200 sims = 240k full-game sims,
/// ~200-400ms wall-clock. Each team's evaluation is genuinely doing work
/// (rather than the previous greedy single-pass MC which finished in ~50ms
/// without learning anything).
#[allow(clippy::too_many_arguments)]
fn compute_strategy_monte_carlo(
    cfg: &StrategyConfig,
    game: &Game,
    my_team: usize,
    my_eligible: EligibleMask,
    eligible_by_team: &[EligibleMask],
    competing_teams: &[usize],
    num_teams_in_field: u32,
    progress_cb: &js_sys::Function,
    report_cb: &js_sys::Function,
) -> Vec<f64> {
    /// Outer self-play iterations. Each iteration is one full pass over all
    /// teams, each updating its round-0 policy via best response to current
    /// state.
    const MC_BR_ITERATIONS: usize = 10;
    /// Inner sim count per (team, candidate) evaluation. CRN-shared across
    /// all candidates in a single iteration via the pre-sampled seed sequences.
    const MC_BR_SIMS: usize = 200;

    let pool_size = cfg.pool_size as usize;
    let total_rounds = mask_count(my_eligible);
    let future_rounds = total_rounds.saturating_sub(1);

    let candidate_indices: Vec<usize> = iter_mask(my_eligible).collect();
    let n_my_candidates = candidate_indices.len();

    // ─── Initialize each team's policy via greedy ────────────────────────
    let mut team_policies = vec![-1i32; game.num_teams];
    for &t in competing_teams {
        let eligible = eligible_by_team[t];
        if eligible == 0 {
            continue;
        }
        let mut best = mask_first(eligible);
        let mut best_d = game.member_current(t, best);
        for m in iter_mask(eligible) {
            let d = game.member_current(t, m);
            if d < best_d {
                best_d = d;
                best = m;
            }
        }
        team_policies[t] = best as i32;
    }

    // Pre-sample CRN seed sequences (shared across all iterations and all
    // (team, candidate) evaluations within an iteration — same sims for fair
    // candidate comparisons).
    let mut seed_rng = Mulberry32::new(cfg.sampling_seed);
    let shared_sequences: Vec<Vec<usize>> = if pool_size > 0 && future_rounds > 0 {
        (0..MC_BR_SIMS)
            .map(|_| (0..future_rounds).map(|_| seed_rng.next_index(pool_size)).collect())
            .collect()
    } else {
        vec![Vec::new(); MC_BR_SIMS]
    };
    let actual_sims = shared_sequences.len().max(1);
    let inv_sims = 1.0 / actual_sims as f64;

    // Eligible-member index lists per team.
    let team_member_lists: Vec<Vec<usize>> = (0..game.num_teams)
        .map(|t| iter_mask(eligible_by_team[t]).collect::<Vec<_>>())
        .collect();

    // Per-iteration score history for my team's candidates (averaged at the end).
    let mut my_total_history: Vec<Vec<f64>> = vec![Vec::new(); MAX_MEMBERS];
    let mut my_current_history: Vec<Vec<f64>> = vec![Vec::new(); MAX_MEMBERS];
    let mut my_future_history: Vec<Vec<f64>> = vec![Vec::new(); MAX_MEMBERS];
    let mut my_rank_dist_history: Vec<Vec<Vec<f64>>> = vec![Vec::new(); MAX_MEMBERS];

    // Per-team policy history across iterations (for the report).
    let mut team_policy_history: Vec<Vec<u32>> = vec![Vec::new(); game.num_teams];

    // ─── Iterative best-response loop ────────────────────────────────────
    for iter in 0..MC_BR_ITERATIONS {
        report_progress(
            progress_cb,
            0,
            (iter as u32) + 1,
            MC_BR_ITERATIONS as u32,
            false,
        );

        // Gauss-Seidel: update each team's policy in-place so later teams see
        // the latest picks of earlier teams.
        for &t in competing_teams {
            let t_eligible = eligible_by_team[t];
            if t_eligible == 0 {
                continue;
            }

            // Score each of t's candidates via MC against current team_policies.
            let mut best_cand = mask_first(t_eligible);
            let mut best_score = f64::NEG_INFINITY;

            // Reusable round-0 override array — clone team_policies, set t's
            // slot per candidate.
            let mut round0 = team_policies.clone();

            for cand in iter_mask(t_eligible) {
                round0[t] = cand as i32;

                let mut sum_total = 0.0;
                let mut sum_current = 0.0;
                let mut sum_future = 0.0;
                let mut local_rank_counts = vec![0u32; num_teams_in_field as usize];

                for seq in &shared_sequences {
                    let team_picks = mc_assign_with_policies(
                        game,
                        competing_teams,
                        &team_member_lists,
                        &round0,
                        seq,
                    );
                    let (tot, cur, fut, rank) = mc_score_team(
                        game,
                        competing_teams,
                        &team_picks,
                        t,
                        seq,
                        num_teams_in_field,
                    );
                    sum_total += tot;
                    if t == my_team {
                        sum_current += cur;
                        sum_future += fut;
                        if rank >= 1 && rank <= num_teams_in_field as usize {
                            local_rank_counts[rank - 1] += 1;
                        }
                    }
                }

                let avg_total = sum_total * inv_sims;
                if avg_total > best_score {
                    best_score = avg_total;
                    best_cand = cand;
                }

                // Track my team's per-candidate history for averaged ranking.
                if t == my_team {
                    my_total_history[cand].push(avg_total);
                    my_current_history[cand].push(sum_current * inv_sims);
                    my_future_history[cand].push(sum_future * inv_sims);
                    let rank_dist: Vec<f64> = local_rank_counts
                        .iter()
                        .map(|&c| c as f64 * inv_sims)
                        .collect();
                    my_rank_dist_history[cand].push(rank_dist);
                }
            }

            // Update t's policy in place — Gauss-Seidel.
            team_policies[t] = best_cand as i32;
        }

        // Snapshot every team's policy at end-of-iteration.
        for &t in competing_teams {
            if team_policies[t] >= 0 {
                team_policy_history[t].push(team_policies[t] as u32);
            }
        }
    }

    // ─── Average history → final per-candidate scores ───────────────────
    let mut avg_total = vec![0.0_f64; MAX_MEMBERS];
    let mut avg_current = vec![0.0_f64; MAX_MEMBERS];
    let mut avg_future = vec![0.0_f64; MAX_MEMBERS];
    let mut avg_rank_dist: Vec<Vec<f64>> = vec![Vec::new(); MAX_MEMBERS];

    for &c in &candidate_indices {
        let n = my_total_history[c].len();
        if n == 0 {
            avg_rank_dist[c] = vec![0.0; num_teams_in_field as usize];
            continue;
        }
        let inv_n = 1.0 / n as f64;
        avg_total[c] = my_total_history[c].iter().sum::<f64>() * inv_n;
        avg_current[c] = my_current_history[c].iter().sum::<f64>() * inv_n;
        avg_future[c] = my_future_history[c].iter().sum::<f64>() * inv_n;

        let mut dist = vec![0.0_f64; num_teams_in_field as usize];
        for hist in &my_rank_dist_history[c] {
            for (i, &v) in hist.iter().enumerate() {
                dist[i] += v * inv_n;
            }
        }
        avg_rank_dist[c] = dist;
    }

    // Sort candidates by averaged total descending.
    let mut ranking: Vec<usize> = candidate_indices.clone();
    ranking.sort_by(|a, b| avg_total[*b].total_cmp(&avg_total[*a]));

    // ─── Build report ────────────────────────────────────────────────────
    // Per-team submission_freqs come from the per-iteration policy history,
    // mirroring the deep-mode opp_history shape so the modal can show how
    // often each team picked each member across the self-play loop.
    let mut team_reports: Vec<TeamReport> = Vec::with_capacity(game.num_teams);
    for t in 0..game.num_teams {
        let n_members = game.member_count(t);
        let mut freqs = vec![0.0_f64; n_members];
        let history = &team_policy_history[t];
        if t != my_team && !history.is_empty() {
            let inv_h = 1.0 / history.len() as f64;
            for &p in history {
                let pi = p as usize;
                if pi < n_members {
                    freqs[pi] += inv_h;
                }
            }
        }
        let member_distances: Vec<f64> =
            (0..n_members).map(|m| game.member_current(t, m)).collect();
        let consensus_pick: i32 = if t != my_team {
            // mode-of-history (most-frequent submission)
            mode_of_or_default(history, team_policies[t])
        } else {
            -1
        };
        team_reports.push(TeamReport {
            submission_freqs: freqs,
            member_distances,
            consensus_pick,
            expected_points: 0.0,
            rank_distribution: vec![0.0; num_teams_in_field as usize],
        });
    }

    // Per-team expected_points + rank_distribution: re-run sims with the FINAL
    // policies (everyone playing their averaged best-response) and accumulate.
    if let Some(&top) = ranking.first() {
        let mut final_policies = team_policies.clone();
        final_policies[my_team] = top as i32;

        let mut team_rank_acc: Vec<Vec<f64>> = (0..game.num_teams)
            .map(|_| vec![0.0_f64; num_teams_in_field as usize])
            .collect();
        let mut team_pts_acc = vec![0.0_f64; game.num_teams];

        for seq in &shared_sequences {
            let team_picks = mc_assign_with_policies(
                game,
                competing_teams,
                &team_member_lists,
                &final_policies,
                seq,
            );
            for round in 0..total_rounds {
                let mut entries: Vec<(usize, f64)> = Vec::with_capacity(competing_teams.len());
                for &t in competing_teams {
                    let m = team_picks[t][round];
                    if m == usize::MAX {
                        continue;
                    }
                    let d = if round == 0 {
                        game.member_current(t, m)
                    } else {
                        game.member_pool(t, m)[seq[round - 1]]
                    };
                    if d.is_finite() {
                        entries.push((t, d));
                    }
                }
                entries.sort_by(|a, b| a.1.total_cmp(&b.1));
                for (rank_idx, &(t, _)) in entries.iter().enumerate() {
                    if rank_idx < num_teams_in_field as usize {
                        team_rank_acc[t][rank_idx] += inv_sims;
                        team_pts_acc[t] +=
                            points_for_rank((rank_idx + 1) as u32, num_teams_in_field) * inv_sims;
                    }
                }
            }
        }
        for t in 0..game.num_teams {
            team_reports[t].rank_distribution = team_rank_acc[t].clone();
            team_reports[t].expected_points = team_pts_acc[t];
        }
    }

    let mut my_candidates_report: Vec<MyCandidateReport> = Vec::with_capacity(n_my_candidates);
    for &c in &ranking {
        my_candidates_report.push(MyCandidateReport {
            member_index: c as u32,
            rank_distribution: avg_rank_dist[c].clone(),
        });
    }

    // Average game = consensus picks (top of each team's policy history),
    // ranked.
    let average_game = if let Some(&top) = ranking.first() {
        let mut submissions = vec![-1i32; game.num_teams];
        for (t, tr) in team_reports.iter().enumerate() {
            submissions[t] = if t == my_team {
                top as i32
            } else {
                tr.consensus_pick
            };
        }
        let mut entries: Vec<(usize, f64)> = Vec::new();
        for &t in competing_teams {
            let sub = submissions[t];
            if sub >= 0 {
                entries.push((t, game.member_current(t, sub as usize)));
            }
        }
        entries.sort_by(|a, b| a.1.total_cmp(&b.1));
        let mut ranks = vec![0u32; game.num_teams];
        let mut points = vec![0.0_f64; game.num_teams];
        for (rank_idx, &(t, _)) in entries.iter().enumerate() {
            let rank = (rank_idx + 1) as u32;
            ranks[t] = rank;
            points[t] = points_for_rank(rank, num_teams_in_field);
        }
        Some(AverageGame {
            submissions,
            ranks,
            points,
        })
    } else {
        None
    };

    let report = StrategyReport {
        teams: team_reports,
        my_candidates: my_candidates_report,
        average_game,
        my_team_index: my_team as u32,
        num_teams_in_field,
        num_round1_samples: actual_sims as u32,
        iterations_run: MC_BR_ITERATIONS as u32,
    };
    if let Ok(report_js) = serde_wasm_bindgen::to_value(&report) {
        let _ = report_cb.call1(&JsValue::NULL, &report_js);
    }

    // Pack output: same format as deep mode.
    let mut out = Vec::with_capacity(3 + ranking.len() * 4);
    out.push(ranking.len() as f64);
    out.push(MC_BR_ITERATIONS as f64);
    out.push(1.0);
    for &c in &ranking {
        out.push(c as f64);
        out.push(avg_current[c]);
        out.push(avg_future[c]);
        out.push(avg_total[c]);
    }
    out
}

/// Mode-of-history with a fallback default if the history is empty.
fn mode_of_or_default(history: &[u32], default: i32) -> i32 {
    if history.is_empty() {
        return default;
    }
    mode_of(history) as i32
}

/// Greedy per-team assignment of members to rounds, with each team's round-0
/// pick fixed by `round0_picks[t]` (`-1` = greedy across all rounds for that
/// team). Returns `team_picks[team_idx][round] = member_idx` (or
/// `usize::MAX`).
fn mc_assign_with_policies(
    game: &Game,
    competing_teams: &[usize],
    team_member_lists: &[Vec<usize>],
    round0_picks: &[i32],
    future_seeds: &[usize],
) -> Vec<Vec<usize>> {
    let total_rounds = future_seeds.len() + 1;
    let future_rounds = future_seeds.len();
    let mut team_picks: Vec<Vec<usize>> =
        (0..game.num_teams).map(|_| vec![usize::MAX; total_rounds]).collect();

    let mut cost_matrix = [0.0_f64; MAX_MEMBERS * MAX_MEMBERS];
    let mut assignment = [usize::MAX; MAX_MEMBERS];

    for &t in competing_teams {
        let members = &team_member_lists[t];
        if members.is_empty() {
            continue;
        }

        let pick = round0_picks[t];
        if pick >= 0 {
            // Round 0 fixed; greedy over remaining members for future rounds.
            team_picks[t][0] = pick as usize;
            if future_rounds == 0 {
                continue;
            }
            let pick_u = pick as usize;
            let remaining: Vec<usize> = members.iter().copied().filter(|&m| m != pick_u).collect();
            if remaining.is_empty() {
                continue;
            }
            let rows = remaining.len();
            let cols = future_rounds;
            for (mi, &m) in remaining.iter().enumerate() {
                let pool = game.member_pool(t, m);
                for r in 0..cols {
                    cost_matrix[mi * cols + r] = pool[future_seeds[r]];
                }
            }
            greedy_round_assign(&cost_matrix, rows, cols, &mut assignment);
            for r in 0..cols {
                let mi = assignment[r];
                if mi != usize::MAX {
                    team_picks[t][r + 1] = remaining[mi];
                }
            }
        } else {
            // Greedy across all rounds.
            let rows = members.len();
            let cols = total_rounds;
            for (mi, &m) in members.iter().enumerate() {
                cost_matrix[mi * cols] = game.member_current(t, m);
                let pool = game.member_pool(t, m);
                for r in 0..future_rounds {
                    cost_matrix[mi * cols + r + 1] = pool[future_seeds[r]];
                }
            }
            greedy_round_assign(&cost_matrix, rows, cols, &mut assignment);
            for r in 0..cols {
                let mi = assignment[r];
                if mi != usize::MAX {
                    team_picks[t][r] = members[mi];
                }
            }
        }
        for slot in assignment.iter_mut().take(total_rounds) {
            *slot = usize::MAX;
        }
    }

    team_picks
}

/// Score one team across the rounds of a `team_picks` table. Returns
/// `(total_pts, current_pts, future_pts, round0_rank)`.
fn mc_score_team(
    game: &Game,
    competing_teams: &[usize],
    team_picks: &[Vec<usize>],
    target_team: usize,
    future_seeds: &[usize],
    num_teams_in_field: u32,
) -> (f64, f64, f64, usize) {
    let total_rounds = future_seeds.len() + 1;
    let mut total_pts = 0.0;
    let mut current_pts = 0.0;
    let mut future_pts = 0.0;
    let mut round0_rank = 0;

    let mut entries: Vec<(usize, f64)> = Vec::with_capacity(competing_teams.len());
    for round in 0..total_rounds {
        entries.clear();
        for &t in competing_teams {
            let m = team_picks[t][round];
            if m == usize::MAX {
                continue;
            }
            let d = if round == 0 {
                game.member_current(t, m)
            } else {
                game.member_pool(t, m)[future_seeds[round - 1]]
            };
            if d.is_finite() {
                entries.push((t, d));
            }
        }
        entries.sort_by(|a, b| a.1.total_cmp(&b.1));

        for (rank_idx, &(t, _)) in entries.iter().enumerate() {
            if t == target_team {
                let rank = (rank_idx + 1) as u32;
                let pts = points_for_rank(rank, num_teams_in_field);
                total_pts += pts;
                if round == 0 {
                    current_pts = pts;
                    round0_rank = rank as usize;
                } else {
                    future_pts += pts;
                }
                break;
            }
        }
    }

    (total_pts, current_pts, future_pts, round0_rank)
}
