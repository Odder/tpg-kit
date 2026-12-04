// The player data's equivalence cases. golden.test-utils.ts says how the digests in
// players.golden.test.ts were taken.
//
// - The tracker store on IndexedDB (fresh, holding records, without its store, at a newer version)
//   and without it.
// - The World Cup overrides: what localStorage held before (nothing, a map, broken or odd JSON), a
//   full quota that refuses writes by count, and no localStorage at all.
// - The local folder: File System Access faked (directory and file handles whose permission the
//   case sets; a handle without the permission methods, as older browsers had; the picker
//   answering, cancelled or failing), IndexedDB holding the handle as a browser does (a handle
//   survives structured cloning), reloads, and every change of the folder name and status.
// - The tracker import: a recording fetch (each URL answers by a seeded plan: network failures,
//   429, 5xx, other 4xx, then success), KML written with @tpg-kit/kml (through @tpg-kit/board's
//   seasonToKML), the trackers sheet fetched or passed in, official rows, aborts, and the parse
//   Workers in this thread: pool sizes from the core count, a platform without Workers, a Worker
//   that can't be made partway, a Worker whose parse fails, one that falls over.
//
// Each case records every outcome, progress report, request, message, backoff delay and console
// line, and every byte left in storage.

import type { SeasonFile } from '@tpg-kit/board';
import { seasonToKML } from '@tpg-kit/board';
import type { ImportProgress, ImportRow, TrackerRow } from '@tpg-kit/tracker';
import { type Backend, canon, capturingConsole, clearPlatform, digest, dumpPlatform, installPlatform, rng } from '../golden.test-utils';
import { settle } from '../caches/caches.golden.test-utils';

// biome-ignore lint/suspicious/noExplicitAny: both sides' modules and messages, structurally
type Any = any;

const pick = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
const T0 = 1_700_000_000_000;

/** An error as text, with a LocalFolderError's code. */
async function settled(p: Promise<unknown> | (() => unknown)): Promise<string> {
  try {
    return `ok ${canon(await (typeof p === 'function' ? p() : p))}`;
  } catch (e) {
    const code = (e as { code?: unknown })?.code;
    return `throws ${e instanceof Error ? `${e.name}${code !== undefined ? `[${String(code)}]` : ''}: ${e.message}` : canon(e)}`;
  }
}

async function seedDb(factory: IDBFactory, name: string, version: number, store: string, records: Array<[IDBValidKey, unknown]>): Promise<void> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = factory.open(name, version);
    req.onupgradeneeded = () => req.result.createObjectStore(store);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  if (records.length) {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite');
      for (const [k, v] of records) tx.objectStore(store).put(v, k);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
  db.close();
}

const NAMES = ['player-a', 'player-b', 'player-c', 'player-d', 'player-e', 'player-f', 'player-g', 'player-h'];

// ── The tracker store ───────────────────────────────────────────────────────

export interface TrackerStoreModule {
  loadIndex(): Promise<unknown>;
  saveIndex(index: Any): Promise<void>;
  loadAliases(): Promise<unknown>;
  saveAliases(aliases: Any): Promise<void>;
  loadMeta(): Promise<unknown>;
  saveMeta(meta: Any): Promise<void>;
  clearAll(): Promise<void>;
  clearEverything(): Promise<void>;
}

export const STORE_SEEDS = Array.from({ length: 10 }, (_, i) => 5101 + i * 43);
export const STORE_BACKENDS: readonly Backend[] = ['idb', 'memory'];

function playerIndex(r: () => number) {
  const games = ['game-1', 'game-2', 'game-3'].slice(0, 1 + Math.floor(r() * 3));
  const users = NAMES.slice(0, 1 + Math.floor(r() * 4)).map((h) => ({
    h,
    d: h.toUpperCase(),
    stem: h,
    n: 1 + Math.floor(r() * 5),
    p: [[(r() * 2 - 1) * 80, (r() * 2 - 1) * 179, [[0, '1', String(1 + Math.floor(r() * 9)), 0, String(1 + Math.floor(r() * 20))]]]],
  }));
  return { games, servers: ['server-a'], users, answers: [[0, '1', '2', r() * 10, r() * 10]], hosts: ['host-a'], rounds: [[0, '1', '2', 1, 0]] };
}

