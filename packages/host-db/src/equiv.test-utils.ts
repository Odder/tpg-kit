// biome-ignore-all lint/suspicious/noExplicitAny: one Subject drives the engine and the Solid-shaped double, whose records and commands are untyped
// The equivalence driver: one seeded two-tab scenario against a Subject (the engine read through
// its Readables, or the Solid-shaped double). It returns a Trace of everything a tab or
// the storage shows: stored records, notices, command outcomes (refusals included), flush
// results, statuses, the view at every step end, and every snapshot the subject published.
//
// It imports no module of this package, only types, so any implementation of the database can run
// through it. Determinism: runRecorded fakes setTimeout and Date (the
// save retry, a command's `now`); the channel is an in-memory bus that delivers only on a
// `deliver` step; fake-indexeddb schedules with setImmediate. So one seed always runs the same
// way, and two equivalent implementations take the same random draws.
import { createHash } from 'node:crypto';
import { vi } from 'vitest';

// ─── What a subject provides ───────────────────────────────────────────────────

export interface TraceNotice {
  kind: string;
  text: string;
  key?: string;
}
export interface TraceStatus {
  pending: number;
  blocked: boolean;
  outdated: boolean;
}
export interface BusChannel {
  postMessage(message: unknown): void;
  onmessage: { bivarianceHack(e: { data: unknown }): void }['bivarianceHack'] | null;
  close(): void;
}
export interface SubjectTab {
  ready: Promise<void>;
  edit(ops: readonly unknown[], opts?: { label?: string }): void;
  command(name: string, args: unknown, keys: readonly string[]): Promise<unknown>;
  flush(): Promise<boolean>;
  checkFreshness(): Promise<void>;
  close(): void;
  /** The tab's view now. */
  view(): any;
  status(): TraceStatus;
}
export interface SubjectOptions {
  backend: unknown;
  channel: BusChannel;
  commands: Record<string, (cx: any, args: any) => unknown>;
  finalize: (rec: any) => void;
  defaultGlobal: () => any;
  isHidden: () => boolean;
  onNotice: (n: TraceNotice) => void;
  onContextDeleted: (id: string) => void;
  tabId: string;
  /** Every view the subject publishes (or, for a Solid store, every view a computed sees), canonical. */
  onSnapshot: (canonical: string) => void;
  onStatus: (canonical: string) => void;
}
type Builder = (...args: any[]) => unknown;
export interface Subject {
  open(opts: SubjectOptions): SubjectTab;
  ops: Record<'set' | 'patch' | 'insert' | 'upsert' | 'ensure' | 'remove' | 'move' | 'addValue' | 'removeValue', Builder>;
  Conflict: abstract new (...args: any[]) => Error;
  memory(): { shared: { data: Map<string, unknown>; failNext?: unknown }; backend(): unknown };
  idb(): Promise<{ backend(): Promise<unknown>; readAll(): Promise<Map<string, unknown>> }>;
}

// ─── Canonical forms and digests ──────────────────────────────────────────────

/** A view, canonical: sorted keys, undefined-valued keys left out (Solid's browser store drops them). */
export function canonView(v: unknown): string {
  return JSON.stringify(v, (_key, x) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(
          Object.keys(x)
            .sort()
            .map((k) => [k, x[k]]),
        )
      : x,
  );
}

/**
 * A stored record, encoded exactly: property order as enumerated (fixed by the language spec),
 * undefined-valued keys, -0, NaN and ±Infinity, dates, typed arrays and buffers, Maps, Sets and
 * array holes all spelled out. Stable across Node versions, unlike v8.serialize.
 */
