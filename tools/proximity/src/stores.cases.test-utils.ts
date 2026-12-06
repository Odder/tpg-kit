// The golden cases for Proximity's base: the stores (closest, analysis, the polygon filter, the KML
// overlay, the two target stores), the start-up restore, Analysis' model (setups, roster, share,
// link-import) and the saved target, played against their recording by stores.equivalence.test.ts. A
// case uses only the modules' own exports, the storage and the fetch.
//
// A case starts with a page load (`load`): fresh modules, read from what the case stored before, in the
// recording's order: the polygon filter and the KML overlay first, restored in the tool's start(), then
// the rest. Every line is something a store did or
// a caller saw:
// - each step's name, then what its call returned or threw;
// - every storage access in the order it happened (`local get <key>`, `local set <key> = <value>`,
//   `session …`, `local remove …`): what each store reads and writes, as it does it;
// - every fetch (its URL and options), answered from the case's My Maps (the mock's map of areas and
//   one of its tracker maps, which has no polygons; any other map is a 404), held until the step settles
//   so a load's order never depends on how fast a module loads;
// - the console (Solid's and the perf timers' lines left out; console.time's labels without durations);
// - what the step's probes read (`= …`), and everything stored once a step settles, when it changed:
//   localStorage and sessionStorage in key order, and IndexedDB (the KV layer's `tpg-kv`, where the
//   rosters live).
// Ids, randomness and time are pinned: crypto.randomUUID counts, Math.random is seeded, and Date.now is
// a clock each step moves on by one second. A step that reads a signal or a store straight after
// writing it flushes Solid first (`a.solid.flush()`): a write shows at the next flush. All synthetic (D24): player-a style names, public
// landmarks, made-up maps.
import { createHash } from 'node:crypto';
import { MOCK_AREA_MAP, trackerMaps } from '@tpg-kit/client/mock';
import { encodeURLState } from '@tpg-kit/links';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import type { createRoot, flush } from 'solid-js';
import { dumpIdb, rng } from '../../../packages/browser/src/golden.test-utils';
import type * as LinkImport from './analysis/link-import';
import type * as Roster from './analysis/roster';
import type * as Setups from './analysis/setups';
import type * as Share from './analysis/share';
import type * as SavedTarget from './saved-target';
import type * as Analysis from './stores/analysis';
import type * as Closest from './stores/closest';
import type * as KmlOverlay from './stores/kml-overlay';
import type * as PolygonFilter from './stores/polygon-filter';
import type * as Targets from './stores/targets';

/** The modules a case plays on. */
export interface ProximityApi {
  closest: typeof Closest;
  analysis: typeof Analysis;
  polygonFilter: typeof PolygonFilter;
  kmlOverlay: typeof KmlOverlay;
  targets: typeof Targets;
  setups: typeof Setups;
  roster: typeof Roster;
  share: typeof Share;
  linkImport: typeof LinkImport;
  savedTarget: typeof SavedTarget;
  /** The Solid this page load's modules run on (each load is fresh copies of the modules, Solid's included). */
  solid: { createRoot: typeof createRoot; flush: typeof flush };
}

/** A page load: fresh copies of the modules, the restore begun (the tool's start()). */
export type LoadProximity = () => Promise<ProximityApi>;

// Loose shapes: legacy cases store old-shaped data the types don't describe.
// biome-ignore lint/suspicious/noExplicitAny: legacy data is untyped on purpose
type Any = any;

export interface StoresCase {
  name: string;
  /** localStorage before the first load. */
  local?: Record<string, string>;
  /** sessionStorage before the first load (the tab's setup). */
  session?: Record<string, string>;
  /** The KV layer's IndexedDB records (`tpg-kv`, store `kv`) before the first load. */
  kv?: Record<string, unknown>;
  run(t: Steps): Promise<void>;
}

export interface Steps {
  /** The modules of the current page load. */
  readonly api: ProximityApi;
  /** A step: run `fn`, log what it returned or threw, let the stores' saves and the fetches settle, log what changed. */
  step(name: string, fn: (api: ProximityApi) => unknown): Promise<unknown>;
  /** A probe: a value, as text. */
  out(label: string, value: unknown): void;
  /** Reload the page: fresh modules over the same storage. */
  reload(): Promise<void>;
  /** localStorage.setItem throws for these keys from now on (a full quota); none: it doesn't. */
  full(keys: string[]): void;
}

// ── Values as text ──────────────────────────────────────────────────────────

const digest = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 12);

/** A FeatureCollection as its count, its first features' kinds and names, and a digest of all its geometry. */
function features(fc: GeoJSON.FeatureCollection): string {
  const kinds = fc.features.slice(0, 6).map((f) => `${f.geometry?.type ?? 'none'}${f.properties?.name ? `(${f.properties.name})` : ''}`);
  if (fc.features.length > 6) kinds.push('…');
  return `FeatureCollection[${fc.features.length}: ${kinds.join(', ')}; geometry ${digest(JSON.stringify(fc.features.map((f) => f.geometry)))}]`;
}

/** An exact, readable text for a value: numbers as JavaScript prints them, keys holding undefined written out. */
export function show(v: unknown): string {
  if (v === undefined) return 'undefined';
  if (v === null) return 'null';
  if (typeof v === 'number') return Object.is(v, -0) ? '-0' : String(v);
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'boolean' || typeof v === 'bigint') return String(v);
  if (typeof v === 'function') return `[function ${v.name}]`;
  if (Array.isArray(v)) return `[${v.map(show).join(',')}]`;
  if (v instanceof Map) return `Map{${[...v].map(([k, x]) => `${show(k)}=>${show(x)}`).join(',')}}`;
  if (v instanceof Set) return `Set{${[...v].map(show).join(',')}}`;
  if (isError(v)) return `Error(${JSON.stringify(errorText(v))})`;
  const o = v as Record<string, unknown>;
  if (o.type === 'FeatureCollection' && Array.isArray(o.features)) return features(o as unknown as GeoJSON.FeatureCollection);
  return `{${Object.keys(o)
    .map((k) => `${JSON.stringify(k)}:${show(o[k])}`)
    .join(',')}}`;
}

/** An error by its name and message; a SyntaxError (JSON.parse's) by its name only, as its message is the engine's. */
const errorText = (e: { name: string; message: string }) => (e.name === 'SyntaxError' ? e.name : `${e.name}: ${e.message}`);
const isError = (a: unknown): a is { name: string; message: string } =>
  a instanceof Error || (typeof a === 'object' && a !== null && typeof (a as Error).name === 'string' && typeof (a as Error).message === 'string');
const arg = (a: unknown) => (typeof a === 'string' ? a : isError(a) ? errorText(a) : show(a));

// ── The platform: storage logged, a clock, ids, a fetch held until the step settles ──

const KML_EXPORT = 'https://www.google.com/maps/d/kml?mid=';