export async function trackerStoreCase(load: () => Promise<TrackerStoreModule>, backend: Backend, seed: number): Promise<string> {
  const r = rng(seed);
  const lines: string[] = [];
  const p = installPlatform(backend);
  try {
    if (p.factory) {
      const kind = pick(r, ['fresh', 'records', 'records', 'no-store', 'newer'] as const);
      lines.push(`database ${kind}`);
      const records: Array<[IDBValidKey, unknown]> = [
        ['index', playerIndex(r)],
        ['aliases', { 'player-a': ['player-a2'] }],
        ['meta', { sheetUrl: 'https://docs.google.com/spreadsheets/d/sheet-a/edit', importedAt: T0 }],
      ];
      if (kind === 'records')
        await seedDb(
          p.factory,
          'tpg-tracker',
          1,
          'kv',
          records.filter(() => r() < 0.7),
        );
      if (kind === 'no-store') await seedDb(p.factory, 'tpg-tracker', 1, 'other', []);
      if (kind === 'newer') await seedDb(p.factory, 'tpg-tracker', 2, 'kv', records);
    }
    const { value: script, log } = await capturingConsole(async () => {
      let m = await load();
      const steps = 6 + Math.floor(r() * 8);
      for (let s = 0; s < steps; s++) {
        const op = Math.floor(r() * 11);
        if (op === 0) lines.push(`saveIndex -> ${await settled(m.saveIndex(playerIndex(r)))}`);
        else if (op === 1) lines.push(`loadIndex -> ${await settled(m.loadIndex())}`);
        else if (op === 2) lines.push(`saveAliases -> ${await settled(m.saveAliases({ [pick(r, NAMES)]: [pick(r, NAMES), `${pick(r, NAMES)}-alt`] }))}`);
        else if (op === 3) lines.push(`loadAliases -> ${await settled(m.loadAliases())}`);
        else if (op === 4)
          lines.push(
            `saveMeta -> ${await settled(m.saveMeta({ sheetUrl: 'https://docs.google.com/spreadsheets/d/sheet-b/edit', importedAt: T0 + s, durationMs: s * 3, trackerCount: s }))}`,
          );
        else if (op === 5) lines.push(`loadMeta -> ${await settled(m.loadMeta())}`);
        else if (op === 6) lines.push(`clearAll -> ${await settled(m.clearAll())}`);
        else if (op === 7) lines.push(`clearEverything -> ${await settled(m.clearEverything())}`);
        else if (op === 8) {
          const all = [m.saveIndex(playerIndex(r)), m.loadIndex(), m.saveMeta({ importedAt: T0 }), m.loadMeta(), m.clearAll(), m.loadAliases()];
          lines.push(`at once -> ${(await Promise.all(all.map((x) => settled(x)))).join(' | ')}`);
        } else if (op === 9) {
          lines.push(`save uncloneable -> ${await settled(m.saveIndex({ games: [], users: [], f: () => 1 }))}`);
        } else {
          m = await load();
          lines.push('reloaded');
        }
      }
      await settle();
      return lines;
    });
    return [...script, `console ${canon(log)}`, `stored:\n${await dumpPlatform(p)}`].join('\n');
  } finally {
    clearPlatform();
  }
}

// ── The World Cup overrides ─────────────────────────────────────────────────

export interface OverridesModule {
  loadOverrides(): unknown;
  saveOverride(wcName: string, sourceId: string | null | undefined): void;
}

export const OVERRIDES_SEEDS = Array.from({ length: 14 }, (_, i) => 5601 + i * 29);
export const OVERRIDES_BACKENDS: readonly Backend[] = ['local', 'memory'];

const OVERRIDES_KEY = 'tpg_wc_player_overrides';
let overrideRefusals = 0;
/** How many overrides writes the quota has refused (the test checks it moved). */
export const overridesRefused = (): number => overrideRefusals;

