// Monte Carlo tournament engine.
//
// Every match is best-of-1: a uniform random land location is drawn and each
// player scores the distance from their closest tracker point. We precompute a
// distance matrix (player × land seed) once, so a simulated match is two array
// lookups — full 10k-tournament forecasts run in about a second.
//
// Matches that already have real scores in the live CSV are pinned: the
// simulation conditions on everything that has actually happened.

import type { WCMatch } from './types';
import type { PlayerOdds, SimResults, MatchupStats, BracketRoundProjection, SlotCandidate } from './types';
import { buildGroupTable, rankRunnersUp, matchOutcome, R32_TEMPLATE, WILDCARD_SPOTS, type MatchScore, type TableRow } from './standings';

/** Score for a player with no tracker data: the antipode, ~half Earth's circumference. */
export const NO_DATA_DISTANCE_KM = 20038;

/**
 * Exact distance ties (identical coverage, or two no-data players) are
 * replayed on a fresh seed up to this many times, then coin-flipped —
 * matches can't draw, someone always wins.
 */
const TIE_REPLAY_LIMIT = 20;

/** Knockout rounds in bracket order. */
export const ROUND_TAGS = ['R32', 'R16', 'QF', 'SF', 'F'] as const;

export interface SimInput {
  /** All tournament players. */
  players: { name: string; group: string }[];
  /** Closest distance to each land seed, parallel to `players`. null = no data. */
  rows: (Float64Array | null)[];
  seedCount: number;
  /** Full schedule from the live CSV (played matches carry their real scores). */
  matches: WCMatch[];
  /** Group name → member names. */
  groups: Map<string, string[]>;
}

export interface SimOptions {
  iterations: number;
  rngSeed?: number;
  /** Called between chunks so the UI can show progress. */
  onProgress?: (done: number, total: number) => void;
  /** Set `cancelled` to abort between chunks. */
  signal?: { cancelled: boolean };
}

