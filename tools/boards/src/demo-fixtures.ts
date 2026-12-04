// Dev-only demo snapshots for the public leaderboard page. These let us preview
// realistic boards at /leaderboard/demo-* with no Worker and no publish step —
// purely for design iteration. Never imported in prod paths except the
// DEV-gated branch in Leaderboard.tsx.
//
// Submissions are generated deterministically (seeded PRNG) from a per-player
// skill plus per-round noise/upsets, and scored with the real geometry
// (getDistanceToTarget) so distances are authentic for point/line/circle modes.
// Points, places, hand-given bonuses and gauntlet cuts come from the real
// scoring engine (via the Scoring page's sandbox), under each demo's own
// published rules — so the Scoring page replays every demo round exactly.

import { getDestination, getDistanceToTarget } from '@tpg-kit/geo';
import { competitorKey } from '@tpg-kit/scoring';
import { DEFAULT_FORMULA } from '@tpg-kit/scoring';
import { scoreSandbox, type SandboxEntry } from '@tpg-kit/board';
import { BOARD_SCORING } from './scoring-options';
import {
  competitorColor,
  LEADERBOARD_SCHEMA_VERSION,
  type LeaderboardSnapshot,
  type SnapshotFormatRules,
  type SnapshotRound,
  type SnapshotScoring,
  type SnapshotRow,
  type SnapshotTarget,
} from '@tpg-kit/board';
import type { AnyStandings, StandingsRow } from '@tpg-kit/scoring';
import type { Coordinate, Point, TargetMode } from '@tpg-kit/geo';
import type { LiveFeed, LivePost, LiveTarget } from '@tpg-kit/board';
import type { LiveFeedResult } from '@tpg-kit/client';

// ── deterministic PRNG ──
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hashSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

// ── the demos' published scoring rules ──
const TIES = { mode: 'standard' as const, tolerance: 0, unit: 'km' as const };
function rules(terms: SnapshotScoring['formula']['terms']): SnapshotScoring {
  return { scorer: 'closest', formula: { terms }, dedupe: 'last', ties: TIES, teamMode: 'individual', lowerWins: false };
}
const MAIN_TPG_LANDMARK = rules([
  ...DEFAULT_FORMULA.terms,
  {
    id: 'landmark', kind: 'review', enabled: true, control: 'mark', op: 'add', amount: 500, label: 'Landmark bonus',
    note: 'Your photo shows a named landmark — a building, statue or sign you could find on Google Maps.',
  },
]);
const GAUNTLET_RULES = rules([
  { id: 'dist', kind: 'distance', enabled: true, maxPoints: 10000, zeroKm: 20000, shape: 'squared' },
  {
    id: 'potw', kind: 'review', enabled: true, control: 'mark', op: 'multiply', amount: 1.5, label: 'Photo of the round',
    note: 'The host’s favourite photo of the round.',
  },
]);
const EARLY_RULES = rules([{ id: 'dist', kind: 'distance', enabled: true, maxPoints: 10000, zeroKm: 20000 }]);
const OPEN_RULES = rules([
  { id: 'near', kind: 'custom', enabled: true, label: 'Closeness', expr: 'clamp(0, 3000, 3000 * (1 - distance / 5000))' },
  { id: 'place', kind: 'rank', enabled: true, maxPoints: 2000, shape: 'rooted' },
  { id: 'late', kind: 'review', enabled: true, control: 'amount', op: 'add', label: 'Late penalty', note: 'Posted after the round closed: 100 points off per hour late.' },
]);

/** Deterministic hand-given values for a demo submission. */
function demoMarks(r: SnapshotScoring, salt: string, index: number, name: string): Record<string, number> {
  const rng = mulberry32(hashSeed(`marks|${salt}|${index}|${name}`));
  const out: Record<string, number> = {};
  for (const t of r.formula.terms) {
    if (t.kind !== 'review') continue;
    const roll = rng();
    if (t.control === 'mark' && roll < (t.op === 'multiply' ? 0.08 : 0.18)) out[t.id] = 1;
    else if (t.control === 'amount' && roll < 0.1) out[t.id] = -100 * (1 + Math.floor(rng() * 5));
  }
  return out;
}