export async function overridesCase(load: () => Promise<OverridesModule>, backend: Backend, seed: number): Promise<string> {
  const r = rng(seed);
  const lines: string[] = [];
  let writes = 0;
  const every = pick(r, [0, 0, 2, 3]);
  const p = installPlatform(backend, (key) => {
    if (key !== OVERRIDES_KEY || every === 0) return false;
    if (++writes % every !== 0) return false;
    overrideRefusals++;
    return true;
  });
  try {
    if (p.storage) {
      const before = pick(r, [null, null, '{"player-a":"tracker:player-b","player-c":null}', '{', 'null', '"text"', '[1]', '0', '{}']);
      lines.push(`before ${canon(before)} refuse every ${every}`);
      if (before !== null) p.storage.map.set(OVERRIDES_KEY, before);
      p.storage.setItem('tpg_settings', '{}');
    }
    const { value: script, log } = await capturingConsole(async () => {
      let m = await load();
      const steps = 6 + Math.floor(r() * 10);
      for (let s = 0; s < steps; s++) {
        const op = r();
        if (op < 0.55) {
          const name = pick(r, [...NAMES.slice(0, 5), 'Player A', 'joueur-é', '__proto__', 'constructor']);
          const id = pick(r, [`tracker:${pick(r, NAMES)}`, `local:${pick(r, NAMES)}.csv`, null, undefined, '']);
          lines.push(`save ${canon(name)} ${canon(id)} -> ${await settled(() => m.saveOverride(name, id))}`);
        } else if (op < 0.85) {
          lines.push(`load -> ${await settled(() => m.loadOverrides())}`);
        } else if (op < 0.92 && p.storage) {
          p.storage.map.set(OVERRIDES_KEY, pick(r, ['{"player-d":"tracker:player-d"}', '{', 'null']));
          lines.push('another tab wrote');
        } else {
          m = await load();
          lines.push('reloaded');
        }
      }
      return lines;
    });
    return [...script, `console ${canon(log)}`, `stored:\n${await dumpPlatform(p)}`].join('\n');
  } finally {
    clearPlatform();
  }
}

// ── The local folder (File System Access, faked) ────────────────────────────

interface Disk {
  files: Map<string, { kind: 'file' | 'directory'; content: string }>;
  perm: PermissionState;
  answer: PermissionState;
}

const disks = new Map<string, Disk>();
let fsaLog: string[] = [];

/** A FileSystemDirectoryHandle stand-in. Structured cloning keeps the folder (as a browser's does). */
class DirectoryHandle {
  readonly kind = 'directory';
  readonly name: string;
  readonly id: string;
  constructor(name: string, id: string) {
    this.name = name;
    this.id = id;
  }
  protected get disk(): Disk {
    const d = disks.get(this.id);
    if (!d) throw new Error(`no disk ${this.id}`);
    return d;
  }
  async *values(): AsyncGenerator<{ kind: string; name: string }> {
    fsaLog.push(`${this.id} values`);
    for (const [name, e] of this.disk.files) yield e.kind === 'file' ? new FakeFileHandle(name, this.id) : new FakeDirectoryHandle(name, `${this.id}/${name}`);
  }
  async getFileHandle(name: string): Promise<FakeFileHandle> {
    fsaLog.push(`${this.id} getFileHandle ${canon(name)}`);
    const e = this.disk.files.get(name);
    if (!e || e.kind !== 'file')
      throw new DOMException('A requested file or directory could not be found at the time an operation was processed.', 'NotFoundError');
    return new FakeFileHandle(name, this.id);
  }
  cloneHandle(): DirectoryHandle {
    return new (this.constructor as typeof DirectoryHandle)(this.name, this.id);
  }
}

/** A handle with the permission methods, whose answers the case sets on its disk. */
export class FakeDirectoryHandle extends DirectoryHandle {
  async queryPermission(descriptor?: { mode?: string }): Promise<PermissionState> {
    fsaLog.push(`${this.id} query ${canon(descriptor)} -> ${this.disk.perm}`);
    return this.disk.perm;
  }
  async requestPermission(descriptor?: { mode?: string }): Promise<PermissionState> {
    this.disk.perm = this.disk.answer;
    fsaLog.push(`${this.id} request ${canon(descriptor)} -> ${this.disk.perm}`);
    return this.disk.perm;
  }
}

/** A handle from a browser without the permission methods. */
export class BareDirectoryHandle extends DirectoryHandle {}

class FakeFileHandle {
  readonly kind = 'file';
  readonly name: string;
  readonly dir: string;
  constructor(name: string, dir: string) {
    this.name = name;
    this.dir = dir;
  }
  async getFile(): Promise<File> {
    const e = disks.get(this.dir)?.files.get(this.name);
    if (!e) throw new DOMException('The requested file could not be read.', 'NotFoundError');
    return new File([e.content], this.name);
  }
}

