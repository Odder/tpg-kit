// The field strength's golden cases: generated synthetic boards, demo pins and player sources,
// and how what a run produces is pinned. The digests in field-strength.golden.test.ts are these
// same cases' recorded outputs.
//
// The recording's I/O got the same data the package gets through its options (`FieldHooks`
// below): the players from the case's `players.load()`, the submissions from
// `players.submissions()`, the overrides from `players.overrides`, and the case's `prepare` step.
// Where a case has no player source, the player fetch threw, as a failed fetch does: the
// package's answer with neither `players` nor `demoPins` is that one. Math.random was seeded per
// case (a legacy board's draw area samples with it) and the default locale pinned to en-US, as
// here. So a passing test says: the same inputs give the same strength, seeds, territory,
// matchups, pool bounds, progress and warnings as the recording, case for case.
//
// A case's digest is board's `digest` (golden.test-utils.ts) over everything a run reported and
// returned, each typed array by its length and the SHA-256 of its bytes.
//
// This file imports types only (and node:crypto, and golden.test-utils.ts's helpers), so a
// harness can run it against a reference implementation.

import { createHash } from 'node:crypto';
import type { Coordinate, Point } from '@tpg-kit/geo';
import type { User } from '@tpg-kit/import';
import type { AnyStandings, FormatMode } from '@tpg-kit/scoring';
import type { GenerationSettings } from '@tpg-kit/targets';
import type { MatchOverrides } from '@tpg-kit/worldcup';
import { canonical, digest, seeded } from './golden.test-utils';
import type * as Board from './index';
import type { FieldPlayers, FieldProgress, FieldStrength, LeaderboardSnapshot, SnapshotCompetitor, SnapshotRound, SnapshotRow } from './index';

// ─── What the cases call ─────────────────────────────────────────────────────────────────────

/** The package's index, or a reference implementation in the same shape. */
export type FieldApi = Pick<typeof Board, 'computeFieldStrength' | 'territoryFor' | 'matchupsFor' | 'strengthOf' | 'rowOf' | 'poolBounds'>;

/** What a run hands over besides the board and its demo pins. Either may be absent. */
export interface FieldInputs {
  players?: FieldPlayers;
  prepare?: () => Promise<void>;
}

/**
 * How a run hands its inputs over: the package takes them as options (`asOptions`); a reference
 * implementation's harness puts them where its stubs read them and returns no options.
 */
export type FieldHooks = (inputs: FieldInputs) => Record<string, unknown>;

/** The package's way: `players` and `prepare` as options, each left out when absent. */
export const asOptions: FieldHooks = ({ players, prepare }) => ({
  ...(players ? { players } : {}),
  ...(prepare ? { prepare } : {}),
});

// ─── A case ──────────────────────────────────────────────────────────────────────────────────

/** A player source as data: what `players.load()` and `players.submissions()` answer. */
export interface PlayerSource {
  users: User[];
  /** Submissions by source id (absent: none). */
  pins: Record<string, Point[]>;
  overrides?: MatchOverrides;
  /** The player list fails to load. */
  failLoad?: boolean;
  /** This source id's submissions fail to load. */
  failOn?: string;
}

export interface FieldCase {
  name: string;
  board: LeaderboardSnapshot;
  demoPins?: Map<string, Point[]>;
  /** Absent: no player source (the player fetch fails). */
  source?: PlayerSource;
  /** Pass a prepare step. */
  prepare: boolean;
  /** Pass onProgress. */
  progress: boolean;
  /** Runs in a row on the same board (a legacy board's area pool is cached after the first). */
  runs: number;
  /** Math.random's seed for the case. */
  random: number;
}

type Loose = (...args: unknown[]) => unknown;

/** The source's two calls, logging each into `events`. */
export function playerSource(spec: PlayerSource, events: unknown[]): FieldPlayers {
  return {
    load: async () => {
      events.push('load');
      if (spec.failLoad) throw new Error('the player list did not load');
      return spec.users.map((u) => ({ ...u, ...(u.aliases ? { aliases: [...u.aliases] } : {}) }));
    },
    submissions: async (sourceId: string) => {
      events.push(['submissions', sourceId]);
      if (sourceId === spec.failOn) throw new Error('a sheet did not load');
      return spec.pins[sourceId] ?? [];
    },
    ...(spec.overrides ? { overrides: spec.overrides } : {}),
  };
}