// ── the field, listed strongest-first (the "true" strength order; round noise
//    + upsets shuffle the actual results). FIELD is the default 16; the big-
//    field demo extends it with EXTRA to exercise large rosters. ──
const FIELD = [
  'meridian', 'atlasdrift', 'Suuri', 'panko', 'Belmonte', 'Rho', 'Calder', 'Mireu',
  'novak77', 'Drennan', 'Ozette', 'ferncast', 'Sava', 'Tindr', 'Hollis', 'quillon',
];
const EXTRA = [
  'dusk', 'astra', 'cobalt', 'ember', 'flux', 'glyph', 'helio', 'indigo', 'jade', 'koda',
  'lumen', 'mako', 'nimbus', 'onyx', 'pyra', 'quill', 'runa', 'sable', 'tundra', 'umbra',
  'vega', 'wisp', 'xeno', 'yarrow', 'zephyr', 'arc', 'bloomr', 'crux', 'dune', 'echo',
  'frost', 'gust', 'haze', 'iris', 'jolt', 'kelp', 'lark', 'moss', 'nook', 'opaline',
  'peat', 'reef', 'silt', 'vane',
];
const BIG_FIELD = [...FIELD, ...EXTRA]; // 60 players

/** Skill 1..0.15 spread across a field, best-first. */
function skillMap(field: string[]): Map<string, number> {
  return new Map(field.map((name, i) => [name, 1 - (i / Math.max(1, field.length - 1)) * 0.85]));
}

interface RoundSpec {
  name: string;
  summary: string;
  targetMode: TargetMode;
  target: Coordinate;
  lineEnd?: Coordinate;
  radius?: number;
  location: string;
  /** Players who answered somewhere else entirely this round (the map's first view leaves them out). */
  strays?: Record<string, Coordinate>;
}

function midpoint(a: Coordinate, b: Coordinate): Coordinate {
  return { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 };
}

/** Generate one player's submission for a round, scored with real geometry. */
function submission(salt: string, index: number, spec: RoundSpec, name: string, skill: Map<string, number>) {
  const rng = mulberry32(hashSeed(`${salt}|${index}|${name}`));
  const sk = skill.get(name) ?? 0.5;
  // Better skill → tighter spread. Plus per-round noise and the odd upset.
  const base = 30 + (1 - sk) * 1500;
  const noise = rng() * 700;
  const upset = rng() < 0.12 ? rng() * 1400 : 0;
  const spreadKm = Math.max(5, base + noise + upset - sk * 200);
  const bearing = rng() * 360;

  let coord: Coordinate;
  if (spec.targetMode === 'circle' && spec.radius) {
    // Scatter around the RING (good players hug the boundary, weak ones stray).
    const offset = (rng() - 0.5) * 2 * spreadKm * 0.55;
    coord = getDestination(spec.target, Math.max(0, spec.radius + offset), bearing);
  } else if (spec.targetMode === 'line' && spec.lineEnd) {
    coord = getDestination(midpoint(spec.target, spec.lineEnd), spreadKm, bearing);
  } else {
    coord = getDestination(spec.target, spreadKm, bearing);
  }

  const distance = getDistanceToTarget(coord, spec.target, spec.targetMode, spec.lineEnd ?? null, spec.radius).distance;
  return { name, coord, distance };
}

function buildRound(
  index: number, spec: RoundSpec, players: string[], salt: string, skill: Map<string, number>,
  rules: SnapshotScoring, format: SnapshotFormatRules,
): { round: SnapshotRound; out: string[] } {
  const target: SnapshotTarget = { coord: spec.target, location: spec.location };
  if (spec.lineEnd) target.lineEnd = spec.lineEnd;
  if (spec.radius != null) target.radius = spec.radius;

  // One immune player a round in a gauntlet, now and then.
  const immuneRng = mulberry32(hashSeed(`immune|${salt}|${index}`));
  const immune = format.mode === 'gauntlet' && immuneRng() < 0.6
    ? players[Math.floor(immuneRng() * players.length)]
    : null;

  // The demo uses each name as its own opaque player id (keys stay consistent).
  const entries: SandboxEntry[] = players.map(name => {
    const s = submission(salt, index, spec, name, skill);
    return {
      id: name, name, coord: spec.strays?.[name] ?? s.coord, marks: demoMarks(rules, salt, index, name),
      ...(name === immune ? { immune: true } : {}),
    };
  });
  const byId = new Map(entries.map(e => [e.id, e]));
  const result = scoreSandbox(rules, format, { targets: [target], targetMode: spec.targetMode }, entries, BOARD_SCORING);

  const rows: SnapshotRow[] = result.rows.map(r => {
    const e = byId.get(r.id)!;
    return {
      rank: r.rank,
      name: r.name,
      players: [r.name],
      playerIds: [r.name],
      coord: r.coord,
      sourceCoords: [r.coord],
      distanceKm: r.distanceKm,
      points: r.points,
      ...(Object.keys(e.marks).length > 0 ? { marks: e.marks } : {}),
      ...(e.immune ? { immune: true as const } : {}),
    };
  });

  return {
    round: { index, name: spec.name, summary: spec.summary, targetMode: spec.targetMode, targets: [target], rows },
    out: result.rows.filter(r => r.out).map(r => r.name),
  };
}

