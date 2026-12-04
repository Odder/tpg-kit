// The golden cases: generated synthetic tournaments, the forecast and analysis script, the
// Challonge pages, the worker scripts and the client script the equivalence tests run, and how
// what they produce is pinned. The digests in *.golden.test.ts are a recording of these same
// cases run through a reference implementation: the worker body as a module with `self` stubbed
// (a fresh instance per script), the client with its `./worker?worker` import answered by
// FakeWorker below, and findMe with `localStorage` stubbed to hold the overrides this one is
// handed. Its imports resolved to @tpg-kit/worldcup's pairwiseStrength, @tpg-kit/targets' land
// pool and @tpg-kit/base, and its challonge.ts ran with `import.meta.env.DEV` as false and its
// snapshot glob empty. So a passing test says: the same inputs give the same
// forecasts, readings and messages, bit for bit.
//
// Every tournament is generated from a seed (names player-<letters>, small integer ids), in the
// shape a Challonge single-elimination bracket has: standard seeding, a play-in round when the
// field isn't a power of two. The real snapshots are never read; two cases take only their
// shapes (86 entrants all played, 81 none played).
//
// A digest is SHA-256 over the canonical text below, written with the letters a-p for the hex
// digits 0-f. Math.random is seeded where the code draws (computeDrawLuck without an rngSeed).

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { osmMaps, setGeocoderPlatform } from '@tpg-kit/geocoder';
import { setOsmMaps } from '@tpg-kit/targets';
import type { Bracket } from './bracket';
import type { BracketWorkerRequest, BracketWorkerResponse } from './worker';
import type { TMatch, TParticipant, TSide, TournamentData } from './types';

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

// ── Generated tournaments ─────────────────────────────────────────────────────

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

/** The seed order of a full bracket of `size` slots, top to bottom (1, 16, 8, 9, …). */
function seedOrder(size: number): number[] {
  let order = [1];
  while (order.length < size) {
    const n = order.length * 2;
    order = order.flatMap((s) => [s, n + 1 - s]);
  }
  return order;
}

export interface TournamentShape {
  /** Entrants. */
  n: number;
  seed: number;
  /** The share of matches decided, round by round from the first, or 'all'. */
  played: number | 'all';
  /** Mark the undecided matches whose two entrants are known as 'open'. */
  openNext?: boolean;
  slug?: string;
  name?: string;
}

/**
 * A TournamentData in Challonge's shape: standard seeding into the next power of two, a play-in
 * round for the seeds below the byes, then the winners' tree to one final. Results are drawn
 * round by round from the seed.
 */