const bytes = (a: Float64Array): string =>
  `${a.length}:${createHash('sha256')
    .update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength))
    .digest('hex')}`;
const textHash = (value: unknown): string => createHash('sha256').update(canonical(value)).digest('hex');
const row = (r: Float64Array | null): string | null => (r ? bytes(r) : null);

/** Everything a result holds, and what the render-side helpers read from it for every key. */
function readings(api: FieldApi, fs: FieldStrength): unknown {
  const keys = [...new Set([...fs.keys, 'nobody'])];
  return {
    seeds: [fs.seeds.length, textHash(fs.seeds)],
    keys: fs.keys,
    rows: fs.rows.map(row),
    strength: bytes(fs.strength),
    win: bytes(fs.win),
    draw: bytes(fs.draw),
    seedByKey: fs.seedByKey,
    seedMetric: fs.seedMetric,
    seedKind: fs.seedKind,
    matched: fs.matched,
    poolSource: fs.poolSource,
    perKey: keys.map((key) => {
      const t = api.territoryFor(fs, key);
      return [
        key,
        t && { colors: [t.colors.length, textHash(t.colors)], goldenShare: t.goldenShare },
        api.matchupsFor(fs, key),
        api.matchupsFor(fs, key, 2),
        api.matchupsFor(fs, key, 0),
        api.strengthOf(fs, key),
        row(api.rowOf(fs, key)),
      ];
    }),
    bounds: api.poolBounds(fs),
  };
}

/**
 * Run a case: its runs in a row, with Math.random seeded and console.warn caught. The digest
 * covers every progress report, every call to the player source and prepare, every warning's
 * message, and each run's readings. Geo's performance log is left out: its `[PERF:…]` lines
 * go through console.warn too, and say how long a call took.
 */
export async function runFieldCase(api: FieldApi, hooks: FieldHooks, c: FieldCase): Promise<string> {
  const events: unknown[] = [];
  const players = c.source ? playerSource(c.source, events) : undefined;
  const prepare = c.prepare
    ? async () => {
        events.push('prepare');
      }
    : undefined;
  const runs: unknown[] = [];
  const warn = console.warn;
  const random = Math.random;
  console.warn = (...args: unknown[]) => {
    const message = String(args[0]);
    if (!message.includes('[PERF:')) events.push(['warn', message]);
  };
  Math.random = seeded(c.random);
  try {
    for (let r = 0; r < c.runs; r++) {
      events.push(['run', r]);
      const opts = {
        ...(c.progress ? { onProgress: (p: FieldProgress) => void events.push(['progress', { ...p }]) } : {}),
        ...(c.demoPins ? { demoPins: c.demoPins } : {}),
        ...hooks({ players, prepare }),
      };
      const fs = (await (api.computeFieldStrength as Loose)(c.board, opts)) as FieldStrength;
      runs.push(readings(api, fs));
    }
  } finally {
    console.warn = warn;
    Math.random = random;
  }
  return digest({ events, runs });
}

// ─── Generated boards ────────────────────────────────────────────────────────────────────────

type Rng = () => number;
const int = (rng: Rng, lo: number, hi: number): number => lo + Math.floor(rng() * (hi - lo + 1));
const pick = <T>(rng: Rng, list: readonly T[]): T => list[Math.floor(rng() * list.length)];
const chance = (rng: Rng, p: number): boolean => rng() < p;
const fixed = (x: number, digits: number): number => Math.round(x * 10 ** digits) / 10 ** digits;

const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
/** player-a … player-z, then player-aa …: the synthetic roster. */
const nameOf = (i: number): string => `player-${i < 26 ? LETTERS[i] : `${LETTERS[Math.floor(i / 26) - 1]}${LETTERS[i % 26]}`}`;
const idOf = (i: number): string => `p${i}`;
/** A player's id in the player source (prefixed, as the tracker's are). */
const sourceIdOf = (i: number): string => `tracker:${nameOf(i)}`;

