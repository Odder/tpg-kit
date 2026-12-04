// The host storage stack's equivalence cases: what host-persist, host-model and host-migrate
// read and write, played on a platform the case installs (fake-indexeddb and a Map-backed
// localStorage, golden.test-utils), with ids, randomness, time and the time zone pinned.
//
// host.golden.test.ts plays them and compares with __fixtures__/host-goldens.json, their recorded
// outputs. Each case's lines are its calls and
// what they returned or threw, the console, and then everything stored: every IndexedDB database,
// its stores and records in key order, and localStorage in insertion order.
//
// The fixtures are synthetic (D24): the names are player-a style.
//
// A round locked here names the engine that scored it (D50: `scoredBy`). The cases take it off the
// contexts they write and keep it aside in `stamps`, so the golden doesn't change with the engine's
// version, and host.golden.test.ts checks each is this engine.

import type * as HostDb from '@tpg-kit/host-db';
import { capturingConsole, clearPlatform, installPlatform, type Backend, type Platform, seeded } from '../golden.test-utils';
import type * as Migrate from './host-migrate';
import type * as Model from './host-model';
import type * as Persist from './host-persist';
import type * as Read from './host-read';

/** The modules a case plays on: the package's, or a reference implementation's (whose host-persist has readKvState). */
export interface HostApi {
  persist: typeof Persist & Pick<typeof Read, 'readKvState'>;
  model: typeof Model;
  migrate: typeof Migrate;
  db: Pick<typeof HostDb, 'openIdbBackend' | 'memoryBackend'>;
}

/** A fresh copy of the modules, imported after the case's platform is installed. */
export type LoadHost = () => Promise<HostApi>;

// Loose shapes: the cases build old-shaped data the types don't describe (v1 records, stray keys).
// biome-ignore lint/suspicious/noExplicitAny: the cases' data is untyped on purpose
type Any = any;

export interface HostCase {
  name: string;
  /** The storage the case runs on (golden.test-utils' platforms). Default `idb`. */
  platform?: Backend;
  /** localStorage.setItem throws for these keys (a full quota). */
  failKeys?: string[];
  run(api: HostApi, t: Steps): Promise<void>;
}

/** What a case's `run` writes its lines with. */
export interface Steps {
  p: Platform;
  /** A value, as text. */
  out(label: string, value: unknown): void;
  /** Await `fn`: its value, or what it threw. */
  call(label: string, fn: () => unknown): Promise<unknown>;
  /** Everything stored right now. */
  dump(label: string): Promise<void>;
  /** Put records into the v1 store (`tpg-kv`, store `kv`) as v1 wrote them. */
  writeV1(records: Record<string, unknown>): Promise<void>;
  /** localStorage.setItem, JSON-encoded unless `raw`. */
  ls(key: string, value: unknown, raw?: boolean): void;
}

// ── Values as text ──────────────────────────────────────────────────────────

/**
 * Each round a case wrote with an engine stamp (D50), in order: which round, whether it was locked, and the
 * engine; and each locked round written without one, its engine undefined (a stamp on the wrong round, or
 * none on a locked one, shows).
 */
export const stamps: { round: string; locked: boolean; engine: unknown }[] = [];

/** `c` with its rounds' engine stamps taken off (into `stamps`), everything else as it is, in its order. */
function unstamped(c: Any): Any {
  return {
    ...c,
    rounds: c.rounds.map((round: Any) => {
      const locked = round.status === 'locked';
      if (!('scoredBy' in round)) {
        if (locked) stamps.push({ round: round.id, locked, engine: undefined });
        return round;
      }
      const { scoredBy, ...rest } = round;
      stamps.push({ round: round.id, locked, engine: scoredBy });
      return rest;
    }),
  };
}

/**
 * An exact, readable text for a value: numbers as JavaScript prints them (which round-trips; -0
 * kept), strings quoted, objects in their own key order with keys holding undefined written out,
 * holes in arrays marked, Maps and Sets in their order, an Error by name and message.
 */