/** mulberry32 — small deterministic PRNG. */
export function createRng(seed: number): () => number {
  let t = seed >>> 0;
  return function () {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function knockoutKey(round: string, a: string, b: string): string {
  return a < b ? `${round}|${a}|${b}` : `${round}|${b}|${a}`;
}

/** Group letter from a full group name ("Group A" → "A"). */
function groupLetter(group: string): string {
  return group.replace('Group', '').trim();
}

interface GroupSim {
  name: string;
  members: string[];
  /** Schedule with real scores where available. */
  matches: { p1: string; p2: string; real: { s1: number; s2: number } | null }[];
}

export async function runTournamentSimulation(input: SimInput, opts: SimOptions): Promise<SimResults> {
  const { players, rows, seedCount } = input;
  const n = players.length;
  const indexByName = new Map<string, number>();
  players.forEach((p, i) => indexByName.set(p.name, i));

  const distOf = (playerIdx: number, seed: number): number => {
    const row = rows[playerIdx];
    return row ? row[seed] : NO_DATA_DISTANCE_KM;
  };

  // Group schedules with real results pinned.
  const groupSims: GroupSim[] = [...input.groups.keys()].sort().map((g) => ({
    name: g,
    members: input.groups.get(g)!,
    matches: input.matches
      .filter((m) => m.round === 'Group' && m.group === g)
      .map((m) => ({
        p1: m.p1,
        p2: m.p2,
        real: m.s1 !== null && m.s2 !== null ? { s1: m.s1, s2: m.s2 } : null,
      })),
  }));

  // Finished knockout matches, keyed by round + pair, pinned to their winner.
  const realKnockouts = new Map<string, string>();
  for (const m of input.matches) {
    if (m.round === 'Group' || m.s1 === null || m.s2 === null) continue;
    const winner = m.s1 < m.s2 ? m.p1 : m.p2;
    realKnockouts.set(knockoutKey(m.round, m.p1, m.p2), winner);
  }

  // Per-slot occupancy counts for the bracket projection: who shows up in
  // each knockout slot, across all simulated tournaments.
  const SLOTS_PER_ROUND = [32, 16, 8, 4, 2];
  const slotCounts = SLOTS_PER_ROUND.map((slots) => new Uint32Array(slots * n));
  // Who-plays-whom counts per round: opponents[r][i*n+j] = times i faced j.
  const opponentCounts = SLOTS_PER_ROUND.map(() => new Uint32Array(n * n));

  // Tallies.
  const expPoints = new Float64Array(n);
  const cFirst = new Uint32Array(n);
  const cSecond = new Uint32Array(n);
  const cAdvance = new Uint32Array(n);
  const cR16 = new Uint32Array(n);
  const cQF = new Uint32Array(n);
  const cSF = new Uint32Array(n);
  const cFinal = new Uint32Array(n);
  const cChampion = new Uint32Array(n);

  const rng = createRng(opts.rngSeed ?? (Math.random() * 0xffffffff) >>> 0);
  const drawSeed = () => Math.floor(rng() * seedCount);

  /** Winner index of a simulated knockout match (exact ties replayed). */
  const simKnockout = (a: number, b: number): number => {
    for (let attempt = 0; attempt < TIE_REPLAY_LIMIT; attempt++) {
      const s = drawSeed();
      const da = distOf(a, s);
      const db = distOf(b, s);
      if (da !== db) return da < db ? a : b;
    }
    return rng() < 0.5 ? a : b;
  };

  /**
   * Simulated group-match scores. Matches can't draw: an exact tie (identical
   * coverage or two no-data players) is replayed, then coin-flipped with an
   * infinitesimal nudge so the table sees a winner.
   */
  const simGroupScores = (i: number, j: number): [number, number] => {
    let d1 = 0;
    let d2 = 0;
    for (let attempt = 0; attempt < TIE_REPLAY_LIMIT; attempt++) {
      const s = drawSeed();
      d1 = distOf(i, s);
      d2 = distOf(j, s);
      if (d1 !== d2) return [d1, d2];
    }
    return rng() < 0.5 ? [d1, d2 + 1e-9] : [d1 + 1e-9, d2];
  };

  const total = opts.iterations;
  const CHUNK = 250;
  let done = 0;

  while (done < total) {
    if (opts.signal?.cancelled) break;
    const end = Math.min(done + CHUNK, total);

    for (let iter = done; iter < end; iter++) {
      // ── Group stage ──
      const winners = new Map<string, string>(); // group letter → name
      const seconds: TableRow[] = [];

      for (const g of groupSims) {
        const scored: MatchScore[] = g.matches.map((m) => {
          if (m.real) return { p1: m.p1, p2: m.p2, s1: m.real.s1, s2: m.real.s2 };
          const [s1, s2] = simGroupScores(indexByName.get(m.p1)!, indexByName.get(m.p2)!);
          return { p1: m.p1, p2: m.p2, s1, s2 };
        });

        const table = buildGroupTable(g.name, g.members, scored);
        for (const row of table) {
          expPoints[indexByName.get(row.name)!] += row.points;
        }
        winners.set(groupLetter(g.name), table[0].name);
        cFirst[indexByName.get(table[0].name)!]++;
        if (table.length > 1) {
          cSecond[indexByName.get(table[1].name)!]++;
          seconds.push(table[1]);
        }
      }

      const wildcards = rankRunnersUp(seconds)
        .slice(0, WILDCARD_SPOTS)
        .map((r) => r.name);

      // ── Bracket ──
      let bracket: number[] = [];
      for (const t of R32_TEMPLATE) {
        for (const slot of [t.p1, t.p2]) {
          const name = slot.type === 'winner' ? winners.get(slot.group)! : wildcards[slot.rank - 1];
          const idx = indexByName.get(name)!;
          cAdvance[idx]++;
          bracket.push(idx);
        }
      }

      const reachTallies = [cR16, cQF, cSF, cFinal, cChampion];
      for (let r = 0; r < ROUND_TAGS.length; r++) {
        // Record who stands in each slot of this round.
        const counts = slotCounts[r];
        for (let s = 0; s < bracket.length; s++) counts[s * n + bracket[s]]++;

        const next: number[] = [];
        for (let m = 0; m < bracket.length; m += 2) {
          const a = bracket[m];
          const b = bracket[m + 1];
          opponentCounts[r][a * n + b]++;
          opponentCounts[r][b * n + a]++;
          const pinned = realKnockouts.get(knockoutKey(ROUND_TAGS[r], players[a].name, players[b].name));
          const winner = pinned !== undefined ? indexByName.get(pinned)! : simKnockout(a, b);
          reachTallies[r][winner]++;
          next.push(winner);
        }
        bracket = next;
      }
    }

    done = end;
    opts.onProgress?.(done, total);
    // Yield so progress paints and the page stays responsive.
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  const iters = Math.max(done, 1);

  // Slot counts → sorted candidate lists per knockout slot.
  const slotCandidates = (round: number, slot: number): SlotCandidate[] => {
    const counts = slotCounts[round];
    const out: SlotCandidate[] = [];
    for (let i = 0; i < n; i++) {
      const c = counts[slot * n + i];
      if (c > 0) out.push({ name: players[i].name, p: c / iters });
    }
    out.sort((a, b) => b.p - a.p || a.name.localeCompare(b.name));
    return out;
  };
  const bracketProjection: BracketRoundProjection[] = ROUND_TAGS.map((round, r) => ({
    round,
    matches: Array.from({ length: SLOTS_PER_ROUND[r] / 2 }, (_, m) => ({
      p1: slotCandidates(r, m * 2),
      p2: slotCandidates(r, m * 2 + 1),
    })),
  }));

  const odds: PlayerOdds[] = players.map((p, i) => ({
    name: p.name,
    group: p.group,
    expPoints: expPoints[i] / iters,
    pGroupFirst: cFirst[i] / iters,
    pGroupSecond: cSecond[i] / iters,
    pAdvance: cAdvance[i] / iters,
    pR16: cR16[i] / iters,
    pQF: cQF[i] / iters,
    pSF: cSF[i] / iters,
    pFinal: cFinal[i] / iters,
    pChampion: cChampion[i] / iters,
  }));

  return {
    iterations: done,
    seedCount,
    players: odds,
    bracket: bracketProjection,
    opponents: opponentCounts,
  };
}

/**
 * A player's projected knockout path: per round, how often they get there and
 * who they face when they do (conditional on reaching that round).
 */
export function getKnockoutPath(results: SimResults, name: string): { round: (typeof ROUND_TAGS)[number]; reach: number; opponents: SlotCandidate[] }[] {
  const idx = results.players.findIndex((p) => p.name === name);
  if (idx < 0 || !results.opponents) return [];
  const n = results.players.length;
  const iters = Math.max(results.iterations, 1);

  return ROUND_TAGS.map((round, r) => {
    const counts = results.opponents[r];
    let inRound = 0;
    const opponents: SlotCandidate[] = [];
    for (let j = 0; j < n; j++) {
      const c = counts[idx * n + j];
      if (c > 0) {
        inRound += c;
        opponents.push({ name: results.players[j].name, p: c });
      }
    }
    opponents.sort((a, b) => b.p - a.p || a.name.localeCompare(b.name));
    for (const o of opponents) o.p /= Math.max(inRound, 1);
    return { round, reach: inRound / iters, opponents };
  });
}

// ─────────────────────────────────────────────────────────────────────────
// Draw luck — Monte Carlo null distribution over re-randomized group draws
// ─────────────────────────────────────────────────────────────────────────

export interface DrawLuckMCOptions {
  /**
   * Total tournament budget for the whole lottery (actual draw + redraws).
   * Spread across thousands of cheap universes — many redraws with a few
   * tournaments each beats few redraws with many, because redraw count is
   * what drives the percentile's run-to-run variance.
   */
  totalTournaments?: number;
  /** Alternate-universe draws — derived from the budget if omitted. */
  redraws?: number;
  /** Tournaments simulated per redraw. */
  itersPerDraw?: number;
  /** Tournaments for the actual draw (more = sharper reference point). */
  actualIters?: number;
  rngSeed?: number;
  onProgress?: (done: number, total: number) => void;
  signal?: { cancelled: boolean };
}

export interface DrawLuckResult {
  name: string;
  group: string;
  /** Mean knockout presences (0–6) under the *actual* draw, results-blind. */
  actualEquity: number;
  /** Mean equity across random redraws — what a neutral draw owes them. */
  nullEquity: number;
  /**
   * Fraction of random redraws that treated them worse than the actual draw.
   * 0.5 = the draw was fair to them; no normality assumed anywhere.
   */
  pct: number;
}

/**
 * How lucky was the actual group draw? We re-randomize the 17×4 group
 * assignment hundreds of times, simulate tournaments under each alternate
 * draw (pure coverage model — played results are deliberately ignored, draw
 * luck is about the draw), and place each player's actual-draw equity within
 * their own empirical null distribution. A bottom seed landing in a tough
 * group is *normal* for them and reads near 50%, not as a fake 0.1% tail.
 */
export async function computeDrawLuckMonteCarlo(input: SimInput, opts: DrawLuckMCOptions = {}): Promise<DrawLuckResult[]> {
  const { players, rows, seedCount } = input;
  const n = players.length;
  const total = opts.totalTournaments ?? 30000;
  const itersPerDraw = opts.itersPerDraw ?? 24;
  // The actual draw is the reference point every percentile is measured
  // against — noise here moves *everyone*, so it gets a generous slice.
  const actualIters = opts.actualIters ?? Math.max(3000, Math.round(total / 10));
  const redraws = opts.redraws ?? Math.max(50, Math.floor((total - actualIters) / itersPerDraw));

  const rng = createRng(opts.rngSeed ?? (Math.random() * 0xffffffff) >>> 0);
  const drawSeed = () => Math.floor(rng() * seedCount);
  const distOf = (i: number, s: number) => (rows[i] ? rows[i]![s] : NO_DATA_DISTANCE_KM);

  const groupNames = [...input.groups.keys()].sort();
  const groupSizes = groupNames.map((g) => input.groups.get(g)!.length);

  /** Knockout winner with replay-on-exact-tie, same rule as the main simulation. */
  const knockout = (a: number, b: number): number => {
    for (let attempt = 0; attempt < TIE_REPLAY_LIMIT; attempt++) {
      const s = drawSeed();
      const da = distOf(a, s);
      const db = distOf(b, s);
      if (da !== db) return da < db ? a : b;
    }
    return rng() < 0.5 ? a : b;
  };

  /** Group-match scores with tie replay — matches can't draw. */
  const groupScores = (i: number, j: number): [number, number] => {
    let d1 = 0;
    let d2 = 0;
    for (let attempt = 0; attempt < TIE_REPLAY_LIMIT; attempt++) {
      const s = drawSeed();
      d1 = distOf(i, s);
      d2 = distOf(j, s);
      if (d1 !== d2) return [d1, d2];
    }
    return rng() < 0.5 ? [d1, d2 + 1e-9] : [d1 + 1e-9, d2];
  };

  /**
   * Mean knockout presences (0–6) per player for one group assignment,
   * results-blind: full round-robin groups, wildcard table, full bracket.
   */
  const evaluateDraw = (assignment: number[][], iters: number): Float64Array => {
    const equity = new Float64Array(n);

    for (let iter = 0; iter < iters; iter++) {
      const winners = new Map<string, number>(); // group letter → player idx
      const seconds: TableRow[] = [];
      const idxByName = new Map<string, number>();

      for (let g = 0; g < assignment.length; g++) {
        const members = assignment[g];
        const scored: MatchScore[] = [];
        for (let i = 0; i < members.length; i++) {
          for (let j = i + 1; j < members.length; j++) {
            const [s1, s2] = groupScores(members[i], members[j]);
            scored.push({
              p1: players[members[i]].name,
              p2: players[members[j]].name,
              s1,
              s2,
            });
          }
        }
        for (const m of members) idxByName.set(players[m].name, m);
        const table = buildGroupTable(
          groupNames[g],
          members.map((m) => players[m].name),
          scored,
        );
        winners.set(groupLetter(groupNames[g]), idxByName.get(table[0].name)!);
        if (table.length > 1) seconds.push(table[1]);
      }

      const wildcards = rankRunnersUp(seconds)
        .slice(0, WILDCARD_SPOTS)
        .map((r) => idxByName.get(r.name)!);

      let bracket: number[] = [];
      for (const t of R32_TEMPLATE) {
        for (const slot of [t.p1, t.p2]) {
          const idx = slot.type === 'winner' ? winners.get(slot.group)! : wildcards[slot.rank - 1];
          equity[idx]++;
          bracket.push(idx);
        }
      }
      for (let r = 0; r < ROUND_TAGS.length; r++) {
        const next: number[] = [];
        for (let m = 0; m < bracket.length; m += 2) {
          const winner = knockout(bracket[m], bracket[m + 1]);
          equity[winner]++;
          next.push(winner);
        }
        bracket = next;
      }
    }

    for (let i = 0; i < n; i++) equity[i] /= Math.max(iters, 1);
    return equity;
  };

  /** Uniformly shuffle all players into the existing group shape. */
  const randomAssignment = (): number[][] => {
    const order = Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    const out: number[][] = [];
    let cursor = 0;
    for (const size of groupSizes) {
      out.push(order.slice(cursor, cursor + size));
      cursor += size;
    }
    return out;
  };

  const progressTotal = redraws + 1;

  // The actual draw, evaluated with extra precision.
  const actualAssignment = groupNames.map((g) => input.groups.get(g)!.map((name) => players.findIndex((p) => p.name === name)));
  const actualEquity = evaluateDraw(actualAssignment, actualIters);
  opts.onProgress?.(1, progressTotal);
  await new Promise((resolve) => setTimeout(resolve, 0));

  // The null: equity under random redraws.
  const nullEquities: Float64Array[] = [];
  for (let r = 0; r < redraws; r++) {
    if (opts.signal?.cancelled) break;
    nullEquities.push(evaluateDraw(randomAssignment(), itersPerDraw));
    if ((r + 1) % 25 === 0 || r === redraws - 1) {
      opts.onProgress?.(r + 2, progressTotal);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  const sampled = Math.max(nullEquities.length, 1);
  return players.map((p, i) => {
    let worse = 0;
    let ties = 0;
    let nullSum = 0;
    for (const eq of nullEquities) {
      if (eq[i] < actualEquity[i]) worse++;
      else if (eq[i] === actualEquity[i]) ties++;
      nullSum += eq[i];
    }
    return {
      name: p.name,
      group: p.group,
      actualEquity: actualEquity[i],
      nullEquity: nullSum / sampled,
      pct: (worse + 0.5 * ties) / sampled,
    };
  });
}

/**
 * Exact win/draw/loss probabilities for a single match, evaluated over every
 * land seed in the pool (no Monte Carlo noise).
 */
export function computeMatchupStats(rowA: Float64Array | null, rowB: Float64Array | null, seedCount: number): MatchupStats {
  const perSeed = new Uint8Array(seedCount);
  let win = 0;
  let draw = 0;
  let loss = 0;
  for (let s = 0; s < seedCount; s++) {
    const da = rowA ? rowA[s] : NO_DATA_DISTANCE_KM;
    const db = rowB ? rowB[s] : NO_DATA_DISTANCE_KM;
    const outcome = matchOutcome(da, db);
    if (outcome === 'p1') {
      win++;
      perSeed[s] = 0;
    } else if (outcome === 'draw') {
      draw++;
      perSeed[s] = 1;
    } else {
      loss++;
      perSeed[s] = 2;
    }
  }
  return {
    win: win / seedCount,
    draw: draw / seedCount,
    loss: loss / seedCount,
    perSeed,
  };
}
