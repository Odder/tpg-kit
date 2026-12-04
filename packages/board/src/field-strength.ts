// Per-competitor "strength", "seed" and coverage territory for the public
// leaderboard's Players/Seeds tabs — stolen wholesale from the World Cup
// pipeline.
//
//   • strength — single round vs the whole field: each competitor's expected
//     score (win 1, draw ½) over the land-seed pool. `pairwiseStrength`.
//   • seed — the format-aware power ranking, simulated from the same coverage:
//       standard → projected total points under the competition's scoring curve
//       gauntlet → survival (Monte-Carlo elimination by the cut rule)
//   • territory — where on Earth a competitor beats the rest of the field.
//
// Runs in the viewer's browser from public sheets; the dev demos inject
// synthetic pins so the feature is visible with fictional names.

import type { Coordinate, Point } from '@tpg-kit/geo';
import type { User } from '@tpg-kit/import';
import { matchPlayers, buildDistanceRows, computeTerritory, type MatchOverrides } from '@tpg-kit/worldcup';
import { pairwiseStrength } from '@tpg-kit/worldcup';
import { getLandSeedPoolOfSize } from '@tpg-kit/targets';
import { samplePointPool } from '@tpg-kit/targets';
import { isTargetOnly, rowKey, type LeaderboardSnapshot } from './snapshot';
import { decodePoolSeeds, POOL_SEED_COUNT } from './pool-seeds';

// Seed pool size — large for a fine-grained coverage/territory estimate. The
// land pool is rejection-sampled then cached per size for the session, so only
// the first analysis pays the generation cost.
const POOL_SIZE = 40_000;

/** Where the seed pool came from: uniform world land, or the game's own draw area. */
export type PoolSource = 'land' | 'area';

// LEGACY-board pools cached per exact generation settings for the session, like
// the land pool — revisiting a board (or switching tabs) doesn't resample.
const generatorPools = new Map<string, Coordinate[]>();

/** The seed pool a snapshot should be rated against (see PoolSource). */
async function getSeedPool(snapshot: LeaderboardSnapshot, report: (p: FieldProgress) => void): Promise<{ seeds: Coordinate[]; poolSource: PoolSource }> {
  // New boards carry the pool pre-sampled at publish time — no generator
  // settings (no multi-MB GeoJSON) to download, nothing to sample here.
  if (snapshot.poolSeeds && snapshot.poolSeeds.length >= 2) {
    return { seeds: decodePoolSeeds(snapshot.poolSeeds), poolSource: 'area' };
  }
  // Legacy boards baked the raw generator settings instead — sample in the
  // viewer until the host's next update re-bakes the board.
  const gen = snapshot.generation;
  if (gen && gen.targetMode === 'point') {
    const key = JSON.stringify(gen);
    const cached = generatorPools.get(key);
    if (cached) return { seeds: cached, poolSource: 'area' };
    try {
      report({ phase: 'Sampling the target area…' });
      const seeds = await samplePointPool(gen, POOL_SEED_COUNT);
      generatorPools.set(key, seeds);
      return { seeds, poolSource: 'area' };
    } catch (e) {
      console.warn('[leaderboard] target-area pool failed, falling back to land pool:', e);
    }
  }
  report({ phase: 'Sampling the globe…' });
  return { seeds: await getLandSeedPoolOfSize(POOL_SIZE), poolSource: 'land' };
}

export interface FieldProgress {
  phase: string;
  done?: number;
  total?: number;
}

export type SeedKind = 'points' | 'survival';

export interface FieldStrength {
  seeds: Coordinate[];
  /** Competitor key per row index (aligned with `rows`/`strength`). */
  keys: string[];
  /** Per-competitor distance row over the seed pool (null = no data). */
  rows: (Float64Array | null)[];
  /** Single-round field-relative strength 0..1, index-aligned with `keys`. */
  strength: Float64Array;
  /** Flattened n×n: win[i*n+j] = P(i beats j). */
  win: Float64Array;
  draw: Float64Array;
  /** Format-aware power seed (1-based) by competitor key. */
  seedByKey: Map<string, number>;
  /** Seed metric: projected points (standard) or projected finish (gauntlet). */
  seedMetric: Map<string, number>;
  seedKind: SeedKind;
  /** How many competitors resolved to real (or synthetic) pin data. */
  matched: number;
  /** What the seed pool sampled: world land, or the competition's draw area. */
  poolSource: PoolSource;
}