/** What a case sees of a local-folder module: Readables, or a reference implementation's Solid accessors. */
export interface LocalFolderUnderTest {
  mod: {
    initLocalFolder(): Promise<void>;
    requestFolderPermission(): Promise<boolean>;
    pickFolder(): Promise<boolean>;
    disconnectFolder(): Promise<void>;
    isFileSystemAccessSupported(): boolean;
    isLocalId(id: string): boolean;
    localIdToName(id: string): string;
    listLocalPlayers(forceRefresh?: boolean): Promise<unknown[]>;
    loadLocalPlayerPoints(id: string): Promise<unknown[]>;
    clearLocalCache(): void;
  };
  name(): string | null;
  status(): string;
  /** Every change of the name and status since the last call (from the import on), in order. */
  drain(): string[];
}

export const FOLDER_SEEDS = Array.from({ length: 24 }, (_, i) => 6101 + i * 31);

function playerCsv(r: () => number): string {
  const rows = Math.floor(r() * 4);
  const head = r() < 0.7 ? 'lat,lng,name\n' : '';
  return head + Array.from({ length: rows }, (_, i) => `${((r() * 2 - 1) * 80).toFixed(5)},${((r() * 2 - 1) * 179).toFixed(5)},Place ${i}`).join('\n');
}

function makeDisk(r: () => number): Disk {
  const files = new Map<string, { kind: 'file' | 'directory'; content: string }>();
  const count = Math.floor(r() * 5);
  for (const n of NAMES.slice(0, count)) files.set(`${n}${r() < 0.2 ? '.CSV' : '.csv'}`, { kind: 'file', content: playerCsv(r) });
  if (r() < 0.5) files.set('notes.txt', { kind: 'file', content: 'not a player' });
  if (r() < 0.3) files.set('old.csv', { kind: 'directory', content: '' });
  return { files, perm: pick(r, ['granted', 'granted', 'prompt', 'denied'] as const), answer: pick(r, ['granted', 'granted', 'denied'] as const) };
}

const gw = globalThis as { window?: unknown; structuredClone: typeof structuredClone };

/** A folder on the fake disk (its files' text by name), and a handle to it. */
export function fakeFolder(name: string, id: string, files: Record<string, string>, perm: PermissionState = 'granted'): FakeDirectoryHandle {
  disks.set(id, { files: new Map(Object.entries(files).map(([k, content]) => [k, { kind: 'file' as const, content }])), perm, answer: 'granted' });
  return new FakeDirectoryHandle(name, id);
}

/** Makes structured cloning (fake-indexeddb's) keep a fake handle, as a browser keeps a real one. Returns the undo. */
export function cloneHandles(): () => void {
  const realClone = gw.structuredClone;
  gw.structuredClone = ((v: unknown, o?: StructuredSerializeOptions) =>
    v instanceof DirectoryHandle ? v.cloneHandle() : realClone(v, o)) as typeof structuredClone;
  return () => {
    gw.structuredClone = realClone;
    disks.clear();
  };
}