export function syntheticTournament({ n, seed, played, openNext = false, slug, name }: TournamentShape): TournamentData {
  const r = rng(seed);
  const participants: TParticipant[] = Array.from({ length: n }, (_, i) => ({
    id: 1 + ((i * 7 + seed) % 97) + 97 * i,
    seed: i + 1,
    name: playerName(i),
  }));
  const idOfSeed = (s: number) => participants[s - 1].id;
  let size = 1;
  while (size < n) size *= 2;
  const order = seedOrder(size);
  const matches: TMatch[] = [];
  const make = (round: number, sides: [TSide, TSide]): TMatch => {
    const m: TMatch = { id: matches.length + 1, label: lettersOf(matches.length).toUpperCase(), round, sides, winnerId: null, scores: null, state: 'pending' };
    matches.push(m);
    return m;
  };
  type Slot = { kind: 'match'; m: TMatch } | { kind: 'bye'; s: number } | { kind: 'none' };
  let slots: Slot[] = [];
  for (let i = 0; i < size; i += 2) {
    const a = order[i];
    const b = order[i + 1];
    if (a <= n && b <= n)
      slots.push({
        kind: 'match',
        m: make(1, [
          { kind: 'player', participantId: idOfSeed(a) },
          { kind: 'player', participantId: idOfSeed(b) },
        ]),
      });
    else if (a <= n) slots.push({ kind: 'bye', s: a });
    else if (b <= n) slots.push({ kind: 'bye', s: b });
    else slots.push({ kind: 'none' });
  }
  const sideOf = (x: Slot): TSide =>
    x.kind === 'match' ? { kind: 'winner', matchId: x.m.id } : x.kind === 'bye' ? { kind: 'player', participantId: idOfSeed(x.s) } : { kind: 'empty' };
  let round = 2;
  while (slots.length > 1) {
    const next: Slot[] = [];
    for (let i = 0; i < slots.length; i += 2) next.push({ kind: 'match', m: make(round, [sideOf(slots[i]), sideOf(slots[i + 1])]) });
    slots = next;
    round++;
  }
  const decide = played === 'all' ? matches.length : Math.floor(matches.length * played);
  const winnerOf = new Map<number, number>();
  const entrant = (side: TSide): number | null =>
    side.kind === 'player' ? side.participantId : side.kind === 'winner' ? (winnerOf.get(side.matchId) ?? null) : null;
  let decided = 0;
  const rounds = [...new Set(matches.map((m) => m.round))].sort((a, b) => a - b);
  for (const rr of rounds) {
    for (const m of matches.filter((x) => x.round === rr)) {
      const a = entrant(m.sides[0]);
      const b = entrant(m.sides[1]);
      if (decided < decide && a !== null && b !== null) {
        const first = r() < 0.6;
        m.winnerId = first ? a : b;
        m.scores = first ? [1, 0] : [0, 1];
        m.state = 'complete';
        winnerOf.set(m.id, m.winnerId);
        decided++;
      } else if (a !== null && b !== null && openNext) {
        m.state = 'open';
      }
    }
  }
  return {
    slug: slug ?? `stand-in-${seed}`,
    name: name ?? `Stand-in ${seed}`,
    season: null,
    state: decided === matches.length ? 'complete' : decided > 0 ? 'underway' : 'pending',
    progress: Math.round((decided / Math.max(matches.length, 1)) * 100),
    participants,
    matches,
    roundTitles: new Map(rounds.map((x) => [x, `Round ${x}`])),
    fetchedAt: 1700000000000 + seed,
  };
}

/**
 * Distance rows over a seed pool, as the coverage model makes them: seeded, with a no-data row
 * and identical twins where the field is big enough, rounded to 50 km for odd seeds so exact
 * ties (draws) happen.
 */
export function syntheticRows(n: number, seeds: number, seed: number): (Float64Array | null)[] {
  const r = rng(seed);
  const nulls = n > 4 ? 1 : 0;
  const twins = n > 6 ? 2 : 0;
  const quantise = seed % 2 ? 50 : 0;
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
    const skill = r();
    const row = new Float64Array(seeds);
    for (let s = 0; s < seeds; s++) {
      let d = (0.2 + skill) * 3000 * r() + 5 * r();
      if (quantise) d = Math.round(d / quantise) * quantise;
      row[s] = d;
    }
    rows.push(row);
  }
  for (let i = rows.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [rows[i], rows[j]] = [rows[j], rows[i]];
  }
  return rows;
}

const SIZES = [2, 3, 4, 5, 6, 7, 8, 12, 16, 17, 23, 32, 33, 48, 64, 65, 81, 86];
const PLAYED: (number | 'all')[] = [0, 0.3, 'all'];

/** The golden tournaments: every size under three result states, then the two real shapes. */
export function goldenTournaments(): { name: string; data: TournamentData }[] {
  const out: { name: string; data: TournamentData }[] = [];
  let seed = 1;
  for (const n of SIZES) {
    for (const played of PLAYED) {
      const what = played === 'all' ? 'all played' : played === 0 ? 'none played' : '30% played, the next open';
      out.push({ name: `${n} entrants, ${what}`, data: syntheticTournament({ n, seed: seed++, played, openNext: played === 0.3 }) });
    }
  }
  out.push({ name: 'the shape of the season 2 snapshot (86 entrants, all played)', data: syntheticTournament({ n: 86, seed: 902, played: 'all' }) });
  out.push({ name: 'the shape of the season 3 snapshot (81 entrants, none played)', data: syntheticTournament({ n: 81, seed: 903, played: 0 }) });
  return out;
}

// ── The forecast and analysis script ─────────────────────────────────────────