export type FieldState = { status: 'idle' } | { status: 'loading'; phase: string } | { status: 'ready'; fs: FieldStrength } | { status: 'empty' };

// ── deterministic PRNG (for the gauntlet survival sim) ──
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function competitionNames(snapshot: LeaderboardSnapshot): string[] {
  return [...new Set(snapshot.rounds.flatMap((r) => r.rows.flatMap((row) => row.players)))];
}

/**
 * The app's player data source: the player list, one player's submissions by source id, and
 * the manual roster matches (`matchPlayers`' overrides: a name → a source id, or null for "no
 * data"; none = {}).
 */
export interface FieldPlayers {
  load(): Promise<User[]>;
  submissions(sourceId: string): Promise<Point[]>;
  overrides?: MatchOverrides;
}

async function fetchRealPins(names: string[], players: FieldPlayers | undefined, report: (p: FieldProgress) => void): Promise<Map<string, Point[]>> {
  const out = new Map<string, Point[]>();
  report({ phase: 'Loading player data…' });
  // No source: the run ends as a failed player fetch does.
  if (!players) throw new Error('No player data source');
  const users = await players.load();
  const matches = matchPlayers(names, users, players.overrides ?? {});
  let i = 0;
  for (const name of names) {
    report({ phase: `Reading sheets — ${name}`, done: i++, total: names.length });
    const m = matches.get(name);
    if (!m?.sourceId) continue;
    const pts = await players.submissions(m.sourceId);
    if (pts.length > 0) out.set(name.toLowerCase(), pts);
  }
  return out;
}

// ── format-aware seeding ───────────────────────────────────────────────────

/** Average points awarded at each finishing rank, learned from the snapshot. */
function pointsByRank(snapshot: LeaderboardSnapshot, fieldSize: number): number[] {
  const sum = new Array(fieldSize + 1).fill(0);
  const cnt = new Array(fieldSize + 1).fill(0);
  for (const r of snapshot.rounds) {
    for (const row of r.rows) {
      if (row.rank >= 1 && row.rank <= fieldSize) {
        sum[row.rank] += row.points;
        cnt[row.rank]++;
      }
    }
  }
  const out = new Array(fieldSize + 1).fill(0);
  let last = 0;
  for (let r = 1; r <= fieldSize; r++) {
    out[r] = cnt[r] ? sum[r] / cnt[r] : last * 0.9;
    last = out[r];
  }
  return out;
}

/** Per-round elimination count for a gauntlet (max cut seen, ≥1). */
function inferCut(snapshot: LeaderboardSnapshot): number {
  const st = snapshot.standings;
  if (st.kind !== 'gauntlet') return 1;
  const byRound = new Map<number, number>();
  for (const r of st.rows) if (r.eliminatedRound) byRound.set(r.eliminatedRound, (byRound.get(r.eliminatedRound) ?? 0) + 1);
  return Math.max(1, ...[...byRound.values()]);
}

interface SeedOut {
  seedByKey: Map<string, number>;
  seedMetric: Map<string, number>;
  seedKind: SeedKind;
}