export async function localFolderCase(load: () => Promise<LocalFolderUnderTest>, seed: number): Promise<string> {
  const r = rng(seed);
  const lines: string[] = [];
  fsaLog = [];
  disks.clear();
  const backend = pick(r, ['idb', 'idb', 'idb', 'memory'] as const);
  const p = installPlatform(backend);
  const uncloneHandles = cloneHandles();
  let picks = 0;
  const pickerAnswers: Array<'folder' | 'bare' | 'abort' | 'error'> = Array.from({ length: 6 }, () =>
    pick(r, ['folder', 'folder', 'bare', 'abort', 'error'] as const),
  );
  const showDirectoryPicker = async (options?: unknown) => {
    const answer = pickerAnswers[picks++ % pickerAnswers.length];
    fsaLog.push(`picker ${canon(options)} -> ${answer}`);
    if (answer === 'abort') throw new DOMException('The user aborted a request.', 'AbortError');
    if (answer === 'error') throw new DOMException('Must be handling a user gesture to show a file picker.', 'SecurityError');
    const id = `dir-${picks}`;
    disks.set(id, makeDisk(r));
    return answer === 'bare' ? new BareDirectoryHandle(`folder-${picks}`, id) : new FakeDirectoryHandle(`folder-${picks}`, id);
  };
  const windowKind = pick(r, ['fsa', 'fsa', 'fsa', 'fsa', 'plain', 'none'] as const);
  if (windowKind === 'fsa') gw.window = { showDirectoryPicker };
  if (windowKind === 'plain') gw.window = {};
  lines.push(`backend ${backend} window ${windowKind}`);
  try {
    if (p.factory && r() < 0.6) {
      disks.set('saved', makeDisk(r));
      const bare = r() < 0.2;
      await seedDb(p.factory, 'tpg-local-folder', 1, 'handles', [
        ['dir', bare ? new BareDirectoryHandle('saved-folder', 'saved') : new FakeDirectoryHandle('saved-folder', 'saved')],
      ]);
      lines.push(`a saved folder${bare ? ' (no permission methods)' : ''}`);
    }
    const { value: script, log } = await capturingConsole(async () => {
      let m = await load();
      const state = () => `name=${canon(m.name())} status=${canon(m.status())} changes=${canon(m.drain())}`;
      await settle();
      lines.push(`loaded supported=${m.mod.isFileSystemAccessSupported()} ${state()}`);
      let known: string[] = ['local:missing.csv', 'local:player-a.csv'];
      const steps = 8 + Math.floor(r() * 10);
      for (let s = 0; s < steps; s++) {
        const op = Math.floor(r() * 13);
        let out: string;
        if (op === 0) out = `init -> ${await settled(m.mod.initLocalFolder())}`;
        else if (op <= 2) out = `pick -> ${await settled(m.mod.pickFolder())}`;
        else if (op === 3) out = `request -> ${await settled(m.mod.requestFolderPermission())}`;
        else if (op <= 5) {
          const force = r() < 0.4;
          const res = await settled(m.mod.listLocalPlayers(force));
          const ids = /^ok /.test(res) ? [...res.matchAll(/"discord_id":s:"([^"]*)"/g)].map((x) => x[1]) : [];
          if (ids.length) known = [...ids, 'local:missing.csv'];
          out = `list force=${force} -> ${res}`;
        } else if (op <= 7) {
          const id = pick(r, known);
          const first = await settled(m.mod.loadLocalPlayerPoints(id));
          // Again: a player's points are read from the file once, until the cache is cleared.
          const again = r() < 0.5 ? ` again -> ${await settled(m.mod.loadLocalPlayerPoints(id))}` : '';
          out = `points ${id} -> ${first}${again}`;
        } else if (op === 8) out = `disconnect -> ${await settled(m.mod.disconnectFolder())}`;
        else if (op === 9) {
          m.mod.clearLocalCache();
          out = 'clear cache';
        } else if (op === 10) {
          const d = [...disks.values()];
          for (const disk of d) disk.perm = pick(r, ['granted', 'prompt', 'denied'] as const);
          for (const disk of d) disk.files.set(`${pick(r, NAMES)}.csv`, { kind: 'file', content: playerCsv(r) });
          out = 'the browser changed the folders';
        } else if (op === 11) {
          out = `ids ${['local:player-b.csv', 'local:a.b.CSV', 'tracker:player-c', 'local:', 'LOCAL:x.csv'].map((id) => `${m.mod.isLocalId(id)}/${canon(m.mod.localIdToName(id))}`).join(' ')}`;
        } else {
          await settle();
          m = await load();
          await settle();
          out = `reloaded supported=${m.mod.isFileSystemAccessSupported()}`;
        }
        lines.push(`${out} | ${state()}`);
      }
      await settle();
      return lines;
    });
    return [...script, `fsa ${canon(fsaLog)}`, `console ${canon(log)}`, `stored:\n${await dumpPlatform(p)}`].join('\n');
  } finally {
    uncloneHandles();
    delete gw.window;
    clearPlatform();
  }
}

// ── The tracker import ──────────────────────────────────────────────────────

/** An importer's runImport: the package's, or a reference implementation's. */
export interface ImporterUnderTest {
  runImport(opts: Any, onProgress?: (p: ImportProgress) => void): Promise<unknown>;
}

