// The golden cases: generated synthetic cups, the engine script, the CSV and helper script, the
// matching script, the worker scripts and the client script the equivalence tests run, and how
// what they produce is pinned. The digests in *.golden.test.ts are these same cases' recorded
// outputs, the client's with its Worker answered by FakeWorker below. So a passing test says: the
// same inputs give the same simulations, analytics and messages, bit for bit.
//
// In analytics.ts, the eight verdicts that name the cup's organiser are `{organiser}` templates,
// filled from computeBribeTracker's option. Their recorded digests have, at those eight places,
// what the code is handed ('host-a') or falls back to ('the organiser').
//
// Every cup is generated from a seed: 17 groups of 4 named player-<letters>, round-robin groups,
// some results played, some knockouts played, distance rows over a seed pool with no-data players
// and identical twins, some rounded so exact ties happen. Math.random is seeded where the code
// draws (a simulation or lottery without an rngSeed, the Bribe Tracker's salt), and the default
// locale of localeCompare is pinned (pinLocale) because the tables break ties by name.
//
// A digest is SHA-256 over the canonical text below, written with the letters a-p for the hex
// digits 0-f.

import { createHash } from 'node:crypto';
import type { User } from '@tpg-kit/import';
import type { SimInput } from './simulate';
import type { WCData, WCMatch } from './types';
import type { WorkerRequest, WorkerResponse } from './worker';

type Hash = ReturnType<typeof createHash>;
const letters = (hex: string) => hex.replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[Number.parseInt(c, 16)]);
const finish = (h: Hash) => letters(h.digest('hex'));
export const digest = (text: string): string => finish(createHash('sha256').update(text));

const hex = (u8: Uint8Array) => Array.from(u8, (b) => b.toString(16).padStart(2, '0')).join('');
const bits = (n: number) => {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, n);
  return hex(new Uint8Array(view.buffer));
};

/**
 * A bit-exact, order-keeping text for a value: every number as its IEEE-754 bits, a typed array
 * by its type, its length and the SHA-256 of its bytes, a Map and a Set in their own order, an
 * Error by its message, an object in its own key order.
 */