// ── cumulative standings from per-round rows ──
function standingsFrom(
  kind: 'standard' | 'gauntlet',
  allPlayers: string[],
  rounds: SnapshotRound[],
  eliminated: Record<string, number>,
): AnyStandings {
  const rows: StandingsRow[] = allPlayers.map(name => {
    const perRound = rounds.map(r => r.rows.find(rr => rr.name === name)?.points ?? 0);
    const total = Math.round(perRound.reduce((a, b) => a + b, 0) * 10) / 10;
    const out: StandingsRow = { key: competitorKey([name]), name, total, perRound, rank: 0 };
    if (eliminated[name]) out.eliminatedRound = eliminated[name];
    return out;
  });

  rows.sort((a, b) => {
    const ae = a.eliminatedRound ?? Infinity;
    const be = b.eliminatedRound ?? Infinity;
    if (ae !== be) return be - ae; // still-in (or later-out) ranks higher
    return b.total - a.total;
  });
  rows.forEach((r, i) => (r.rank = i + 1));
  return { kind, rows, roundCount: rounds.length };
}

function competitorsFrom(names: string[]) {
  return names.map((name, i) => ({ key: competitorKey([name]), name, color: competitorColor(i) }));
}

// ── round library (real European targets across all three modes) ──
const ROUNDS: RoundSpec[] = [
  { name: 'Opening salvo', summary: 'Closest to the Brandenburg Gate.', targetMode: 'point',
    target: { lat: 52.5163, lng: 13.3777 }, location: 'Brandenburg Gate, Berlin' },
  { name: 'The long line', summary: 'Closest to the Rhine corridor.', targetMode: 'line',
    target: { lat: 50.94, lng: 6.96 }, lineEnd: { lat: 47.55, lng: 7.59 }, location: 'Cologne → Basel' },
  { name: 'On the ring', summary: 'Closest to the 250 km ring around Paris.', targetMode: 'circle',
    target: { lat: 48.8584, lng: 2.2945 }, radius: 250, location: 'Paris · 250 km ring' },
  { name: 'Northern lights', summary: 'Closest to Copenhagen.', targetMode: 'point',
    target: { lat: 55.6761, lng: 12.5683 }, location: 'Copenhagen' },
  { name: 'All roads', summary: 'Closest to Rome.', targetMode: 'point',
    target: { lat: 41.9028, lng: 12.4964 }, location: 'Rome' },
  { name: 'Atlantic edge', summary: 'Closest to the Lisbon–Porto line.', targetMode: 'line',
    target: { lat: 38.7223, lng: -9.1393 }, lineEnd: { lat: 41.1579, lng: -8.6291 }, location: 'Lisbon → Porto',
    // Two answers from the other side of the world: the Map tab must still open on Iberia.
    strays: { Tindr: { lat: 40.71, lng: -74.0 }, quillon: { lat: -33.87, lng: 151.21 } } },
  { name: 'Imperial finish', summary: 'Closest to Vienna.', targetMode: 'point',
    target: { lat: 48.2082, lng: 16.3738 }, location: 'Vienna' },
];

interface CompSpec {
  slug: string;
  title: string;
  mode: 'standard' | 'gauntlet';
  label: string;
  status: 'live' | 'final';
  roundCount: number;
  cut?: number; // gauntlet only
  players?: string[]; // defaults to FIELD (16)
  /** The rules in force now (published for the Scoring page). */
  rules: SnapshotScoring;
  /** Rules some early rounds used instead. */
  earlier?: { rules: SnapshotScoring; rounds: number[] };
  /** The next round is in play on the bot (`feed`), or the bot can't be read (`paused`). */
  live?: 'feed' | 'paused';
  /** The host hid the Scoring page: the rules stay off the board. */
  hideScoring?: boolean;
}

// Demo snapshots are tracked here so the Players tab knows to feed synthetic
// coverage pins into the (otherwise real) strength pipeline.
const DEMO_SET = new WeakSet<LeaderboardSnapshot>();
export function isDemoSnapshot(s: LeaderboardSnapshot): boolean {
  return DEMO_SET.has(s);
}

const wrapLng = (lng: number) => ((((lng + 180) % 360) + 360) % 360) - 180;
const clampLat = (lat: number) => Math.max(-85, Math.min(85, lat));