/** The parse Worker's side, whatever it is: takes a request, posts the reply (synchronously). */
export type ParseSide = (request: Any, post: (reply: Any) => void) => void;

/**
 * How a case gets an importer. `spawn` makes one in-thread parse Worker (or throws, as `new Worker`
 * does where there are none). The package's side hands it to createTrackerImporter; a reference
 * implementation can install it as `globalThis.Worker`.
 */
export type MakeImporter = (spawn: () => FakeParseWorker) => Promise<ImporterUnderTest>;

const POISON = '<!-- the parse fails -->';
/** Immediates after which an import that hasn't settled is reported as pending (one whose Worker fell over never does). */
const HUNG = 5000;
const CRASH = '<!-- the worker falls over -->';

export class FakeParseWorker {
  onmessage: ((e: { data: Any }) => void) | null = null;
  onerror: ((e: { message?: string }) => void) | null = null;
  private terminated = false;
  constructor(
    private readonly n: number,
    private readonly side: ParseSide,
    private readonly log: string[],
  ) {}
  postMessage(message: Any): void {
    const data = structuredClone(message);
    this.log.push(`w${this.n} <- ${data.id} ${digest(String(data.kml)).slice(0, 10)}`);
    setImmediate(() => {
      if (this.terminated) return;
      if (String(data.kml).includes(CRASH)) {
        this.log.push(`w${this.n} falls over`);
        this.onerror?.({ message: 'the parser fell over' });
        return;
      }
      // A parse that fails in the Worker: the handler is handed what can't be parsed.
      const request = String(data.kml).includes(POISON) ? { id: data.id, kml: null } : data;
      this.side(request, (reply) => {
        const back = structuredClone(reply);
        this.log.push(
          `w${this.n} -> ${back.id} ${'error' in back ? `error ${back.error}` : `${back.rows.length} rows ${digest(canon(back.rows)).slice(0, 10)}`}`,
        );
        setImmediate(() => {
          if (!this.terminated) this.onmessage?.({ data: back });
        });
      });
    });
  }
  terminate(): void {
    this.terminated = true;
    this.log.push(`w${this.n} terminated`);
  }
}

export const IMPORT_SEEDS = Array.from({ length: 60 }, (_, i) => 7101 + i * 53);

type Step = 'net' | 429 | 500 | 502 | 503 | 404 | 403 | 'ok';
const PLANS: Step[][] = [
  [],
  [],
  [],
  ['net'],
  [429],
  [503, 500],
  ['net', 'net', 'net'],
  [429, 429, 429],
  [404],
  [403],
  ['net', 503, 'net'],
  [500, 'net', 'ok'],
  [502, 502],
];

function seasonKml(r: () => number, title: string, season: string): string {
  const rounds = Array.from({ length: 1 + Math.floor(r() * 3) }, (_, i) => {
    const target: [number, number] = [(r() * 2 - 1) * 70, (r() * 2 - 1) * 170];
    const results = Array.from({ length: Math.floor(r() * 5) }, (_, k) => {
      const kind = r();
      const p = kind < 0.1 ? `${pick(r, NAMES)} and ${pick(r, NAMES)}` : kind < 0.15 ? `${pick(r, NAMES)}/${pick(r, NAMES)}` : pick(r, NAMES);
      const fiveK = r() < 0.1;
      const ll: [number, number] | null = fiveK || r() < 0.1 ? null : [target[0] + (r() - 0.5) * 4, target[1] + (r() - 0.5) * 4];
      return { p, rank: r() < 0.1 ? null : k + 1, ll, km: r() * 900, fiveK };
    });
    return { n: r() < 0.15 ? 'x' : i + 1, label: `Place ${i + 1}`, target, results };
  });
  return seasonToKML({ title, season, rounds } as unknown as SeasonFile);
}