export function canon(v: unknown): string {
  if (v === null) return 'null';
  if (v === undefined) return 'undef';
  if (typeof v === 'number') return `n:${bits(v)}`;
  if (typeof v === 'string') return `s:${JSON.stringify(v)}`;
  if (typeof v === 'boolean') return `b:${v}`;
  if (typeof v === 'function') return 'fn';
  if (ArrayBuffer.isView(v)) {
    const bytes = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
    return `${v.constructor.name}#${v.byteLength}:${createHash('sha256').update(bytes).digest('hex')}`;
  }
  if (v instanceof Map) return `Map{${[...v].map(([k, x]) => `${canon(k)}=>${canon(x)}`).join(',')}}`;
  if (v instanceof Set) return `Set{${[...v].map(canon).join(',')}}`;
  if (v instanceof Error) return `Error(${JSON.stringify(v.message)})`;
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .map((k) => `${JSON.stringify(k)}:${canon(o[k])}`)
      .join(',')}}`;
  }
  return `?${typeof v}`;
}

/** mulberry32: a small seeded generator. */
export function rng(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/** Run `fn` with Math.random seeded. */
export async function seeded<T>(seed: number, fn: () => Promise<T> | T): Promise<T> {
  const random = Math.random;
  Math.random = rng(seed);
  try {
    return await fn();
  } finally {
    Math.random = random;
  }
}

/** The locale localeCompare falls back to while the goldens run. */
export const PINNED_LOCALE = 'en-US';

/**
 * Pin the default locale of String#localeCompare (the group tables, the bracket candidates and
 * the power seeding break ties by name), so a digest doesn't follow the machine it runs on. A
 * locale the caller names passes through. Returns the undo.
 */
export function pinLocale(): () => void {
  const localeCompare = String.prototype.localeCompare;
  String.prototype.localeCompare = function (this: string, that: string, locales?: Intl.LocalesArgument, options?: Intl.CollatorOptions) {
    return localeCompare.call(this, that, locales ?? PINNED_LOCALE, options);
  };
  return () => {
    String.prototype.localeCompare = localeCompare;
  };
}

// ── Generated cups ───────────────────────────────────────────────────────────

const lettersOf = (i: number): string => {
  let s = '';
  let k = i + 1;
  while (k > 0) {
    const r = (k - 1) % 26;
    s = String.fromCharCode(97 + r) + s;
    k = Math.floor((k - 1) / 26);
  }
  return s;
};

/** The i-th synthetic name: player-a, player-b, …, player-z, player-aa, … */
export const playerName = (i: number): string => `player-${lettersOf(i)}`;

/** The coverage model's distance to the antipode, for a player with no data (simulate.ts). */
const NO_DATA = 20038;

export interface CupShape {
  seed: number;
  /** Seeds in the pool. */
  seeds: number;
  /** The share of group matches already played. */
  playedGroup: number;
  /** The share of knockout fixtures already played. */
  playedKnockout: number;
  /** Players with no data. */
  nulls: number;
  /** Players whose rows are identical (twins of one player). */
  twins: number;
  /** Round distances to this many km, so exact ties happen (0: never). */
  quantise: number;
}

export interface GoldenCup {
  name: string;
  data: WCData;
  rows: (Float64Array | null)[];
  seeds: number;
  input: SimInput;
}

/**
 * A World Cup in the live CSV's shape: 17 groups (A-Q) of 4, every group match scheduled, five
 * knockout rounds of fixtures, some of each played with the distances the rows give.
 */
export function syntheticCup(name: string, { seed, seeds, playedGroup, playedKnockout, nulls, twins, quantise }: CupShape): GoldenCup {
  const r = rng(seed ^ 0x9e3779b9);
  const players: { name: string; group: string }[] = [];
  const groups = new Map<string, string[]>();
  const matches: WCMatch[] = [];
  let k = 0;
  for (const g of 'ABCDEFGHIJKLMNOPQ') {
    const group = `Group ${g}`;
    const members: string[] = [];
    for (let i = 0; i < 4; i++) {
      const p = playerName(k++);
      members.push(p);
      players.push({ name: p, group });
    }
    groups.set(group, members);
  }
  const n = players.length;
  const rr = rng(seed);
  const rows: (Float64Array | null)[] = [];
  for (let i = 0; i < n; i++) {
    if (i < nulls) {
      rows.push(null);
      continue;
    }
    if (i > nulls && i < nulls + twins) {
      rows.push(Float64Array.from(rows[nulls]!));
      continue;
    }
    const skill = rr();
    const row = new Float64Array(seeds);
    for (let s = 0; s < seeds; s++) {
      let d = (0.2 + skill) * 3000 * rr() + 5 * rr();
      if (quantise) d = Math.round(d / quantise) * quantise;
      row[s] = d;
    }
    rows.push(row);
  }
  for (let i = rows.length - 1; i > 0; i--) {
    const j = Math.floor(rr() * (i + 1));
    [rows[i], rows[j]] = [rows[j], rows[i]];
  }
  const index = new Map(players.map((p, i) => [p.name, i]));
  const dist = (p: string, s: number) => rows[index.get(p)!]?.[s] ?? NO_DATA;
  for (const [group, members] of groups) {
    for (let i = 0; i < members.length; i++) {
      for (let j = i + 1; j < members.length; j++) {
        const play = r() < playedGroup;
        const s = Math.floor(r() * seeds);
        matches.push({
          date: `6/${11 + (matches.length % 17)}/2026`,
          round: 'Group',
          group,
          p1: members[i],
          p2: members[j],
          s1: play ? dist(members[i], s) : null,
          s2: play ? dist(members[j], s) : null,
        });
      }
    }
  }
  const rounds = ['R32', 'R16', 'QF', 'SF', 'F'] as const;
  for (let ri = 0; ri < rounds.length; ri++) {
    for (let m = 0; m < [16, 8, 4, 2, 1][ri]; m++) {
      const a = players[Math.floor(r() * n)].name;
      let b = players[Math.floor(r() * n)].name;
      if (b === a) b = players[(index.get(a)! + 1) % n].name;
      const play = r() < playedKnockout;
      const s = Math.floor(r() * seeds);
      matches.push({ date: `7/${1 + ri}/2026`, round: rounds[ri], group: null, p1: a, p2: b, s1: play ? dist(a, s) : null, s2: play ? dist(b, s) : null });
    }
  }
  const isPlayed = (m: WCMatch) => m.s1 !== null && m.s2 !== null;
  const data: WCData = {
    matches,
    players,
    groups,
    fetchedAt: 1700000000000 + seed,
    playedGroupMatches: matches.filter((m) => m.round === 'Group' && isPlayed(m)).length,
    totalGroupMatches: matches.filter((m) => m.round === 'Group').length,
    playedKnockoutMatches: matches.filter((m) => m.round !== 'Group' && isPlayed(m)).length,
    scheduledKnockoutMatches: matches.filter((m) => m.round !== 'Group').length,
  };
  return { name, data, rows, seeds, input: { players, rows, seedCount: seeds, matches, groups } };
}

/** The golden cups. */
export function goldenCups(): GoldenCup[] {
  return [
    syntheticCup('nothing played', { seed: 300, seeds: 90, playedGroup: 0, playedKnockout: 0, nulls: 0, twins: 0, quantise: 0 }),
    syntheticCup('40% of the groups played, one no-data player, twins, ties', {
      seed: 301,
      seeds: 97,
      playedGroup: 0.4,
      playedKnockout: 0,
      nulls: 1,
      twins: 3,
      quantise: 100,
    }),
    syntheticCup('the groups played, half the knockouts', { seed: 302, seeds: 104, playedGroup: 1, playedKnockout: 0.5, nulls: 2, twins: 2, quantise: 0 }),
    syntheticCup('70% of the groups played, three no-data players', {
      seed: 303,
      seeds: 111,
      playedGroup: 0.7,
      playedKnockout: 0,
      nulls: 3,
      twins: 1,
      quantise: 100,
    }),
    syntheticCup('coarse ties everywhere', { seed: 304, seeds: 60, playedGroup: 0.5, playedKnockout: 0.2, nulls: 0, twins: 4, quantise: 1000 }),
    syntheticCup('everything played', { seed: 305, seeds: 125, playedGroup: 1, playedKnockout: 1, nulls: 1, twins: 0, quantise: 0 }),
  ];
}

// ── The engine script ────────────────────────────────────────────────────────

/** What the scripts call: the package's index (or a reference implementation in the same shape). */
export type WorldCupApi = typeof import('./index');

/**
 * One cup through the engine: two simulations (an rngSeed, Math.random's), every knockout path,
 * two draw-luck lotteries (likewise, one with the budget split derived), the analytics, the group
 * tables and wildcards, exact matchups, territory and the distance statistics. The Bribe
 * Tracker is its own case (bribeCase).
 */
export async function engineCase(W: WorldCupApi, cup: GoldenCup, ci: number): Promise<string> {
  const log: string[] = [];
  const sim = await W.runTournamentSimulation(cup.input, { iterations: 300, rngSeed: ci + 1, onProgress: (d, t) => log.push(`sim ${d}/${t}`) });
  const simDefault = await seeded(ci + 40, () => W.runTournamentSimulation(cup.input, { iterations: 120 }));
  const paths = [...cup.input.players.map((p) => p.name), 'nobody'].map((name) => W.getKnockoutPath(sim, name));
  const luck = await W.computeDrawLuckMonteCarlo(cup.input, {
    totalTournaments: 900,
    itersPerDraw: 5,
    actualIters: 150,
    rngSeed: ci + 9,
    onProgress: (d, t) => log.push(`luck ${d}/${t}`),
  });
  const luckDerived = await seeded(ci + 50, () => W.computeDrawLuckMonteCarlo(cup.input, { totalTournaments: 300, actualIters: 60 }));
  const rowByName = new Map(cup.input.players.map((p, i) => [p.name, cup.rows[i]]));
  const analytics = W.computeAnalytics(cup.data, rowByName, cup.seeds);
  const tables = [...cup.data.groups].map(([g, members]) =>
    W.buildGroupTable(
      g,
      members,
      cup.data.matches.flatMap((m) => (m.group === g && m.s1 !== null && m.s2 !== null ? [{ p1: m.p1, p2: m.p2, s1: m.s1, s2: m.s2 }] : [])),
    ),
  );
  const runners = W.rankRunnersUp(tables.map((t) => t[1]));
  const n = cup.rows.length;
  const matchups = cup.rows.map((row, i) => W.computeMatchupStats(row, cup.rows[(i * 7 + 3) % n], cup.seeds));
  const territory = cup.rows.map((row) => (row ? W.computeTerritory(row, cup.rows, cup.seeds) : null));
  const stats = cup.rows.map((row) =>
    row
      ? [
          W.medianDistance(row),
          W.percentileDistance(row, 0),
          W.percentileDistance(row, 10),
          W.percentileDistance(row, 90),
          W.percentileDistance(row, 100),
          W.distancePercentileOf(row, 1500),
        ]
      : null,
  );
  const odds = cup.input.players.map((p, i) => W.pairOdds(analytics, p.name, cup.input.players[(i + 7) % n].name));
  odds.push(W.pairOdds(analytics, 'nobody', cup.input.players[0].name));
  return canon([sim, simDefault, paths, luck, luckDerived, analytics, tables, runners, matchups, territory, stats, odds, log]);
}

/** The Bribe Tracker over a cup's analytics and lotteries, with the salt seeded, and its options. */
export async function bribeCase(W: WorldCupApi, cup: GoldenCup, ci: number, options: { organiser?: string } | undefined): Promise<string> {
  const rowByName = new Map(cup.input.players.map((p, i) => [p.name, cup.rows[i]]));
  const analytics = W.computeAnalytics(cup.data, rowByName, cup.seeds);
  const luck = await W.computeDrawLuckMonteCarlo(cup.input, { redraws: 60, itersPerDraw: 3, actualIters: 40, rngSeed: ci + 70 });
  // a spread of percentiles, so every tier's verdicts come up
  const spread = cup.input.players.map((p, i) => ({ name: p.name, group: p.group, pct: (i % 23) / 22 }));
  const call = (drawLuck: { name: string; group: string; pct: number }[]) =>
    options === undefined ? W.computeBribeTracker(analytics, drawLuck) : W.computeBribeTracker(analytics, drawLuck, options);
  const a = await seeded(ci + 60, () => call(luck));
  const b = await seeded(ci + 61, () => call(spread));
  const c = await seeded(ci + 62, () => call([...spread, { name: 'nobody', group: 'Group Z', pct: 0.5 }]));
  return canon([a, b, c]);
}

// ── The CSV, the dates and the helpers ───────────────────────────────────────

const quote = (s: string) => (/[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** A cup as the organiser's schedule CSV: a BOM, CRLF or LF, quoted cells, and some junk rows. */
export function cupCsv(cup: GoldenCup, ci: number): string {
  const lines = [
    `${ci % 2 ? '﻿' : ''}Date,Round,Group,Player 1,Player 2,Player 1 Score,Player 2 Score`,
    ...cup.data.matches.map((m) => [m.date, m.round, m.group ?? '', quote(m.p1), quote(m.p2), m.s1 ?? '', m.s2 ?? ''].join(',')),
  ];
  if (ci === 1) {
    lines.push(
      '7/9/2026,Friendly,,player-a,player-b,1,2',
      ',Group,Group A,,player-c,,',
      '6/1/2026,Group,Group A,"quoted, ""name""",player-a,  3.5 ,x',
      '   ',
      '6/2/2026,R16,Group B,player-d,player-e,,',
    );
  }
  return lines.join(ci % 3 ? '\r\n' : '\n') + (ci === 2 ? '\n\n' : '');
}

/** The CSV parser over every golden cup and some broken files, the dates, the constants and helpers. */
export function csvCases(W: WorldCupApi): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [ci, cup] of goldenCups().entries()) out[`csv: ${cup.name}`] = canon(W.parseWorldCupCsv(cupCsv(cup, ci), 99 + ci));
  const broken: Record<string, string> = {
    'an empty file': '',
    'a header and nothing else': 'Date,Round,Group,Player 1,Player 2,Player 1 Score,Player 2 Score',
    'the wrong header': 'A,B,C\n1,2,3',
    'no Date or score columns': 'Round,Player 1,Player 2\nGroup,player-a,player-b\nR32,player-a,player-c',
  };
  for (const [name, text] of Object.entries(broken)) {
    try {
      out[`csv: ${name}`] = canon(W.parseWorldCupCsv(text, 0));
    } catch (e) {
      out[`csv: ${name}`] = canon(e);
    }
  }
  out['match start times'] = canon(
    [
      '6/11/2026',
      '1/1/2026',
      '3/28/2026',
      '3/29/2026',
      '3/30/2026',
      '7/31/2026',
      '10/24/2026',
      '10/25/2026',
      '12/31/2026',
      ' 6/11/2026 ',
      '6/11/26',
      'x',
      '13/40/2026',
      '',
    ].map(W.matchStartMs),
  );
  out.constants = canon([
    W.KNOCKOUT_ROUNDS,
    W.ROUND_TAGS,
    W.R32_TEMPLATE,
    W.WILDCARD_SPOTS,
    W.NO_DATA_DISTANCE_KM,
    W.TERRITORY_GOLD,
    W.TERRITORY_CRIMSON,
    ['R32', 'F', 'Group', 'X', ''].map(W.isKnockoutRound),
  ]);
  out['normal cdf and quantile'] = canon([
    [-8, -4, -2.5, -1, -0.3, 0, 0.3, 1, 1.959964, 2.5, 4, 8].map(W.normalCdf),
    [-1, 0, 1e-9, 0.001, 0.02, 0.02425, 0.1, 0.5, 0.9, 0.97575, 0.99, 0.999999, 1, 2].map(W.normalQuantile),
  ]);
  out['territory colours'] = canon(
    [
      [0.1, 0, 68],
      [0.3, 5, 68],
      [0.5, 9, 68],
      [0.6, 5, 68],
      [0.9, 66, 68],
      [0.4, 2, 68],
      [0.25, 3, 68],
      [0.75, 10, 68],
      [0.2, 4, 5],
    ].map(([p, r, f]) => W.territoryColor(p, r, f)),
  );
  out['match outcomes'] = canon(
    [
      [5, 100],
      [100, 5],
      [20, 20],
      [20, 20.001],
      [0, 0],
      [NO_DATA, NO_DATA],
    ].map(([a, b]) => W.matchOutcome(a, b)),
  );
  out['matchups at the edges'] = canon([
    W.computeMatchupStats(null, null, 8),
    W.computeMatchupStats(Float64Array.from([1, 2]), null, 2),
    W.computeMatchupStats(Float64Array.from([1, 2, 3]), Float64Array.from([3, 2, 1]), 3),
    W.distancePercentileOf(new Float64Array(0), 5),
  ]);
  return out;
}

// ── Roster matching ──────────────────────────────────────────────────────────

/** matchPlayers, identityKeys and normalizePlayerName over synthetic users and an alias map. */
export function matchingCases(W: WorldCupApi): Record<string, string> {
  const users: User[] = Array.from({ length: 30 }, (_, i) => ({
    discord_id: `tracker:${playerName(i)}`,
    name: i % 5 === 0 ? `Player ${lettersOf(i).toUpperCase()}` : playerName(i),
    username: playerName(i),
    pointCount: 1000 - i * 10,
    aliases: i % 7 === 0 ? [`alt-${playerName(i)}`] : undefined,
  }));
  users.push({ discord_id: 'tracker:lisa', name: 'Лиса', username: 'Лиса', pointCount: 5, aliases: [] });
  users.push({ discord_id: 'tracker:same', name: 'player-b', username: 'player-b-two', pointCount: 1, aliases: ['Kuro'] });
  const names = [
    ...users.slice(0, 12).map((u) => u.name.toUpperCase()),
    'Player A (player-b)',
    'player-c ;I',
    'playr-d',
    'Лиса',
    'nobody-at-all',
    'Kuro',
    'alt-player-h',
    'player-ab',
    '',
    '()',
    'x (y)',
    'Josе́ (player-e)',
    'PLAYER-Z',
    'player-zz',
  ];
  const alias = {
    namesFor: (nm: string) => (/^kuro$/i.test(nm) ? ['Kuro', 'Лиса'] : /^nobody/.test(nm) ? [nm, 'player-f'] : [nm]),
    handleFor: (nm: string) => (/^(kuro|лиса)$/i.test(nm) ? 'kuro' : /^player-f$/.test(nm) ? 'player-f' : null),
  };
  const overrides = { 'player-c ;I': null, Kuro: 'tracker:player-e', 'nobody-at-all': 'tracker:missing', 'PLAYER-Z': 'tracker:lisa' };
  return {
    'no overrides, no alias map': canon(W.matchPlayers(names, users, {})),
    'overrides and an alias map': canon(W.matchPlayers(names, users, overrides, alias)),
    'no users': canon(W.matchPlayers(names.slice(0, 5), [], {}, alias)),
    'identity keys': canon([W.identityKeys(['Kuro', null, '', undefined, 'José (x)'], alias), W.identityKeys(['Kuro']), W.identityKeys([])].map((s) => [...s])),
    'normalised names': canon(['Ünïcødé-Name', 'Лиса!', '  spaced  out ', '😀', 'ABC123', 'Ⅻ', '中文 名', 'Ǆemal', ''].map(W.normalizePlayerName)),
  };
}

// ── Distance rows ────────────────────────────────────────────────────────────

/** buildDistanceRows over generated pins and seeds, with its progress, and a cancel. */
export async function distanceRowsCase(W: WorldCupApi): Promise<string> {
  const r = rng(11);
  const seeds = Array.from({ length: 300 }, () => ({ lat: r() * 170 - 85, lng: r() * 360 - 180 }));
  const pins = new Map<string, { lat: number; lng: number }[]>();
  for (let i = 0; i < 9; i++)
    pins.set(
      playerName(i),
      Array.from({ length: i === 3 ? 0 : 1 + Math.floor(r() * 40) }, () => ({ lat: r() * 120 - 60, lng: r() * 360 - 180 })),
    );
  const log: string[] = [];
  const rows = await W.buildDistanceRows(pins, seeds, (p) => log.push(canon(p)));
  const signal = { cancelled: false };
  const partial = await W.buildDistanceRows(
    pins,
    seeds,
    (p) => {
      if (p.done === 4) signal.cancelled = true;
    },
    signal,
  );
  return canon([rows, partial, log]);
}

// ── The worker ───────────────────────────────────────────────────────────────

/** A message handler: give it a message's data. */
export type Handler = (msg: WorkerRequest) => Promise<void>;
type Send = (msg: WorkerRequest) => Promise<void>;

/** The worker scripts, by name: [cup index, Math.random seed]. */
export const WORKER_SCRIPTS: Record<string, [number, number]> = {
  'script 1: nothing played': [0, 90],
  'script 2: the groups played, half the knockouts': [2, 91],
  'script 3: coarse ties everywhere': [4, 92],
};

/**
 * Run one worker script against a handler made by `make` (fresh per script, as a fresh Worker):
 * a simulation, a lottery with only its budget, the analytics, a simulation cancelled after its
 * first progress, an error from a broken input and empty analytics. Every message in is a
 * structured clone, and so is every reply. Returns [the reply outline, the digest of the replies].
 */
export async function runWorkerScript(make: (post: (msg: WorkerResponse) => void) => Handler, name: string): Promise<[string, string]> {
  const [ci, seed] = WORKER_SCRIPTS[name];
  const cup = goldenCups()[ci];
  const log: string[] = [];
  const heads: string[] = [];
  let waiting: ((m: WorkerResponse) => void) | null = null;
  const handle = make((msg) => {
    const copy = structuredClone(msg);
    log.push(canon(copy));
    heads.push(`${copy.id}:${copy.type}`);
    if (waiting) {
      const w = waiting;
      waiting = null;
      w(copy);
    }
  });
  const send: Send = (msg) => handle(structuredClone(msg));
  const nextPost = () => new Promise<WorkerResponse>((r) => (waiting = r));
  await seeded(seed, async () => {
    await send({ id: 1, kind: 'simulate', input: cup.input, iterations: 600 });
    await send({ id: 2, kind: 'lottery', input: cup.input, totalTournaments: 100 });
    await send({ id: 3, kind: 'analytics', data: cup.data, rows: cup.rows, seedCount: cup.seeds });
    const p4 = send({ id: 4, kind: 'simulate', input: cup.input, iterations: 2000 });
    await nextPost();
    await send({ kind: 'cancel', targetId: 4 });
    await p4;
    await send({ id: 5, kind: 'simulate', input: { ...cup.input, groups: null as unknown as Map<string, string[]> }, iterations: 10 });
    await send({ id: 6, kind: 'analytics', data: { ...cup.data, players: [], matches: [] }, rows: [], seedCount: 0 });
    // two at once: the analytics answer inside the call, the simulation yields between chunks
    const p7 = send({ id: 7, kind: 'simulate', input: cup.input, iterations: 260 });
    const p8 = send({ id: 8, kind: 'analytics', data: cup.data, rows: cup.rows, seedCount: cup.seeds });
    await Promise.all([p7, p8]);
    log.push('end');
  });
  return [outline(heads), digest(log.join('\n'))];
}

/** "1:progress×3 1:result …": consecutive repeats folded. */
export function outline(heads: string[]): string {
  const out: string[] = [];
  for (const h of heads) {
    const last = out[out.length - 1];
    const m = last?.match(/^(.*?)(?:×(\d+))?$/);
    if (m && m[1] === h) out[out.length - 1] = `${h}×${Number(m[2] ?? 1) + 1}`;
    else out.push(h);
  }
  return out.join(' ');
}

// ── The client ───────────────────────────────────────────────────────────────

/** A Worker the client script drives by hand. */
export class FakeWorker {
  static made: FakeWorker[] = [];
  static log: string[] = [];
  static reset(): void {
    FakeWorker.made = [];
    FakeWorker.log = [];
  }
  n: number;
  // biome-ignore lint/suspicious/noExplicitAny: the client sets these with a MessageEvent-like
  onmessage: ((e: any) => void) | null = null;
  // biome-ignore lint/suspicious/noExplicitAny: and an ErrorEvent-like
  onerror: ((e: any) => void) | null = null;
  constructor() {
    this.n = FakeWorker.made.length;
    FakeWorker.made.push(this);
    FakeWorker.log.push(`spawn #${this.n}`);
  }
  postMessage(m: WorkerRequest): void {
    FakeWorker.log.push(`post #${this.n} ${canon(structuredClone(m))}`);
  }
}