/** The case's My Maps: the mock's map of areas (two shapes and a marker) and a tracker map (points only). */
export const AREAS = MOCK_AREA_MAP.url;
export const POINTS_ONLY = 'https://www.google.com/maps/d/viewer?mid=mock-alpha-1';
export const GONE = 'https://www.google.com/maps/d/viewer?mid=mock-gone';

function answer(url: string): Response {
  const mid = url.startsWith(KML_EXPORT) ? new URL(url).searchParams.get('mid') : null;
  const kml = mid === MOCK_AREA_MAP.mid ? MOCK_AREA_MAP.kml : mid === 'mock-alpha-1' ? trackerMaps().get(mid) : undefined;
  return kml === undefined
    ? new Response('Not found', { status: 404 })
    : new Response(kml, { status: 200, headers: { 'Content-Type': 'application/vnd.google-earth.kml+xml' } });
}

/** A macrotask: setImmediate where there is one (fake-indexeddb schedules its events with it), else a timer. */
const tick = () => new Promise<void>((r) => (typeof setImmediate === 'function' ? setImmediate(r) : setTimeout(r, 0)));
const settle = async () => {
  for (let i = 0; i < 30; i++) await tick();
  await new Promise<void>((r) => setTimeout(r, 0));
};

function storageText(s: Storage): string[] {
  const keys: string[] = [];
  for (let i = 0; i < s.length; i++) keys.push(s.key(i) as string);
  return keys.sort().map((k) => `  ${k} = ${JSON.stringify(s.getItem(k))}`);
}

/** Play one case on the modules: its lines. */
export async function playStores(c: StoresCase, load: LoadProximity): Promise<string[]> {
  const lines: string[] = [];
  const log = (l: string) => lines.push(l);

  // storage, cleared and seeded, every access logged
  localStorage.clear();
  sessionStorage.clear();
  for (const [k, v] of Object.entries(c.local ?? {})) localStorage.setItem(k, v);
  for (const [k, v] of Object.entries(c.session ?? {})) sessionStorage.setItem(k, v);
  let fullKeys: string[] = [];
  const proto = Storage.prototype;
  const saved = { getItem: proto.getItem, setItem: proto.setItem, removeItem: proto.removeItem };
  const which = (s: Storage) => (s === localStorage ? 'local' : 'session');
  proto.getItem = function (this: Storage, k: string) {
    log(`${which(this)} get ${k}`);
    return saved.getItem.call(this, k);
  };
  proto.setItem = function (this: Storage, k: string, v: string) {
    if (this === localStorage && fullKeys.includes(k)) {
      log(`local set ${k} refused (full)`);
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    }
    log(`${which(this)} set ${k} = ${JSON.stringify(String(v))}`);
    return saved.setItem.call(this, k, v);
  };
  proto.removeItem = function (this: Storage, k: string) {
    log(`${which(this)} remove ${k}`);
    return saved.removeItem.call(this, k);
  };

  // IndexedDB: a fresh one, seeded
  const g = globalThis as { indexedDB?: unknown; IDBKeyRange?: unknown };
  const factory = new IDBFactory();
  g.indexedDB = factory;
  g.IDBKeyRange = IDBKeyRange;
  if (c.kv) {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = factory.open('tpg-kv', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('kv', 'readwrite');
      for (const [k, v] of Object.entries(c.kv ?? {})) tx.objectStore('kv').put(v, k);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }

  // ids, randomness, time
  let uuid = 0;
  const cr = globalThis.crypto as Crypto & { randomUUID: () => string };
  const ownUuid = Object.getOwnPropertyDescriptor(cr, 'randomUUID');
  Object.defineProperty(cr, 'randomUUID', { configurable: true, writable: true, value: () => `uuid-${++uuid}` });
  const random = Math.random;
  const now = Date.now;
  let clock = 1_767_225_600_000; // 2026-01-01T00:00:00Z
  Math.random = rng(65);
  Date.now = () => (new Error().stack?.includes('fake-indexeddb') ? now() : clock);

  // the fetch: logged, held until the step settles
  const held: (() => void)[] = [];
  const fetchBefore = globalThis.fetch;
  globalThis.fetch = ((url: string, init?: RequestInit) => {
    log(`fetch ${url}${init === undefined ? '' : ` ${show(init)}`}`);
    return new Promise<Response>((resolve) => held.push(() => resolve(answer(String(url)))));
  }) as typeof fetch;
  const release = async () => {
    await settle();
    while (held.length) {
      held.shift()?.();
      await settle();
    }
  };

  // the console
  const con = console as unknown as Record<string, (...a: unknown[]) => void>;
  const savedConsole = { log: con.log, info: con.info, warn: con.warn, error: con.error, time: con.time, timeEnd: con.timeEnd };
  for (const kind of ['log', 'info', 'warn', 'error'] as const) {
    con[kind] = (...args: unknown[]) => {
      const text = args.map(arg).join(' ');
      // perf timings, and Solid's own warnings (each page load is a fresh copy of the modules, Solid's included)
      if (text.includes('[PERF') || /^computations created outside|^You appear to have multiple instances of Solid/.test(text)) return;
      log(`console.${kind} ${text}`);
    };
  }
  con.time = (label: unknown) => log(`console.time ${String(label)}`);
  con.timeEnd = (label: unknown) => log(`console.timeEnd ${String(label)}`);

  let stored = '';
  const dumpIfChanged = async () => {
    const text = [
      'localStorage',
      ...storageText(localStorage),
      'sessionStorage',
      ...storageText(sessionStorage),
      'indexedDB',
      ...((await dumpIdb(factory)) || '(none)').split('\n').map((l) => `  ${l}`),
    ];
    // read the storage without logging the reads
    const joined = text.join('\n');
    if (joined !== stored) {
      stored = joined;
      lines.push('-- stored', ...text);
    }
  };
  const quiet = async <T>(fn: () => Promise<T> | T): Promise<T> => {
    proto.getItem = saved.getItem;
    try {
      return await fn();
    } finally {
      proto.getItem = function (this: Storage, k: string) {
        log(`${which(this)} get ${k}`);
        return saved.getItem.call(this, k);
      };
    }
  };

  let api: ProximityApi | null = null;
  const pageLoad = async (label: string) => {
    clock += 1000;
    log(`== ${label}`);
    api = await load();
    await release();
    await quiet(dumpIfChanged);
  };

  const steps: Steps = {
    get api() {
      if (!api) throw new Error('no page loaded');
      return api;
    },
    async step(name, fn) {
      clock += 1000;
      log(`-- ${name}`);
      // The call runs while its fetches are answered (they're held until then), and is logged once it settles.
      let outcome: Promise<{ ok: true; value: unknown } | { ok: false; error: unknown }>;
      try {
        outcome = Promise.resolve(fn(steps.api)).then(
          (value) => ({ ok: true as const, value }),
          (error: unknown) => ({ ok: false as const, error }),
        );
      } catch (error) {
        outcome = Promise.resolve({ ok: false as const, error });
      }
      await release();
      const settled = await outcome;
      log(settled.ok ? `-> ${show(settled.value)}` : `throws ${arg(settled.error)}`);
      await release();
      await quiet(dumpIfChanged);
      return settled.ok ? settled.value : undefined;
    },
    out(label, value) {
      log(`= ${label}: ${show(value)}`);
    },
    reload: () => pageLoad('reload'),
    full(keys) {
      fullKeys = keys;
    },
  };

  try {
    await quiet(dumpIfChanged);
    await pageLoad('load');
    await c.run(steps);
    return lines;
  } finally {
    Object.assign(proto, saved);
    Object.assign(con, savedConsole);
    globalThis.fetch = fetchBefore;
    Math.random = random;
    Date.now = now;
    if (ownUuid) Object.defineProperty(cr, 'randomUUID', ownUuid);
    else delete (cr as { randomUUID?: unknown }).randomUUID;
    delete g.indexedDB;
    delete g.IDBKeyRange;
    localStorage.clear();
    sessionStorage.clear();
  }
}

// ── Probes ──────────────────────────────────────────────────────────────────

const EIFFEL = { lat: 48.8584, lng: 2.2945 };
const COLOSSEUM = { lat: 41.8902, lng: 12.4922 };
const LIBERTY = { lat: 40.6892, lng: -74.0445 };
const OPERA = { lat: -33.8568, lng: 151.2153 };
/** In Area A (the box), in Area B (the triangle), and outside both. */
const IN_A = { lat: 48.5, lng: 2.5 };
const IN_B = { lat: 41.3, lng: 12.5 };

const pts = (...cs: { lat: number; lng: number }[]) => cs.map((c, i) => ({ ...c, description: `spot ${i + 1}` }));

function closestState(t: Steps) {
  const c = t.api.closest;
  t.out('players', c.players);
  t.out('groups', c.groups);
  t.out('myGroupId', c.myGroupId());
}

function filterState(t: Steps) {
  const f = t.api.polygonFilter;
  t.out('filter', {
    data: f.polygonFilterData(),
    raw: f.polygonFilterRawData(),
    fileName: f.polygonFilterFileName(),
    visible: f.polygonFilterVisible(),
    mode: f.polygonFilterMode(),
    active: f.polygonFilterActive(),
    loading: f.polygonFilterLoading(),
  });
}

function overlayState(t: Steps) {
  const k = t.api.kmlOverlay;
  t.out('overlay', { data: k.kmlData(), fileName: k.kmlFileName(), visible: k.kmlVisible(), loading: k.kmlLoading() });
}

function targetState(t: Steps, which: 'closestTargets' | 'midpointTargets') {
  const s = t.api.targets[which];
  t.out(which, {
    targets: s.targets,
    mode: s.targetMode(),
    radius: s.circleRadius(),
    provenance: s.provenance(),
    valid: s.validTargets().map((v) => v.id),
    first: s.firstTargetCoord(),
  });
}

function setupState(t: Steps) {
  const s = t.api.setups;
  t.out('setups', s.setups());
  t.out('active', s.activeSetupId());
  t.out('activeSetup', s.activeSetup());
}

const KML_FILE = MOCK_AREA_MAP.kml;

/** A file someone picked, with the text() a browser's File has (jsdom's lacks it). */
const file = (name: string, text: string): File => Object.assign(new File([text], name), { text: async () => text });
const GEOJSON_ROUTE = JSON.stringify({
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { name: 'Route 1' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [2.2945, 48.8584],
          [12.4922, 41.8902],
        ],
      },
    },
  ],
});