function trackerRows(r: () => number, seed: number, n: number): TrackerRow[] {
  return Array.from({ length: n }, (_, i) => {
    const kind = r();
    const link =
      kind < 0.55
        ? `https://www.google.com/maps/d/edit?mid=map-${seed}-${i}&usp=sharing`
        : kind < 0.8
          ? `https://example.invalid/leaderboards/board-${seed}-${i}.kml`
          : pick(r, ['see the thread', '', 'https://example.invalid/page.html', 'ftp://example.invalid/a.kml', 'https://other.invalid/x.KML']);
    const row: Record<string, string> = {
      Game: pick(r, ['game-1', 'game-2', 'game-3']),
      Link: link,
      Season: String(1 + Math.floor(r() * 3)),
      'Range start': r() < 0.25 ? '' : String(1 + Math.floor(r() * 9)),
      'Range end': '',
      Host: pick(r, [' host-a ', 'host-b', '']),
      'Discord thread/post link': '',
      'Discord server': pick(r, ['server-a', 'server-b', '']),
    };
    if (r() < 0.1) delete row.Host;
    if (r() < 0.1) delete row['Discord server'];
    if (r() < 0.1) delete row['Range start'];
    return row as TrackerRow;
  });
}

const csvCell = (s: string) => `"${s.replace(/"/g, '""')}"`;
const HEADERS = ['Game', 'Link', 'Season', 'Range start', 'Range end', 'Host', 'Discord thread/post link', 'Discord server'];

function officialRows(r: () => number): ImportRow[] {
  return Array.from({ length: 1 + Math.floor(r() * 4) }, (_, i) => ({
    game: 'game-official',
    season: '1',
    round: i + 1,
    type: r() < 0.25 ? 'answer' : 'guess',
    username: pick(r, NAMES),
    lat: (r() * 2 - 1) * 80,
    lng: (r() * 2 - 1) * 179,
    distance: '',
    rank: String(i + 1),
    source_mid: 'official',
    discord_server: '',
  }));
}

const g = globalThis as Any;