/**
 * Synthetic per-player coverage pins (keyed by lowercased name) for the demos.
 * Stronger players (earlier in FIELD) get broader global coverage → better
 * land-seed distances → higher computed strength, consistent with their results.
 */
export function demoPins(snapshot: LeaderboardSnapshot): Map<string, Point[]> {
  const out = new Map<string, Point[]>();
  const field = snapshot.competitors; // field order = strongest first
  field.forEach((c, i) => {
    const sk = 1 - (i / Math.max(1, field.length - 1)) * 0.85;
    const rng = mulberry32(hashSeed(`pins|${c.name}`));
    const home: Coordinate = { lat: -40 + rng() * 80, lng: -160 + rng() * 320 };
    const count = 30 + Math.floor(sk * 45);
    const pins: Point[] = [];
    for (let k = 0; k < count; k++) {
      if (rng() < 0.3 + sk * 0.5) {
        pins.push({ lat: clampLat(-56 + rng() * 112), lng: wrapLng(-179 + rng() * 358) }); // global reach
      } else {
        pins.push({ lat: clampLat(home.lat + (rng() - 0.5) * 26), lng: wrapLng(home.lng + (rng() - 0.5) * 36) });
      }
    }
    out.set(c.name.toLowerCase(), pins);
  });
  return out;
}

function buildCompetition(spec: CompSpec): LeaderboardSnapshot {
  const field = spec.players ?? FIELD;
  const skill = skillMap(field);
  const specs = ROUNDS.slice(0, spec.roundCount);
  const rounds: SnapshotRound[] = [];
  const eliminated: Record<string, number> = {};
  let active = [...field];

  const format: SnapshotFormatRules = spec.mode === 'gauntlet'
    ? { mode: 'gauntlet', eliminateMode: 'count', eliminateCount: spec.cut ?? 1, basis: 'round' }
    : { mode: 'standard' };

  specs.forEach((rs, i) => {
    const roundIndex = i + 1;
    const isLast = i === specs.length - 1;
    const roundRules = spec.earlier?.rounds.includes(roundIndex) ? spec.earlier.rules : spec.rules;
    const { round, out } = buildRound(roundIndex, rs, active, spec.slug, skill, roundRules, format);
    rounds.push(round);

    // Gauntlet: the engine's cut (immunity included). The final round of a
    // *live* competition is still pending — don't apply its cut yet, unless the
    // round in play is the one after it (the live feed).
    if (spec.mode === 'gauntlet' && !(isLast && spec.status === 'live' && !spec.live)) {
      for (const name of out) eliminated[name] = roundIndex;
      active = active.filter(n => !out.includes(n));
    }
  });

  const snap: LeaderboardSnapshot = {
    schemaVersion: LEADERBOARD_SCHEMA_VERSION,
    title: spec.title,
    format: { mode: spec.mode, label: spec.label },
    status: spec.status,
    scorer: 'closest',
    lowerWins: false,
    generatedAt: Date.now() - 9 * 60_000,
    includeImages: false,
    ...(spec.hideScoring ? { hiddenTabs: ['scoring'] } : {
      scoring: {
        current: spec.rules,
        format,
        ...(spec.earlier ? { earlier: [spec.earlier] } : {}),
      },
    }),
    ...(spec.live ? { liveFeed: { players: { [DEMO_HASHED_ID]: field[1] }, teams: field.map(name => ({ memberIds: [name] })) } } : {}),
    competitors: competitorsFrom(field),
    standings: standingsFrom(spec.mode, field, rounds, eliminated),
    rounds,
    stats: [],
  };
  DEMO_SET.add(snap);
  return snap;
}

// ── the round in play: a fake feed, for seeing the live board with no Worker ──

/** A Discord account's id on the demo boards, mapped to a player by `liveFeed.players`. */
const DEMO_HASHED_ID = 'p-h-demo-atlasdrift';
/** Fixed when the module loads, so every read of a demo feed has the same posts. */
const DEMO_FEED_EPOCH = Date.now();
const minutesAgo = (minutes: number) => new Date(DEMO_FEED_EPOCH - minutes * 60_000).toISOString();

function demoTarget(rs: RoundSpec): LiveTarget {
  const at = { lat: rs.target.lat, lon: rs.target.lng };
  if (rs.lineEnd) return { type: 'line', path: [at, { lat: rs.lineEnd.lat, lon: rs.lineEnd.lng }] };
  return rs.radius ? { type: 'point', at, ext: { shape: 'circle', radiusKm: rs.radius } } : { type: 'point', at };
}