function computeSeeds(snapshot: LeaderboardSnapshot, keys: string[], rows: (Float64Array | null)[], seedCount: number): SeedOut {
  const n = keys.length;
  const dist = (i: number, s: number) => (rows[i] ? rows[i]![s] : Infinity);
  const have = [...Array(n).keys()].filter((i) => rows[i]);
  const seedByKey = new Map<string, number>();
  const seedMetric = new Map<string, number>();

  // ── Gauntlet: simulate survival under the cut rule ──
  if (snapshot.standings.kind === 'gauntlet') {
    const cut = inferCut(snapshot);
    const M = 400;
    const rng = mulberry32(0x5eed1234);
    const placeSum = new Float64Array(n);
    for (let m = 0; m < M; m++) {
      let active = have.slice();
      const elimOrder: number[] = [];
      let guard = 0;
      while (active.length > 1 && guard++ < 1000) {
        const s = (rng() * seedCount) | 0;
        active.sort((a, b) => dist(a, s) - dist(b, s)); // closest first
        const k = Math.min(cut, active.length - 1);
        for (let t = 0; t < k; t++) elimOrder.push(active[active.length - 1 - t]);
        active = active.slice(0, active.length - k);
      }
      const finish = [active[0], ...elimOrder.reverse()]; // winner → first out
      finish.forEach((i, idx) => {
        placeSum[i] += idx + 1;
      });
    }
    const order = have.slice().sort((a, b) => placeSum[a] - placeSum[b]); // lower avg place = better
    order.forEach((i, r) => {
      seedByKey.set(keys[i], r + 1);
      seedMetric.set(keys[i], placeSum[i] / M);
    });
    return { seedByKey, seedMetric, seedKind: 'survival' };
  }

  // ── Standard (and other point formats): projected total points ──
  const pbr = pointsByRank(snapshot, n);
  const expPts = new Float64Array(n);
  const idx = [...Array(n).keys()];
  for (let s = 0; s < seedCount; s++) {
    idx.sort((a, b) => dist(a, s) - dist(b, s));
    for (let r = 0; r < n; r++) expPts[idx[r]] += pbr[r + 1] ?? 0;
  }
  const roundsCount = Math.max(1, snapshot.rounds.filter((r) => !isTargetOnly(r)).length);
  for (let i = 0; i < n; i++) expPts[i] = (expPts[i] / seedCount) * roundsCount;
  const order = have.slice().sort((a, b) => expPts[b] - expPts[a]); // higher = better
  order.forEach((i, r) => {
    seedByKey.set(keys[i], r + 1);
    seedMetric.set(keys[i], expPts[i]);
  });
  return { seedByKey, seedMetric, seedKind: 'points' };
}

// ── main entry ──────────────────────────────────────────────────────────────

export async function computeFieldStrength(
  snapshot: LeaderboardSnapshot,
  opts: {
    onProgress?: (p: FieldProgress) => void;
    demoPins?: Map<string, Point[]>;
    /** Where real pins come from when there are no demo pins. */
    players?: FieldPlayers;
    /** Awaited before anything else, so the geo backend the app installs can get ready (D31). */
    prepare?: () => Promise<void>;
  } = {},
): Promise<FieldStrength> {
  const report = opts.onProgress ?? (() => {});
  const empty: FieldStrength = {
    seeds: [],
    keys: [],
    rows: [],
    strength: new Float64Array(),
    win: new Float64Array(),
    draw: new Float64Array(),
    seedByKey: new Map(),
    seedMetric: new Map(),
    seedKind: 'points',
    matched: 0,
    poolSource: 'land',
  };

  try {
    await opts.prepare?.();
    const { seeds, poolSource } = await getSeedPool(snapshot, report);

    const pinsByName = opts.demoPins ?? (await fetchRealPins(competitionNames(snapshot), opts.players, report));
    if (pinsByName.size < 2) return { ...empty, seeds, poolSource, matched: pinsByName.size };

    report({ phase: 'Measuring coverage…', done: 0, total: pinsByName.size });
    const rowsByName = await buildDistanceRows(pinsByName, seeds, (p) =>
      report({ phase: `Measuring coverage — ${p.playerName}`, done: p.done, total: p.total }),
    );

    // A competitor's member names (lowercased), keyed by its competitor key.
    // Derived from the round rows so it works whether the key is id-based (new
    // snapshots) or the lowercased names it used to be (old snapshots — the key
    // still splits into names there). `rowsByName` is keyed by these names.
    const membersByKey = new Map<string, string[]>();
    for (const r of snapshot.rounds) {
      for (const row of r.rows) {
        const k = rowKey(row);
        if (!membersByKey.has(k))
          membersByKey.set(
            k,
            row.players.map((n) => n.trim().toLowerCase()),
          );
      }
    }

    // Aggregate player rows → competitor rows (team coverage = nearest member).
    const keys: string[] = [];
    const rows: (Float64Array | null)[] = [];
    for (const c of snapshot.competitors) {
      keys.push(c.key);
      const members = membersByKey.get(c.key) ?? c.key.split('|');
      const memberRows = members.map((m) => rowsByName.get(m)).filter((r): r is Float64Array => !!r);
      if (memberRows.length === 0) {
        rows.push(null);
        continue;
      }
      if (memberRows.length === 1) {
        rows.push(memberRows[0]);
        continue;
      }
      const merged = new Float64Array(seeds.length);
      for (let s = 0; s < seeds.length; s++) {
        let min = Infinity;
        for (const r of memberRows) min = Math.min(min, r[s]);
        merged[s] = min;
      }
      rows.push(merged);
    }

    report({ phase: 'Rating the field…' });
    const { win, draw, strength } = pairwiseStrength(rows, seeds.length);
    const { seedByKey, seedMetric, seedKind } = computeSeeds(snapshot, keys, rows, seeds.length);

    return { seeds, keys, rows, strength, win, draw, seedByKey, seedMetric, seedKind, matched: rows.filter(Boolean).length, poolSource };
  } catch (e) {
    console.warn('[leaderboard] field-strength failed:', e);
    return empty;
  }
}

