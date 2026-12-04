// The golden cases: people from generated synthetic tracker indexes and from a hand-picked list,
// the graphs they make at many thresholds, random and shaped graphs, everything the analysis and
// the Engine compute over them, and the worker's and the client's scripts, with how what they
// produce is pinned. The digests in *.golden.test.ts are a recording: these same cases run
// through a reference implementation, its worker body run as a module with its globals
// (addEventListener, postMessage) stubbed and its client module with its global Worker stubbed by
// FakeWorker below, a fresh instance per script. The indexes come from @tpg-kit/tracker's
// buildIndex. So a passing test says: the same people and threshold give the same graphs,
// islands, chains, statistics, rankings, streams and messages, bit for bit.
//
// Every index is generated from a seed: players named player-<letters>, games "Game <LETTERS>",
// submissions near and far, repeats on one spot and exact ties. performance.now steps an
// irregular, fixed amount per call (steppedClock), so the Engine's timings and its throttle on
// progress repeat; String#localeCompare's default locale is pinned (buildIndex orders a spot's
// uses by it). A digest is SHA-256 over the canonical text below, written with the letters a-p for
// the hex digits 0-f.
//
// This file imports types only from the package (and node:crypto and @tpg-kit/tracker), so a
// harness can run it against a reference implementation.

import { createHash } from 'node:crypto';
import { buildIndex, type AliasMap, type ImportRow, type PlayerIndex } from '@tpg-kit/tracker';
import type * as Connections from './index';
import type { ConnectionsRequest, ConnectionsResponse, ConnectorUpdate } from './index';

type M = typeof Connections;
type Graph = Connections.Graph;
type People = Connections.People;

// ─── Digests ─────────────────────────────────────────────────────────────────────────────────

const toLetters = (hex: string) => hex.replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[Number.parseInt(c, 16)]);
const sha = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
export const digest = (text: string): string => toLetters(sha(text));

const bits = (n: number) => {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, n);
  return Array.from(new Uint8Array(view.buffer), (b) => b.toString(16).padStart(2, '0')).join('');
};

/**
 * A bit-exact, order-keeping text for a value: every number as its IEEE-754 bits, a typed array by
 * its type, length and the SHA-256 of its bytes, a Map and a Set in their own order, an Error by
 * its class, name and message, an object in its own key order.
 */