// ── The cases ───────────────────────────────────────────────────────────────

export function storesCases(): StoresCase[] {
  return [
    // ─── the closest store ───
    {
      name: 'closest: players added, named by their data, recoloured, removed; saved and restored',
      async run(t) {
        const [p1, p2, p3] = (await t.step('three players', (a) =>
          [a.closest.addPlayer(), a.closest.addPlayer(), a.closest.addPlayer()].map((p) => p.id),
        )) as string[];
        await t.step("player 2's data from a CSV (named after it)", (a) =>
          a.closest.updatePlayer(p2, { source: 'csv', name: 'player-b-points.csv', points: pts(EIFFEL, COLOSSEUM) }),
        );
        await t.step("player 3's data from a tracker player", (a) =>
          a.closest.updatePlayer(p3, { source: 'user', name: 'player-c', discordId: '100000000000000003', points: pts(LIBERTY) }),
        );
        await t.step('an update with no name keeps the name', (a) => a.closest.updatePlayer(p1, { points: pts(OPERA) }));
        await t.step('player 1 removed (the rest recoloured)', (a) => a.closest.removePlayer(p1));
        closestState(t);
        await t.step('a player as it is given', (a) =>
          a.closest.addPlayer({ id: 'given', name: 'Given', color: '#000000', data: { source: null, name: '', points: [] } }),
        );
        await t.step('generatePlayerName', (a) => [
          a.closest.generatePlayerName({ source: 'csv', name: 'player-d-long-name.csv', points: [] }),
          a.closest.generatePlayerName({ source: 'csv', name: '.csv', points: [] }),
        ]);
        await t.reload();
        await t.step('loadPlayersFromStorage', (a) => a.closest.loadPlayersFromStorage());
        closestState(t);
        await t.step('clearPlayersFromStorage', (a) => a.closest.clearPlayersFromStorage());
        await t.step('loadPlayersFromStorage, nothing stored', (a) => a.closest.loadPlayersFromStorage());
      },
    },
    {
      name: 'closest: groups and members edited, my group set and cleared; saved and restored',
      async run(t) {
        const [g1, g2] = (await t.step('two groups', (a) =>
          [a.closest.addGroup(), a.closest.addGroup(a.closest.createGroup('Blue'))].map((g) => g.id),
        )) as string[];
        await t.step('renamed', (a) => a.closest.renameGroup(g1, 'Red'));
        const [m1, , m3] = (await t.step('members added', (a) =>
          [
            a.closest.addMemberToGroup(g1),
            a.closest.addMemberToGroup(g1, {
              id: 'm-b',
              name: 'player-b',
              enabled: true,
              data: { source: 'user', name: 'player-b', discordId: '100000000000000002', points: pts(EIFFEL) },
            }),
            a.closest.addMemberToGroup(g2),
          ].map((m) => m.id),
        )) as string[];
        await t.step('member data, toggled, set, renamed', async (a) => {
          a.closest.updateMemberData(g1, m1, { source: 'csv', name: 'player-a.csv', points: pts(COLOSSEUM, LIBERTY) });
          a.closest.toggleMemberEnabled(g1, 'm-b');
          a.closest.setMemberEnabled(g2, m3, false);
          a.closest.renameMember(g1, m1, 'player-a');
        });
        await t.step('my group', (a) => a.closest.setMyGroupId(g2));
        closestState(t);
        await t.reload();
        closestState(t);
        await t.step('loadGroupsFromStorage', (a) => a.closest.loadGroupsFromStorage());
        closestState(t);
        await t.step('a member removed, then my group (it clears)', (a) => {
          a.closest.removeMemberFromGroup(g1, m1);
          a.closest.removeGroup(g2);
        });
        closestState(t);
        await t.step('resetClosest', (a) => a.closest.resetClosest());
        closestState(t);
        await t.step('clearGroupsFromStorage', (a) => a.closest.clearGroupsFromStorage());
      },
    },
    {
      name: 'closest: the antipode saved and loaded, and computed',
      async run(t) {
        await t.step('defaults', (a) => [a.closest.antipodeRadius(), a.closest.showAntipodeZone()]);
        await t.step('loadAntipodeSettings, nothing stored', (a) => a.closest.loadAntipodeSettings());
        await t.step('changed and saved', (a) => {
          a.closest.setAntipodeRadius(12.5);
          a.closest.setShowAntipodeZone(false);
          a.solid.flush();
          a.closest.saveAntipodeSettings();
        });
        await t.reload();
        await t.step('loadAntipodeSettings', (a) => {
          const loaded = a.closest.loadAntipodeSettings();
          a.solid.flush();
          return [loaded, a.closest.antipodeRadius(), a.closest.showAntipodeZone()];
        });
        await t.step('getAntipode', (a) => [a.closest.getAntipode(EIFFEL), a.closest.getAntipode(LIBERTY), a.closest.getAntipode({ lat: 0, lng: 0 })]);
      },
    },
    {
      name: 'closest: single mode points added, ignored, removed',
      async run(t) {
        await t.step('the mode', (a) => {
          a.closest.setMode('multi');
          a.solid.flush();
          return a.closest.mode();
        });
        await t.step('a point into no dataset makes one', (a) => a.closest.addPointToDataset(EIFFEL, 'first'));
        await t.step('another', (a) => a.closest.addPointToDataset(COLOSSEUM));
        await t.step('ignored', (a) => {
          a.closest.ignorePoint({ lat: 41.89020001, lng: 12.4922 });
          a.solid.flush();
          return [a.closest.isPointIgnored(COLOSSEUM), a.closest.isPointIgnored(EIFFEL), [...a.closest.singleIgnoredPoints()]];
        });
        await t.step('unignored, ignored again', (a) => {
          a.closest.unignorePoint(COLOSSEUM);
          a.closest.ignorePoint(COLOSSEUM);
          a.solid.flush();
          return [...a.closest.singleIgnoredPoints()];
        });
        await t.step('removed (and unignored)', (a) => {
          a.closest.removePointFromDataset({ ...COLOSSEUM });
          a.solid.flush();
          return [a.closest.singlePlayerData(), [...a.closest.singleIgnoredPoints()]];
        });
        await t.step('loading', (a) => {
          a.closest.setIsLoading(true);
          a.solid.flush();
          return a.closest.isLoading();
        });
      },
    },
    {
      name: 'closest: old-shaped stored players, groups and antipode (legacy reads)',
      local: {
        // an import with no source (→ csv) and no sourceName (→ the player's name); a player without points
        tpg_closest_players: JSON.stringify([
          { id: 'p1', name: 'player-a', importedPoints: [{ lat: 48.8584, lng: 2.2945 }] },
          { id: 'p2', name: 'player-b' },
          { id: 'p3', name: 'player-c', importedPoints: [], source: 'user', sourceName: 'x' },
          { id: 'p4', name: 'player-d', importedPoints: [{ lat: 1, lng: 2, description: 'd' }], source: 'community', sourceName: 'community.csv' },
        ]),
        // members without enabled, source, sourceName or points; a group without members
        tpg_closest_groups: JSON.stringify([
          {
            id: 'g1',
            name: 'Team 1',
            members: [
              { id: 'm1', name: 'player-a' },
              { id: 'm2', name: 'player-b', enabled: false, source: 'user', discordId: '100000000000000002', points: [{ lat: 3, lng: 4 }] },
            ],
          },
          { id: 'g2', name: 'Team 2' },
        ]),
        tpg_closest_my_group: 'g2',
        tpg_closest_antipode: JSON.stringify({ radius: '7', showZone: false }),
      },
      async run(t) {
        await t.step('load all three', (a) => [a.closest.loadPlayersFromStorage(), a.closest.loadGroupsFromStorage(), a.closest.loadAntipodeSettings()]);
        closestState(t);
        await t.step('the antipode', (a) => [a.closest.antipodeRadius(), a.closest.showAntipodeZone()]);
      },
    },
    {
      name: 'closest: stored values it refuses (not JSON, empty, not lists), and a full storage',
      local: {
        tpg_closest_players: '{not json',
        tpg_closest_groups: '[]',
        tpg_closest_antipode: 'nope',
      },
      async run(t) {
        await t.step('load all three', (a) => [a.closest.loadPlayersFromStorage(), a.closest.loadGroupsFromStorage(), a.closest.loadAntipodeSettings()]);
        await t.step('players stored as an empty list, groups as an object', () => {
          localStorage.setItem('tpg_closest_players', '[]');
          localStorage.setItem('tpg_closest_groups', '{"id":"g"}');
        });
        await t.step('load both', (a) => [a.closest.loadPlayersFromStorage(), a.closest.loadGroupsFromStorage()]);
        t.full(['tpg_closest_players', 'tpg_closest_groups', 'tpg_closest_my_group', 'tpg_closest_antipode']);
        await t.step('saves refused', (a) => {
          a.closest.addPlayer();
          a.closest.addGroup();
          a.closest.setMyGroupId('x');
          a.closest.saveAntipodeSettings();
        });
        t.full([]);
      },
    },

    // ─── the analysis store (Midpoint's teams) ───
    {
      name: 'analysis: teams added, players set (named after both), removed; saved and restored',
      async run(t) {
        const [t1, t2] = (await t.step('two teams', (a) => [a.analysis.addTeam(), a.analysis.addTeam()].map((x) => x.id))) as string[];
        await t.step("team 1's player A", (a) => a.analysis.updateTeamPlayer(t1, 'A', { source: 'csv', name: 'player-a.csv', points: pts(EIFFEL) }));
        await t.step("team 1's player B", (a) =>
          a.analysis.updateTeamPlayer(t1, 'B', {
            source: 'user',
            name: 'player-b',
            discordId: '100000000000000002',
            communityId: 'c-1',
            points: pts(COLOSSEUM, OPERA),
          }),
        );
        await t.step("team 2's player B only", (a) => a.analysis.updateTeamPlayer(t2, 'B', { source: 'community', name: 'player-c', points: pts(LIBERTY) }));
        await t.step('a team as it is given', (a) =>
          a.analysis.addTeam({
            id: 'given',
            name: 'Given',
            color: '#000000',
            playerA: a.analysis.createEmptyPlayer(),
            playerB: a.analysis.createEmptyPlayer(),
          }),
        );
        await t.step('team 1 removed', (a) => a.analysis.removeTeam(t1));
        t.out('teams', t.api.analysis.teams);
        await t.step('generateTeamName', (a) => [
          a.analysis.generateTeamName({ source: null, name: 'abcdef.csv', points: [] }, { source: null, name: '', points: [] }),
          a.analysis.generateTeamName({ source: null, name: '', points: [] }, { source: null, name: 'xyz', points: [] }),
          a.analysis.generateTeamName({ source: null, name: '', points: [] }, { source: null, name: '', points: [] }),
        ]);
        await t.reload();
        await t.step('loadTeamsFromStorage', (a) => a.analysis.loadTeamsFromStorage());
        t.out('teams', t.api.analysis.teams);
        await t.step('resetAnalysis, then cleared', (a) => {
          a.analysis.resetAnalysis();
          a.analysis.clearTeamsFromStorage();
          return a.analysis.loadTeamsFromStorage();
        });
      },
    },
    {
      name: 'analysis: old-shaped stored teams (legacy reads) and values it refuses',
      local: {
        tpg_compare_teams: JSON.stringify([
          { id: 't1', name: 'Team 1' },
          {
            id: 't2',
            name: 'Team 2',
            playerA: { source: 'csv', name: 'a.csv', points: [] },
            playerB: { source: 'user', name: 'player-b', discordId: '100000000000000002', points: [{ lat: 5, lng: 6 }] },
          },
        ]),
      },
      async run(t) {
        await t.step('loadTeamsFromStorage', (a) => a.analysis.loadTeamsFromStorage());
        t.out('teams', t.api.analysis.teams);
        await t.step('not JSON', (a) => {
          localStorage.setItem('tpg_compare_teams', 'x');
          return a.analysis.loadTeamsFromStorage();
        });
        await t.step('an empty list', (a) => {
          localStorage.setItem('tpg_compare_teams', '[]');
          return a.analysis.loadTeamsFromStorage();
        });
        t.full(['tpg_compare_teams']);
        await t.step('a save refused', (a) => a.analysis.addTeam());
        t.full([]);
      },
    },

    // ─── the polygon filter ───
    {
      name: 'polygon filter: set from a My Maps link, its mode flipped, points filtered, cleared',
      async run(t) {
        filterState(t);
        await t.step('from the map of areas', (a) => a.polygonFilter.loadPolygonFilterFromMyMaps(`  ${AREAS}  `));
        filterState(t);
        const points = pts(IN_A, IN_B, LIBERTY, OPERA);
        await t.step('the points inside, and the filter applied', (a) =>
          a.solid.createRoot((dispose) => {
            const inside = a.polygonFilter.usePolygonInsideSet(() => points);
            const out = [[...inside()], a.polygonFilter.applyPolygonFilter(points, inside()), a.polygonFilter.applyPolygonFilter(points)];
            dispose();
            return out;
          }),
        );
        await t.step('outside', (a) => {
          a.polygonFilter.setPolygonFilterMode('outside');
          a.solid.flush();
          return [a.polygonFilter.polygonFilterMode(), a.polygonFilter.applyPolygonFilter(points)];
        });
        await t.step('switched off, hidden', (a) => {
          a.polygonFilter.setPolygonFilterActive(false);
          a.polygonFilter.setPolygonFilterVisible(false);
          a.solid.flush();
          return a.polygonFilter.applyPolygonFilter(points);
        });
        filterState(t);
        await t.reload();
        await t.step('after a reload the mode stays, and the filter is back', () => {});
        filterState(t);
        await t.step('cleared', (a) => a.polygonFilter.clearPolygonFilter());
        filterState(t);
        await t.step('a map without polygons', (a) => a.polygonFilter.loadPolygonFilterFromMyMaps(POINTS_ONLY));
        await t.step('a map that is gone', (a) => a.polygonFilter.loadPolygonFilterFromMyMaps(GONE));
        await t.step('not a My Maps link', (a) => a.polygonFilter.loadPolygonFilterFromMyMaps('https://example.invalid/map'));
        filterState(t);
      },
    },
    {
      name: 'polygon filter: set from a file (not remembered), and a file without polygons',
      async run(t) {
        await t.step('a KML file', (a) => a.polygonFilter.loadPolygonFilterFile(file('areas.kml', KML_FILE)));
        filterState(t);
        await t.step('the filter applied', (a) => a.polygonFilter.applyPolygonFilter(pts(IN_A, LIBERTY, IN_B)));
        await t.step('a GeoJSON file with a line only', (a) => a.polygonFilter.loadPolygonFilterFile(file('route.geojson', GEOJSON_ROUTE)));
        filterState(t);
        await t.reload();
        filterState(t);
      },
    },
    {
      name: 'polygon filter: a stored mode it doesn’t know, and a full storage',
      local: { tpg_polygon_filter_mode: 'sideways' },
      async run(t) {
        filterState(t);
        t.full(['tpg_polygon_filter_mode', 'tpg_polygon_filter_url']);
        await t.step('mode and link, not saved', async (a) => {
          a.polygonFilter.setPolygonFilterMode('inside');
          await a.polygonFilter.loadPolygonFilterFromMyMaps(AREAS);
        });
        filterState(t);
        t.full([]);
      },
    },

    // ─── the KML overlay ───
    {
      name: 'KML overlay: loaded from a My Maps link and from files, hidden, cleared',
      async run(t) {
        overlayState(t);
        await t.step('isMyMapsUrl', (a) => [
          a.kmlOverlay.isMyMapsUrl(AREAS),
          a.kmlOverlay.isMyMapsUrl('https://example.invalid/x'),
          a.kmlOverlay.isMyMapsUrl(` ${POINTS_ONLY} `),
        ]);
        await t.step('from the map of areas', (a) => a.kmlOverlay.loadFromMyMapsUrl(` ${AREAS}\n`));
        overlayState(t);
        await t.step('hidden', (a) => a.kmlOverlay.setKmlVisible(false));
        overlayState(t);
        await t.step('a tracker map (points)', (a) => a.kmlOverlay.loadFromMyMapsUrl(POINTS_ONLY));
        overlayState(t);
        await t.step('a map that is gone', (a) => a.kmlOverlay.loadFromMyMapsUrl(GONE));
        overlayState(t);
        await t.step('a GeoJSON file (the link stays stored)', (a) => a.kmlOverlay.loadOverlayFile(file('route.geojson', GEOJSON_ROUTE)));
        overlayState(t);
        await t.step('cleared', (a) => a.kmlOverlay.clearKml());
        overlayState(t);
        t.full(['tpg_kml_overlay_url']);
        await t.step('a link, not saved (full)', (a) => a.kmlOverlay.loadFromMyMapsUrl(AREAS));
        t.full([]);
        overlayState(t);
      },
    },

    // ─── start(): the restore at the site's start ───
    {
      name: 'start: a reload with a stored filter and overlay restores both, the filter first',
      local: {
        tpg_polygon_filter_url: AREAS,
        tpg_polygon_filter_mode: 'outside',
        tpg_kml_overlay_url: POINTS_ONLY,
      },
      async run(t) {
        filterState(t);
        overlayState(t);
        await t.step('the filter applied', (a) => a.polygonFilter.applyPolygonFilter(pts(IN_A, IN_B, LIBERTY)));
        await t.reload();
        filterState(t);
        overlayState(t);
      },
    },
    {
      name: 'start: stored links that no longer load are forgotten; a stored overlay that isn’t a My Maps link is left alone',
      local: {
        tpg_polygon_filter_url: POINTS_ONLY,
        tpg_kml_overlay_url: GONE,
      },
      async run(t) {
        filterState(t);
        overlayState(t);
        await t.step('the overlay link: not My Maps', () => {
          localStorage.setItem('tpg_kml_overlay_url', 'https://example.invalid/overlay.kml');
          localStorage.setItem('tpg_polygon_filter_url', GONE);
        });
        await t.reload();
        filterState(t);
        overlayState(t);
      },
    },

    // ─── the target stores ───
    {
      name: 'targets: Closest and Midpoint keep their own, in each mode',
      async run(t) {
        await t.step('both loaded, nothing stored', (a) => {
          a.targets.closestTargets.loadTargets();
          a.targets.closestTargets.loadTargetModeSettings();
          a.targets.midpointTargets.loadTargets();
          a.targets.midpointTargets.loadTargetModeSettings();
        });
        targetState(t, 'closestTargets');
        await t.step('closest: a point, then a line', (a) => {
          const s = a.targets.closestTargets;
          s.updateTargetInput(s.targets[0].id, '48.8584, 2.2945');
          s.setTargetMode('line');
          s.updateTargetLineEnd(s.targets[0].id, '41.8902, 12.4922');
          s.saveTargetModeSettings();
        });
        targetState(t, 'closestTargets');
        await t.step('midpoint: two points, then a circle', (a) => {
          const s = a.targets.midpointTargets;
          s.updateTargetInput(s.targets[0].id, '40.6892, -74.0445');
          const added = s.addTarget();
          s.setTargetCoord(added.id, OPERA);
          s.setTargetMode('circle');
          s.setCircleRadius(250);
          s.saveTargetModeSettings();
        });
        targetState(t, 'midpointTargets');
        await t.step('closest: from a round', (a) =>
          a.targets.closestTargets.setProvenance({
            kind: 'api',
            gameId: 7,
            gameName: 'Example TPG',
            season: 2,
            round: 4,
            live: true,
            follow: true,
            sig: 'sig-a',
          }),
        );
        await t.reload();
        await t.step('both loaded again', (a) => {
          a.targets.closestTargets.loadTargets();
          a.targets.closestTargets.loadTargetModeSettings();
          a.targets.midpointTargets.loadTargets();
          a.targets.midpointTargets.loadTargetModeSettings();
        });
        targetState(t, 'closestTargets');
        targetState(t, 'midpointTargets');
        await t.step('closest cleared', (a) => a.targets.closestTargets.clearTargets());
      },
    },
    {
      name: 'targets: the legacy keys each store migrates from (tpg_target_coords and tpg_closest_line_end; tpg_targets)',
      local: {
        tpg_target_coords: '48.8584, 2.2945',
        tpg_closest_line_end: '41.8902, 12.4922',
        tpg_targets: JSON.stringify([{ id: 'shared-1', input: '40.6892, -74.0445', lineEndInput: '1, 2' }, { input: '' }]),
        tpg_closest_target_mode: JSON.stringify({ mode: 'line', circleRadius: 0 }),
        tpg_midpoint_target_mode: JSON.stringify({ mode: 'square', circleRadius: 80 }),
      },
      async run(t) {
        await t.step('both loaded', (a) => {
          a.targets.closestTargets.loadTargets();
          a.targets.closestTargets.loadTargetModeSettings();
          a.targets.midpointTargets.loadTargets();
          a.targets.midpointTargets.loadTargetModeSettings();
        });
        targetState(t, 'closestTargets');
        targetState(t, 'midpointTargets');
      },
    },

    // ─── the saved target (the classic Contours and Egg pages) ───
    {
      name: 'saved target: saveTarget and loadTarget under tpg_target_coords',
      async run(t) {
        await t.step('loadTarget, nothing saved', (a) => a.savedTarget.loadTarget());
        await t.step('saveTarget', (a) => a.savedTarget.saveTarget('48.8584, 2.2945'));
        await t.step('loadTarget', (a) => a.savedTarget.loadTarget());
        t.full(['tpg_target_coords']);
        await t.step('saveTarget, full', (a) => a.savedTarget.saveTarget('0, 0'));
        t.full([]);
      },
    },

    // ─── Analysis' setups ───
    {
      name: 'setups: created, renamed, switched, duplicated with their slots and roster, summarised, deleted',
      local: {
        tpg_labs_analysis_targets: JSON.stringify([{ id: 't', input: '48.8584, 2.2945', lineEndInput: '' }]),
        tpg_labs_analysis_setup: JSON.stringify({ mode: 'midpoint', antipodeRadius: 5, midMinPairKm: 0, polygon: { url: AREAS, mode: 'inside' } }),
        tpg_selection_labs_analysis_dataset: JSON.stringify({ mode: 'user', discordId: '100000000000000001' }),
        tpg_labs_analysis_hidden: '["x"]',
      },
      kv: { 'labs_analysis_roster:default': [{ id: 'c1', name: 'player-a', color: '#3b82f6', members: [] }] },
      async run(t) {
        setupState(t);
        await t.step('keys', (a) => [
          a.setups.setupPrefix('default'),
          a.setups.setupPrefix('abc'),
          a.setups.pickerKey('default', 'a'),
          a.setups.pickerKey('abc', 'b'),
          a.setups.rosterKvKey('abc'),
          a.setups.ownedLocalKeys('default'),
          a.setups.ownedLocalKeys('abc'),
        ]);
        const created = (await t.step('createSetup', (a) => a.setups.createSetup())) as string;
        await t.step('takeSetupEntry twice', (a) => [a.setups.takeSetupEntry(), a.setups.takeSetupEntry()]);
        await t.step('renamed', (a) => a.setups.renameSetup(created, '  Nordic  '));
        setupState(t);
        await t.step('switched back', (a) => {
          a.setups.switchSetup('default');
          a.setups.switchSetup('default');
          a.setups.switchSetup('nope');
          return a.setups.takeSetupEntry();
        });
        const copy = (await t.step('duplicated', (a) => a.setups.duplicateSetup('default'))) as string;
        await t.step('duplicate a setup that isn’t there', (a) => a.setups.duplicateSetup('nope'));
        await t.step('a named one duplicated', (a) => a.setups.duplicateSetup(created));
        await t.step('summaries', (a) => {
          a.setups.updateSetupSummary(copy, { mode: 'closest', target: 'Paris', data: '3 players', game: 'Example TPG' });
          a.setups.updateSetupSummary(copy, { mode: 'closest', target: 'Paris', data: '3 players', game: 'Example TPG' });
          a.setups.updateSetupSummary('gone', { mode: 'closest', target: 't', data: 'd' });
        });
        setupState(t);
        await t.step('names', (a) => {
          const list = a.setups.setups();
          return list
            .map((s) => [a.setups.displayName(s), a.setups.headerName(s, list.length), a.setups.headerName(s, 1)])
            .concat([[a.setups.displayName(undefined), a.setups.headerName(undefined, 3)]]);
        });
        await t.step('rules written and read', (a) => {
          a.setups.writeSetupRules(copy, { mode: 'closest', antipodeRadius: 9, midMinPairKm: 50, polygon: { url: null, mode: 'outside' } });
          return [a.setups.readSetupRules(copy), a.setups.readSetupRules('nope')];
        });
        await t.step('a share queued for the next mount', (a) => {
          a.setups.queueForNextMount({ v: 1, mode: 'closest' });
          return [a.setups.takeQueued(), a.setups.takeQueued()];
        });
        await t.reload();
        setupState(t);
        await t.step('the active one deleted (the tab moves to the most recent other)', (a) => a.setups.deleteSetup(copy));
        setupState(t);
        await t.step('every other deleted; the last can’t be', (a) => {
          for (const s of a.setups.setups()) a.setups.deleteSetup(s.id);
          a.solid.flush();
          return a.setups.setups().map((s) => s.id);
        });
      },
    },
    {
      name: 'setups: old-shaped indexes (no numbers, no names, stray entries) and the tab before the last-used',
      local: {
        tpg_labs_analysis_setups: JSON.stringify([
          { id: 'default', createdAt: 1, usedAt: 5 },
          { id: 'b', name: 7, createdAt: 3, usedAt: 2, seq: 4 },
          { id: 'c', name: 'C', createdAt: 2, usedAt: 9 },
          null,
          'x',
          { name: 'no id' },
        ]),
        tpg_labs_analysis_last: 'b',
        'tpg_labs_analysis@d_setup': '5',
        'tpg_labs_analysis@c_setup': '[]',
        'tpg_labs_analysis@b_setup': '{bad',
      },
      session: { tpg_labs_analysis_active: 'gone' },
      async run(t) {
        setupState(t);
        await t.step('readIndex', (a) => a.setups.readIndex());
        await t.step('rules it reads', (a) => [a.setups.readSetupRules('b'), a.setups.readSetupRules('c'), a.setups.readSetupRules('d')]);
        await t.step('the tab’s own setup wins', () => sessionStorage.setItem('tpg_labs_analysis_active', 'c'));
        await t.reload();
        setupState(t);
        await t.step('an index that isn’t a list', () => {
          localStorage.setItem('tpg_labs_analysis_setups', '{"id":"default"}');
          sessionStorage.clear();
        });
        await t.reload();
        setupState(t);
        await t.step('not JSON', () => localStorage.setItem('tpg_labs_analysis_setups', '[{'));
        await t.reload();
        setupState(t);
        await t.step('__resetForTests', (a) => a.setups.__resetForTests());
      },
    },
    {
      name: 'setups: the default setup’s roster still in the pre-setups slot is copied by duplicate',
      local: { tpg_labs_analysis_roster: JSON.stringify([{ id: 'p1', name: 'player-a', color: '#fff', members: [] }]) },
      async run(t) {
        await t.step('duplicated', (a) => a.setups.duplicateSetup('default'));
        await t.step('the slot not JSON, duplicated again', (a) => {
          localStorage.setItem('tpg_labs_analysis_roster', '{not json');
          return a.setups.duplicateSetup('default');
        });
        setupState(t);
      },
    },

    // ─── Analysis' roster ───
    {
      name: 'roster: competitors and members edited, saved to IndexedDB, loaded again',
      async run(t) {
        let roster!: ReturnType<ProximityApi['roster']['createLabRoster']>;
        await t.step('created and loaded (nothing stored)', async (a) => {
          roster = a.solid.createRoot(() => a.roster.createLabRoster(a.setups.rosterKvKey('s1')));
          await roster.load();
          return [roster.ready(), roster.competitors];
        });
        await t.step('a player and a team', () => [
          roster.addSingle({ name: 'player-a', source: 'user', discordId: '100000000000000001', points: pts(EIFFEL) }),
          roster.add({
            name: 'Blue',
            members: [
              { name: 'player-b', points: pts(COLOSSEUM) },
              { name: 'player-c', enabled: false },
            ],
          }),
        ]);
        await t.step('a member added, edited, a point added, one removed', () => {
          const team = roster.competitors[1];
          roster.addMember(team.id, { id: 'm-d', name: 'player-d', source: 'csv', communityId: 'c-9' });
          roster.updateMember(team.id, 'm-d', { enabled: false, name: 'player-d2' });
          roster.addMemberPoint(team.id, team.members[0].id, { lat: 1.5, lng: 2.5 });
          roster.removeMember(team.id, team.members[1].id);
          roster.update(team.id, { name: 'Green', color: '#22c55e' });
        });
        await t.step('memberTargets and enabledMembers', (a) => [
          a.roster.memberTargets(roster.competitors),
          roster.competitors.map((c) => a.roster.enabledMembers(c).map((m) => m.name)),
        ]);
        await t.step('nextColor and singleCompetitor', (a) => [
          a.roster.nextColor([]),
          a.roster.nextColor(roster.competitors.map((c) => c.color)),
          a.roster.singleCompetitor({ name: 'player-e', points: pts(LIBERTY) }, '#ef4444'),
        ]);
        await t.step('many added, one removed', (a) => {
          roster.addMany([a.roster.singleCompetitor({ name: 'player-f' }, '#a855f7')]);
          roster.remove(roster.competitors[0].id);
        });
        await t.reload();
        await t.step('loaded again', async (a) => {
          roster = a.solid.createRoot(() => a.roster.createLabRoster(a.setups.rosterKvKey('s1')));
          await roster.load();
          return roster.competitors;
        });
        await t.step('replaced, then cleared', () => {
          roster.replaceAll([{ id: 'r1', name: 'Solo', color: '#fff', members: [] }]);
          roster.clear();
          return roster.competitors;
        });
      },
    },
    {
      name: 'roster: old shapes migrate (flat players, members without points, no colour) and the pre-setups slot moves to IndexedDB',
      local: {
        tpg_labs_analysis_roster: JSON.stringify([
          { id: 'p1', name: 'player-a', source: 'user', discordId: '100000000000000001', points: [{ lat: 1, lng: 2 }] },
          { id: 'p2', name: 'player-b', points: [] },
          { id: 'c3', members: [{ id: 'm1', name: 'player-c', points: [{ lat: 3, lng: 4 }] }, { id: 'm2', name: 'no points' }, null] },
          { name: 'no id', points: [] },
          'stray',
        ]),
      },
      kv: {
        'labs_analysis_roster:s2': [{ id: 'p9', name: 'player-z', points: [{ lat: 9, lng: 9, description: 'nine' }] }],
        'labs_analysis_roster:s3': { not: 'a list' },
      },
      async run(t) {
        await t.step('the default setup’s roster (moved from localStorage)', async (a) => {
          const r = a.solid.createRoot(() => a.roster.createLabRoster(a.setups.rosterKvKey('default'), a.setups.LEGACY_ROSTER_KEY));
          await r.load();
          return [r.ready(), r.competitors];
        });
        await t.step('a flat roster in IndexedDB (migrated, saved back)', async (a) => {
          const r = a.solid.createRoot(() => a.roster.createLabRoster(a.setups.rosterKvKey('s2')));
          await r.load();
          return r.competitors;
        });
        await t.step('a record that isn’t a list', async (a) => {
          const r = a.solid.createRoot(() => a.roster.createLabRoster(a.setups.rosterKvKey('s3')));
          await r.load();
          return [r.ready(), r.competitors];
        });
        await t.step('an edit before the load wins over the stored copy', async (a) => {
          const r = a.solid.createRoot(() => a.roster.createLabRoster(a.setups.rosterKvKey('s2')));
          const loading = r.load();
          r.addSingle({ name: 'player-y' });
          await loading;
          return r.competitors;
        });
      },
    },

    // ─── Analysis' share links ───
    {
      name: 'share: a link made and read back (?s=), and links it refuses',
      async run(t) {
        const state = {
          v: 1 as const,
          mode: 'closest' as const,
          tm: 'circle' as const,
          cr: 250,
          targets: [{ i: '48.8584, 2.2945' }, { i: '41.8902, 12.4922', l: '40.6892, -74.0445' }],
          roster: [
            { n: 'player-a', m: [{ n: 'player-a', u: '100000000000000001' }] },
            {
              n: 'Équipe ✓',
              m: [
                { n: 'player-b', p: [[48.85, 2.29, 'café'] as [number, number, string]] },
                { n: 'player-c', c: '100000000000000003', e: 0 as const },
              ],
            },
          ],
          prov: { k: 'api' as const, g: 7, n: 'Example TPG', s: 2, r: 4, lv: 1 as const },
        };
        const param = (await t.step('encodeLabState', (a) => a.share.encodeLabState(state))) as string;
        await t.step('labShareUrl', (a) => a.share.labShareUrl(state));
        await t.step('decodeLabState', (a) => a.share.decodeLabState(param));
        await t.step('refused: another version, mode, no lists, not base64, not JSON', (a) => {
          const enc = (o: unknown) => a.share.encodeLabState(o as Any);
          return [
            a.share.decodeLabState(enc({ ...state, v: 2 })),
            a.share.decodeLabState(enc({ ...state, mode: 'hash' })),
            a.share.decodeLabState(enc({ ...state, targets: {} })),
            a.share.decodeLabState(enc({ ...state, roster: null })),
            a.share.decodeLabState('%%%'),
            a.share.decodeLabState(btoa('{nope')),
          ];
        });
      },
    },

    // ─── Analysis' classic links ───
    {
      name: 'link-import: a classic link read in (targets, a field, filter, view), and a setup written out as one',
      async run(t) {
        const field = encodeURLState({
          targets: { type: 'c', entries: [[48.8584, 2.2945, 750]] },
          playerNames: ['player-a', 'player-b'],
          filter: { mode: 'o', mid: 'mid-a' },
          view: { lat: 48.85, lng: 2.29, zoom: 6 },
          layers: { voronoi: true },
          scoring: 'midpoint',
        });
        await t.step('the link', () => field);
        await t.step('readLinkImport', (a) => [
          a.linkImport.readLinkImport(field),
          a.linkImport.readLinkImport(
            encodeURLState({ targets: { type: 'l', entries: [[48.8584, 2.2945, 41.8902, 12.4922]] }, players: [{ name: 'player-c', points: [OPERA] }] }),
          ),
          a.linkImport.readLinkImport('?foo=1'),
          a.linkImport.readLinkImport(''),
        ]);
        await t.step('isFieldLink', (a) => [a.linkImport.isFieldLink({ playerNames: ['player-a'] }), a.linkImport.isFieldLink({ players: [] })]);
        const players = [
          { name: 'player-a', points: [{ lat: 48.858412, lng: 2.294512 }] },
          { name: 'player-b', discordId: '100000000000000002' },
          { name: 'player-c', points: [] },
        ];
        await t.step('linkRoster', (a) => [a.linkImport.linkRoster(players, 'closest'), a.linkImport.linkRoster(players, 'midpoint')]);
        await t.step('linkToShareState', (a) => {
          const link = a.linkImport.readLinkImport(field);
          return [
            a.linkImport.linkToShareState(link ?? {}, a.linkImport.linkRoster(players, 'midpoint'), 'closest'),
            a.linkImport.linkToShareState({}, [], 'closest'),
          ];
        });
        await t.step('missingPlayersNotice', (a) => [
          a.linkImport.missingPlayersNotice(['player-a'], 0),
          a.linkImport.missingPlayersNotice(['player-a', 'player-b'], 0),
          a.linkImport.missingPlayersNotice(['player-a', 'player-b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'], 12),
        ]);
        const base = {
          targets: [
            { input: '48.8584, 2.2945', lineEndInput: '41.8902, 12.4922' },
            { input: 'nowhere', lineEndInput: '' },
          ],
          targetMode: 'line' as const,
          circleRadius: 500,
        };
        await t.step('classicPath', (a) => [
          a.linkImport.classicPath({ ...base, scoring: 'closest', competitors: [] }),
          a.linkImport.classicPath({
            ...base,
            scoring: 'closest',
            targetMode: 'circle',
            competitors: [{ name: 'player-a', members: [{ name: 'player-a', points: pts(EIFFEL), discordId: '100000000000000001' }] }],
          }),
          a.linkImport.classicPath({
            ...base,
            scoring: 'closest',
            competitors: [
              {
                name: 'Team',
                members: [
                  { name: 'x', points: pts(EIFFEL) },
                  { name: 'y', points: pts(OPERA) },
                ],
              },
              { name: 'player-c', members: [{ name: 'player-c', points: [] }] },
            ],
          }),
          a.linkImport.classicPath({
            ...base,
            scoring: 'midpoint',
            competitors: [
              {
                name: 'A × B',
                members: [
                  { name: 'A', points: pts(EIFFEL) },
                  { name: 'B', points: pts(COLOSSEUM) },
                ],
              },
              { name: 'Lone', members: [{ name: 'Lone', points: [] }] },
              { name: 'Empty', members: [] },
            ],
          }),
        ]);
      },
    },
  ];
}