// ── render-side helpers ──────────────────────────────────────────────────────

/** Per-seed territory colours for one competitor (shared with the World Cup). */
export function territoryFor(fs: FieldStrength, key: string): { colors: string[]; goldenShare: number } | null {
  const idx = fs.keys.indexOf(key);
  const myRow = idx >= 0 ? fs.rows[idx] : null;
  if (!myRow) return null;
  return computeTerritory(myRow, fs.rows, fs.seeds.length);
}

/** Strongest / weakest opponents for a competitor, by exact win probability. */
export function matchupsFor(fs: FieldStrength, key: string, count = 5) {
  const i = fs.keys.indexOf(key);
  if (i < 0 || !fs.rows[i]) return null;
  const n = fs.keys.length;
  const entries = fs.keys
    .map((k, j) => (j === i || !fs.rows[j] ? null : { key: k, win: fs.win[i * n + j] + 0.5 * fs.draw[i * n + j] }))
    .filter((e): e is { key: string; win: number } => !!e)
    .sort((a, b) => b.win - a.win);
  return { strongest: entries.slice(0, count), weakest: entries.slice(-count).reverse() };
}

export function strengthOf(fs: FieldStrength, key: string): number | undefined {
  const i = fs.keys.indexOf(key);
  return i >= 0 && fs.rows[i] ? fs.strength[i] : undefined;
}

/** A competitor's distance row over the seed pool (null = no coverage data). */
export function rowOf(fs: FieldStrength, key: string): Float64Array | null {
  const i = fs.keys.indexOf(key);
  return i >= 0 ? fs.rows[i] : null;
}

/**
 * Bounding box of an area-sourced seed pool, for zooming coverage maps into the
 * competition's own draw region (a Japan-only game shows Japan). Null when the
 * pool is world land — the whole-world plot is already right.
 */
export function poolBounds(fs: FieldStrength): [number, number, number, number] | null {
  if (fs.poolSource !== 'area' || fs.seeds.length === 0) return null;
  let minLng = 180,
    minLat = 90,
    maxLng = -180,
    maxLat = -90;
  for (const s of fs.seeds) {
    if (s.lng < minLng) minLng = s.lng;
    if (s.lng > maxLng) maxLng = s.lng;
    if (s.lat < minLat) minLat = s.lat;
    if (s.lat > maxLat) maxLat = s.lat;
  }
  return [minLng, minLat, maxLng, maxLat];
}