type Pairwise = (rows: (Float64Array | null)[], seedCount: number) => { win: Float64Array; draw: Float64Array; strength: Float64Array };

/** What the script calls: the package's index (or a reference implementation's). */
export type BracketApi = typeof import('./index');

/** The win matrix a case plays on: the coverage model over synthetic rows, draws split. */
export function winProbFor(B: BracketApi, pairwise: Pairwise, t: TournamentData, seed: number) {
  const rows = syntheticRows(t.participants.length, 150, seed);
  const pw = pairwise(rows, 150);
  return { rows, pw, winProb: B.splitDraws(pw.win, pw.draw) };
}

function structureOf(B: BracketApi, bracket: Bracket) {
  return {
    rounds: bracket.rounds.map((x) => [x.round, x.label, x.shortLabel, x.entrants, x.matches.map((m) => m.id)]),
    order: [...bracket.nodeById.values()].map((nd) => [nd.match.id, nd.order, nd.children.map((c) => c?.match.id ?? null)]),
    finalRound: bracket.finalRound,
    parentOf: bracket.parentOf,
    indexById: bracket.indexById,
    entryMatchOf: bracket.entryMatchOf,
    quadrants: bracket.quadrants.map((q) => [
      q.rootMatchId,
      q.name,
      q.topSeed?.id ?? null,
      q.rounds.map((x) => [x.round, x.matches.map((m) => m.id)]),
      q.participants.map((p) => p.id),
    ]),
    finalStage: bracket.finalStageMatches.map((m) => m.id),
    slots: B.leafSlots(bracket),
    known: bracket.rounds.flatMap((x) => x.matches).map((m) => B.knownEntrants(bracket, m)),
    roundOf: [bracket.finalRound, 0].map((x) => B.roundOf(bracket, x)?.label ?? null),
  };
}

/**
 * One tournament through everything the forecast side offers: the tree, five forecasts (as
 * played, results-blind, lite, with pins, re-seeded with an empty slot), every per-player
 * reading, leverage and rooting interest, and the seeding and results analysis.
 */
export function forecastCase(B: BracketApi, pairwise: Pairwise, t: TournamentData, ti: number): string {
  let bracket: Bracket;
  try {
    bracket = B.buildBracket(t);
  } catch (e) {
    return `build error ${canon(e)}`;
  }
  const { pw, winProb } = winProbFor(B, pairwise, t, 1000 + ti);
  const n = bracket.participants.length;
  const f = B.forecastBracket(bracket, winProb);
  const blind = B.forecastBracket(bracket, winProb, { pinResults: false });
  const lite = B.forecastBracket(bracket, winProb, { lite: true });
  const r = rng(ti + 7);
  const pins = new Map<number, number>();
  for (const m of bracket.rounds.flatMap((x) => x.matches)) {
    if (r() < 0.2) pins.set(m.id, bracket.participants[Math.floor(r() * n)].id);
  }
  const pinned = B.forecastBracket(bracket, winProb, { pins });
  const slots = B.leafSlots(bracket);
  const assignment = Int32Array.from(slots.map((x) => x.participantIndex));
  for (let i = assignment.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [assignment[i], assignment[j]] = [assignment[j], assignment[i]];
  }
  if (assignment.length > 2) assignment[0] = -1;
  const reseeded = B.forecastBracket(bracket, winProb, { assignment, pinResults: false });
  const perPlayer = bracket.participants.map((p, i) => {
    const j = (i * 5 + 1) % n;
    const meet = B.meetingMatch(bracket, p.id, bracket.participants[j].id);
    return [
      bracket.pathOf.get(p.id),
      meet?.id ?? null,
      B.meetProbability(f, meet, i, j),
      (bracket.pathOf.get(p.id) ?? []).map((mid) => [B.opponentsAt(f, bracket, i, mid), B.sideInMatch(bracket, p.id, mid)]),
      B.eliminators(f, bracket, winProb, i),
      B.pathDifficulty(f, bracket, pw.strength, i),
    ];
  });
  const lev = B.computeLeverage(bracket, winProb);
  const played = B.playedMatches(bracket, winProb);
  const checks = B.seedCheck(bracket, pw.strength);
  const chalk = B.chalkReport(played);
  const analysis = [
    checks,
    B.seedAgreement(checks),
    B.powerRanks(pw.strength),
    B.sectionStrengths(bracket, pw.strength, f.champion),
    played.map((p) => [p.match.id, p.winnerIndex, p.loserIndex, p.winnerProb, p.winnerSeed, p.loserSeed]),
    B.playerForm(bracket, played),
    [chalk.played, chalk.favouriteWins, chalk.seedWins, chalk.shocks.map((p) => p.match.id)],
    B.rankedChampions(f, bracket),
    bracket.participants.map((_, i) => [B.rootingInterest(lev, i, bracket.participants[i].id), B.rootingInterest(lev, i)]),
    B.winProbOf(winProb, n, 0, n - 1),
  ];
  return canon([structureOf(B, bracket), f, blind, lite, pinned, reseeded, perPlayer, lev, analysis]);
}