/**
 * The next round's posts: most of those still in have posted, a third of them
 * still waiting on a check. One went in under a typed name, one replaced an
 * earlier post, one came in late, and one is new to the board.
 */
function demoFeed(spec: CompSpec): LiveFeed {
  const rs = ROUNDS[spec.roundCount];
  const roundIndex = spec.roundCount + 1;
  const skill = skillMap(spec.players ?? FIELD);
  const board = buildCompetition(spec);
  const stillIn = board.standings.kind === 'gauntlet'
    ? board.standings.rows.filter(r => !r.eliminatedRound).map(r => r.name)
    : spec.players ?? FIELD;
  const posting = stillIn.slice(0, Math.max(1, stillIn.length - 2));

  const place = (name: string, salt: string): Pick<LivePost, 'lat' | 'lon'> => {
    const { coord } = submission(salt, roundIndex, rs, name, skill);
    return { lat: coord.lat, lon: coord.lng };
  };
  const posts: LivePost[] = posting.map((name, i) => ({
    id: `demo-post-${i}`,
    player: name,
    name,
    ...place(name, spec.slug),
    at: minutesAgo(180 - i * 12),
    verified: i % 3 !== 1,
    late: false,
  }));

  if (posts.length > 3) {
    posts[1] = { ...posts[1], player: DEMO_HASHED_ID };
    posts[2] = { ...posts[2], player: null, name: posts[2].name.toLowerCase() };
    posts[3] = { ...posts[3], late: true };
    posts.unshift({ ...posts[0], id: 'demo-post-replaced', ...place(posting[0], `${spec.slug}-earlier`), at: minutesAgo(240), verified: false });
  }
  posts.push({ id: 'demo-post-new', player: 'p-h-demo-newcomer', name: 'Wanderer', ...place(posting[0], `${spec.slug}-new`), at: minutesAgo(20), verified: false, late: false });

  return {
    asOf: Date.now(),
    round: { id: `${spec.slug}-round-${roundIndex}`, title: rs.name, status: 'open', closesAt: null, targets: [demoTarget(rs)], posts },
  };
}

const COMPETITIONS: CompSpec[] = [
  { slug: 'demo-standard', title: 'TPG Location League', mode: 'standard', label: 'Standard · 6 rounds', status: 'live', roundCount: 6, rules: MAIN_TPG_LANDMARK, live: 'feed' },
  { slug: 'demo-gauntlet', title: 'Last Coordinate Standing', mode: 'gauntlet', label: 'Gauntlet · drop 2', status: 'live', roundCount: 4, cut: 2, rules: GAUNTLET_RULES, live: 'feed' },
  { slug: 'demo-hidden', title: 'The Quiet Cup', mode: 'gauntlet', label: 'Gauntlet · drop 2', status: 'live', roundCount: 4, cut: 2, rules: GAUNTLET_RULES, live: 'feed', hideScoring: true },
  { slug: 'demo-paused', title: 'Last Coordinate Standing', mode: 'gauntlet', label: 'Gauntlet · drop 2', status: 'live', roundCount: 4, cut: 2, rules: GAUNTLET_RULES, live: 'paused' },
  { slug: 'demo-final', title: 'Season 3 Championship', mode: 'standard', label: 'Standard · 7 rounds', status: 'final', roundCount: 7, rules: rules(DEFAULT_FORMULA.terms), earlier: { rules: EARLY_RULES, rounds: [1, 2] } },
  { slug: 'demo-big', title: 'Continental Open', mode: 'standard', label: 'Standard · 6 rounds', status: 'live', roundCount: 6, players: BIG_FIELD, rules: OPEN_RULES },
];

/** Returns a demo snapshot for a `demo-*` slug, or null if not a demo slug. */
export function demoSnapshot(slug: string): LeaderboardSnapshot | null {
  const spec = COMPETITIONS.find(c => c.slug === slug);
  return spec ? buildCompetition(spec) : null;
}

/** The fake feed for a `demo-*` board that has one, or null. */
export function demoLiveFeed(slug: string): LiveFeedResult | null {
  const spec = COMPETITIONS.find(c => c.slug === slug);
  if (!spec?.live) return null;
  if (spec.live === 'paused') return { status: 'ok', feed: { asOf: Date.now(), round: null, paused: 'bot' } };
  return { status: 'ok', feed: demoFeed(spec) };
}

/** Slugs available for the dev demo (handy for a localhost index / links). */
export const DEMO_SLUGS = COMPETITIONS.map(c => ({ slug: c.slug, title: c.title, label: c.label }));