interface Box {
  lat: [number, number];
  lng: [number, number];
}
const WORLD: Box = { lat: [-60, 75], lng: [-180, 180] };
const place = (rng: Rng, box: Box): Coordinate => ({
  lat: fixed(box.lat[0] + rng() * (box.lat[1] - box.lat[0]), 5),
  lng: fixed(box.lng[0] + rng() * (box.lng[1] - box.lng[0]), 5),
});
const near = (rng: Rng, c: Coordinate, deg: number): Coordinate => ({
  lat: fixed(Math.max(-89, Math.min(89, c.lat + (rng() - 0.5) * deg)), 5),
  lng: fixed(c.lng + (rng() - 0.5) * deg, 5),
});

/** A baked pool (`seeds` coordinates in `box`, or a given flat array), legacy draw settings, both, or neither. */
type Pool = { seeds?: number; box?: Box; flat?: number[]; generation?: Record<string, unknown> } | 'none';

interface Shape {
  players: number;
  kind: 'standard' | 'gauntlet' | 'bracket' | 'swiss' | 'group';
  rounds: number;
  pool: Pool;
  /** Competitors of one to three players. */
  teams?: boolean;
  /** Rows keyed by names, as boards from before player ids were. */
  byName?: boolean;
  /** Live, target-only rounds at the end. */
  targetOnly?: number;
  /** A competitor with no rows: one player, or two. */
  ghost?: 'solo' | 'team';
  /** Some ranks with gaps, at 0 and below, or past the field. */
  oddRanks?: boolean;
  /** Names spelled in other cases, or with spaces around them. */
  spelling?: boolean;
  /** Every player shows under another name in the last round (their ids stay). */
  renamed?: boolean;
  /** Gauntlet: competitors out after the odd-numbered rounds (one after the others). */
  cut?: number;
}

const MODES: Record<Shape['kind'], FormatMode> = {
  standard: 'standard',
  gauntlet: 'gauntlet',
  bracket: 'tournament',
  swiss: 'swiss',
  group: 'group',
};