/** Draw luck for one tournament, with its progress: an explicit rngSeed, then Math.random's. */
export async function luckCase(B: BracketApi, pairwise: Pairwise, t: TournamentData, ti: number): Promise<string> {
  let bracket: Bracket;
  try {
    bracket = B.buildBracket(t);
  } catch (e) {
    return `build error ${canon(e)}`;
  }
  const { winProb } = winProbFor(B, pairwise, t, 1000 + ti);
  const log: string[] = [];
  const onProgress = (d: number, tot: number) => log.push(`${d}/${tot}`);
  const a = await B.computeDrawLuck(bracket, winProb, { redraws: 60, rngSeed: ti * 13 + 1, onProgress });
  const b = await seeded(ti + 500, () => B.computeDrawLuck(bracket, winProb, { redraws: 17, onProgress }));
  const c = await B.computeDrawLuck(bracket, winProb, { redraws: 0, rngSeed: 3 });
  return canon([a, b, c, log]);
}

// ── Challonge's module page ──────────────────────────────────────────────────

/** The embed page Challonge would serve for a tournament: its store as JSON in a script tag. */
export function modulePage(t: TournamentData, titleQuote: "'" | '"' = "'"): string {
  const player = (side: TSide) => {
    if (side.kind !== 'player') return null;
    const p = t.participants.find((x) => x.id === side.participantId)!;
    return { id: p.id, seed: p.seed, display_name: p.name };
  };
  const byRound: Record<string, unknown[]> = {};
  for (const m of t.matches) {
    (byRound[m.round] ??= []).push({
      identifier: m.id,
      raw_identifier: m.label,
      round: m.round,
      state: m.state,
      player1: player(m.sides[0]),
      player2: player(m.sides[1]),
      player1_prereq_identifier: m.sides[0].kind === 'winner' ? m.sides[0].matchId : null,
      player2_prereq_identifier: m.sides[1].kind === 'winner' ? m.sides[1].matchId : null,
      scores: m.scores,
      winner_id: m.winnerId,
    });
  }
  const store = {
    tournament: { state: t.state, progress_meter: t.progress, tournament_type: 'single elimination' },
    rounds: [...t.roundTitles].map(([number, title]) => ({ number, title })),
    matches_by_round: byRound,
  };
  const q = titleQuote;
  return `<html><head><meta property="og:title" content=${q}${t.name} - Challonge${q}></head><body><script>window._initialStoreState['TournamentStore'] = ${JSON.stringify(store)}; window._initialStoreState['ThemeStore'] = {"a":"}{\\""};</script></body></html>`;
}