export function canon(v: unknown): string {
  if (v === null) return 'null';
  if (v === undefined) return 'undef';
  if (typeof v === 'number') return `n:${bits(v)}`;
  if (typeof v === 'string') return `s:${JSON.stringify(v)}`;
  if (typeof v === 'boolean') return `b:${v}`;
  if (typeof v === 'function') return 'fn';
  if (ArrayBuffer.isView(v)) return `${v.constructor.name}#${v.byteLength}:${sha(new Uint8Array(v.buffer, v.byteOffset, v.byteLength))}`;
  if (v instanceof Map) return `Map{${[...v].map(([k, x]) => `${canon(k)}=>${canon(x)}`).join(',')}}`;
  if (v instanceof Set) return `Set{${[...v].map(canon).join(',')}}`;
  if (v instanceof Error) return `Error(${v.constructor.name},${JSON.stringify(v.name)},${JSON.stringify(v.message)})`;
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .map((k) => `${JSON.stringify(k)}:${canon(o[k])}`)
      .join(',')}}`;
  }
  return `?${typeof v}`;
}

/** Named cases, digested per section. */
class Sections {
  private parts = new Map<string, string[]>();
  add(section: string, label: string, value: unknown) {
    let list = this.parts.get(section);
    if (!list) {
      list = [];
      this.parts.set(section, list);
    }
    list.push(`${label}=${canon(value)}`);
  }
  digests(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, v] of this.parts) out[k] = `${v.length} ${digest(v.join('\n'))}`;
    return out;
  }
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

/** a, b, …, z, aa, ab, …: letters only, so synthetic names carry no digit runs. */
function letters(i: number): string {
  let s = '';
  let k = i + 1;
  while (k > 0) {
    k -= 1;
    s = String.fromCharCode(97 + (k % 26)) + s;
    k = Math.floor(k / 26);
  }
  return s;
}

// ─── The locale and the clock ────────────────────────────────────────────────────────────────

/** The locale localeCompare falls back to while the goldens run. */
export const PINNED_LOCALE = 'en-US';

/** Pin String#localeCompare's default locale (a locale the caller names passes through). Returns the undo. */
export function pinLocale(): () => void {
  const localeCompare = String.prototype.localeCompare;
  String.prototype.localeCompare = function (this: string, that: string, locales?: Intl.LocalesArgument, options?: Intl.CollatorOptions) {
    return localeCompare.call(this, that, locales ?? PINNED_LOCALE, options);
  };
  return () => {
    String.prototype.localeCompare = localeCompare;
  };
}

/**
 * performance.now from a fixed start, stepping 7 ms plus an irregular 0-12 ms per call, so the
 * Engine's `ms` and its 60 ms throttle on progress land the same every run. Returns the undo.
 */
export function steppedClock(): () => void {
  const perf = performance as { now: () => number };
  const now = perf.now;
  let t = 1000;
  let k = 0;
  perf.now = () => {
    t += 7 + ((k * 7) % 13);
    k += 1;
    return t;
  };
  return () => {
    perf.now = now;
  };
}

// ─── Synthetic tracker data ──────────────────────────────────────────────────────────────────

interface IndexShape {
  seed: number;
  players: number;
  games: number;
  seasons: number;
  rounds: number;
  turnout: number;
}

const SEASONS = ['1', '2', '3', '', 'Spring'];
const ROUNDS = ['1', '2', '3', '4', '5', '6', '7', '8', '', 'Final'];

/** A synthetic tracker's import rows: homes reused across rounds, near and far submissions, ties. */
function syntheticRows(o: IndexShape): ImportRow[] {
  const r = rng(o.seed);
  const pick = <T>(a: T[]): T => a[Math.floor(r() * a.length)];
  const rows: ImportRow[] = [];
  const players = Array.from({ length: o.players }, (_, i) => `player-${letters(i)}`);
  const spell = (p: string) => (r() < 0.1 ? p.toUpperCase() : r() < 0.05 ? `${p}2` : p);
  const home = new Map<string, [number, number][]>();
  for (const p of players)
    home.set(
      p,
      Array.from({ length: 1 + Math.floor(r() * 3) }, () => [r() * 130 - 60, r() * 360 - 180]),
    );
  const row = (game: string, season: string, round: string, type: 'guess' | 'answer', username: string, lat: number, lng: number): ImportRow => ({
    game,
    season,
    round,
    type,
    username,
    lat,
    lng,
    distance: '',
    rank: '',
    source_mid: 'mid-a',
    discord_server: 'US',
  });
  for (let g = 0; g < o.games; g++) {
    const game = `Game ${letters(g).toUpperCase()}`;
    for (const season of SEASONS.slice(0, 1 + Math.floor(r() * o.seasons))) {
      const nRounds = 1 + Math.floor(r() * o.rounds);
      for (let k = 0; k < nRounds; k++) {
        const round = ROUNDS[k % ROUNDS.length];
        const tLat = r() * 140 - 70;
        const tLng = r() * 360 - 180;
        rows.push(row(game, season, round, 'answer', '', tLat, tLng));
        const tie: [number, number] = [tLat + (r() - 0.5) * 2, tLng + (r() - 0.5) * 2];
        for (const p of players) {
          if (r() > o.turnout) continue;
          const m = r();
          let lat: number;
          let lng: number;
          if (m < 0.25) [lat, lng] = pick(home.get(p)!);
          else if (m < 0.3) [lat, lng] = tie;
          else if (m < 0.35) [lat, lng] = [pick(home.get(p)!)[0] + 3e-5, pick(home.get(p)!)[1]];
          else {
            const km = 10 ** (r() * 4);
            lat = tLat + ((r() - 0.5) * km) / 55;
            lng = tLng + ((r() - 0.5) * km) / 55;
          }
          lat = Math.max(-89.99, Math.min(89.99, lat));
          lng = ((lng + 540) % 360) - 180;
          rows.push(row(game, season, round, 'guess', spell(p), lat, lng));
        }
      }
    }
  }
  return rows;
}

/** Fold some handles into others: canonicals in the index or not, aliases in the index or not. */
function syntheticAliases(index: PlayerIndex, seed: number): AliasMap {
  const r = rng(seed);
  const hs = index.users.map((u) => u.h);
  const out: AliasMap = {};
  for (let i = 0; i + 1 < hs.length; i += 4) if (r() < 0.5) out[hs[i]] = [hs[i + 1]];
  out['player-nobody'] = ['player-ghost'];
  if (hs.length > 6) out['player-absent'] = [hs[hs.length - 1], hs[hs.length - 2]];
  return out;
}

/** An older index: 4-tuple uses, a spot with no uses array. */
function olderIndex(): PlayerIndex {
  return {
    games: ['Game A', 'Game B'],
    servers: ['US', 'CG'],
    users: [
      {
        h: 'player-a',
        d: 'Player-A',
        stem: 'player-a',
        n: 3,
        p: [
          [
            10,
            20,
            [
              [0, '1', '1', 0],
              [0, '1', '2', 0, '1'],
            ],
          ],
          [11, 21, [[1, '', '', 1]]],
        ],
      },
      {
        h: 'player-b',
        d: 'player-b',
        stem: 'player-b',
        n: 2,
        p: [
          [10.5, 20.5, [[0, '1', '1', 1, '2']]],
          [40, -95, null as never],
        ],
      },
      { h: 'player-c', d: 'Player C', stem: 'player-c', n: 1, p: [[-30, 15, [[1, '', '', 0]]]] },
    ],
  } as unknown as PlayerIndex;
}

export const SHAPES: IndexShape[] = [
  { seed: 21, players: 30, games: 4, seasons: 2, rounds: 5, turnout: 0.5 },
  { seed: 22, players: 150, games: 6, seasons: 3, rounds: 8, turnout: 0.25 },
  { seed: 23, players: 400, games: 5, seasons: 2, rounds: 6, turnout: 0.1 },
];

/** The people of a generated index (aliases folded in, everyone with a point). */
export function syntheticPeople(m: M, shape: IndexShape = SHAPES[1]): People {
  const index = buildIndex(syntheticRows(shape));
  return m.buildPeople(index, syntheticAliases(index, shape.seed), 1);
}

// ─── The engine ──────────────────────────────────────────────────────────────────────────────

function randomGraph(m: M, n: number, e: number, seed: number): Graph {
  const r = rng(seed);
  const seen = new Set<string>();
  const a: number[] = [];
  const b: number[] = [];
  let guard = 0;
  while (a.length < e && guard++ < e * 50) {
    const x = Math.floor(r() * n);
    const y = Math.floor(r() * n);
    if (x === y) continue;
    const [u, v] = x < y ? [x, y] : [y, x];
    if (seen.has(`${u},${v}`)) continue;
    seen.add(`${u},${v}`);
    a.push(u);
    b.push(v);
  }
  return m.toCsr(n, Int32Array.from(a), Int32Array.from(b), a.length);
}

function analyse(m: M, out: Sections, tag: string, g: Graph) {
  const comps = m.components(g);
  out.add('analysis', `${tag}.components`, comps);
  const r = rng(g.n + g.edges);
  for (let k = 0; k < Math.min(comps.sizes.length, 3); k++) {
    const nodes = m.membersOf(comps, k);
    out.add('analysis', `${tag}.members.${k}`, nodes);
    const stats = m.distanceStats(g, nodes);
    out.add('analysis', `${tag}.stats.${k}`, stats);
    out.add('analysis', `${tag}.stats2.${k}`, m.distanceStats(g, nodes, 2));
    const btw = m.betweenness(g, nodes);
    out.add('analysis', `${tag}.btw.${k}`, btw);
    const cuts = m.cutOffs(g, nodes);
    out.add('analysis', `${tag}.cuts.${k}`, cuts);
    const reach = new m.ReachCounter(g, nodes);
    out.add('analysis', `${tag}.reach.${k}`, [reach.without(-1), ...Array.from(nodes.slice(0, 40), (v) => [reach.without(v), reach.detour(v)])]);
    for (const top of [1, 3, 8, 20]) out.add('analysis', `${tag}.rank.${k}.${top}`, [...m.rankConnectors(g, stats, btw, cuts, top)]);
    out.add('analysis', `${tag}.rank.${k}.default`, [...m.rankConnectors(g, stats, btw, cuts)]);
    for (let q = 0; q < 6 && nodes.length > 1; q++) {
      const a = nodes[Math.floor(r() * nodes.length)];
      const b = nodes[Math.floor(r() * nodes.length)];
      out.add('analysis', `${tag}.bfs.${k}.${q}`, m.bfs(g, a));
      const sp = m.chainSpace(g, a, b);
      if (!sp) {
        out.add('analysis', `${tag}.chain.${k}.${q}`, null);
        continue;
      }
      const ranks = [0, 1, 2, sp.count - 1, sp.count, sp.count + 5, -3, 2.7, Math.floor(sp.count / 2)];
      out.add('analysis', `${tag}.chain.${k}.${q}`, [
        sp.hops,
        sp.layers,
        sp.count,
        sp.links,
        sp.layers.flat().map((p) => sp.through(p)),
        Array.from({ length: sp.hops + 2 }, (_, h) => sp.alternativesAt(h - 1)),
        ranks.map((x) => sp.chainAt(x)),
      ]);
      // Pins: some on the chains, one off them (beyond the last hop).
      const pins = new Map<number, number>();
      for (let h = 1; h < sp.hops; h++) if (r() < 0.6) pins.set(h, sp.layers[h][Math.floor(r() * sp.layers[h].length)]);
      pins.set(sp.hops + 3, a);
      const pinned = m.chainSpace(g, a, b, pins)!;
      out.add('analysis', `${tag}.pinned.${k}.${q}`, [
        pinned.count,
        pinned.layers,
        pinned.links,
        Array.from({ length: pinned.hops + 1 }, (_, h) => pinned.alternativesAt(h)),
        [0, 1, pinned.count - 1].map((x) => pinned.chainAt(x)),
      ]);
    }
  }
}

/** Every section's case count and digest, for the engine given. */
export async function connectionsSections(m: M): Promise<Record<string, string>> {
  const out = new Sections();
  out.add('fixed', 'consts', [m.EARTH_RADIUS_M, [0, 1, 50, 1000, 2e7, 1e9].map(m.chordFor), [0, 1e-12, 0.5, 2, 4, 9].map(m.metersForChord2)]);
  const peoples: [string, People][] = [];
  for (const sh of SHAPES) {
    const index = buildIndex(syntheticRows(sh));
    const aliases = syntheticAliases(index, sh.seed);
    for (const min of [1, 2, 5, 50]) {
      const p = m.buildPeople(index, aliases, min);
      const total = p.ownerStart[p.count];
      out.add('people', `s${sh.seed}.${min}`, [
        p.count,
        p.keys,
        p.names,
        p.guesses,
        p.latlng,
        p.ownerStart,
        p.byHandle,
        p.excluded,
        Array.from({ length: total }, (_, i) => p.roundsAt(i)),
        p.roundsAt(total + 3),
      ]);
      if (min === 1) peoples.push([`s${sh.seed}`, p]);
    }
    out.add('people', `s${sh.seed}.default`, m.buildPeople(index, {}).keys);
  }
  const old = m.buildPeople(olderIndex(), { 'player-a': ['player-c'] });
  out.add('people', 'older', [old.keys, old.names, old.latlng, Array.from({ length: old.ownerStart[old.count] }, (_, i) => old.roundsAt(i))]);
  const list = m.peopleFromList([
    {
      key: 'player-a',
      name: 'Player A',
      points: [
        {
          lat: 1,
          lng: 2,
          occurrences: [
            { type: 'tracker', game: 'Game A', season: '3', round: '5' },
            { type: 'tracker', game: 'Game B', season: '', round: '' },
            { type: 'official', game_id: 3, round: 4 },
            { type: 'unofficial', tracker_id: 1, unofficial_game_id: 9, layer: 'Round 2' },
            { type: 'unofficial', tracker_id: 1, unofficial_game_id: 9, layer: 'Submissions' },
          ],
        },
        { lat: 3, lng: 4, occurrences: [] },
      ],
    },
    { key: 'csv:player-b', name: 'Player B', points: [{ lat: 5, lng: 6 }] },
    { key: 'player-c', name: 'Player C', points: [] },
  ]);
  out.add('people', 'list', [
    list.count,
    list.keys,
    list.names,
    list.guesses,
    list.latlng,
    list.ownerStart,
    list.byHandle,
    list.excluded,
    [0, 1, 2, 3].map(list.roundsAt),
  ]);
  // Graphs from those people at many thresholds; analysed at three.
  for (const [tag, p] of peoples) {
    const cloud = m.makeCloud(p.latlng, p.ownerStart);
    out.add('graph', `${tag}.cloud`, cloud);
    for (const th of [0, 1, 10, 50, 250, 2000, 20000, 1e5, 2.5e7]) {
      const grid = m.buildGrid(cloud, th);
      const g = m.buildGraph(cloud, grid);
      out.add('graph', `${tag}.${th}.grid`, grid);
      out.add('graph', `${tag}.${th}.graph`, g);
      const r = rng(th + 1);
      const pairs: unknown[] = [];
      for (let k = 0; k < 8 && g.edges; k++) {
        const v = Math.floor(r() * g.n);
        const deg = g.offsets[v + 1] - g.offsets[v];
        if (!deg) continue;
        const w = g.adj[g.offsets[v] + Math.floor(r() * deg)];
        pairs.push([v, w, m.meetings(cloud, grid, v, w), m.meetings(cloud, grid, w, v, 2)]);
      }
      pairs.push(m.meetings(cloud, grid, 0, 0));
      out.add('graph', `${tag}.${th}.meetings`, pairs);
      out.add('graph', `${tag}.${th}.findCell`, [
        m.findCell(grid, grid.cellX[0] ?? 0, grid.cellY[0] ?? 0, grid.cellZ[0] ?? 0),
        m.findCell(grid, 1e6, 1e6, 1e6),
      ]);
      if (th === 250 || th === 20000 || th === 1e5) analyse(m, out, `${tag}.${th}`, g);
    }
  }
  for (const [n, e, seed] of [
    [1, 0, 1],
    [2, 1, 2],
    [3, 2, 3],
    [60, 130, 11],
    [90, 140, 1],
    [120, 170, 4],
    [200, 260, 5],
    [64, 63, 9],
    [33, 528, 10],
  ] as const) {
    analyse(m, out, `random.${n}.${e}.${seed}`, randomGraph(m, n, e, seed));
  }
  analyse(
    m,
    out,
    'path',
    m.toCsr(
      40,
      Int32Array.from({ length: 39 }, (_, i) => i),
      Int32Array.from({ length: 39 }, (_, i) => i + 1),
      39,
    ),
  );
  analyse(
    m,
    out,
    'star',
    m.toCsr(
      9,
      new Int32Array(8),
      Int32Array.from({ length: 8 }, (_, i) => i + 1),
      8,
    ),
  );
  // The Engine: errors before it's ready, then load, build, meetings, stats and two streams.
  for (const [tag, p] of peoples) {
    const undo = steppedClock();
    try {
      const e = new m.Engine();
      const log: unknown[] = [];
      try {
        e.build(10);
      } catch (err) {
        log.push(err);
      }
      try {
        e.meetings([[0, 1]], 5);
      } catch (err) {
        log.push(err);
      }
      e.load(p.latlng, p.ownerStart);
      try {
        e.distanceStats(0);
      } catch (err) {
        log.push(err);
      }
      for (const th of [20000, 1e5]) {
        log.push(e.build(th), e.generation);
        log.push(
          e.meetings(
            [
              [0, 1],
              [1, 2],
              [2, 0],
            ],
            3,
          ),
        );
        const stats = e.distanceStats(0);
        log.push(stats, stats === e.distanceStats(0), e.distanceStats(1)); // the second is the kept one
        const all: unknown[] = [];
        await e.connectors(
          0,
          5,
          (u) => all.push(u),
          () => true,
        );
        log.push(all);
        let n = 0;
        const stopped: unknown[] = [];
        await e.connectors(
          0,
          5,
          (u) => stopped.push(u),
          () => ++n < 4,
        );
        log.push(stopped, n);
      }
      out.add('engine', tag, log);
    } finally {
      undo();
    }
  }
  return out.digests();
}

// ─── The worker ──────────────────────────────────────────────────────────────────────────────

type Handle = (req: ConnectionsRequest) => unknown;

/**
 * The worker script through a handler (`make` gets the post it must reply through): errors before
 * a load, load, builds, meetings, stats (one island that isn't there), a full stream, a stream
 * cancelled after its 3rd progress, one stopped by a rebuild after its 2nd, one cancelled before
 * it starts, an unknown op. Gives back the reply outline (id:kind, P0 the betweenness phase) and
 * the digest of every reply in order.
 */
export async function runWorkerScript(m: M, make: (post: (msg: ConnectionsResponse) => void) => Handle | Promise<Handle>): Promise<string> {
  const p = syntheticPeople(m);
  const log: string[] = [];
  const outline: string[] = [];
  let onReply: ((msg: ConnectionsResponse) => void) | undefined;
  const handle = await make((msg) => {
    log.push(canon(msg));
    outline.push(`${msg.id}:${'progress' in msg ? (msg.progress.phase === 'betweenness' ? 'P0' : 'P') : 'error' in msg ? 'E' : 'R'}`);
    onReply?.(msg);
  });
  const pending: unknown[] = [];
  const later = (req: unknown) => {
    // A message that arrives while a stream is running: its own macrotask, as in a Worker.
    setTimeout(() => pending.push(handle(req as ConnectionsRequest)), 0);
  };
  const undo = steppedClock();
  try {
    const send = (req: unknown) => handle(req as ConnectionsRequest);
    await send({ id: 1, op: 'build', thresholdM: 10 });
    await send({ id: 2, op: 'meetings', pairs: [[0, 1]], limit: 3 });
    await send({ id: 3, op: 'load', latlng: p.latlng, ownerStart: p.ownerStart });
    await send({ id: 4, op: 'stats', island: 0 });
    await send({ id: 5, op: 'build', thresholdM: 20000 });
    await send({
      id: 6,
      op: 'meetings',
      pairs: [
        [0, 1],
        [1, 2],
        [3, 4],
      ],
      limit: 2,
    });
    await send({ id: 7, op: 'stats', island: 0 });
    await send({ id: 8, op: 'stats', island: 1 });
    await send({ id: 9, op: 'stats', island: 999 });
    await send({ id: 10, op: 'connectors', island: 0, top: 5 });
    let seen = 0;
    onReply = (msg) => {
      if (msg.id === 11 && 'progress' in msg && ++seen === 3) later({ id: 12, op: 'cancel', target: 11 });
    };
    await send({ id: 11, op: 'connectors', island: 0, top: 8 });
    let seen2 = 0;
    onReply = (msg) => {
      if (msg.id === 13 && 'progress' in msg && ++seen2 === 2) later({ id: 14, op: 'build', thresholdM: 1e5 });
    };
    await send({ id: 13, op: 'connectors', island: 0, top: 8 });
    onReply = undefined;
    await send({ id: 15, op: 'cancel', target: 16 });
    await send({ id: 16, op: 'connectors', island: 0, top: 3 });
    await send({ id: 17, op: 'connectors', island: 1, top: 3 });
    await send({ id: 18, op: 'connectors', island: 50, top: 3 });
    await send({ id: 19, op: 'nope' });
    await Promise.all(pending);
  } finally {
    undo();
  }
  return `${outline.join(' ')} | ${digest(log.join('\n'))}`;
}

// ─── The client ──────────────────────────────────────────────────────────────────────────────

/**
 * A Worker for the client: it logs being made and every message, and hands each to the backend (a
 * handler or a worker body) on its own macrotask, a structured clone as a real
 * Worker would. The backend's replies come back the same way (`reply`).
 */
export class FakeWorker {
  static log: string[] = [];
  static live: FakeWorker[] = [];
  static backend: ((req: unknown) => unknown) | null = null;
  // biome-ignore lint/suspicious/noExplicitAny: a DOM Worker's handler takes a MessageEvent
  onmessage: ((e: any) => void) | null = null;
  // biome-ignore lint/suspicious/noExplicitAny: a DOM Worker's handler takes an ErrorEvent
  onerror: ((e: any) => void) | null = null;
  constructor() {
    FakeWorker.log.push('spawn');
    FakeWorker.live.push(this);
  }
  postMessage(msg: unknown): void {
    FakeWorker.log.push(`post ${canon(msg)}`);
    const copy = structuredClone(msg);
    setTimeout(() => void FakeWorker.backend?.(copy), 0);
  }
  /** A reply from the backend, to every Worker made. */
  static reply(msg: unknown): void {
    const copy = structuredClone(msg);
    setTimeout(() => {
      for (const w of FakeWorker.live) w.onmessage?.({ data: copy });
    }, 0);
  }
}

/** A Worker that can't be made (no Workers here): the client runs the engine on its own thread. */
export class ThrowingWorker {
  constructor() {
    throw new Error('workers unavailable');
  }
}

export interface ClientApi {
  loadPeople(latlng: Float64Array, ownerStart: Int32Array): Promise<null>;
  buildGraphAsync(thresholdM: number): Promise<unknown>;
  meetingsAsync(pairs: [number, number][], limit?: number): Promise<unknown>;
  distanceStatsAsync(island: number): Promise<unknown>;
  streamConnectors(island: number, top: number, onProgress: (p: ConnectorUpdate) => void): { done: Promise<void>; cancel: () => void };
}

/**
 * The client script: a build before any load, load, build, meetings (the default limit and 1), two
 * stats at once, a full stream, a stream cancelled from its 2nd progress, the Worker's error event
 * and a reply for nobody, then a stats for an island that isn't there. `make` makes the client
 * (after FakeWorker is reset), `backend` the handler behind the Worker. Gives back the event count
 * and the digest of every event (Workers made, messages posted, results, progress, warnings).
 */
export async function runClientScript(
  m: M,
  make: () => ClientApi,
  backend: (reply: (msg: ConnectionsResponse) => void) => Handle | Promise<Handle>,
): Promise<string> {
  const p = syntheticPeople(m);
  FakeWorker.log = [];
  FakeWorker.live = [];
  const log = FakeWorker.log;
  const handle = await backend((msg) => FakeWorker.reply(msg));
  FakeWorker.backend = (req) => handle(req as ConnectionsRequest);
  const warn = console.warn;
  console.warn = (...args: unknown[]) => void log.push(`warn ${canon(args)}`);
  const undo = steppedClock();
  try {
    const api = make();
    log.push('made');
    const note = (tag: string) => (v: unknown) => void log.push(`${tag} ${canon(v)}`);
    const fail = (tag: string) => (e: unknown) => void log.push(`${tag} rejected ${canon(e)}`);
    await api.buildGraphAsync(10).then(note('build-early'), fail('build-early'));
    await api.loadPeople(p.latlng, p.ownerStart).then(note('load'), fail('load'));
    await api.buildGraphAsync(20000).then(note('build'), fail('build'));
    await api
      .meetingsAsync([
        [0, 1],
        [2, 3],
      ])
      .then(note('meetings'), fail('meetings'));
    await api.meetingsAsync([[0, 1]], 1).then(note('meetings-1'), fail('meetings-1'));
    await Promise.all([api.distanceStatsAsync(0).then(note('stats-0')), api.distanceStatsAsync(1).then(note('stats-1'))]);
    const a = api.streamConnectors(0, 5, (u) => void log.push(`progress-a ${canon(u)}`));
    await a.done.then(note('done-a'));
    let n = 0;
    const b = api.streamConnectors(0, 8, (u) => {
      log.push(`progress-b ${canon(u)}`);
      if (++n === 2) b.cancel();
    });
    await b.done.then(note('done-b'));
    const w = FakeWorker.live[0];
    w?.onerror?.({ message: 'boom' });
    w?.onmessage?.({ data: { id: -1, result: 1 } });
    await api.distanceStatsAsync(77).then(note('stats-77'), fail('stats-77'));
    await new Promise((r) => setTimeout(r, 20));
  } finally {
    undo();
    console.warn = warn;
    FakeWorker.backend = null;
  }
  return `${log.length} ${digest(log.join('\n'))}`;
}
