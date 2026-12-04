// The golden cases: the worker messages, the client script and the precompute script the
// equivalence tests run, and how what they produce is pinned. The digests in *.golden.test.ts are
// a recording of these same cases run through a reference worker on the real geo-wasm kernel (the
// committed module, loaded from bytes, single-threaded: the pool can't start in Node, so it fell
// back as it does without cross-origin isolation), and a reference client and precompute with
// @tpg-kit/geo's plain-JS distances. So a passing test says: the same inputs give the same
// messages, results and callbacks as the recording, bit for bit.
//
// One recorded exception. The reference kernel trapped ("unreachable") in deep mode when another
// team had more eligible members than mine, and on an empty seed pool. The worker cases for those
// inputs ('ineligible members: mine fewer than theirs', '2 against 3', '4 against 5', 'an empty
// pool') have digests from the fixed kernel. Every other digest comes from the reference.
//
// A digest is SHA-256 over the canonical text below, written with the letters a-p for the hex
// digits 0-f. Three worker cases pin an error message V8 writes itself (a RangeError, a TypeError
// and WebAssembly's CompileError): a Node upgrade that rewords one shows up there.

import { createHash } from 'node:crypto';
import type { ClosestGroup, Coordinate } from '@tpg-kit/geo';
import type { PrecomputeOptions } from './precompute';
import type { StrategyClientCallbacks } from './client';
import type { WorkerInput, WorkerMember, WorkerOutput, WorkerTeam } from './types';

export const digest = (text: string): string =>
  createHash('sha256')
    .update(text)
    .digest('hex')
    .replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[Number.parseInt(c, 16)]);

const hex = (u8: Uint8Array) => Array.from(u8, (b) => b.toString(16).padStart(2, '0')).join('');
const bits = (n: number) => {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, n);
  return hex(new Uint8Array(view.buffer));
};

/**
 * A bit-exact, order-keeping text for a value: every number as its IEEE-754 bits, a typed array
 * by its type and bytes, an object in its own key order. Two values give the same text exactly
 * when one is a structured clone of the other, bit for bit.
 */