/** A generated board: its competitors, rounds, standings and seed pool. */
function generateBoard(seed: number, shape: Shape): LeaderboardSnapshot {
  const rng = seeded(seed);
  const groups: number[][] = [];
  if (shape.teams) {
    let i = 0;
    while (i < shape.players) {
      const size = int(rng, 1, 3);
      groups.push(Array.from({ length: Math.min(size, shape.players - i) }, (_, k) => i + k));
      i += size;
    }
  } else {
    for (let i = 0; i < shape.players; i++) groups.push([i]);
  }
  const spelled = (i: number): string => {
    if (!shape.spelling) return nameOf(i);
    const r = rng();
    return r < 0.2 ? nameOf(i).toUpperCase() : r < 0.35 ? ` ${nameOf(i)} ` : nameOf(i);
  };
  const keyOf = (members: number[]): string => (shape.byName ? members.map(nameOf).sort().join('|') : members.map(idOf).sort().join('|'));

  const rounds: SnapshotRound[] = [];
  const out = new Map<number, number>();
  const totals = groups.map(() => 0);
  for (let r = 0; r < shape.rounds; r++) {
    const index = r + 1;
    const standing = groups.map((_, g) => g).filter((g) => !out.has(g));
    const active = standing.filter(() => chance(rng, 0.9));
    if (active.length === 0 && standing.length > 0) active.push(standing[0]);
    const results = active.map((g) => ({ g, km: fixed(rng() * 3000, 3) })).sort((a, b) => a.km - b.km);
    let rank = 0;
    const rows: SnapshotRow[] = results.map(({ g, km }, pos) => {
      rank = pos > 0 && chance(rng, 0.1) ? rank : pos + 1;
      const shown = shape.oddRanks && chance(rng, 0.25) ? pick(rng, [0, -1, rank + 2, groups.length + 3]) : rank;
      const names = groups[g].map((i) => (shape.renamed && r === shape.rounds - 1 ? `${nameOf(i)}-new` : spelled(i)));
      const coord = place(rng, WORLD);
      const points = fixed(5000 * Math.exp(-km / 1500), 2);
      totals[g] += points;
      return {
        rank: shown,
        name: names.join(' + '),
        players: names,
        playerIds: shape.byName ? [] : groups[g].map(idOf),
        coord,
        sourceCoords: [coord],
        distanceKm: km,
        points,
      };
    });
    rounds.push({
      index,
      summary: `Round ${index}`,
      targetMode: 'point',
      targets: [],
      rows,
      ...(r === shape.rounds - 1 && chance(rng, 0.5) ? { live: true } : {}),
    });
    if (shape.kind === 'gauntlet' && r < shape.rounds - 1) {
      const k = Math.min(r % 2 === 0 ? (shape.cut ?? 1) : 1, Math.max(0, results.length - 1));
      for (const { g } of results.slice(results.length - k)) out.set(g, index);
    }
  }
  for (let t = 0; t < (shape.targetOnly ?? 0); t++) {
    rounds.push({ index: rounds.length + 1, summary: '', targetMode: 'point', targets: [], rows: [], live: true });
  }

  const competitors: SnapshotCompetitor[] = groups.map((members) => ({
    key: keyOf(members),
    name: members.map(nameOf).join(' + '),
    color: '#aaaaaa',
  }));
  if (shape.ghost) {
    const n = shape.players;
    const members = shape.ghost === 'solo' ? [n] : [n, n + 1];
    competitors.push({ key: keyOf(members), name: members.map(nameOf).join(' + '), color: '#aaaaaa' });
  }

  let standings: AnyStandings;
  if (shape.kind === 'standard' || shape.kind === 'gauntlet') {
    const order = groups.map((_, g) => g).sort((a, b) => totals[b] - totals[a] || a - b);
    standings = {
      kind: shape.kind,
      rows: order.map((g, pos) => ({
        key: keyOf(groups[g]),
        name: groups[g].map(nameOf).join(' + '),
        total: totals[g],
        perRound: [],
        rank: pos + 1,
        ...(out.has(g) ? { eliminatedRound: out.get(g) } : {}),
      })),
      roundCount: shape.rounds,
    };
  } else if (shape.kind === 'bracket') {
    standings = { kind: 'bracket', rounds: [], champion: null, championName: null, totalRounds: 0 };
  } else if (shape.kind === 'swiss') {
    standings = { kind: 'swiss', rows: [], roundsPlayed: shape.rounds, totalRounds: shape.rounds };
  } else {
    standings = { kind: 'group', groups: [], roundsPlayed: shape.rounds, totalRounds: shape.rounds };
  }

  const pool: Partial<LeaderboardSnapshot> = {};
  if (shape.pool !== 'none') {
    const { seeds, box = WORLD, flat, generation } = shape.pool;
    if (seeds !== undefined) pool.poolSeeds = Array.from({ length: seeds }, () => place(rng, box)).flatMap((c) => [fixed(c.lat, 4), fixed(c.lng, 4)]);
    if (flat) pool.poolSeeds = flat;
    if (generation) pool.generation = generation as unknown as GenerationSettings;
  }

  return {
    schemaVersion: 1,
    title: `Field ${seed}`,
    format: { mode: MODES[shape.kind], label: shape.kind },
    status: 'live',
    scorer: 'closest',
    lowerWins: false,
    generatedAt: 1000 + seed,
    includeImages: false,
    competitors,
    standings,
    rounds,
    stats: [],
    ...pool,
  };
}

// ─── Generated players ───────────────────────────────────────────────────────────────────────

/** How a player's name reads in the player source: as on the board, or the matcher's other paths. */
type Spelling = 'exact' | 'upper' | 'longer' | 'typo' | 'alias' | 'absent';

interface SourceShape {
  players: number;
  /** Each player's spelling, cycled (default: exact). */
  spellings?: Spelling[];
  /** Players whose sheets are empty. */
  empty?: number[];
  /** [a, b]: b's submissions are a copy of a's, so the two draw everywhere. */
  twins?: [number, number][];
  /** Submissions at whole degrees (more exact ties). */
  coarse?: boolean;
  box?: Box;
  overrides?: MatchOverrides;
  failLoad?: boolean;
  /** This player's sheet fails to load. */
  failOn?: number;
}