export function encodeStored(v: unknown): string {
  if (v === undefined) return 'undefined';
  if (v === null) return 'null';
  switch (typeof v) {
    case 'boolean':
      return String(v);
    case 'number':
      if (Object.is(v, -0)) return '-0';
      return Number.isFinite(v) ? JSON.stringify(v) : String(v);
    case 'bigint':
      return `${v}n`;
    case 'string':
      return JSON.stringify(v);
    case 'object':
      break;
    default:
      throw new TypeError(`not storable: ${typeof v}`);
  }
  if (v instanceof Date) return `Date(${encodeStored(v.getTime())})`;
  if (v instanceof ArrayBuffer) return `ArrayBuffer[${[...new Uint8Array(v)].join(',')}]`;
  if (ArrayBuffer.isView(v)) {
    const values = v instanceof DataView ? [...new Uint8Array(v.buffer, v.byteOffset, v.byteLength)] : Array.from(v as unknown as ArrayLike<number | bigint>);
    return `${v.constructor.name}[${values.map(encodeStored).join(',')}]`;
  }
  if (v instanceof Map) return `Map{${[...v].map(([k, x]) => `${encodeStored(k)}=>${encodeStored(x)}`).join(',')}}`;
  if (v instanceof Set) return `Set{${[...v].map(encodeStored).join(',')}}`;
  if (v instanceof RegExp) return `RegExp(${JSON.stringify(v.source)},${JSON.stringify(v.flags)})`;
  if (Array.isArray(v)) {
    const items: string[] = [];
    for (let i = 0; i < v.length; i++) items.push(i in v ? encodeStored(v[i]) : 'hole');
    return `[${items.join(',')}]`;
  }
  const proto = Object.getPrototypeOf(v);
  if (proto !== Object.prototype && proto !== null) throw new TypeError('not storable: a class instance');
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .map((k) => `${JSON.stringify(k)}:${encodeStored(o[k])}`)
    .join(',')}}`;
}

/** SHA-256, hex written with the letters a-p (no digit runs in the fixture). */
export function digest(value: string | readonly unknown[]): string {
  return createHash('sha256')
    .update(typeof value === 'string' ? value : JSON.stringify(value))
    .digest('hex')
    .replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[Number.parseInt(c, 16)]);
}

/** Every record of a storage, keys sorted, encoded exactly, digested. */
export function storedDigest(records: Map<string, unknown>): string {
  return digest(
    [...records.keys()]
      .sort()
      .map((key) => `${JSON.stringify(key)}=${encodeStored(records.get(key))}`)
      .join('\n'),
  );
}

// ─── The trace and its summary (what the golden fixture holds) ─────────────────

export interface Trace {
  steps: string[];
  stored: string[];
  views: string[][];
  status: string[][];
  seen: string[][];
  statusSeen: string[][];
  notices: string[][];
  results: string[];
  flushes: string[];
  final: { stored: string; views: string[] };
}

export interface Summary {
  steps: string;
  stored: string;
  finalStored: string;
  views: string;
  finalViews: string;
  status: string;
  notices: string;
  results: string;
  flushes: string;
  seen: string;
  statusSeen: string;
  noticeKinds: string[];
  stepKinds: string[];
}

export function summarize(t: Trace): Summary {
  return {
    steps: digest(t.steps),
    stored: digest(t.stored),
    finalStored: t.final.stored,
    views: digest(t.views),
    finalViews: digest(t.final.views),
    status: digest(t.status),
    notices: digest(t.notices),
    results: digest(t.results),
    flushes: digest(t.flushes),
    seen: digest(t.seen),
    statusSeen: digest(t.statusSeen),
    noticeKinds: [...new Set(t.notices.flat().map((n) => n.split('|')[0]))].sort(),
    stepKinds: [...new Set(t.steps.map((s) => s.split(' ')[0]))].sort(),
  };
}

// ─── The scenario ─────────────────────────────────────────────────────────────

const tick = () => new Promise<void>((r) => setImmediate(r));
async function ticks(n: number): Promise<void> {
  for (let i = 0; i < n; i++) await tick();
}

/**
 * Two tabs (A, B) on one storage: the memory backend, or fake-indexeddb with a connection each.
 * Steps, drawn from `seed`: edits of one to three ops (every op kind, selector misses, a miss that
 * creates parents on the way, a context that doesn't exist, a value that isn't plain data),
 * commands (a counter, a conditional lock that can refuse, one that changes things then throws,
 * one on the global record, create, delete, replace, args that can't be cloned), flushes,
 * channel deliveries, hiding and showing a tab, catch-ups, a full disk or a failing save (memory),
 * the retry timer, and a record written by a newer build (memory, every fourth seed).
 */
export async function runScenario(
  subject: Subject,
  seed: number,
  kind: 'memory' | 'idb',
  advance: (ms: number) => Promise<void>,
  stepCount = 80,
): Promise<Trace> {
  let s = seed;
  const M = 2 ** 31 - 1; // the Park-Miller generator, as in db.test.ts
  const rnd = () => (s = (s * 7 ** 5) % M) / M;
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];

  const mem = kind === 'memory' ? subject.memory() : null;
  const idb = kind === 'idb' ? await subject.idb() : null;
  const readStored = async () => (mem ? new Map(mem.shared.data) : await idb!.readAll());

  const trace: Trace = {
    steps: [],
    stored: [],
    views: [[], []],
    status: [[], []],
    seen: [[], []],
    statusSeen: [[], []],
    notices: [[], []],
    results: [],
    flushes: [],
    final: { stored: '', views: [] },
  };

  // The channel bus: a message waits for its tab's `deliver` step.
  const inbox: unknown[][] = [[], []];
  const channels: BusChannel[] = [0, 1].map((me) => ({
    postMessage(m: unknown) {
      inbox[1 - me].push(structuredClone(m));
    },
    onmessage: null,
    close() {},
  }));
  const deliver = (me: number): number => {
    const q = inbox[me].splice(0);
    for (const m of q) channels[me].onmessage?.({ data: m });
    return q.length;
  };
  const hidden = [false, false];
  const names = ['A', 'B'];
  let ctxSeq = 0;

  const commands: Record<string, (cx: any, args: any) => unknown> = {
    bump(cx, a: { id: string }) {
      const rec = cx.root.ctx[a.id];
      if (!rec) throw new (subject.Conflict as new (m: string) => Error)('gone');
      rec.config.counter = (rec.config.counter ?? 0) + 1;
      return rec.config.counter;
    },
    lockIf(cx, a: { id: string; expectSeason: number }) {
      const rec = cx.root.ctx[a.id];
      if (!rec) throw new (subject.Conflict as new (m: string) => Error)('gone');
      if (rec.config.season !== a.expectSeason) throw new (subject.Conflict as new (m: string) => Error)('season changed');
      rec.config.notes = 'locked';
      return { locked: a.id };
    },
    // Changes things, then fails: the undo path.
    halfThenFail(cx, a: { id: string }) {
      const rec = cx.root.ctx[a.id];
      if (rec) rec.config.notes = 'half';
      cx.root.index.order = [...cx.root.index.order].reverse();
      cx.nextEpoch();
      throw new Error('half-done');
    },
    renamePlayer(cx, a: { pid: string; nickname: string }) {
      const p = cx.root.global.players.find((x: { id: string }) => x.id === a.pid);
      if (!p) throw new (subject.Conflict as new (m: string) => Error)('no such player');
      p.nickname = a.nickname;
      return p.nickname;
    },
  };
  // Derived fields kept in step after every change: it writes off the edit's path (like the host's
  // syncDerived) and sometimes assigns undefined.
  const finalize = (rec: any) => {
    const c = rec.config;
    if (!c) return;
    const teams = c.teams ?? [];
    if (c.teamCount !== teams.length) c.teamCount = teams.length;
    teams.forEach((t: { pos?: number }, i: number) => {
      if (t.pos !== i) t.pos = i;
    });
    if (c.notes === '') c.flag = undefined;
    else if (c.notes !== undefined && c.flag !== c.notes.length) c.flag = c.notes.length;
  };

  const tabs: SubjectTab[] = [];
  for (const me of [0, 1]) {
    const backend = mem ? mem.backend() : await idb!.backend();
    const tab = subject.open({
      backend,
      channel: channels[me],
      commands,
      finalize,
      defaultGlobal: () => ({ schema: 1, rev: 0, players: [] }),
      isHidden: () => hidden[me],
      onNotice: (n) => trace.notices[me].push(`${n.kind}|${n.key ?? ''}|${n.text}`),
      onContextDeleted: (id) => trace.notices[me].push(`deleted-cb|${id}`),
      tabId: names[me],
      onSnapshot: (c) => {
        const l = trace.seen[me];
        if (l[l.length - 1] !== c) l.push(c);
      },
      onStatus: (c) => trace.statusSeen[me].push(c),
    });
    await tab.ready;
    tabs.push(tab);
  }

  let cmdSeq = 0;
  const pendingCmds: Promise<void>[] = [];
  const cmd = (me: number, name: string, args: unknown, keys: string[], label: string) => {
    const n = ++cmdSeq;
    let p: Promise<unknown>;
    try {
      p = tabs[me].command(name, args, keys);
    } catch (e) {
      p = Promise.reject(e);
    }
    pendingCmds.push(
      p.then(
        (v) => {
          trace.results.push(`${n}|${label}|ok|${canonView(v)}`);
        },
        (e: { name?: string; message?: string }) => {
          trace.results.push(`${n}|${label}|err|${e?.name}|${e?.message}|${e instanceof subject.Conflict}`);
        },
      ),
    );
  };
  const ctxIds = (me: number): string[] => Object.keys(tabs[me].view().ctx).sort();
  const C = (id: string, ...p: unknown[]) => ['ctx', id, 'config', ...p];
  const O = subject.ops;

  async function settle() {
    for (let i = 0; i < 3; i++) {
      trace.flushes.push(`settle|${await tabs[0].flush()}|${await tabs[1].flush()}`);
      deliver(0);
      deliver(1);
      await ticks(4);
    }
    await Promise.all(pendingCmds.splice(0));
  }

  // Two contexts to start with.
  cmd(0, '$create', { record: { id: 'x', schema: 1, epoch: 0, rev: 0, config: { name: 'X', teams: [], codes: [] } } }, ['ctx:x'], 'create x');
  cmd(1, '$create', { record: { id: 'y', schema: 1, epoch: 0, rev: 0, config: { name: 'Y', teams: [] } } }, ['ctx:y'], 'create y');
  await settle();

  let teamSeq = 0;
  for (let step = 0; step < stepCount; step++) {
    const me = rnd() < 0.5 ? 0 : 1;
    const r = rnd();
    const ids = ctxIds(me);
    const id = ids.length ? pick(ids) : 'x';
    const teams: string[] = (tabs[me].view().ctx[id]?.config?.teams ?? []).map((t: { id: string }) => t.id);
    let label: string;
    if (mem && seed % 4 === 0 && step === stepCount - 8) {
      // What a newer build's first save leaves behind (as in db.test.ts): the tabs go read-only.
      const rec = mem.shared.data.get('ctx:x') as any;
      const index = mem.shared.data.get('index') as any;
      if (rec && index) {
        mem.shared.data.set('ctx:x', { ...rec, schema: 99, rev: rec.rev + 50 });
        mem.shared.data.set('index', { ...index, schema: 99, rev: index.rev + 50, ctx: { ...index.ctx, x: { epoch: rec.epoch, rev: rec.rev + 50 } } });
      }
      label = 'newer-build';
    } else if (r < 0.45) {
      const n = 1 + Math.floor(rnd() * 3);
      const ops: unknown[] = [];
      const parts: string[] = [];
      for (let k = 0; k < n; k++) {
        const q = rnd();
        if (q < 0.15) {
          ops.push(O.set(C(id, 'season'), Math.floor(rnd() * 4)));
          parts.push('season');
        } else if (q < 0.25) {
          ops.push(O.set(C(id, 'notes'), rnd() < 0.2 ? '' : rnd() < 0.2 ? undefined : `n${step}`));
          parts.push('notes');
        } else if (q < 0.4) {
          const tid = `t${teamSeq++}`;
          const after = teams.length && rnd() < 0.5 ? (rnd() < 0.3 ? null : { id: pick(teams) }) : undefined;
          ops.push(O.insert(C(id, 'teams'), { id: tid, name: names[me] }, after));
          parts.push('insert');
        } else if (q < 0.5 && teams.length) {
          ops.push(O.remove(C(id, 'teams', { id: pick(teams) })));
          parts.push('remove');
        } else if (q < 0.6 && teams.length) {
          ops.push(O.set(C(id, 'teams', { id: pick(teams) }, 'name'), `${names[me]}${step}`));
          parts.push('rename');
        } else if (q < 0.65 && teams.length) {
          ops.push(O.patch(C(id, 'teams', { id: pick(teams) }), { color: rnd() < 0.3 ? undefined : 'red', size: step }));
          parts.push('patch');
        } else if (q < 0.7 && teams.length > 1) {
          ops.push(O.move(C(id, 'teams', { id: pick(teams) }), rnd() < 0.3 ? null : { id: pick(teams) }));
          parts.push('move');
        } else if (q < 0.78) {
          ops.push(O.upsert(['global', 'players'], { id: `p${step % 5}` }, { id: `p${step % 5}`, nickname: `${names[me]}${step}` }));
          parts.push('upsert');
        } else if (q < 0.8) {
          ops.push(O.ensure(['global', 'players'], { id: `p${step % 6}` }, { id: `p${step % 6}`, nickname: 'first' }));
          parts.push('ensure');
        } else if (q < 0.85) {
          ops.push((rnd() < 0.5 ? O.addValue : O.removeValue)(C(id, 'codes'), pick(['FR', 'DE', 'NO'])));
          parts.push('codes');
        } else if (q < 0.88) {
          ops.push(O.set(C(id, 'teams', { id: 'nope' }, 'name'), 'x'));
          parts.push('miss');
        } else if (q < 0.9) {
          ops.push(O.set(C(id, 'deep', 'a', { id: 'z' }, 'b'), 1));
          parts.push('partial-miss');
        } else if (q < 0.92) {
          ops.push(O.set(['ctx', 'ghost', 'config', 'name'], 'g'));
          parts.push('ghost');
        } else if (q < 0.94) {
          ops.push(O.set(C(id, 'fn'), () => 1));
          parts.push('not-plain');
        } else {
          ops.push(O.set(C(id, 'pings', 'overrides', `p${step % 3}`), rnd() < 0.5));
          parts.push('pings');
        }
      }
      tabs[me].edit(ops, { label: `s${step}` });
      label = `edit ${names[me]} ${id} ${parts.join(',')}`;
    } else if (r < 0.6) {
      const c = rnd();
      if (c < 0.3) {
        cmd(me, 'bump', { id }, [`ctx:${id}`], `bump ${id}`);
        label = `bump ${names[me]} ${id}`;
      } else if (c < 0.5) {
        const expectSeason = tabs[me].view().ctx[id]?.config?.season ?? 0;
        cmd(me, 'lockIf', { id, expectSeason }, [`ctx:${id}`], `lockIf ${id}`);
        label = `lockIf ${names[me]} ${id}`;
      } else if (c < 0.6) {
        cmd(me, 'halfThenFail', { id }, [`ctx:${id}`], `half ${id}`);
        label = `half ${names[me]} ${id}`;
      } else if (c < 0.7) {
        cmd(me, 'renamePlayer', { pid: `p${step % 5}`, nickname: `r${step}` }, ['global'], 'renamePlayer');
        label = `renamePlayer ${names[me]}`;
      } else if (c < 0.82) {
        const nid = `z${ctxSeq++}`;
        const after = rnd() < 0.5 ? null : undefined;
        cmd(
          me,
          '$create',
          { record: { id: nid, schema: 1, epoch: 0, rev: 0, config: { name: nid.toUpperCase(), teams: [] } }, after },
          [`ctx:${nid}`],
          `create ${nid}`,
        );
        label = `create ${names[me]} ${nid}`;
      } else if (c < 0.9) {
        cmd(me, '$delete', { id }, [`ctx:${id}`], `delete ${id}`);
        label = `delete ${names[me]} ${id}`;
      } else if (c < 0.97) {
        const record = { id, schema: 1, epoch: 0, rev: 0, config: { name: `${id} restored`, teams: [{ id: `t${teamSeq++}` }], season: 2 } };
        cmd(me, '$replace', { record }, [`ctx:${id}`], `replace ${id}`);
        label = `replace ${names[me]} ${id}`;
      } else {
        cmd(me, 'bump', { id, fn: () => 1 }, [`ctx:${id}`], 'bump not-plain');
        label = `bump-not-plain ${names[me]}`;
      }
    } else if (r < 0.68) {
      trace.flushes.push(`flush ${names[me]}|${await tabs[me].flush()}`);
      label = `flush ${names[me]}`;
    } else if (r < 0.76) {
      label = `deliver ${names[me]} ${deliver(me)}`;
    } else if (r < 0.8) {
      hidden[me] = !hidden[me];
      label = `${hidden[me] ? 'hide' : 'show'} ${names[me]}`;
    } else if (r < 0.85) {
      await tabs[me].checkFreshness();
      label = `fresh ${names[me]}`;
    } else if (r < 0.88 && mem) {
      mem.shared.failNext = rnd() < 0.6 ? Object.assign(new Error('full'), { name: 'QuotaExceededError' }) : new Error('boom');
      label = `failNext ${(mem.shared.failNext as Error).name}`;
    } else if (r < 0.9) {
      await advance(3e3); // past the first retry (2 s)
      label = 'advance';
    } else {
      await ticks(1 + Math.floor(rnd() * 6));
      label = 'ticks';
    }
    if (rnd() < 0.5) await ticks(1 + Math.floor(rnd() * 3));
    trace.steps.push(label);
    if (mem) trace.stored.push(storedDigest(new Map(mem.shared.data)));
    for (const t of [0, 1]) {
      trace.views[t].push(canonView(tabs[t].view()));
      trace.status[t].push(canonView(tabs[t].status()));
    }
  }

  // Let everything land: show both tabs, deliver, catch up, retry anything blocked.
  hidden[0] = hidden[1] = false;
  if (mem) mem.shared.failNext = undefined;
  await advance(60_000);
  await settle();
  for (const t of tabs) await t.checkFreshness();
  await settle();
  trace.final = { stored: storedDigest(await readStored()), views: tabs.map((t) => canonView(t.view())) };
  for (const t of tabs) t.close();
  return trace;
}

/**
 * One scenario as the goldens were recorded: setTimeout, clearTimeout and Date faked (Date at 0),
 * time advanced only by the scenario's own `advance` steps; setImmediate and microtasks real.
 */
export async function runRecorded(subject: Subject, seed: number, kind: 'memory' | 'idb'): Promise<Trace> {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(0);
  try {
    return await runScenario(subject, seed, kind, async (ms) => {
      vi.advanceTimersByTime(ms);
      await ticks(4);
    });
  } finally {
    vi.useRealTimers();
  }
}