/** The parser over generated pages (and broken ones), the snapshot round trip and the registry. */
export function challongeCases(B: BracketApi): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [ti, { name, data }] of goldenTournaments().slice(0, 21).entries()) {
    const slug = ti === 0 ? 'tpgtournament3' : ti === 1 ? 'tpgtournament2' : data.slug;
    const parsed = B.parseChallongeModule(modulePage(data, ti % 2 ? '"' : "'"), slug, 42 + ti);
    const snap = B.toSnapshot(parsed);
    out[`parse: ${name}`] = canon([parsed, snap, B.fromSnapshot(JSON.parse(JSON.stringify(snap))), B.challongeUrl(slug)]);
  }
  const broken: Record<string, string> = {
    'no store in the page': '<html>nope</html>',
    'the store cut short': '_initialStoreState[\'TournamentStore\'] = {"a":',
    'the store not JSON': '_initialStoreState[\'TournamentStore\'] = {"a":1,}',
    'no matches': '_initialStoreState[\'TournamentStore\'] = {"matches_by_round":{}}',
    'no title, no tournament, odd keys':
      '_initialStoreState[\'TournamentStore\'] = {"matches_by_round":{"10":[{"identifier":5,"raw_identifier":"E","round":10,"state":"weird","player1":{"id":3,"seed":2,"display_name":""},"player2":null,"player1_prereq_identifier":null,"player2_prereq_identifier":null,"scores":[2],"winner_id":null}],"2":[{"identifier":1,"raw_identifier":"A","round":2,"state":"open","player1":{"id":3,"seed":2,"display_name":"p"},"player2":{"id":3,"seed":2,"display_name":"q"},"player1_prereq_identifier":null,"player2_prereq_identifier":null,"scores":null}]}}',
  };
  for (const [name, page] of Object.entries(broken)) {
    try {
      out[`parse: ${name}`] = canon(B.parseChallongeModule(page, 'x', 0));
    } catch (e) {
      out[`parse: ${name}`] = canon(e);
    }
  }
  out.registry = canon([B.TOURNAMENTS, B.DEFAULT_SLUG, B.tournamentBySlug('nope'), B.tournamentBySlug(null), B.tournamentBySlug('tpgtournament2')]);
  return out;
}

// ── findMe ───────────────────────────────────────────────────────────────────

/** findMe as both sides are called: the package's is handed the overrides. */
export type FindMe = (
  slug: string,
  participants: TParticipant[],
  names: (string | null | undefined)[],
  alias: import('@tpg-kit/worldcup').AliasResolver | undefined,
  overrides: Record<string, string | null>,
) => unknown;

/** Who-am-I over synthetic entrants: names, an alias map, and pinned and "not me" overrides. */
export function findMeCases(findMe: FindMe): string {
  const parts: TParticipant[] = Array.from({ length: 9 }, (_, i) => ({
    id: i + 1,
    seed: i + 1,
    name: i % 4 === 0 ? `Player ${lettersOf(i).toUpperCase()}` : playerName(i),
  }));
  parts.push({ id: 20, seed: 10, name: 'Лиса' }, { id: 21, seed: 11, name: 'Kuro (alt)' });
  const alias = {
    namesFor: (nm: string) => (/^(kuro|лиса)$/i.test(nm.trim()) ? ['Kuro', 'Лиса'] : [nm]),
    handleFor: (nm: string) => (/^(kuro|лиса|lisa)$/i.test(nm.trim()) ? 'lisa' : null),
  };
  const none = {};
  const cases: [string, (string | null | undefined)[], typeof alias | undefined, Record<string, string | null>][] = [
    ['x', ['player-b'], undefined, none],
    ['x', [null, 'PLAYER-C', undefined], undefined, none],
    ['x', ['playe'], undefined, none],
    ['x', ['player'], undefined, none],
    ['x', ['layer-f'], undefined, none],
    ['x', ['kuro'], alias, none],
    ['x', ['lisa'], alias, none],
    ['x', ['lisa'], undefined, none],
    ['x', [], alias, none],
    ['x', ['!!!'], undefined, none],
    ['x', ['player-b'], undefined, { x: 'Player E' }],
    ['x', ['player-b'], alias, { x: 'player-c' }],
    ['y', ['kuro'], alias, { x: 'player-c', y: 'Лиса' }],
    ['x', ['player-b'], undefined, { x: null }],
    ['x', ['player-b'], undefined, { x: 'nobody here' }],
    ['x', ['player-b'], undefined, { y: null }],
    ['constructor', ['player-b'], undefined, none],
    ['toString', ['player-c'], alias, { toString: 'player-d' }],
  ];
  return canon(cases.map(([slug, names, a, o]) => findMe(slug, parts, names, a, o)));
}

// ── The worker ───────────────────────────────────────────────────────────────