export type WorldCupClientApi = import('./client').WorldCupClient;

/**
 * One script against a client whose Worker is a FakeWorker: jobs of all three kinds, supersedes,
 * progress, stale replies, results, an error reply, two crashes and replies after them.
 */
export async function clientScript(C: WorldCupClientApi): Promise<string[]> {
  const log = FakeWorker.log;
  const cup = goldenCups()[1];
  const track = (name: string, p: Promise<unknown>) =>
    p.then(
      (v) => void log.push(`${name} resolved ${canon(v)}`),
      (e) => void log.push(`${name} rejected ${canon(e)}`),
    );
  const reply = (msg: WorkerResponse) => {
    log.push(`reply ${canon(msg)}`);
    FakeWorker.made[0].onmessage?.({ data: structuredClone(msg) });
  };
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const progress = (tag: string) => (d: number, t: number) => void log.push(`${tag} progress ${d}/${t}`);
  log.push(`made before the first job: ${FakeWorker.made.length}`);
  const all: Promise<unknown>[] = [];
  all.push(track('simulate 1', C.simulateInWorker(cup.input, 10, progress('simulate 1'))));
  all.push(track('lottery 1', C.lotteryInWorker(cup.input, 100)));
  all.push(track('analytics 1', C.analyticsInWorker(cup.data, cup.rows, cup.seeds)));
  reply({ id: 1, type: 'progress', done: 5, total: 10 });
  all.push(track('simulate 2', C.simulateInWorker(cup.input, 20, progress('simulate 2'))));
  reply({ id: 1, type: 'progress', done: 6, total: 10 });
  reply({ id: 4, type: 'progress', done: 1, total: 20 });
  reply({ id: 2, type: 'progress', done: 1, total: 2 });
  reply({ id: 2, type: 'error', error: 'bad' });
  reply({ id: 3, type: 'result', payload: { ok: 1 } });
  reply({ id: 4, type: 'result', payload: [1, 2] });
  reply({ id: 4, type: 'result', payload: 'again' });
  await flush();
  all.push(track('analytics 2', C.analyticsInWorker(cup.data, cup.rows, cup.seeds)));
  all.push(track('lottery 2', C.lotteryInWorker(cup.input, 5, progress('lottery 2'))));
  FakeWorker.made[0].onerror?.({});
  await flush();
  all.push(track('simulate 3', C.simulateInWorker(cup.input, 1)));
  all.push(track('simulate 4', C.simulateInWorker(cup.input, 2)));
  FakeWorker.made[0].onerror?.({ message: 'gone' });
  all.push(track('lottery 3', C.lotteryInWorker(cup.input, 3)));
  reply({ id: 8, type: 'result', payload: 'after the crash' });
  reply({ id: 9, type: 'progress', done: 3, total: 3 });
  reply({ id: 9, type: 'result', payload: [{ name: 'player-a', group: 'Group A', actualEquity: 1, nullEquity: 1, pct: 0.5 }] });
  await Promise.all(all);
  log.push(`Workers made: ${FakeWorker.made.length}`);
  return log;
}