const pinsAround = (rng: Rng, box: Box, count: number, coarse = false): Point[] => {
  const home = place(rng, box);
  const spread = pick(rng, [0.3, 3, 12]);
  return Array.from({ length: count }, () => {
    const p = near(rng, home, spread);
    return coarse ? { lat: Math.round(p.lat), lng: Math.round(p.lng) } : p;
  });
};

/** The tracker's name for a player, by spelling. */
function trackerName(i: number, spelling: Spelling): { name: string; aliases?: string[] } {
  const name = nameOf(i);
  if (spelling === 'upper') return { name: name.toUpperCase() };
  if (spelling === 'longer') return { name: `${name}-plus` };
  if (spelling === 'typo') return { name: name.replace('player', 'plyer') };
  if (spelling === 'alias') return { name: `handle-${LETTERS[i % 26]}${LETTERS[(i + 7) % 26]}`, aliases: [name] };
  return { name };
}

function generateSource(seed: number, shape: SourceShape): PlayerSource {
  const rng = seeded(seed);
  const box = shape.box ?? WORLD;
  const pins: Record<string, Point[]> = {};
  for (let i = 0; i < shape.players; i++) {
    pins[sourceIdOf(i)] = shape.empty?.includes(i) ? [] : pinsAround(rng, box, int(rng, 3, 16), shape.coarse);
  }
  for (const [a, b] of shape.twins ?? []) pins[sourceIdOf(b)] = pins[sourceIdOf(a)].map((p) => ({ ...p }));
  const users: User[] = [];
  for (let i = 0; i < shape.players; i++) {
    const spelling = shape.spellings?.[i % shape.spellings.length] ?? 'exact';
    if (spelling === 'absent') continue;
    const { name, aliases } = trackerName(i, spelling);
    users.push({ discord_id: sourceIdOf(i), name, username: name, pointCount: pins[sourceIdOf(i)].length, ...(aliases ? { aliases } : {}) });
  }
  // The player data source lists players by how much data they have, most first.
  users.sort((a, b) => b.pointCount - a.pointCount);
  return {
    users,
    pins,
    ...(shape.overrides ? { overrides: shape.overrides } : {}),
    ...(shape.failLoad ? { failLoad: true } : {}),
    ...(shape.failOn !== undefined ? { failOn: sourceIdOf(shape.failOn) } : {}),
  };
}

/** Demo pins by key (a lowercased name, as the demo boards key them); `empty` keys get none. */
function generateDemoPins(seed: number, keys: string[], empty: string[] = []): Map<string, Point[]> {
  const rng = seeded(seed);
  return new Map(keys.map((k) => [k, empty.includes(k) ? [] : pinsAround(rng, WORLD, int(rng, 3, 12))]));
}

const names = (from: number, to: number): string[] => Array.from({ length: to - from }, (_, k) => nameOf(from + k));

// ─── The cases ───────────────────────────────────────────────────────────────────────────────

const WORLD_DRAW = { area: 'world', countryCodes: [], customGeoJson: '', customGeoJsonName: '', targetMode: 'point', minSeparationKm: 0 };
const BOX: Box = { lat: [40, 50], lng: [0, 15] };
const BOX_GEOJSON = JSON.stringify({
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { name: 'box' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [0, 40],
            [15, 40],
            [15, 50],
            [0, 50],
            [0, 40],
          ],
        ],
      },
    },
  ],
});

/**
 * Every case, in the recorded order. Each stands alone: a legacy board's draw
 * settings are its own, so no case reads another's cached area pool.
 */