/** A message handler: give it a message's data. */
export type Handler = (msg: BracketWorkerRequest) => Promise<void>;
type Send = (msg: BracketWorkerRequest) => Promise<void>;
type Script = (send: Send, nextPost: () => Promise<BracketWorkerResponse>, log: string[]) => Promise<void>;

/** Five tournaments the worker scripts play: small, odd, the real shapes. */
const WORKER_TOURNAMENTS = [0, 30, 48, 52, 53];

function workerScript(t: TournamentData, rows: (Float64Array | null)[], winProb: Float64Array): Script {
  return async (send, nextPost, log) => {
    await send({ id: 1, kind: 'pairwise', rows, seedCount: 150 });
    await send({ id: 2, kind: 'luck', data: t, winProb, redraws: 160 });
    // a cancel mid-run: after the first progress
    const p3 = send({ id: 3, kind: 'luck', data: t, winProb, redraws: 400 });
    await nextPost();
    await send({ kind: 'cancel', targetId: 3 });
    await p3;
    // two jobs at once: pairwise answers inside the call, luck yields between chunks
    const p4 = send({ id: 4, kind: 'luck', data: t, winProb, redraws: 60 });
    const p5 = send({ id: 5, kind: 'pairwise', rows: rows.slice(0, 3), seedCount: 0 });
    await Promise.all([p4, p5]);
    // an error: no single final
    await send({ id: 6, kind: 'luck', data: { ...t, matches: t.matches.slice(0, -1) }, winProb, redraws: 10 });
    // the default redraws (2,000: the small fields only, it's slow), then a cancel that arrives
    // before its job: the job runs, and its result is dropped
    if (t.participants.length <= 23) await send({ id: 7, kind: 'luck', data: t, winProb, redraws: undefined as unknown as number });
    await send({ kind: 'cancel', targetId: 8 });
    await send({ id: 8, kind: 'pairwise', rows, seedCount: 150 });
    log.push('end');
  };
}

/** The worker scripts, by name: [tournament index, Math.random seed]. */
export const WORKER_SCRIPTS: Record<string, [number, number]> = Object.fromEntries(
  WORKER_TOURNAMENTS.map((ti, k) => [`script ${k + 1}: ${goldenTournaments()[ti].name}`, [ti, 77 + k]]),
);

/**
 * Run one worker script against a handler made by `make` (fresh per script, as a fresh Worker).
 * Every message in is a structured clone, as postMessage delivers it, and so is every reply.
 * Returns [the reply outline, the digest of every reply in order].
 */
export async function runWorkerScript(
  B: BracketApi,
  pairwise: Pairwise,
  make: (post: (msg: BracketWorkerResponse) => void) => Handler,
  name: string,
): Promise<[string, string]> {
  const [ti, seed] = WORKER_SCRIPTS[name];
  const t = goldenTournaments()[ti].data;
  const { rows, winProb } = winProbFor(B, pairwise, t, 5000 + ti);
  const log: string[] = [];
  const heads: string[] = [];
  let waiting: ((m: BracketWorkerResponse) => void) | null = null;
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
  const nextPost = () => new Promise<BracketWorkerResponse>((r) => (waiting = r));
  await seeded(seed, () => workerScript(t, rows, winProb)(send, nextPost, log));
  return [outline(heads), digest(log.join('\n'))];
}

/** "1:result 2:progress×3 2:result …": consecutive repeats folded. */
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

/** A Worker the client script drives by hand. The recording's `./worker?worker` answered with it. */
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
  postMessage(m: BracketWorkerRequest): void {
    FakeWorker.log.push(`post #${this.n} ${canon(structuredClone(m))}`);
  }
}

export interface BracketClientApi {
  pairwiseInWorker: import('./client').BracketClient['pairwiseInWorker'];
  luckInWorker: import('./client').BracketClient['luckInWorker'];
}

/**
 * One script against a client whose Worker is a FakeWorker: jobs, supersedes, progress, a stale
 * reply, results, an error reply, two crashes and a reply after one. Every Worker made, message
 * posted, callback and settled promise goes in the log.
 */