export function show(v: unknown): string {
  if (v === undefined) return 'undefined';
  if (v === null) return 'null';
  if (typeof v === 'number') return Object.is(v, -0) ? '-0' : String(v);
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'boolean' || typeof v === 'bigint') return String(v);
  if (typeof v === 'function') return `[function ${v.name}]`;
  if (typeof v === 'symbol') return v.toString();
  if (Array.isArray(v)) return `[${Array.from({ length: v.length }, (_, i) => (i in v ? show(v[i]) : '<hole>')).join(',')}]`;
  if (v instanceof Map) return `Map{${[...v].map(([k, x]) => `${show(k)}=>${show(x)}`).join(',')}}`;
  if (v instanceof Set) return `Set{${[...v].map(show).join(',')}}`;
  if (v instanceof Error) return `${v.name}(${JSON.stringify(v.message)})`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .map((k) => `${JSON.stringify(k)}:${show(o[k])}`)
    .join(',')}}`;
}

async function dumpIdb(factory: IDBFactory | null): Promise<string[]> {
  if (!factory) return ['idb: none'];
  const out: string[] = [];
  const dbs = (await factory.databases()).map((d) => String(d.name)).sort();
  for (const name of dbs) {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = factory.open(name);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    out.push(`idb ${JSON.stringify(name)} v${db.version}`);
    for (const storeName of [...db.objectStoreNames]) {
      const store = db.transaction(storeName, 'readonly').objectStore(storeName);
      out.push(`  store ${JSON.stringify(storeName)} keyPath=${show(store.keyPath)} auto=${store.autoIncrement} indexes=${show([...store.indexNames])}`);
      const rows = await new Promise<string[]>((resolve, reject) => {
        const acc: string[] = [];
        const req = store.openCursor();
        req.onsuccess = () => {
          const cur = req.result;
          if (!cur) return resolve(acc);
          acc.push(`    ${show(cur.key)} = ${show(cur.value)}`);
          cur.continue();
        };
        req.onerror = () => reject(req.error);
      });
      out.push(...rows);
    }
    db.close();
  }
  return out;
}

async function dumpAll(p: Platform): Promise<string[]> {
  const local = p.storage ? [...p.storage.map].map(([k, v]) => `  ${JSON.stringify(k)} = ${JSON.stringify(v)}`) : [];
  return [...(await dumpIdb(p.factory)), p.storage ? `localStorage (${p.storage.map.size})` : 'localStorage: none', ...local];
}

// ── Pinned ids and time zone ────────────────────────────────────────────────

/** crypto.randomUUID as a counter, so every minted id repeats. Returns the restore. */
function countUuids(): () => void {
  const c = globalThis.crypto as Crypto & { randomUUID: () => string };
  let n = 0;
  Object.defineProperty(c, 'randomUUID', {
    configurable: true,
    writable: true,
    value: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
  });
  return () => {
    delete (c as { randomUUID?: unknown }).randomUUID;
  };
}

/** Play one case: its lines, then everything stored. */
export async function playHost(c: HostCase, load: LoadHost): Promise<string[]> {
  const lines: string[] = [];
  const tz = process.env.TZ;
  process.env.TZ = 'UTC';
  const p = installPlatform(c.platform ?? 'idb', c.failKeys ? (k) => c.failKeys?.includes(k) ?? false : undefined);
  const restoreUuid = countUuids();
  const steps: Steps = {
    p,
    out: (label, value) => {
      lines.push(`${label} = ${show(value)}`);
    },
    call: async (label, fn) => {
      try {
        const value = await fn();
        lines.push(`${label} -> ${show(value)}`);
        return value;
      } catch (e) {
        lines.push(`${label} throws ${e instanceof Error ? `${e.name}: ${e.message}` : show(e)}`);
        return undefined;
      }
    },
    dump: async (label) => {
      lines.push(`-- ${label}`, ...(await dumpAll(p)));
    },
    writeV1: async (records) => {
      const factory = p.factory as IDBFactory;
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const r = factory.open('tpg-kv', 1);
        r.onupgradeneeded = () => {
          if (!r.result.objectStoreNames.contains('kv')) r.result.createObjectStore('kv');
        };
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('kv', 'readwrite');
        for (const [k, v] of Object.entries(records)) tx.objectStore('kv').put(v, k);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    },
    ls: (key, value, raw = false) => {
      p.storage?.setItem(key, raw ? String(value) : JSON.stringify(value));
    },
  };
  try {
    await seeded(7, 1000, async () => {
      const api = await load();
      const { log } = await capturingConsole(() => c.run(api, steps));
      for (const l of log) lines.push(`console ${l}`);
    });
    lines.push('-- stored at the end', ...(await dumpAll(p)));
    return lines;
  } finally {
    restoreUuid();
    clearPlatform();
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
  }
}

// ── Failing stores and a pinned clock (the strict read's and the recovery's cases) ──

/** An IndexedDB whose every open fails (`error`) or is blocked by another tab (`blocked`). */
function failingFactory(mode: 'error' | 'blocked'): IDBFactory {
  const open = () => {
    const req: Any = { result: undefined, error: mode === 'error' ? Object.assign(new Error('open failed'), { name: 'UnknownError' }) : null };
    setTimeout(() => (mode === 'error' ? req.onerror?.({}) : req.onblocked?.({})), 0);
    return req;
  };
  return { open } as unknown as IDBFactory;
}

/** A v1 store database, `tpg-kv` at version 1, without its `kv` store. */
function storelessV1(factory: IDBFactory): Promise<void> {
  return new Promise((resolve, reject) => {
    const r = factory.open('tpg-kv', 1);
    r.onsuccess = () => {
      r.result.close();
      resolve();
    };
    r.onerror = () => reject(r.error);
  });
}

/** Run `fn` with Date.now fixed at `ms` (playHost's clock otherwise steps on every call). */
async function atTime<T>(ms: number, fn: () => Promise<T>): Promise<T> {
  const stepping = Date.now;
  Date.now = () => ms;
  try {
    return await fn();
  } finally {
    Date.now = stepping;
  }
}

const DAYS_30 = 30 * 24 * 60 * 60 * 1000;

// ── Synthetic data ──────────────────────────────────────────────────────────

const gen = (area: string): Any => ({
  area,
  countryCodes: [],
  customGeoJson: '',
  customGeoJsonName: '',
  targetMode: 'point',
  targetCount: 1,
  minSeparationKm: 0,
  maxSeparationKm: 0,
  samplingMode: 'area',
  excludedRegions: [],
  regionWeights: [],
  exclusions: [],
});

const msg = (id: string, playerId: string, lat: number, lng = 1): Any => ({
  id,
  fingerprint: `fp-${id}`,
  username: playerId,
  timestamp: 't',
  body: '',
  imageUrls: [],
  hasImageIndicator: false,
  entries: [{ player: playerId, playerId, coord: { lat, lng }, rawCoord: '', sourceLine: `${lat}, ${lng}`, viaMention: false }],
  excluded: false,
  reviewed: true,
  source: 'thread',
});

/** A submission the scoring counts: it has coordinates and a photo. */
const sub = (id: string, playerId: string, lat: number, lng: number): Any => ({ ...msg(id, playerId, lat, lng), hasImageIndicator: true });

const round = (id: string, status: 'active' | 'locked', thread: Any[], target: string, over: Any = {}): Any => ({
  id,
  index: 1,
  status,
  snapshot: {
    generation: gen('land'),
    generatorId: 'legacy',
    targets: [{ input: target, lineEndInput: '' }],
    targetMode: 'point',
    circleRadius: 500,
    scoring: { scorer: 'closest', dedupe: 'last' },
    threadMessages: thread,
    teams: [],
  },
  ...over,
});

/** A v1 context record (with its generation buffer and live bundle). */
function v1Ctx(id: string, over: Any = {}): Any {
  return {
    id,
    name: `Context ${id}`,
    generation: gen('land'),
    message: {
      template: 't',
      targetLine: 'l',
      coordPrecision: 6,
      seededDefaults: true,
      announcements: [{ id: 'a1', name: 'A', template: 't', targetLine: 'l', resultLine: 'r' }],
    },
    scoring: { scorer: 'closest', dedupe: 'last' },
    targets: [{ input: `${id}-record-target`, lineEndInput: '' }],
    targetMode: 'point',
    circleRadius: 500,
    threadMessages: [],
    teams: [],
    rounds: [round(`${id}-r1`, 'active', [], `${id}-stale-snapshot`)],
    currentRoundId: `${id}-r1`,
    ...over,
  };
}

/** A pre-IndexedDB competition, with synthetic names. */
function seedLegacy(t: Steps): Any {
  const ctx = {
    id: 'ctx-1',
    name: 'Season 3',
    generation: { area: 'land', countryCodes: [], customGeoJson: '', exclusions: [] },
    message: { template: 't', targetLine: 'l', coordPrecision: 5 },
    scoring: { scorer: 'closest', dedupe: 'last', formula: { terms: [] }, ties: { mode: 'standard', tolerance: 0, unit: 'km' } },
    rounds: [{ id: 'r1', index: 1, status: 'locked', snapshot: { targets: [], threadMessages: [], teams: [] } }],
    currentRoundId: 'r1',
  };
  t.ls('tpg_host_configs', [ctx]);
  t.ls('tpg_host_active_config', 'ctx-1', true);
  t.ls('tpg_host_working', { ...ctx });
  t.ls('tpg_host_round_targets', [{ coord: { lat: 1, lng: 2 } }]);
  t.ls('tpg_host_thread', [{ id: 'm1', fingerprint: 'f1', entries: [] }]);
  t.ls('tpg_host_roster', ['player-a', 'player-b']);
  t.ls('tpg_host_teams', [{ id: 't1', name: 'player-a', members: ['player-a', 'player-b'] }]);
  t.ls('tpg_host_reviews', { f1: { reviewed: true, excluded: false, entries: null, at: 1 } });
  t.ls('tpg_host_viewing', 'r1', true);
  t.ls('tpg_host_export_format', { header: 'h', row: 'r' });
  t.ls('tpg_host_export_saved', [{ id: 'e1', name: 'Sheet', format: { header: 'h', row: 'r' } }, { id: 'bad' }]);
  t.ls('tpg_host_formulas', [
    { id: 'f1', name: 'Mine', formula: { terms: [] } },
    { id: 'f2', name: 'Broken' },
  ]);
  return ctx;
}

const PLAYERS: Any[] = [
  { id: 'p-a', nickname: 'player-a' },
  { id: 'p-b', username: 'player-b' },
  { id: 'p-c', nickname: 'player-c', aliases: ['pc'] },
];

const solo = (id: string, name: string): Any => ({ id: `t-${id}`, name, memberIds: [id] });

/** A stored context with three players and a round of submissions, scored on the default formula. */
function scoredContext(api: HostApi, over: Any = {}): Any {
  const base = api.persist.defaultContext('Context S');
  const c: Any = api.model.toStored({
    ...base,
    id: 'ctx-s',
    teams: [solo('p-a', 'player-a'), solo('p-b', 'player-b'), solo('p-c', 'player-c')],
    targets: [{ input: '10, 20', lineEndInput: '' }],
    threadMessages: [sub('m-a', 'p-a', 10.1, 20.1), sub('m-b', 'p-b', 12, 22), sub('m-c', 'p-c', 10, 25), msg('m-x', 'p-a', 0, 0)],
    ...over,
  });
  return c;
}

// ── The cases ───────────────────────────────────────────────────────────────

export function hostCases(): HostCase[] {
  return [
    // ── host-persist: the v1 stores ──
    {
      name: 'persist: a fresh browser on IndexedDB gets the placeholder and only the migrated mark',
      run: async (api, t) => {
        await t.call('loadHostState', () => api.persist.loadHostState());
        await t.call('loadHostState again', () => api.persist.loadHostState());
        t.out('v1UsesLegacyLocalStorage', api.persist.v1UsesLegacyLocalStorage());
      },
    },
    {
      name: 'persist: a fresh browser with localStorage only, written and read back',
      platform: 'local',
      run: async (api, t) => {
        const s = (await t.call('loadHostState', () => api.persist.loadHostState())) as Any;
        await t.call('writeKvState', () => api.persist.writeKvState(s));
        await t.dump('after writeKvState');
        await t.call('readV1KvState', () => api.persist.readV1KvState());
        await t.call('readKvState', () => api.persist.readKvState());
      },
    },
    {
      name: 'persist: no storage at all (memory)',
      platform: 'memory',
      run: async (api, t) => {
        const s = (await t.call('loadHostState', () => api.persist.loadHostState())) as Any;
        await t.call('writeKvState', () => api.persist.writeKvState({ ...s, viewing: 'v', freshPlaceholderId: null }));
        await t.call('readKvState', () => api.persist.readKvState());
        await t.call('readV1State', () => api.persist.readV1State());
        t.out('legacyLocalStorageRaw', api.persist.legacyLocalStorageRaw());
      },
    },
    {
      name: 'persist: legacy localStorage moves into the KV store, then the legacy keys go',
      run: async (api, t) => {
        seedLegacy(t);
        t.out('v1UsesLegacyLocalStorage before', api.persist.v1UsesLegacyLocalStorage());
        t.out('legacyLocalStorageRaw', api.persist.legacyLocalStorageRaw());
        await t.call('loadHostState', () => api.persist.loadHostState());
        await t.dump('after the first load');
        t.out('v1UsesLegacyLocalStorage after', api.persist.v1UsesLegacyLocalStorage());
        await t.call('loadHostState again', () => api.persist.loadHostState());
      },
    },
    {
      name: 'persist: legacy data stays when a KV write fails (localStorage only, a full quota)',
      platform: 'local',
      failKeys: ['tpg_host:thread'],
      run: async (api, t) => {
        seedLegacy(t);
        await t.call('loadHostState', () => api.persist.loadHostState());
        await t.dump('after the failed move');
        await t.call('loadHostState retries', () => api.persist.loadHostState());
      },
    },
    {
      name: 'persist: legacy reader, odd values (JSON active id, bad JSON, roster without teams)',
      run: async (api, t) => {
        t.ls('tpg_host_configs', [v1Ctx('A'), v1Ctx('B', { scoring: { scorer: 'closest', dedupe: 'last', rules: [] } })]);
        t.ls('tpg_host_active_config', 'B');
        t.ls('tpg_host_working', 'not an object');
        t.ls('tpg_host_thread', '{not json', true);
        t.ls('tpg_host_roster', ['player-a', 'player-b']);
        t.ls('tpg_host_viewing', '', true);
        t.ls('tpg_host_reviews', 'nope');
        t.ls('tpg_host_export_format', { header: 1, row: 'r' });
        await t.call('readLegacyState', () => api.persist.readLegacyState());
        await t.call('readV1State', () => api.persist.readV1State());
        t.ls('tpg_host_idb_migrated', '1', true);
        t.out('v1UsesLegacyLocalStorage once marked', api.persist.v1UsesLegacyLocalStorage());
      },
    },
    {
      name: 'persist: writeKvState writes every record, and removes viewing and fresh when unset',
      run: async (api, t) => {
        const base = (await t.call('loadHostState', () => api.persist.loadHostState())) as Any;
        const a = { ...api.persist.defaultContext('A'), id: 'a' };
        const b = { ...api.persist.defaultContext('B'), id: 'b' };
        await t.call('writeKvState with viewing and fresh', () =>
          api.persist.writeKvState({
            ...base,
            configs: [a, b],
            activeId: 'b',
            working: { ...b },
            viewing: 'r-1',
            freshPlaceholderId: 'a',
            teams: [solo('p-a', 'player-a')],
            players: PLAYERS,
          }),
        );
        await t.dump('with viewing and fresh');
        await t.call('readV1KvState', () => api.persist.readV1KvState());
        await t.call('writeKvState without them', () =>
          api.persist.writeKvState({ ...base, configs: [a], activeId: 'a', working: { ...a }, viewing: null, freshPlaceholderId: null }),
        );
      },
    },
    {
      name: 'persist: the KV reader orders by ctx-order, appends orphans, drops records without an id',
      run: async (api, t) => {
        await t.writeV1({
          'tpg_host:ctx-order': ['b', 'missing', 'a'],
          'tpg_host:ctx:a': v1Ctx('a'),
          'tpg_host:ctx:b': v1Ctx('b', { firstRoundNumber: 326 }),
          'tpg_host:ctx:orphan': v1Ctx('orphan'),
          'tpg_host:ctx:no-id': { name: 'no id' },
          'tpg_host:active': 'orphan',
          'tpg_host:working': v1Ctx('orphan', { season: 5 }),
          'tpg_host:fresh': 'a',
          'other:key': 'not ours',
        });
        await t.call('readV1KvState', () => api.persist.readV1KvState());
        await t.call('readV1KvState from a given source', () =>
          api.persist.readV1KvState(
            new Map<string, unknown>([
              ['tpg_host:ctx:x', v1Ctx('x')],
              ['tpg_host:fresh', 'x'],
            ]),
          ),
        );
      },
    },
    {
      name: 'persist: a working blob for another context rejects the whole live workspace',
      run: async (api, t) => {
        await t.writeV1({
          'tpg_host:ctx-order': ['a', 'b'],
          'tpg_host:ctx:a': v1Ctx('a', { teams: [solo('p-a', 'player-a')], exportFormat: { header: 'A header', row: 'r' } }),
          'tpg_host:ctx:b': v1Ctx('b'),
          'tpg_host:active': 'a',
          'tpg_host:working': v1Ctx('b'),
          'tpg_host:teams': [solo('p-b', 'player-b')],
          'tpg_host:thread': [msg('msg-b', 'p-b', 3)],
          'tpg_host:round-targets': [{ coord: { lat: 1, lng: 2 } }],
          'tpg_host:export-format': { header: 'B header', row: 'r' },
          'tpg_host:viewing': 'b-r1',
          'tpg_host:players': PLAYERS,
        });
        await t.call('readV1KvState', () => api.persist.readV1KvState());
      },
    },
    {
      name: 'persist: a working blob for the active context keeps the live workspace',
      run: async (api, t) => {
        await t.writeV1({
          'tpg_host:ctx-order': ['a'],
          'tpg_host:ctx:a': v1Ctx('a'),
          'tpg_host:active': 'a',
          'tpg_host:working': v1Ctx('a', { season: 2 }),
          'tpg_host:teams': [{ id: 't-old', members: ['player-a', 'player-b'] }],
          'tpg_host:thread': [msg('m1', 'player-a', 3)],
          'tpg_host:viewing': 'a-r1',
          'tpg_host:reviews': { 'a-r1␟fp-m1': { reviewed: true, excluded: false, entries: null, at: 1 } },
          'tpg_host:export-saved': [{ id: 'e1', name: 'Sheet', format: { header: 'h', row: 'r' } }],
          'tpg_host:formulas': [{ id: 'f1', name: 'Mine', formula: { terms: [] } }],
        });
        await t.call('readV1KvState', () => api.persist.readV1KvState());
      },
    },
    {
      name: 'persist: normalizeConfig on old shapes (planned rounds, ids, numbering, formula, generators, templates)',
      run: async (api, t) => {
        const snap = { targets: [], threadMessages: [], teams: [] };
        const r = (o: Any) => ({ id: 'r', index: 1, status: 'active', snapshot: snap, ...o });
        const n = (label: string, c: Any) => t.call(label, () => api.persist.normalizeConfig(c));
        await n('planned rounds and roundEnd', {
          ...api.persist.defaultContext('X'),
          rounds: [r({ id: 'r1', status: 'locked', index: 3 }), r({ id: 'r2', index: 9 }), r({ id: 'r3', status: 'planned', roundEnd: '2030-06-01T18:00' })],
          currentRoundId: 'r2',
        });
        await n('duplicate, empty and missing ids', {
          ...api.persist.defaultContext('X'),
          rounds: [r({ id: 'a', status: 'locked' }), r({ id: 'dup' }), r({ id: 'dup' }), r({ id: '' }), r({ id: undefined }), r({ id: ' a ' })],
          currentRoundId: 'dup',
        });
        await n('a current id that matches nothing', {
          ...api.persist.defaultContext('X'),
          rounds: [r({ id: 'a', status: 'locked' }), r({ id: 'b', status: 'locked' })],
          currentRoundId: 'gone',
        });
        await n('firstRoundNumber, good and bad', {
          ...api.persist.defaultContext('X'),
          firstRoundNumber: 326.7,
          rounds: [r({ id: 'a' }), r({ id: 'b' })],
          currentRoundId: 'a',
        });
        await n('firstRoundNumber garbage', { ...api.persist.defaultContext('X'), firstRoundNumber: -5, rounds: [r({ id: 'a' })], currentRoundId: 'a' });
        const withEnd = api.persist.defaultContext('X');
        await n('message.roundEnd into the current round', {
          ...withEnd,
          message: { ...withEnd.message, roundEnd: '2030-01-02T12:00' },
          rounds: [r({ id: 'cur' }), r({ id: 'next', endTime: '2030-01-09T12:00' })],
          currentRoundId: 'cur',
        });
        await n('rules but no formula, no ties', {
          ...api.persist.defaultContext('X'),
          scoring: { scorer: 'closest', dedupe: 'last', rules: [{ type: 'placement', place: 1, points: 3 }] },
        });
        const pre: Any = { ...api.persist.defaultContext('Old'), id: 'old' };
        delete pre.generators;
        delete pre.selectedGeneratorId;
        await n('no generator library', pre);
        await n('no generator library and no generation', { ...pre, generation: undefined });
        await n('a dangling selection and an invalid entry', {
          ...api.persist.defaultContext('X'),
          selectedGeneratorId: 'gone',
          generators: [{ id: 'g1', name: 'One', settings: gen('world') }, { id: 3, name: 'bad' }, null],
        });
        const m = api.persist.defaultMessage();
        await n('templates before the defaults shipped', { ...api.persist.defaultContext('X'), message: { ...m, seededDefaults: false, announcements: [] } });
        await n('a customized reminder counts', {
          ...api.persist.defaultContext('X'),
          message: {
            ...m,
            seededDefaults: undefined,
            announcements: [{ id: 'x', name: 'Mine', template: 'Waiting on {missing}', targetLine: 'l', resultLine: 'r' }],
          },
        });
        await n('no message at all', { ...api.persist.defaultContext('X'), message: undefined });
      },
    },
    {
      name: 'persist: the defaults',
      run: async (api, t) => {
        t.out('defaultContext', api.persist.defaultContext('Context D'));
        t.out('defaultGeneration', api.persist.defaultGeneration({ area: 'countries', countryCodes: ['NO'] }));
        t.out('defaultMessage', api.persist.defaultMessage({ coordPrecision: 4 }));
        t.out('defaultScoring', api.persist.defaultScoring());
        t.out('defaultScoring from rules', api.persist.defaultScoring({ rules: [{ type: 'placement', place: 1, points: 5 }] as Any }));
        t.out('announcements', [
          api.persist.defaultAnnouncement(),
          api.persist.reminderAnnouncement('R'),
          api.persist.resultsAnnouncement(),
          api.persist.blankAnnouncement(),
        ]);
        t.out('templates', [
          api.persist.DEFAULT_TEMPLATE,
          api.persist.DEFAULT_TARGET_LINE,
          api.persist.DEFAULT_LINE_TARGET_LINE,
          api.persist.DEFAULT_RESULT_LINE,
          api.persist.DEFAULT_RESULTS_TEMPLATE,
          api.persist.DEFAULT_REMINDER_TEMPLATE,
        ]);
        t.out('HK', { ...api.persist.HK, ctx: api.persist.HK.ctx('x') });
        t.out(
          'reindexRounds',
          api.persist.reindexRounds(
            [
              { id: 'a', index: 7, status: 'locked' },
              { id: 'b', index: 1, status: 'active' },
              { id: 'c', index: 8, status: 'active' },
            ] as Any,
            5,
          ),
        );
        t.out(
          'sanitizeFirstRoundNumber',
          [1, 0, -1, 2.9, Number.NaN, '3', null, 1e3].map((v) => api.persist.sanitizeFirstRoundNumber(v)),
        );
        const c = api.persist.defaultContext('C');
        const copy = api.persist.cloneConfig(c);
        t.out('cloneConfig is a copy', copy !== c && JSON.stringify(copy) === JSON.stringify(c));
        t.out('uid', [api.persist.uid(), api.persist.uid()]);
      },
    },
    {
      name: 'persist: readKvState once the host database owns the data',
      run: async (api, t) => {
        await t.writeV1({
          'tpg_host:ctx-order': ['A', 'B'],
          'tpg_host:ctx:A': v1Ctx('A'),
          'tpg_host:ctx:B': v1Ctx('B', { season: 4 }),
          'tpg_host:active': 'A',
          'tpg_host:working': v1Ctx('A'),
        });
        await t.call('readKvState before the move (v1)', () => api.persist.readKvState());
        const backend = (await api.db.openIdbBackend(t.p.factory as IDBFactory)) as HostDb.Backend;
        await t.call('migrateIfNeeded', () => api.migrate.migrateIfNeeded(backend, { graceMs: 0 }));
        backend.close();
        await t.call('readKvState after the move (the host database, older shape)', () => api.persist.readKvState());
      },
    },
    {
      name: 'persist: readKvState with the marker set but no host database yet reads v1',
      run: async (api, t) => {
        await t.writeV1({ 'tpg_host:ctx:A': v1Ctx('A'), 'tpg_host:active': 'A' });
        t.ls('tpg_host_v2', '1', true);
        await t.call('readStoredConfigs', () => api.migrate.readStoredConfigs());
        await t.call('readKvState', () => api.persist.readKvState());
      },
    },

    // ── host-migrate: v1 → the host database ──
    {
      name: 'migrate: every context in order, and the global data',
      run: async (api, t) => {
        t.ls('tpg_host_idb_migrated', '1', true);
        await t.writeV1({
          'tpg_host:ctx:A': v1Ctx('A'),
          'tpg_host:ctx:B': v1Ctx('B', { season: 4 }),
          'tpg_host:ctx-order': ['B', 'A'],
          'tpg_host:active': 'A',
          'tpg_host:working': v1Ctx('A'),
          'tpg_host:players': [{ id: 'p1', nickname: 'player-a' }],
          'tpg_host:formulas': [{ id: 'f1', name: 'Mine', formula: { terms: [] } }],
          'tpg_host:export-saved': [{ id: 'e1', name: 'Sheet', format: { header: 'h', row: 'r' } }],
        });
        t.out('markerSet before', api.migrate.markerSet());
        const backend = (await api.db.openIdbBackend(t.p.factory as IDBFactory)) as HostDb.Backend;
        await t.call('migrateIfNeeded', () => api.migrate.migrateIfNeeded(backend, { graceMs: 0 }));
        await t.call('migrateIfNeeded again', () => api.migrate.migrateIfNeeded(backend, { graceMs: 0 }));
        backend.close();
        t.out('markerSet after', api.migrate.markerSet());
        await t.call('readStoredConfigs', () => api.migrate.readStoredConfigs());
      },
    },
    {
      name: 'migrate: the active context gets working, the live slots and its tagged card',
      run: async (api, t) => {
        t.ls('tpg_host_idb_migrated', '1', true);
        t.ls('tpg_host_targets', [{ id: 'x', input: 'CARD 1, 2', lineEndInput: '' }, { input: 'second' }]);
        t.ls('tpg_host_target_mode', { mode: 'circle', circleRadius: 777 });
        t.ls('tpg_host_targets_owner', { ctx: 'A', round: 'A-r1' });
        await t.writeV1({
          'tpg_host:ctx:A': v1Ctx('A'),
          'tpg_host:ctx-order': ['A'],
          'tpg_host:active': 'A',
          'tpg_host:working': v1Ctx('A', { season: 9, discordThreadUrl: 'https://example.invalid/live' }),
          'tpg_host:thread': [msg('m1', 'p1', 5)],
          'tpg_host:teams': [{ id: 't1', memberIds: ['p1'] }],
          'tpg_host:players': [{ id: 'p1', nickname: 'player-a' }],
          'tpg_host:export-format': { header: 'live h', row: 'live r' },
          'tpg_host:reviews': {
            'A-r1␟fp-m1': { reviewed: true, excluded: false, entries: null, at: 1 },
            '␟fp-loose': { reviewed: false, excluded: true, entries: null, at: 2 },
            'other-round␟fp': { reviewed: true, excluded: false, entries: null, at: 1 },
          },
        });
        t.out('readV1Card', api.migrate.readV1Card());
        const backend = (await api.db.openIdbBackend(t.p.factory as IDBFactory)) as HostDb.Backend;
        await t.call('migrateIfNeeded', () => api.migrate.migrateIfNeeded(backend, { graceMs: 0 }));
        backend.close();
      },
    },
    {
      name: 'migrate: an untagged card, and one tagged for another context, are ignored',
      run: async (api, t) => {
        t.ls('tpg_host_idb_migrated', '1', true);
        t.ls('tpg_host_targets', [{ input: 'FROM ANOTHER TAB', lineEndInput: '' }]);
        await t.writeV1({ 'tpg_host:ctx:A': v1Ctx('A'), 'tpg_host:ctx:B': v1Ctx('B'), 'tpg_host:active': 'A', 'tpg_host:working': v1Ctx('A') });
        const v1 = (await t.call('readV1State', async () => api.persist.readV1State(await api.migrate.readV1Raw(t.p.factory as IDBFactory)))) as Any;
        t.out('composeActive, untagged', api.migrate.composeActive(v1.configs[0], v1, api.migrate.readV1Card()));
        t.ls('tpg_host_targets_owner', { ctx: 'B', round: 'B-r1' });
        t.out('composeActive, tagged for B', api.migrate.composeActive(v1.configs[0], v1, api.migrate.readV1Card()));
        t.ls('tpg_host_targets_owner', { ctx: 'A', round: 'A-r9' });
        t.out('composeActive, tagged for another round', api.migrate.composeActive(v1.configs[0], v1, api.migrate.readV1Card()));
        const backend = (await api.db.openIdbBackend(t.p.factory as IDBFactory)) as HostDb.Backend;
        await t.call('migrateIfNeeded', () => api.migrate.migrateIfNeeded(backend, { graceMs: 0 }));
        backend.close();
      },
    },
    {
      name: 'migrate: a card tagged for another context, on the round on screen here, is ignored',
      run: async (api, t) => {
        t.ls('tpg_host_idb_migrated', '1', true);
        t.ls('tpg_host_targets', [{ id: 'b-card', input: 'CARD FROM B', lineEndInput: '' }]);
        t.ls('tpg_host_target_mode', { mode: 'circle', circleRadius: 321 });
        // The round matches A's (A-r1 is on screen); only the context says the card isn't A's.
        t.ls('tpg_host_targets_owner', { ctx: 'B', round: 'A-r1' });
        await t.writeV1({
          'tpg_host:ctx-order': ['A', 'B'],
          'tpg_host:ctx:A': v1Ctx('A'),
          'tpg_host:ctx:B': v1Ctx('B'),
          'tpg_host:active': 'A',
          'tpg_host:working': v1Ctx('A'),
        });
        t.out('readV1Card', api.migrate.readV1Card());
        const v1 = (await t.call('readV1State', async () => api.persist.readV1State(await api.migrate.readV1Raw(t.p.factory as IDBFactory)))) as Any;
        t.out(
          'composeActive(A)',
          api.migrate.composeActive(
            v1.configs.find((c: Any) => c.id === 'A'),
            v1,
            api.migrate.readV1Card(),
          ),
        );
        const backend = (await api.db.openIdbBackend(t.p.factory as IDBFactory)) as HostDb.Backend;
        await t.call('migrateIfNeeded', () => api.migrate.migrateIfNeeded(backend, { graceMs: 0 }));
        backend.close();
      },
    },
    {
      name: 'migrate: while another round was on screen, its data goes into that round',
      run: async (api, t) => {
        t.ls('tpg_host_idb_migrated', '1', true);
        const r1 = round('A-r1', 'locked', [msg('old', 'p1', 1)], 'r1 target');
        const r2 = round('A-r2', 'active', [], 'r2 stale');
        const r3 = round('A-r3', 'active', [], 'r3 stale');
        const record = v1Ctx('A', {
          rounds: [r1, r2, r3],
          currentRoundId: 'A-r2',
          targets: [{ input: 'CURRENT (r2) TARGET', lineEndInput: '' }],
          threadMessages: [msg('cur', 'p1', 2)],
        });
        t.ls('tpg_host_targets', [{ input: 'R3 CARD', lineEndInput: '' }]);
        t.ls('tpg_host_target_mode', { mode: 'line', circleRadius: -1 });
        t.ls('tpg_host_targets_owner', { ctx: 'A', round: 'A-r3' });
        await t.writeV1({
          'tpg_host:ctx:A': record,
          'tpg_host:active': 'A',
          'tpg_host:working': {
            ...record,
            scoring: { scorer: 'furthest', dedupe: 'last' },
            season: 3,
            fairDraw: { enabled: true, drawTimeUtc: '2030-01-01T00:00', seed: '' },
          },
          'tpg_host:viewing': 'A-r3',
          'tpg_host:thread': [msg('r3-sub', 'p1', 3)],
          'tpg_host:teams': [{ id: 't-r3', memberIds: ['p1'] }],
        });
        const backend = (await api.db.openIdbBackend(t.p.factory as IDBFactory)) as HostDb.Backend;
        await t.call('migrateIfNeeded', () => api.migrate.migrateIfNeeded(backend, { graceMs: 0 }));
        backend.close();
      },
    },
    {
      name: 'migrate: the v1 record wins when v1 had already rejected the workspace',
      run: async (api, t) => {
        t.ls('tpg_host_idb_migrated', '1', true);
        t.ls('tpg_host_targets', [{ input: 'CARD', lineEndInput: '' }]);
        t.ls('tpg_host_targets_owner', { ctx: 'A', round: 'A-r1' });
        await t.writeV1({
          'tpg_host:ctx:A': v1Ctx('A', { teams: [solo('p1', 'player-a')] }),
          'tpg_host:ctx:B': v1Ctx('B'),
          'tpg_host:active': 'A',
          'tpg_host:working': v1Ctx('B', { season: 8 }),
          'tpg_host:thread': [msg('b-sub', 'p1', 3)],
        });
        const backend = (await api.db.openIdbBackend(t.p.factory as IDBFactory)) as HostDb.Backend;
        await t.call('migrateIfNeeded', () => api.migrate.migrateIfNeeded(backend, { graceMs: 0 }));
        backend.close();
      },
    },
    {
      name: 'migrate: the pre-IndexedDB localStorage data, left as it was',
      run: async (api, t) => {
        t.ls('tpg_host_configs', [v1Ctx('L', { season: 2 })]);
        t.ls('tpg_host_active_config', 'L', true);
        t.ls('tpg_host_working', v1Ctx('L', { season: 2 }));
        t.ls('tpg_host_thread', [msg('l1', 'p1', 4)]);
        t.ls('tpg_host_roster', ['player-a']);
        t.out('v1UsesLegacyLocalStorage', api.persist.v1UsesLegacyLocalStorage());
        const backend = (await api.db.openIdbBackend(t.p.factory as IDBFactory)) as HostDb.Backend;
        await t.call('migrateIfNeeded', () => api.migrate.migrateIfNeeded(backend, { graceMs: 0 }));
        await t.call('recoverLateV1Writes, nothing changed', () => api.migrate.recoverLateV1Writes(backend));
        t.ls('tpg_host_working', v1Ctx('L', { season: 3 }));
        await t.call('recoverLateV1Writes, the legacy working changed', () => api.migrate.recoverLateV1Writes(backend));
        backend.close();
      },
    },
    {
      name: 'migrate: a brand-new browser gets the onboarding placeholder',
      run: async (api, t) => {
        const backend = (await api.db.openIdbBackend(t.p.factory as IDBFactory)) as HostDb.Backend;
        await t.call('migrateIfNeeded', () => api.migrate.migrateIfNeeded(backend, { graceMs: 0 }));
        await t.call('recoverLateV1Writes (from fresh: never)', () => api.migrate.recoverLateV1Writes(backend));
        backend.close();
      },
    },
    {
      name: 'migrate: two tabs booting at once migrate once',
      run: async (api, t) => {
        t.ls('tpg_host_idb_migrated', '1', true);
        await t.writeV1({ 'tpg_host:ctx:A': v1Ctx('A'), 'tpg_host:active': 'A', 'tpg_host:working': v1Ctx('A') });
        const one = (await api.db.openIdbBackend(t.p.factory as IDBFactory)) as HostDb.Backend;
        const two = (await api.db.openIdbBackend(t.p.factory as IDBFactory)) as HostDb.Backend;
        // Which of the two wins the lock is a matter of timers, so the results are sorted.
        await t.call('both at once', async () =>
          (await Promise.all([api.migrate.migrateIfNeeded(one, { graceMs: 0 }), api.migrate.migrateIfNeeded(two, { graceMs: 0 })])).map((r) => show(r)).sort(),
        );
        one.close();
        two.close();
      },
    },
    {
      name: 'migrate: a read error stops it, and nothing is written but the marker',
      run: async (api, t) => {
        t.ls('tpg_host_idb_migrated', '1', true);
        await t.writeV1({ 'tpg_host:ctx:A': v1Ctx('A') });
        const backend = (await api.db.openIdbBackend(t.p.factory as IDBFactory)) as HostDb.Backend;
        await t.call('migrateIfNeeded', () => api.migrate.migrateIfNeeded(backend, { graceMs: 0, readRaw: () => Promise.reject(new Error('disk on fire')) }));
        await t.call('recoverLateV1Writes before any migration', () => api.migrate.recoverLateV1Writes(backend));
        backend.close();
      },
    },
    {
      name: 'migrate: the v1 store is read strictly, and only read',
      run: async (api, t) => {
        t.ls('tpg_host_idb_migrated', '1', true);
        t.ls('tpg_host:ctx:ls-only', v1Ctx('ls-only'));
        await t.call('readV1Raw, an empty IndexedDB falls back to localStorage', () => api.migrate.readV1Raw(t.p.factory as IDBFactory));
        await t.writeV1({ 'tpg_host:ctx:A': v1Ctx('A'), 'tpg_host:active': 'A', 'tpg_host:working': v1Ctx('A'), 'tpg_host_other': 1, 'tpg_hosts:x': 2 });
        await t.call('readV1Raw', () => api.migrate.readV1Raw(t.p.factory as IDBFactory));
        // null, as a browser without IndexedDB has it: only localStorage is read. (undefined takes
        // the parameter's default, globalThis.indexedDB, the platform's.)
        await t.call('readV1Raw without IndexedDB', () => api.migrate.readV1Raw(null as unknown as undefined));
        await t.call('readV1Raw(undefined): the default factory', () => api.migrate.readV1Raw(undefined));
        await t.dump('before migrating');
        const backend = (await api.db.openIdbBackend(t.p.factory as IDBFactory)) as HostDb.Backend;
        await t.call('migrateIfNeeded', () => api.migrate.migrateIfNeeded(backend, { graceMs: 0 }));
        backend.close();
        await t.call('readV1Raw after', () => api.migrate.readV1Raw(t.p.factory as IDBFactory));
      },
    },
    {
      name: 'migrate: the strict read throws on its own: an open error, a blocked open, a tpg-kv without its store',
      run: async (api, t) => {
        t.ls('tpg_host_idb_migrated', '1', true);
        // What a read that gave up quietly would fall back to: the v1 KV layer's localStorage copy.
        t.ls('tpg_host:ctx:ls-only', v1Ctx('ls-only'));
        await t.call('readV1Raw, the open fails', () => api.migrate.readV1Raw(failingFactory('error')));
        await t.call('readV1Raw, the open is blocked', () => api.migrate.readV1Raw(failingFactory('blocked')));
        await storelessV1(t.p.factory as IDBFactory);
        await t.call('readV1Raw, tpg-kv without its store', () => api.migrate.readV1Raw(t.p.factory as IDBFactory));
        await t.call('readV1KvState (the v1 KV layer, which gives up quietly)', () => api.persist.readV1KvState());
        const backend = (await api.db.openIdbBackend(t.p.factory as IDBFactory)) as HostDb.Backend;
        await t.call('migrateIfNeeded on it', () => api.migrate.migrateIfNeeded(backend, { graceMs: 0 }));
        backend.close();
      },
    },
    {
      name: 'migrate: a localStorage copy with more in it, or only there, comes in as "(recovered)"',
      run: async (api, t) => {
        t.ls('tpg_host_idb_migrated', '1', true);
        const richer = v1Ctx('A', {
          rounds: [round('A-r1', 'locked', [msg('a', 'p', 1), msg('b', 'p', 2)], 'x'), round('A-r2', 'active', [], 'y')],
          currentRoundId: 'A-r2',
          published: { slug: 'board-a' },
        });
        t.ls('tpg_host:ctx:A', richer);
        t.ls('tpg_host:ctx:Z', v1Ctx('Z'));
        t.ls('tpg_host:ctx:C', v1Ctx('C'));
        t.ls('tpg_host:ctx:broken', '{not json', true);
        t.ls('tpg_host:ctx:no-gen', { id: 'no-gen', scoring: {} });
        await t.writeV1({ 'tpg_host:ctx:A': v1Ctx('A'), 'tpg_host:ctx:C': v1Ctx('C'), 'tpg_host:active': 'A', 'tpg_host:working': v1Ctx('A') });
        const backend = (await api.db.openIdbBackend(t.p.factory as IDBFactory)) as HostDb.Backend;
        await t.call('migrateIfNeeded', () => api.migrate.migrateIfNeeded(backend, { graceMs: 0 }));
        backend.close();
      },
    },
    {
      name: 'migrate: an old tab saving after the migration comes back as a copy, once',
      run: async (api, t) => {
        t.ls('tpg_host_idb_migrated', '1', true);
        await t.writeV1({ 'tpg_host:ctx:A': v1Ctx('A'), 'tpg_host:ctx:B': v1Ctx('B'), 'tpg_host:active': 'A', 'tpg_host:working': v1Ctx('A') });
        const backend = (await api.db.openIdbBackend(t.p.factory as IDBFactory)) as HostDb.Backend;
        await t.call('migrateIfNeeded', () => api.migrate.migrateIfNeeded(backend, { graceMs: 0 }));
        await t.call('recoverLateV1Writes, nothing changed yet', () => api.migrate.recoverLateV1Writes(backend));
        await t.writeV1({ 'tpg_host:ctx:B': v1Ctx('B', { season: 42, published: { slug: 'board-b' } }) });
        await t.call('recoverLateV1Writes, B saved', () => api.migrate.recoverLateV1Writes(backend));
        await t.call('recoverLateV1Writes, not again', () => api.migrate.recoverLateV1Writes(backend));
        await t.writeV1({ 'tpg_host:working': v1Ctx('A', { season: 7 }), 'tpg_host:thread': [msg('late', 'p1', 9)] });
        t.ls('tpg_host_targets', [{ input: 'LATE CARD', lineEndInput: '' }]);
        await t.call('recoverLateV1Writes, the live slots changed', () => api.migrate.recoverLateV1Writes(backend));
        await t.call('recoverLateV1Writes, the v1 store unreadable', () =>
          api.migrate.recoverLateV1Writes(backend, { readRaw: () => Promise.reject(new Error('gone')) }),
        );
        backend.close();
      },
    },
    {
      name: 'migrate: nothing is recovered after the 30-day window',
      run: async (api, t) => {
        t.ls('tpg_host_idb_migrated', '1', true);
        await t.writeV1({ 'tpg_host:ctx:A': v1Ctx('A'), 'tpg_host:active': 'A', 'tpg_host:working': v1Ctx('A') });
        const backend = (await api.db.openIdbBackend(t.p.factory as IDBFactory)) as HostDb.Backend;
        await t.call('migrateIfNeeded', () => api.migrate.migrateIfNeeded(backend, { graceMs: 0 }));
        await backend.transact(['meta'], (recs) => new Map([['meta', { ...(recs.get('meta') as Any), migratedAt: 1 }]]), { strict: true });
        await t.writeV1({ 'tpg_host:ctx:A': v1Ctx('A', { season: 2 }) });
        await t.call('recoverLateV1Writes', () => api.migrate.recoverLateV1Writes(backend));
        backend.close();
      },
    },
    {
      name: 'migrate: exactly 30 days after the migration still recovers; a millisecond more never does',
      run: async (api, t) => {
        t.ls('tpg_host_idb_migrated', '1', true);
        await t.writeV1({ 'tpg_host:ctx:A': v1Ctx('A'), 'tpg_host:active': 'A', 'tpg_host:working': v1Ctx('A') });
        const backend = (await api.db.openIdbBackend(t.p.factory as IDBFactory)) as HostDb.Backend;
        await t.call('migrateIfNeeded', () => api.migrate.migrateIfNeeded(backend, { graceMs: 0 }));
        const at = 1_800_000_000_000;
        await backend.transact(['meta'], (recs) => new Map([['meta', { ...(recs.get('meta') as Any), migratedAt: at }]]), { strict: true });
        await t.writeV1({ 'tpg_host:ctx:A': v1Ctx('A', { season: 2 }) });
        await t.call('recoverLateV1Writes, 30 days and 1 ms after', () => atTime(at + DAYS_30 + 1, () => api.migrate.recoverLateV1Writes(backend)));
        await t.call('recoverLateV1Writes, exactly 30 days after', () => atTime(at + DAYS_30, () => api.migrate.recoverLateV1Writes(backend)));
        backend.close();
      },
    },
    {
      name: 'migrate: after a fresh migration, v1 data that turns up later is never recovered',
      run: async (api, t) => {
        const backend = (await api.db.openIdbBackend(t.p.factory as IDBFactory)) as HostDb.Backend;
        await t.call('migrateIfNeeded (a brand-new browser)', () => api.migrate.migrateIfNeeded(backend, { graceMs: 0 }));
        await t.writeV1({ 'tpg_host:ctx:A': v1Ctx('A'), 'tpg_host:active': 'A', 'tpg_host:working': v1Ctx('A') });
        await t.call('recoverLateV1Writes, v1 written after', () => api.migrate.recoverLateV1Writes(backend));
        backend.close();
      },
    },
    {
      name: 'migrate: localStorage-only v1 data into the memory backend',
      platform: 'local',
      run: async (api, t) => {
        t.ls('tpg_host_idb_migrated', '1', true);
        t.ls('tpg_host:ctx-order', ['A']);
        t.ls('tpg_host:ctx:A', v1Ctx('A', { season: 6 }));
        t.ls('tpg_host:active', 'A');
        t.ls('tpg_host:working', v1Ctx('A', { season: 6 }));
        t.ls('tpg_host:teams', [solo('p1', 'player-a')]);
        await t.call('openIdbBackend without IndexedDB', () => api.db.openIdbBackend(undefined));
        const backend = api.db.memoryBackend();
        await t.call('migrateIfNeeded', () => api.migrate.migrateIfNeeded(backend, { graceMs: 0 }));
        await t.call('the memory backend holds', () => backend.readAll());
        await t.call('readStoredConfigs (no IndexedDB)', () => api.migrate.readStoredConfigs());
      },
    },
    {
      name: 'migrate: the marker and the card on their own',
      run: async (api, t) => {
        t.out('V2_MARKER', api.migrate.V2_MARKER);
        t.out('markerSet', api.migrate.markerSet());
        await t.call('readStoredConfigs without the marker', () => api.migrate.readStoredConfigs());
        t.out('setMarker first', api.migrate.setMarker());
        t.out('setMarker again', api.migrate.setMarker());
        await t.call('readStoredConfigs with the marker, no index', () => api.migrate.readStoredConfigs());
        t.out('readV1Card, nothing stored', api.migrate.readV1Card());
        t.ls('tpg_host_targets', { not: 'a list' });
        t.ls('tpg_host_target_mode', { mode: 'polygon', circleRadius: 0 });
        t.ls('tpg_host_targets_owner', { round: 'r' });
        t.out('readV1Card, odd values', api.migrate.readV1Card());
        t.ls('tpg_host_targets', '[broken', true);
        t.ls('tpg_host_target_mode', { mode: 'point' });
        t.ls('tpg_host_targets_owner', { ctx: 'A' });
        t.out('readV1Card, partial', api.migrate.readV1Card());
        t.out(
          'rawFingerprints',
          api.migrate.rawFingerprints(
            new Map<string, unknown>([
              ['tpg_host:ctx:A', v1Ctx('A')],
              ['tpg_host:active', 'A'],
              ['tpg_host:ctx-order', ['A']],
            ]),
          ),
        );
      },
    },
    {
      name: 'migrate: readStoredConfigs without the marker reads nothing and makes no host database',
      run: async (api, t) => {
        await t.writeV1({ 'tpg_host:ctx:A': v1Ctx('A'), 'tpg_host:active': 'A' });
        t.out('markerSet', api.migrate.markerSet());
        await t.call('readStoredConfigs', () => api.migrate.readStoredConfigs());
        // Nothing after this opens tpg-host: the end's dump shows whether readStoredConfigs did.
      },
    },
    {
      name: 'migrate: buildFromV1 and composeActive on their own',
      run: async (api, t) => {
        t.ls('tpg_host_idb_migrated', '1', true);
        await t.writeV1({
          'tpg_host:ctx:A': v1Ctx('A'),
          'tpg_host:ctx:B': v1Ctx('B'),
          'tpg_host:active': 'B',
          'tpg_host:working': v1Ctx('B', { name: 'renamed in working' }),
          'tpg_host:fresh': 'A',
          'tpg_host:reviews': {
            'B-r1␟x': { reviewed: true, excluded: false, entries: null, at: 3 },
            '␟y': { reviewed: true, excluded: false, entries: null, at: 4 },
          },
        });
        const raw = await api.migrate.readV1Raw(t.p.factory as IDBFactory);
        const v1 = await api.persist.readV1State(raw);
        t.out('buildFromV1', api.migrate.buildFromV1(v1, api.migrate.readV1Card(), api.migrate.rawFingerprints(raw), 1234));
        const fresh = await api.persist.readV1State(new Map());
        t.out('buildFromV1, fresh', api.migrate.buildFromV1(fresh, api.migrate.readV1Card(), {}, 5));
      },
    },

    // ── host-model: the stored shape and the decisions ──
    {
      name: 'model: toStored and legacyView on every shape',
      run: async (api, t) => {
        const d = api.persist.defaultContext('Context M');
        const s1 = api.model.toStored(d);
        t.out('toStored(defaultContext)', s1);
        t.out('legacyView', api.model.legacyView(s1));
        t.out('toStored is idempotent', api.model.stableStringify(api.model.toStored(s1)) === api.model.stableStringify(s1));
        const live = v1Ctx('L', {
          rounds: [
            round('L-r1', 'locked', [msg('x', 'p1', 1)], 'locked'),
            round('L-r2', 'active', [], 'stale', {
              snapshot: { ...round('L-r2', 'active', [], 'stale').snapshot, fairDraw: { enabled: true, drawTimeUtc: 't', seed: 's' } },
            }),
          ],
          currentRoundId: 'L-r2',
          targets: [{ input: 'live', lineEndInput: '' }],
          targetMode: 'circle',
          circleRadius: 50,
          threadMessages: [msg('y', 'p1', 2)],
        });
        const s2 = api.model.toStored(live);
        t.out('toStored(live shape, no fairDraw: the snapshot loses it)', s2);
        t.out('toStored(live shape, fairDraw)', api.model.toStored({ ...live, fairDraw: { enabled: true, drawTimeUtc: 'u', seed: '' } }));
        t.out('toStored(locked current: untouched)', api.model.toStored({ ...live, currentRoundId: 'L-r1' }));
        t.out(
          'toStored(no rounds, firstRoundNumber 12)',
          api.model.toStored({
            ...v1Ctx('N'),
            rounds: [],
            currentRoundId: undefined,
            firstRoundNumber: 12,
            fairDraw: { enabled: false, drawTimeUtc: '', seed: '' },
          }),
        );
        t.out('legacyView(live)', api.model.legacyView(s2));
        t.out('legacyView(no rounds, no generators)', api.model.legacyView({ ...s2, rounds: [], generators: [] }));
        t.out('LEGACY_LIVE_FIELDS', api.model.LEGACY_LIVE_FIELDS);
      },
    },
    {
      name: 'model: records, derived fields and the effective settings',
      run: async (api, t) => {
        t.out('defaultGlobal', api.model.defaultGlobal());
        t.out('MAX_REVIEW_RECORDS', api.model.MAX_REVIEW_RECORDS);
        const c: Any = api.model.toStored({
          ...api.persist.defaultContext('Context R'),
          id: 'ctx-r',
          teams: [solo('p-a', 'player-a')],
          rounds: [
            round('r1', 'locked', [], 'a', {
              index: 4,
              snapshot: {
                ...round('r1', 'locked', [], 'a').snapshot,
                teams: [solo('p-z', 'player-z')],
                scoring: { scorer: 'furthest', dedupe: 'first' },
                generation: gen('world'),
              },
            }),
            round('r2', 'active', [], 'b', { endTime: '2030-02-02T10:00' }),
            round('r3', 'active', [], 'c'),
          ],
          currentRoundId: 'r3',
        });
        t.out('newCtxRecord', api.model.newCtxRecord(c));
        t.out('currentRoundOf', api.model.currentRoundOf(c)?.id);
        t.out('selectedGeneratorOf', api.model.selectedGeneratorOf(c));
        for (const r of c.rounds) {
          t.out(`${r.id}: history`, api.model.isHistoryRound(c, r));
          t.out(`${r.id}: teams`, api.model.effectiveTeams(c, r));
          t.out(`${r.id}: scoring`, api.model.effectiveScoring(c, r));
          t.out(`${r.id}: generation`, api.model.effectiveGeneration(c, r));
          t.out(`${r.id}: frozenSnapshot`, api.model.frozenSnapshot(c, r));
          t.out(`${r.id}: roundInputsHash`, api.model.roundInputsHash(c, r.id));
        }
        t.out('roundInputsHash(missing)', api.model.roundInputsHash(c, 'nope'));
        t.out('emptySnapshot', api.model.emptySnapshot(c));
        t.out('effectiveGeneration with no generators', api.model.effectiveGeneration({ ...c, generators: [] }, null));
        c.message.announcements[0].template = 'changed {targets}';
        c.currentRoundId = 'r2';
        c.rounds[1].index = 99;
        api.model.syncDerived(c);
        t.out('syncDerived', { rounds: c.rounds.map((r: Any) => [r.id, r.index]), message: c.message });
        c.rounds[1].endTime = undefined;
        const rec = api.model.newCtxRecord(c, { reviews: { k: { reviewed: true, excluded: false, entries: null, at: 1 } } });
        api.model.finalizeCtxRecord(rec);
        t.out('finalizeCtxRecord', rec);
        t.out('stableStringify', [
          api.model.stableStringify({ b: 1, a: [undefined, null, { d: undefined, c: 2 }] }),
          api.model.stableStringify(undefined),
          api.model.stableStringify(-0),
        ]);
        t.out('guessTimesAfter', [
          api.model.guessTimesAfter(c, c.rounds[1], Date.UTC(2030, 0, 1)),
          api.model.guessTimesAfter({ ...c, roundDefaults: { durationHours: 24, startTimeOfDay: '18:00' } }, null, Date.UTC(2030, 0, 1, 12)),
        ]);
        t.out('defaultFairDrawTimeAt', api.model.defaultFairDrawTimeAt(Date.UTC(2030, 5, 1, 10, 30, 45)));
        t.out('isPristine', [
          api.model.isPristine(undefined),
          api.model.isPristine(api.model.toStored(api.persist.defaultContext('P'))),
          api.model.isPristine(c),
          api.model.isPristine({ ...c, teams: [], rounds: [] }),
          api.model.isPristine({ ...c, teams: [], rounds: [round('x', 'active', [], '  ')] }),
          api.model.isPristine({ ...c, teams: [], rounds: [round('x', 'active', [], '1, 2')] }),
        ]);
      },
    },
    {
      name: 'model: locking a round scores and freezes it',
      run: async (api, t) => {
        const c = scoredContext(api);
        const id = c.currentRoundId;
        await t.call('lockRoundIn', () => api.model.lockRoundIn(c, id, PLAYERS, 1_800_000_000_000));
        t.out('the context', unstamped(c));
        await t.call('lockRoundIn again', () => api.model.lockRoundIn(c, id, PLAYERS, 1_800_000_000_001));
        await t.call('lockRoundIn, a round that is gone', () => api.model.lockRoundIn(c, 'gone', PLAYERS, 1));
      },
    },
    {
      name: 'model: starting the next round (standard), Fair Draw carried, a planned round adopted',
      run: async (api, t) => {
        const c = scoredContext(api, { roundDefaults: { durationHours: 48 } });
        const first = c.currentRoundId;
        c.rounds[0].snapshot.fairDraw = { enabled: true, drawTimeUtc: '2030-01-01T00:00', seed: 'abc' };
        await t.call('startNextRoundIn, a stale fromRoundId', () =>
          api.model.startNextRoundIn(c, { fromRoundId: 'other', newRoundId: 'n1' }, PLAYERS, 1_800_000_000_000),
        );
        await t.call('startNextRoundIn', () => api.model.startNextRoundIn(c, { fromRoundId: first, newRoundId: 'n1' }, PLAYERS, 1_800_000_000_000));
        t.out('after one', unstamped(c));
        c.rounds.push({ id: 'planned', index: 0, status: 'active', snapshot: api.model.emptySnapshot(c), startTime: '2030-03-01T18:00' });
        await t.call('startNextRoundIn, adopting the planned round', () =>
          api.model.startNextRoundIn(c, { fromRoundId: 'n1', newRoundId: 'n2' }, PLAYERS, 1_800_000_100_000),
        );
        t.out('after two', unstamped(c));
        await t.call('startNextRoundIn, no current round', () =>
          api.model.startNextRoundIn({ ...c, currentRoundId: 'x', rounds: [] }, { fromRoundId: 'x', newRoundId: 'n3' }, PLAYERS, 1),
        );
      },
    },
    {
      name: 'model: starting the next round in a gauntlet trims the eliminated',
      run: async (api, t) => {
        const c = scoredContext(api, { format: { mode: 'gauntlet', eliminateMode: 'count', eliminateCount: 1, basis: 'round' } });
        await t.call('startNextRoundIn', () => api.model.startNextRoundIn(c, { fromRoundId: c.currentRoundId, newRoundId: 'g2' }, PLAYERS, 1_800_000_000_000));
        t.out('the context', unstamped(c));
        const team: Any = scoredContext(api, {
          format: { mode: 'gauntlet', eliminateMode: 'count', eliminateCount: 1, basis: 'round' },
          scoring: { ...api.persist.defaultScoring(), teamMode: 'all' },
          teams: [
            { id: 't-ab', name: 'team ab', memberIds: ['p-a', 'p-b'] },
            { id: 't-c', name: 'team c', memberIds: ['p-c'] },
          ],
        });
        await t.call('startNextRoundIn, teams', () =>
          api.model.startNextRoundIn(team, { fromRoundId: team.currentRoundId, newRoundId: 'g2' }, PLAYERS, 1_800_000_000_000),
        );
        t.out('the team context', unstamped(team));
      },
    },
    {
      name: 'model: deleting rounds and making one current',
      run: async (api, t) => {
        const c = scoredContext(api);
        await t.call('lockRoundIn', () => api.model.lockRoundIn(c, c.currentRoundId, PLAYERS, 5));
        c.rounds.push(
          { id: 'b', index: 0, status: 'active', snapshot: api.model.emptySnapshot(c) },
          { id: 'c', index: 0, status: 'active', snapshot: api.model.emptySnapshot(c) },
        );
        c.currentRoundId = 'c';
        await t.call('deleteRoundIn(locked)', () => api.model.deleteRoundIn(c, c.rounds[0].id));
        await t.call('deleteRoundIn(missing)', () => api.model.deleteRoundIn(c, 'nope'));
        await t.call('makeCurrentRoundIn(missing)', () => api.model.makeCurrentRoundIn(c, 'nope', PLAYERS));
        await t.call('makeCurrentRoundIn(locked)', () => api.model.makeCurrentRoundIn(c, c.rounds[0].id, PLAYERS));
        await t.call('makeCurrentRoundIn(b)', () => api.model.makeCurrentRoundIn(c, 'b', PLAYERS));
        await t.call('deleteRoundIn(c)', () => api.model.deleteRoundIn(c, 'c'));
        await t.call('deleteRoundIn(b, current: falls back)', () => api.model.deleteRoundIn(c, 'b'));
        t.out(
          'the rounds',
          c.rounds.map((r: Any) => [r.id, r.index, r.status]),
        );
        t.out('currentRoundId', c.currentRoundId);
        const only: Any = api.model.toStored(api.persist.defaultContext('One'));
        await t.call('deleteRoundIn(the only round)', () => api.model.deleteRoundIn(only, only.currentRoundId));
      },
    },
    {
      name: 'model: seeds for a tournament or swiss, frozen once',
      run: async (api, t) => {
        const r = (seed: number) => {
          let s = seed;
          return () => {
            s = (s * 16807) % 2147483647;
            return s / 2147483647;
          };
        };
        const teams = [solo('p-a', 'player-a'), solo('p-b', 'player-b'), solo('p-c', 'player-c')];
        for (const [label, format] of [
          ['standard: no seeds', { mode: 'standard' }],
          ['tournament, random', { mode: 'tournament', seeding: 'random' }],
          ['tournament, roster', { mode: 'tournament', seeding: 'roster' }],
          ['swiss, standings without a locked round', { mode: 'swiss' }],
          ['swiss, already seeded', { mode: 'swiss', seeds: ['x'] }],
        ] as const) {
          const c: Any = scoredContext(api, { format, teams });
          api.model.ensureSeedsIn(c, PLAYERS, r(42));
          t.out(label, c.format);
        }
        const locked = scoredContext(api, { format: { mode: 'swiss', seeding: 'standings' }, teams });
        api.model.lockRoundIn(locked, locked.currentRoundId, PLAYERS, 9);
        api.model.ensureSeedsIn(locked, PLAYERS, r(1));
        t.out('swiss, standings after a locked round', locked.format);
        const lone: Any = scoredContext(api, { format: { mode: 'tournament', seeding: 'random' }, teams: [teams[0]] });
        api.model.ensureSeedsIn(lone, PLAYERS, r(3));
        t.out('one competitor: no seeds', lone.format);
        const viaMake: Any = scoredContext(api, { format: { mode: 'tournament', seeding: 'random' }, teams });
        await t.call('makeCurrentRoundIn seeds with Math.random', () => api.model.makeCurrentRoundIn(viaMake, viaMake.currentRoundId, PLAYERS));
        t.out('its format', viaMake.format);
      },
    },
  ];
}