export function canon(v: unknown): string {
  if (v === null) return 'null';
  if (v === undefined) return 'undef';
  if (typeof v === 'number') return `n:${bits(v)}`;
  if (typeof v === 'string') return `s:${JSON.stringify(v)}`;
  if (typeof v === 'boolean') return `b:${v}`;
  if (ArrayBuffer.isView(v)) return `${v.constructor.name}:${hex(new Uint8Array(v.buffer, v.byteOffset, v.byteLength))}`;
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .map((k) => `${JSON.stringify(k)}:${canon(o[k])}`)
      .join(',')}}`;
  }
  return `?${typeof v}`;
}

/** mulberry32: a small seeded generator, so every run sees the same inputs. */
export function rng(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Synthetic labels: player-a … player-z, then two digits (player-26 …); team-a … the same way.
const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
const label = (i: number) => (i < 26 ? LETTERS[i] : String(i).padStart(2, '0'));

// ── The worker ───────────────────────────────────────────────────────────────

/** The settings part of a worker input: everything but the request, the teams and the pool. */
export type WorkerConfig = Omit<WorkerInput, 'requestId' | 'myTeamId' | 'teams' | 'poolSize'>;

export const configOf = (input: WorkerInput): WorkerConfig => {
  const { requestId: _r, myTeamId: _m, teams: _t, poolSize: _p, ...config } = input;
  return config;
};

/**
 * A field of `teams` × `members` (or `members[t]` in team `t`), as precompute lays it out:
 * ineligible members get Infinity.
 */
export function field(o: {
  seed: number;
  teams: number;
  members: number | number[];
  poolSize: number;
  disabled?: string[];
  noPoints?: string[];
}): WorkerTeam[] {
  const r = rng(o.seed);
  let p = 0;
  const out: WorkerTeam[] = [];
  for (let t = 0; t < o.teams; t++) {
    const members: WorkerMember[] = [];
    const size = typeof o.members === 'number' ? o.members : o.members[t];
    for (let m = 0; m < size; m++) {
      const name = `player-${label(p++)}`;
      const enabled = !o.disabled?.includes(`${t}.${m}`);
      const hasPoints = !o.noPoints?.includes(`${t}.${m}`);
      const eligible = enabled && hasPoints;
      const poolDistances = new Float64Array(o.poolSize);
      if (eligible) for (let i = 0; i < o.poolSize; i++) poolDistances[i] = r() * 9000;
      else poolDistances.fill(Infinity);
      members.push({ id: name, name, enabled, hasPoints, currentDistance: eligible ? r() * 4000 : Infinity, poolDistances });
    }
    out.push({ id: `team-${label(t)}`, name: `team-${label(t)}`, members });
  }
  return out;
}

export interface WorkerCase {
  messages: WorkerInput[];
  /** All the messages arrive at once, before the kernel has loaded. */
  concurrent?: boolean;
  /** The kernel fails to load (bad bytes). */
  badWasm?: boolean;
}

/** Small sample counts, so the deep cases run in milliseconds. */
const SMALL: WorkerConfig = {
  numFutureSamples: 64,
  maxIterations: 10,
  samplingSeed: 7,
  refinementK: 8,
  round2Samples: 4,
  round3Samples: 3,
  round4Samples: 2,
  innerFpIterations: 3,
  innerHungarianSamples: 8,
  lookaheadDepth: 1,
  algorithm: 'deep',
};

/** The worker cases. `defaults` is what precompute sends (precomputeWorkerInput's settings). */
export function workerCases(defaults: WorkerConfig): Record<string, WorkerCase> {
  const input = (requestId: number, teams: WorkerTeam[], poolSize: number, over: Partial<WorkerInput> = {}): WorkerInput => ({
    requestId,
    myTeamId: 'team-a',
    teams,
    poolSize,
    ...SMALL,
    ...over,
  });
  const small = field({ seed: 11, teams: 3, members: 3, poolSize: 64 });
  const wide = field({ seed: 12, teams: 5, members: 4, poolSize: 128 });
  // My team has fewer eligible members than the others: the reference kernel trapped
  // ("unreachable"), as it did on teams of unequal size and an empty pool; the fixed one doesn't.
  const ineligible = field({ seed: 13, teams: 4, members: 4, poolSize: 80, disabled: ['0.1', '2.0'], noPoints: ['0.3', '3.2'] });
  const mineEmpty = field({ seed: 14, teams: 3, members: 2, poolSize: 32, disabled: ['0.0', '0.1'] });
  const big = field({ seed: 15, teams: 3, members: 3, poolSize: 192 });
  const tooManyTeams = field({ seed: 16, teams: 65, members: 1, poolSize: 4 });
  const tooManyMembers = field({ seed: 17, teams: 2, members: 33, poolSize: 4 });
  const longRow = field({ seed: 18, teams: 2, members: 2, poolSize: 16 });
  longRow[1].members[1].poolDistances = new Float64Array(17); // the last row is one too long
  const noRow = field({ seed: 19, teams: 2, members: 2, poolSize: 16 });
  (noRow[0].members[0] as { poolDistances?: Float64Array }).poolDistances = undefined;
  const twoVsThree = field({ seed: 20, teams: 3, members: [2, 3, 3], poolSize: 48 });
  const fourVsFive = field({ seed: 21, teams: 3, members: [4, 5, 4], poolSize: 48 });
  const emptyPool = field({ seed: 22, teams: 3, members: 3, poolSize: 0 });
  return {
    'deep, depth 1': { messages: [input(1, small, 64)] },
    'deep, depth 2': { messages: [input(1, wide, 128, { lookaheadDepth: 2, refinementK: 3 })] },
    'deep, depth 3': { messages: [input(1, wide, 128, { lookaheadDepth: 3, refinementK: 2 })] },
    'deep, depth 4': { messages: [input(1, small, 64, { lookaheadDepth: 4 })] },
    'deep, the defaults precompute sends': { messages: [input(1, big, 192, { ...defaults, myTeamId: 'team-b' })] },
    'monte carlo': { messages: [input(1, wide, 128, { algorithm: 'monteCarlo', numFutureSamples: 256 })] },
    'not converged': { messages: [input(1, wide, 128, { maxIterations: 1 })] },
    'ineligible members: mine fewer than theirs': { messages: [input(1, ineligible, 80, { lookaheadDepth: 2, refinementK: 4 })] },
    '2 against 3': { messages: [input(1, twoVsThree, 48, { lookaheadDepth: 2, refinementK: 4 })] },
    '4 against 5': { messages: [input(1, fourVsFive, 48, { lookaheadDepth: 2, refinementK: 4 })] },
    'an empty pool': { messages: [input(1, emptyPool, 0, { lookaheadDepth: 2 })] },
    'a negative seed wraps': { messages: [input(1, small, 64, { samplingSeed: -1 })] },
    'my team has no one eligible': { messages: [input(1, mineEmpty, 32)] },
    'my team not found': { messages: [input(1, small, 64, { myTeamId: 'team-z' })] },
    'a config the kernel rejects': { messages: [input(1, small, 64, { maxIterations: -1 })] },
    'more than 64 teams': { messages: [input(1, tooManyTeams, 4)] },
    'more than 32 members': { messages: [input(1, tooManyMembers, 4)] },
    'a pool row too long (RangeError)': { messages: [input(1, longRow, 16)] },
    'a missing pool row (TypeError)': { messages: [input(1, noRow, 16)] },
    'queued before the kernel loads': {
      concurrent: true,
      messages: [input(1, small, 64), input(2, small, 64, { samplingSeed: 99 }), input(3, small, 64, { myTeamId: 'team-z' })],
    },
    'one after another': {
      messages: [input(1, small, 64), input(2, small, 64, { myTeamId: 'team-z' }), input(3, wide, 128, { algorithm: 'monteCarlo' })],
    },
    'the kernel fails to load': { badWasm: true, messages: [input(1, small, 64), input(2, small, 64)] },
  };
}

/** Feed a case's messages to a handler: all at once, or each after the last one finished. */
export async function runWorkerCase(handle: (input: WorkerInput) => unknown, c: WorkerCase): Promise<void> {
  if (c.concurrent) await Promise.all(c.messages.map((m) => handle(m)));
  else for (const m of c.messages) await handle(m);
}

/** A readable outline of a message sequence: "1:fp×10 1:refining×3 1:done 2:error". */
export function outline(posts: WorkerOutput[]): string {
  const runs: { k: string; n: number }[] = [];
  for (const p of posts) {
    const k = `${p.requestId}:${p.type === 'progress' ? p.phase : p.type}`;
    const last = runs[runs.length - 1];
    if (last && last.k === k) last.n++;
    else runs.push({ k, n: 1 });
  }
  return runs.map((r) => (r.n > 1 ? `${r.k}×${r.n}` : r.k)).join(' ');
}

// ── The client ───────────────────────────────────────────────────────────────

/** A Worker the scripts drive: it keeps what it was sent, and the script plays its replies. */
export class FakeWorker {
  static made: FakeWorker[] = [];
  posted: WorkerInput[] = [];
  onmessage: ((e: { data: WorkerOutput }) => void) | null = null;
  onerror: ((e: { message?: string }) => void) | null = null;
  constructor() {
    FakeWorker.made.push(this);
  }
  postMessage(message: WorkerInput): void {
    this.posted.push(message);
  }
}

/** What the client scripts call: the package's client, or a reference implementation's two functions. */
export interface ClientApi {
  runStrategy(opts: Omit<PrecomputeOptions, 'requestId'>, callbacks: StrategyClientCallbacks): number;
  cancelStrategy(): void;
}

const point = (r: () => number): Coordinate => ({ lat: Math.asin(2 * r() - 1) * (180 / Math.PI), lng: r() * 360 - 180 });

/** Synthetic groups (team-a …, player-a …): one disabled member, one with no points. */
function groups(r: () => number): ClosestGroup[] {
  let p = 0;
  const group = (t: number, n: number, o: { disabled?: number[]; empty?: number[] } = {}): ClosestGroup => ({
    id: `team-${label(t)}`,
    name: `team-${label(t)}`,
    color: '#ffffff',
    members: Array.from({ length: n }, (_, m) => {
      const name = `player-${label(p++)}`;
      return {
        id: name,
        name,
        enabled: !o.disabled?.includes(m),
        data: { source: 'csv' as const, name, points: o.empty?.includes(m) ? [] : Array.from({ length: 3 + m }, () => point(r)) },
      };
    }),
  });
  return [group(0, 3, { disabled: [2] }), group(1, 3, { empty: [0] }), group(2, 2)];
}

/**
 * The client script: every callback with its arguments, every message the Worker was sent, when
 * the Worker was made, and whether a run reused the last run's pool distances (the same array).
 */
export function clientScript(client: ClientApi): string[] {
  const events: string[] = [];
  const ev = (kind: string, ...args: unknown[]) => events.push(`${kind} ${canon(args)}`);
  const worker = () => FakeWorker.made[FakeWorker.made.length - 1];
  const callbacks = (tag: string): StrategyClientCallbacks => ({
    onProgress: (p) => ev(`${tag}.onProgress`, p),
    onResult: (...a) => ev(`${tag}.onResult`, ...a),
    onError: (e) => ev(`${tag}.onError`, e),
  });
  let lastPayload: WorkerInput | undefined;
  const run = (tag: string, opts: Omit<PrecomputeOptions, 'requestId'>) => {
    const before = worker()?.posted.length ?? 0;
    const id = client.runStrategy(opts, callbacks(tag));
    ev(`${tag}.returned`, id, `workers made: ${FakeWorker.made.length}`);
    for (const m of worker()?.posted.slice(before) ?? []) {
      const reused = lastPayload
        ? m.teams.map((t, i) => t.members.map((mm, j) => mm.poolDistances === lastPayload!.teams[i]?.members[j]?.poolDistances))
        : null;
      ev(`${tag}.posted`, m, { reused });
      lastPayload = m;
    }
    return id;
  };
  const reply = (msg: WorkerOutput) => {
    ev('reply', msg);
    worker().onmessage?.({ data: msg });
  };

  const r = rng(31);
  const all = groups(r);
  const pool = Array.from({ length: 40 }, () => point(r));
  const bigPool = Array.from({ length: 1600 }, () => point(r));
  const opts = (over: Partial<PrecomputeOptions> = {}): Omit<PrecomputeOptions, 'requestId'> => ({
    currentTarget: { lat: 48.85, lng: 2.35 },
    targetMode: 'point',
    myGroupId: 'team-a',
    allGroups: all,
    seedPool: pool,
    ...over,
  });
  const random = Math.random;
  try {
    // Nothing to chew on: an empty result, and no Worker yet.
    run('empty', opts({ allGroups: [] }));
    // Precompute throws: an error, still no Worker.
    const broken = [{ id: 'team-x', name: 'team-x', color: '#ffffff', members: [{ id: 'player-x', name: 'player-x', enabled: true, data: null as never }] }];
    run('throws', opts({ allGroups: broken }));
    // A run: the Worker is made now. Progress in both phases, then the result.
    const a = run('a', opts());
    reply({ type: 'progress', requestId: a, phase: 'fp', step: 1, totalSteps: 10, converged: false });
    reply({ type: 'progress', requestId: a, phase: 'fp', step: 2, totalSteps: 10, converged: true });
    reply({ type: 'progress', requestId: a, phase: 'refining', step: 1, totalSteps: 3, converged: false });
    reply({
      type: 'done',
      requestId: a,
      recommendations: [
        {
          memberId: 'player-a',
          memberName: 'player-a',
          currentDistance: 12.5,
          currentPoints: 1,
          expectedFuturePointsPerRound: 0.5,
          totalExpectedPoints: 2,
          rank: 1,
        },
      ],
      iterationsRun: 2,
      converged: true,
      report: null,
    });
    // The same rosters again: the pool distances are reused.
    const b = run('b', opts({ samplingSeed: 5, maxIterations: 3, algorithm: 'monteCarlo' }));
    // A newer run supersedes it: b's replies are dropped, c's come through.
    const c = run('c', opts({ targetMode: 'circle', circleRadius: 240 }));
    reply({ type: 'progress', requestId: b, phase: 'fp', step: 1, totalSteps: 3, converged: false });
    reply({ type: 'done', requestId: b, recommendations: [], iterationsRun: 1, converged: false, report: null });
    reply({ type: 'progress', requestId: c, phase: 'fp', step: 1, totalSteps: 10, converged: false });
    // Cancelled: c's later replies are dropped, and so is a Worker error.
    client.cancelStrategy();
    ev('cancelled');
    reply({ type: 'done', requestId: c, recommendations: [], iterationsRun: 1, converged: true, report: null });
    worker().onerror?.({ message: 'boom' });
    // An error reply, then Worker errors with and without a message.
    const d = run('d', opts({ targetMode: 'line', lineEnd: { lat: 52.5, lng: 13.4 } }));
    reply({ type: 'error', requestId: d, error: 'My team not found' });
    worker().onerror?.({ message: 'Script error' });
    worker().onerror?.({});
    // An oversized pool is reservoir-sampled with Math.random (seeded here): a new pool every
    // time, so nothing is reused, twice.
    Math.random = rng(77);
    const e = run('e', opts({ seedPool: bigPool }));
    reply({ type: 'done', requestId: e, recommendations: [], iterationsRun: 0, converged: true, report: null });
    run('f', opts({ seedPool: bigPool }));
    // Replies for an id that never was, and for a run that was superseded.
    reply({ type: 'progress', requestId: 77, phase: 'fp', step: 1, totalSteps: 1, converged: false });
    reply({ type: 'progress', requestId: e, phase: 'fp', step: 9, totalSteps: 9, converged: true });
    ev('end', `workers made: ${FakeWorker.made.length}`);
  } finally {
    Math.random = random;
  }
  return events;
}

// ── Precompute ───────────────────────────────────────────────────────────────

/** What the precompute script calls: the package's functions, or a reference implementation's. */
export interface PrecomputeApi {
  precomputeWorkerInput(opts: PrecomputeOptions): WorkerInput;
  buildSeedPool(allGroups: ClosestGroup[]): Coordinate[];
}

/**
 * The precompute script, in order (the pool-distance cache lives as long as the module): every
 * input it builds, and which members' pool distances are the same arrays as the call before.
 */
export function precomputeScript(api: PrecomputeApi): string[] {
  const events: string[] = [];
  let last: WorkerInput | undefined;
  const call = (tag: string, opts: PrecomputeOptions) => {
    let out: WorkerInput;
    try {
      out = api.precomputeWorkerInput(opts);
    } catch (e) {
      events.push(`${tag} threw ${canon(e instanceof Error ? e.message : String(e))}`);
      return;
    }
    const reused = last ? out.teams.map((t, i) => t.members.map((m, j) => m.poolDistances === last!.teams[i]?.members[j]?.poolDistances)) : null;
    events.push(`${tag} ${canon(out)} reused ${canon(reused)}`);
    last = out;
  };
  const r = rng(41);
  const all = groups(r);
  const pool = Array.from({ length: 48 }, () => point(r));
  const base = (requestId: number, over: Partial<PrecomputeOptions> = {}): PrecomputeOptions => ({
    currentTarget: { lat: -33.9, lng: 18.4 },
    targetMode: 'point',
    myGroupId: 'team-b',
    allGroups: all,
    seedPool: pool,
    requestId,
    ...over,
  });
  const random = Math.random;
  try {
    events.push(`seed pool ${canon(api.buildSeedPool(all))}`);
    call('point', base(1));
    call('point again: cached', base(2, { samplingSeed: 3, maxIterations: 4, algorithm: 'monteCarlo' }));
    call('line', base(3, { targetMode: 'line', lineEnd: { lat: 35.7, lng: 139.7 } }));
    call('line without an end', base(4, { targetMode: 'line', lineEnd: null }));
    call('circle', base(5, { targetMode: 'circle', circleRadius: 320 }));
    // A member's points change in place: only that member misses the cache.
    const moved = all[1].members[1].data.points;
    const keep = moved[0];
    moved[0] = { lat: keep.lat + 1, lng: keep.lng };
    call('a member moved', base(6));
    moved[0] = keep;
    // A new pool (a new array): the whole cache goes.
    call('a new pool', base(7, { seedPool: [...pool] }));
    call('an empty pool', base(8, { seedPool: [] }));
    call('no groups', base(9, { allGroups: [] }));
    call('a group with no one in it', base(10, { allGroups: [{ id: 'team-x', name: 'team-x', color: '#ffffff', members: [] }] }));
    // Oversized pools: reservoir-sampled with Math.random, seeded here.
    Math.random = rng(43);
    const bigPool = Array.from({ length: 1502 }, () => point(r));
    call('a pool just over the cap', base(11, { seedPool: bigPool }));
    call('the same pool again: sampled anew', base(12, { seedPool: bigPool }));
  } finally {
    Math.random = random;
  }
  return events;
}