export async function importCase(make: MakeImporter, side: ParseSide, seed: number): Promise<string> {
  const r = rng(seed);
  const lines: string[] = [];
  const workerLog: string[] = [];
  const fetchLog: string[] = [];
  const sleeps: number[] = [];

  // The platform: the core count, setTimeout (the backoff, logged and run at once), the clocks.
  const navDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const cores = pick(r, ['none', 4, 1, 3, 6, 16, 0, 'no-navigator'] as const);
  if (cores === 'no-navigator') delete g.navigator;
  else
    Object.defineProperty(globalThis, 'navigator', {
      value: { hardwareConcurrency: cores === 'none' ? undefined : cores },
      configurable: true,
      writable: true,
    });
  const saved = { setTimeout: g.setTimeout, fetch: g.fetch, now: Date.now, perf: performance.now };
  g.setTimeout = (fn: () => void, ms?: number) => {
    sleeps.push(ms ?? 0);
    return setImmediate(fn);
  };
  Date.now = () => T0;
  let perf = 1000;
  performance.now = () => (perf += 12.25);

  const workers = pick(r, ['pool', 'pool', 'pool', 'pool', 'none', 'fails-later'] as const);
  let made = 0;
  const failAt = 2 + Math.floor(r() * 3);
  const spawn = () => {
    made++;
    if (workers === 'none') throw new ReferenceError('Worker is not defined');
    if (workers === 'fails-later' && made === failAt) throw new Error('too many workers');
    return new FakeParseWorker(made, side, workerLog);
  };
  lines.push(`cores ${cores} workers ${workers}${workers === 'fails-later' ? ` at ${failAt}` : ''}`);

  // The maps, and what every URL answers.
  const rows = trackerRows(r, seed, Math.floor(r() * 12));
  const plans = new Map<string, Step[]>();
  const bodies = new Map<string, string>();
  const crashOne = workers === 'pool' && r() < 0.12;
  let crashed = false;
  for (const t of rows) {
    const mid = /mid=([^&,\s]+)/.exec(t.Link)?.[1];
    const url = mid ? `https://www.google.com/maps/d/kml?mid=${mid}&forcekml=1` : t.Link.trim();
    plans.set(url, [...pick(r, PLANS)]);
    let body = r() < 0.08 ? 'not kml at all' : seasonKml(r, t.Game, t.Season);
    if (r() < 0.12) body += POISON;
    if (crashOne && !crashed && r() < 0.4) {
      body += CRASH;
      crashed = true;
    }
    bodies.set(url, body);
  }
  const passRows = r() < 0.6;
  const sheetUrl = `https://docs.google.com/spreadsheets/d/sheet-${seed}/edit${r() < 0.5 ? '#gid=7' : ''}`;
  const sheetCsv = `${HEADERS.join(',')}\n${rows.map((t) => HEADERS.map((h) => csvCell(t[h] ?? '')).join(',')).join('\n')}\n,,,\nonly,two`;
  const sheetPlan: Step[] = [pick(r, ['ok', 'ok', 'ok', 'ok', 500, 'net'] as const)];
  g.fetch = async (input: unknown, init?: { signal?: AbortSignal; headers?: unknown }) => {
    const url = String(input);
    fetchLog.push(`fetch ${url} headers=${canon(init?.headers)} signal=${init?.signal ? init.signal.aborted : 'none'}`);
    const isSheet = url.startsWith('https://docs.google.com/');
    const step = (isSheet ? sheetPlan : plans.get(url))?.shift() ?? 'ok';
    const delay = Math.floor(r() * 3);
    for (let i = 0; i < delay; i++) await new Promise<void>((res) => setImmediate(res));
    if (init?.signal?.aborted) throw new DOMException('This operation was aborted', 'AbortError');
    if (step === 'net') throw new TypeError('fetch failed');
    if (step !== 'ok') return new Response('busy', { status: step });
    return new Response(isSheet ? sheetCsv : (bodies.get(url) ?? 'unknown'), { status: 200 });
  };

  try {
    const { value: script, log } = await capturingConsole(async () => {
      const importer = await make(spawn);
      const imports = 1 + (r() < 0.3 ? 1 : 0);
      const overlap = imports === 2 && r() < 0.3;
      if (overlap) lines.push('two imports at once');
      const runs: Array<Promise<string>> = [];
      for (let k = 0; k < imports; k++) {
        const controller = new AbortController();
        const abortAt = r() < 0.15 ? Math.floor(r() * (rows.length + 1)) : -1;
        if (r() < 0.04) controller.abort();
        const opts: Record<string, unknown> = { sheetUrl, signal: controller.signal };
        if (passRows || k > 0) opts.trackers = rows;
        if (r() < 0.3) opts.concurrency = pick(r, [1, 2, 3]);
        if (r() < 0.15) opts.limit = Math.floor(r() * rows.length);
        if (r() < 0.4) opts.headersFor = (u: string) => (u.startsWith('https://example.invalid/') ? { Authorization: 'Bearer token-a' } : undefined);
        const extra = r();
        if (extra < 0.2) opts.extraRows = officialRows(r);
        else if (extra < 0.35) {
          const official = officialRows(r);
          opts.extraRows = (async () => {
            for (let i = 0; i < 3; i++) await new Promise<void>((res) => setImmediate(res));
            return official;
          })();
        } else if (extra < 0.43) opts.extraRows = Promise.reject(new Error('the official API is down'));
        if (opts.extraRows instanceof Promise) (opts.extraRows as Promise<unknown>).catch(() => {});
        const progress: string[] = [];
        const run = settled(
          importer.runImport(opts, (pr) => {
            progress.push(canon(pr));
            if (pr.phase === 'fetching' && pr.completed === abortAt) controller.abort();
          }),
        ).then((res) => `import ${k}: ${res.length > 4000 ? `${res.slice(0, 200)}… ${digest(res)}` : res}\nprogress ${k}: ${progress.join(' ')}`);
        if (overlap) {
          runs.push(run);
        } else {
          const done = await Promise.race([
            run,
            (async () => {
              await settle(HUNG);
              return null;
            })(),
          ]);
          lines.push(done ?? `import ${k}: still pending (a Worker fell over)`);
          if (done === null) break;
        }
      }
      if (runs.length) {
        const all = await Promise.race([
          Promise.all(runs),
          (async () => {
            await settle(HUNG);
            return null;
          })(),
        ]);
        lines.push(...(all ?? ['overlapping imports: still pending']));
      }
      await settle(60);
      return lines;
    });
    return [...script, `spawned ${made}`, ...workerLog, ...fetchLog, `sleeps ${canon(sleeps)}`, `console ${canon(log)}`].join('\n');
  } finally {
    g.setTimeout = saved.setTimeout;
    Date.now = saved.now;
    performance.now = saved.perf;
    g.fetch = saved.fetch;
    if (navDescriptor) Object.defineProperty(globalThis, 'navigator', navDescriptor);
  }
}