export async function clientScript(B: BracketApi, pairwise: Pairwise, C: BracketClientApi): Promise<string[]> {
  const log = FakeWorker.log;
  const t = goldenTournaments()[30].data;
  const { rows, winProb } = winProbFor(B, pairwise, t, 31);
  const track = (name: string, p: Promise<unknown>) =>
    p.then(
      (v) => void log.push(`${name} resolved ${canon(v)}`),
      (e) => void log.push(`${name} rejected ${canon(e)}`),
    );
  const reply = (msg: BracketWorkerResponse) => {
    log.push(`reply ${canon(msg)}`);
    FakeWorker.made[0].onmessage?.({ data: structuredClone(msg) });
  };
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const progress = (tag: string) => (d: number, tot: number) => void log.push(`${tag} progress ${d}/${tot}`);
  log.push(`made before the first job: ${FakeWorker.made.length}`);
  const all: Promise<unknown>[] = [];
  all.push(track('pairwise 1', C.pairwiseInWorker(rows, 150)));
  all.push(track('luck 1', C.luckInWorker(t, winProb, 100, progress('luck 1'))));
  reply({ id: 2, type: 'progress', done: 50, total: 100 });
  all.push(track('luck 2', C.luckInWorker(t, winProb, 200, progress('luck 2'))));
  reply({ id: 2, type: 'progress', done: 100, total: 100 });
  reply({ id: 2, type: 'result', payload: 'stale' });
  reply({ id: 1, type: 'result', payload: { win: new Float64Array([0.5]), draw: new Float64Array([0]), strength: new Float64Array([1]) } });
  reply({ id: 3, type: 'progress', done: 1, total: 2 });
  reply({ id: 3, type: 'error', error: 'boom' });
  await flush();
  all.push(track('pairwise 2', C.pairwiseInWorker(rows.slice(0, 2), 0)));
  all.push(track('luck 3', C.luckInWorker(t, winProb, 10)));
  all.push(track('pairwise 3', C.pairwiseInWorker(rows, 150)));
  FakeWorker.made[0].onerror?.({ message: '' });
  await flush();
  all.push(track('pairwise 4', C.pairwiseInWorker(rows, 150)));
  all.push(track('luck 4', C.luckInWorker(t, winProb, 5, progress('luck 4'))));
  reply({ id: 7, type: 'progress', done: 5, total: 5 });
  FakeWorker.made[0].onerror?.({ message: 'gone' });
  reply({ id: 6, type: 'result', payload: 1 });
  all.push(track('luck 5', C.luckInWorker(t, winProb, 1)));
  reply({ id: 8, type: 'result', payload: 'after the crash' });
  reply({ id: 9, type: 'result', payload: [{ index: 0, actual: 1, neutral: 0.5, pct: 0.25 }] });
  await Promise.all(all);
  log.push(`Workers made: ${FakeWorker.made.length}`);
  return log;
}

// ── The target pool ──────────────────────────────────────────────────────────

/**
 * What the app installs on the thread that samples the pool, with @tpg-kit/geodata's files read
 * from disk: the geocoder's platform and targets' OpenStreetMap maps (the land draw).
 */
export function installOsm(): void {
  const root = fileURLToPath(new URL('../node_modules/@tpg-kit/geodata/', import.meta.url));
  setGeocoderPlatform({
    baseUrl: 'http://localhost/data/',
    fetch: async (url) => {
      const body = readFileSync(resolve(root, `.${decodeURIComponent(new URL(url).pathname)}`));
      return {
        ok: true,
        status: 200,
        json: async () => JSON.parse(body.toString('utf8')),
        arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer,
      };
    },
  });
  setOsmMaps(osmMaps);
}

/** getTargetPool for a few sizes, and the Antarctic test at its edges. */
export async function targetPoolCases(B: BracketApi): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const size of [0, 1, 25, 400, 3000]) out[`pool of ${size}`] = canon(await B.getTargetPool(size));
  out.antarctic = canon([B.ANTARCTIC_LIMIT_LAT, [-90, -60.0001, -60, -59.9, 0, 89].map((lat) => B.isAntarctic({ lat, lng: 0 }))]);
  return out;
}