export function fieldCases(): FieldCase[] {
  const cases: FieldCase[] = [];
  const add = (name: string, board: LeaderboardSnapshot, rest: Partial<FieldCase> = {}): void => {
    cases.push({ name, board, prepare: true, progress: true, runs: 1, random: cases.length + 1, ...rest });
  };

  // Real pins, through the player source.
  add('solo, standard, area pool', generateBoard(1, { players: 6, kind: 'standard', rounds: 4, pool: { seeds: 400 } }), {
    source: generateSource(1, { players: 6 }),
  });
  add('solo, gauntlet, a cut of two', generateBoard(2, { players: 8, kind: 'gauntlet', rounds: 5, cut: 2, pool: { seeds: 300 } }), {
    source: generateSource(2, { players: 8, spellings: ['exact', 'upper', 'exact', 'longer', 'typo', 'exact', 'alias', 'exact'] }),
  });
  add('teams, gauntlet', generateBoard(3, { players: 9, teams: true, kind: 'gauntlet', rounds: 4, pool: { seeds: 250 } }), {
    source: generateSource(3, { players: 9, twins: [[0, 4]] }),
  });
  add('teams, standard, twins and coarse pins', generateBoard(4, { players: 10, teams: true, kind: 'standard', rounds: 3, pool: { seeds: 350 } }), {
    source: generateSource(4, {
      players: 10,
      twins: [
        [1, 2],
        [3, 7],
      ],
      coarse: true,
    }),
  });
  add('keyed by name, odd spellings', generateBoard(5, { players: 7, byName: true, spelling: true, kind: 'standard', rounds: 4, pool: { seeds: 200 } }), {
    source: generateSource(5, { players: 7 }),
  });
  add('tournament standings', generateBoard(8, { players: 6, kind: 'bracket', rounds: 3, pool: { seeds: 150 } }), {
    source: generateSource(8, { players: 6 }),
  });
  add('swiss standings', generateBoard(9, { players: 6, kind: 'swiss', rounds: 3, pool: { seeds: 150 } }), {
    source: generateSource(9, { players: 6, spellings: ['exact', 'longer'] }),
  });
  add('target-only rounds and odd ranks', generateBoard(11, { players: 7, kind: 'standard', rounds: 5, targetOnly: 2, oddRanks: true, pool: { seeds: 180 } }), {
    source: generateSource(11, { players: 7 }),
  });
  add(
    'gauntlet, odd ranks and a target-only round',
    generateBoard(12, { players: 8, kind: 'gauntlet', rounds: 6, cut: 1, targetOnly: 1, oddRanks: true, pool: { seeds: 160 } }),
    {
      source: generateSource(12, { players: 8, twins: [[2, 5]] }),
    },
  );
  add('gauntlet, without progress or prepare', generateBoard(30, { players: 6, kind: 'gauntlet', rounds: 4, cut: 3, pool: { seeds: 140 } }), {
    source: generateSource(30, { players: 6 }),
    progress: false,
    prepare: false,
  });

  // Demo pins.
  add(
    'keyed by name, demo pins for a team ghost',
    generateBoard(6, { players: 6, byName: true, teams: true, ghost: 'team', kind: 'standard', rounds: 3, pool: { seeds: 220 } }),
    {
      demoPins: generateDemoPins(6, names(0, 8)),
    },
  );
  add('keyed by id, a demo pin for a ghost', generateBoard(7, { players: 5, ghost: 'solo', kind: 'gauntlet', rounds: 3, pool: { seeds: 120 } }), {
    demoPins: generateDemoPins(7, [...names(0, 5), idOf(5)]),
  });
  add('group standings, demo pins', generateBoard(10, { players: 6, kind: 'group', rounds: 2, pool: { seeds: 130 } }), {
    demoPins: generateDemoPins(10, names(0, 6), [nameOf(3)]),
  });
  add('demo pins win over a source', generateBoard(13, { players: 5, kind: 'standard', rounds: 2, pool: { seeds: 110 } }), {
    demoPins: generateDemoPins(13, names(0, 5)),
    source: generateSource(13, { players: 5 }),
  });
  add('one demo pin', generateBoard(14, { players: 4, kind: 'standard', rounds: 2, pool: { seeds: 90 } }), {
    demoPins: generateDemoPins(14, names(0, 1)),
  });
  add('no demo pins', generateBoard(15, { players: 4, kind: 'standard', rounds: 2, pool: { seeds: 90 } }), {
    demoPins: new Map(),
  });
  add('demo pins for nobody on the board', generateBoard(16, { players: 4, kind: 'standard', rounds: 2, pool: { seeds: 90 } }), {
    demoPins: generateDemoPins(16, names(20, 23)),
  });

  // The player data, failing or thin.
  add('no player source', generateBoard(17, { players: 5, kind: 'standard', rounds: 3, pool: { seeds: 120 } }));
  add('the player list fails', generateBoard(18, { players: 5, kind: 'standard', rounds: 3, pool: { seeds: 120 } }), {
    source: generateSource(18, { players: 5, failLoad: true }),
  });
  add('an empty player list', generateBoard(19, { players: 5, kind: 'standard', rounds: 3, pool: { seeds: 120 } }), {
    source: generateSource(19, { players: 5, spellings: ['absent'] }),
  });
  add('a sheet fails', generateBoard(20, { players: 5, kind: 'standard', rounds: 3, pool: { seeds: 120 } }), {
    source: generateSource(20, { players: 5, failOn: 2 }),
  });
  add('empty sheets', generateBoard(21, { players: 6, kind: 'standard', rounds: 3, pool: { seeds: 120 } }), {
    source: generateSource(21, { players: 6, empty: [0, 3] }),
  });
  add('overrides', generateBoard(22, { players: 7, kind: 'standard', rounds: 3, pool: { seeds: 120 } }), {
    source: generateSource(22, { players: 7, overrides: { [nameOf(1)]: sourceIdOf(4), [nameOf(2)]: null, [nameOf(5)]: 'tracker:unknown' } }),
  });
  add('one player found', generateBoard(23, { players: 5, kind: 'standard', rounds: 3, pool: { seeds: 120 } }), {
    source: generateSource(23, { players: 5, overrides: Object.fromEntries(names(1, 5).map((n) => [n, null])) }),
  });
  add('an empty board', generateBoard(29, { players: 0, kind: 'standard', rounds: 0, pool: { seeds: 60 } }), {
    source: generateSource(29, { players: 3 }),
  });

  // Where the seed pool comes from.
  add('legacy draw area, run twice', generateBoard(24, { players: 5, kind: 'standard', rounds: 3, pool: { generation: { ...WORLD_DRAW, targetCount: 2 } } }), {
    source: generateSource(24, { players: 5 }),
    runs: 2,
  });
  add(
    'legacy custom draw area',
    generateBoard(25, {
      players: 5,
      kind: 'gauntlet',
      rounds: 3,
      pool: { generation: { ...WORLD_DRAW, area: 'custom', customGeoJson: BOX_GEOJSON, customGeoJsonName: 'box', targetCount: 3 } },
    }),
    {
      source: generateSource(25, { players: 5, box: BOX }),
    },
  );
  add(
    'legacy draw area that fails',
    generateBoard(26, { players: 4, kind: 'standard', rounds: 2, pool: { generation: { ...WORLD_DRAW, area: 'land', targetCount: 4 } } }),
    {
      source: generateSource(26, { players: 4 }),
    },
  );
  add(
    'legacy line draw, too few seeds',
    generateBoard(27, { players: 4, kind: 'gauntlet', rounds: 3, pool: { flat: [12.5], generation: { ...WORLD_DRAW, targetMode: 'line', targetCount: 5 } } }),
    {
      source: generateSource(27, { players: 4 }),
    },
  );
  add('no pool at all', generateBoard(28, { players: 4, kind: 'standard', rounds: 2, pool: 'none' }), {
    source: generateSource(28, { players: 4 }),
    progress: false,
    prepare: false,
  });

  // Exactly two players with data, and a competitor's members read off its first row, trimmed,
  // when later rows spell them otherwise.
  add('two demo pins, gauntlet', generateBoard(31, { players: 4, kind: 'gauntlet', rounds: 3, cut: 1, pool: { seeds: 100 } }), {
    demoPins: generateDemoPins(31, names(0, 2)),
  });
  add('two players found', generateBoard(32, { players: 5, kind: 'standard', rounds: 3, pool: { seeds: 100 } }), {
    source: generateSource(32, { players: 5, overrides: Object.fromEntries(names(2, 5).map((n) => [n, null])) }),
  });
  add(
    'demo pins, renamed and odd spellings',
    generateBoard(33, { players: 6, spelling: true, renamed: true, kind: 'standard', rounds: 4, pool: { seeds: 120 } }),
    {
      demoPins: generateDemoPins(33, names(0, 6)),
    },
  );
  return cases;
}
