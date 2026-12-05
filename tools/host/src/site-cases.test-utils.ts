// The platform the host's site cases run on: the cloud backup's (lib/backup/backup.cases) and the bot
// store's (stores/bot.cases). They are played against their recordings, as the store cases are
// (stores/store.cases.test-utils.ts, whose platform this extends): one fake-indexeddb, Map-backed
// storages, ids, randomness, the clock and the time zone pinned, and tabs that are fresh module registries.
//
// What's new is the site. Each case has the mock backend (@tpg-kit/client/mock's control: its fake
// Worker and its fake TPG bot), signed in as one of its cast, kept on globalThis (`caseSite()`) so every
// tab's modules read the same one. Each tab gets the site's client, built from that tab's own
// @tpg-kit/client (`connectSite`), so the errors it throws are the classes the modules under test
// check with instanceof. The modules read it through @tpg-kit/shell (the golden tests' mocks of /api,
// /auth and /flags).
//
// Also pinned: the backup scheduler's timers (`timers`, which run only when a case says) and the Web
// Locks (`navigator.locks`: granted at once, as with one tab, and a backup lock's work is awaited by
// `settleLocks`), and the browser (`navigator.userAgent`, which the device label reads). The fixtures
// are synthetic (D24): the mock's cast and servers.

import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { createServerRegistry } from '@tpg-kit/base';
import type { ApiClient } from '@tpg-kit/client';
import { CAST, type CastKey, createMockApi, MOCK_SERVERS, MOCK_URLS, type MockControl } from '@tpg-kit/client/mock';
import { unaliasHashes } from './engine-stamps.test-utils';
import { MapStorage, readRecords, rng, show, sleep, type HostStore } from './stores/store.cases.test-utils';

type ClientModule = typeof import('@tpg-kit/client');

/** A signed-in user as the site's session has one (its currentUser). */
export interface CaseUser {
  discord_id: string;
  username: string;
  global_name: string | null;
}

/** The case's site: what the tests' mocks read. */
export interface CaseSite {
  control: MockControl;
  /** The current tab's client (connectSite), and the @tpg-kit/client it was built from (its error classes). */
  api: ApiClient | null;
  client: ClientModule | null;
  user: CaseUser | null;
  servers: ReturnType<typeof createServerRegistry>;
  flags: Record<string, boolean>;
}

const KEY = '__tpgHostCaseSite';

/** The case being played's site. Throws outside a case. */
export function caseSite(): CaseSite {
  const site = (globalThis as Record<string, unknown>)[KEY] as CaseSite | undefined;
  if (!site) throw new Error('site-cases: no case is being played');
  return site;
}

/** Build the site's client from this tab's @tpg-kit/client (call it right after vi.resetModules). */
export function connectSite(client: ClientModule): void {
  const site = caseSite();
  site.client = client;
  site.api = client.createApiClient({
    kind: 'mock',
    baseUrl: MOCK_URLS.worker,
    botUrl: MOCK_URLS.bot,
    getToken: site.control.getToken,
    refresh: site.control.refresh,
    fetch: site.control.fetch,
  });
}

/**
 * connectSite with the @tpg-kit/client of the registry now in use (right after vi.resetModules), for a
 * caller that can't name the package itself.
 */
export async function connectFreshSite(): Promise<void> {
  connectSite(await import('@tpg-kit/client'));
}

export interface SiteSteps<M> {
  /** Open a tab: the caller's fresh modules, its host store started. */
  tab(name: string): Promise<M>;
  out(label: string, value: unknown): void;
  call(label: string, fn: () => unknown): Promise<unknown>;
  /** Let every tab save and catch up, then write each tab's notices, the records and the world. */
  step(label: string): Promise<void>;
  control: MockControl;
  /** Move this side's clock (Date.now) on by `ms`. */
  advance(ms: number): void;
  /** The timers the code set for a minute or more, which only run when a case calls them. */
  timers: { kind: 'timeout' | 'interval'; ms: number; run: () => void }[];
  /** Await the work done under the backup's Web Lock so far. */
  settleLocks(): Promise<void>;
}

export interface SiteCase<M> {
  name: string;
  /** Who's signed in (the mock's cast). */
  as: CastKey;
  flags?: Record<string, boolean>;
  /** Timers set for this long or longer wait for the case (default a minute: the backup's ticks). */
  holdFrom?: number;
  run(t: SiteSteps<M>): Promise<void>;
}

/** The tpg-kv records (the backup's own keys), by key, as text. */
async function readKv(factory: IDBFactory): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!(await factory.databases()).some((d) => d.name === 'tpg-kv')) return out;
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = factory.open('tpg-kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    if (!db.objectStoreNames.contains('kv')) return out;
    await new Promise<void>((resolve, reject) => {
      const req = db.transaction('kv', 'readonly').objectStore('kv').openCursor();
      req.onsuccess = () => {
        const cur = req.result;
        if (!cur) return resolve();
        out.set(String(cur.key), show(cur.value));
        cur.continue();
      };
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
  return out;
}

const START = 1_767_225_600_000; // 2026-01-01T00:00:00Z

/**
 * Play one case. `load` makes a tab: vi.resetModules, connectSite with that registry's
 * @tpg-kit/client, then the modules. `world` writes the mock's side after each step (the stored
 * backups, the bot's actions).
 */
export async function playOnSite<M extends { host: HostStore }>(
  c: SiteCase<M>,
  load: () => Promise<M>,
  world: (control: MockControl) => string[],
): Promise<string[]> {
  const lines: string[] = [];
  const g = globalThis as Record<string, unknown>;
  const tz = process.env.TZ;
  process.env.TZ = 'UTC';
  const factory = new IDBFactory();
  const local = new MapStorage();
  const session = new MapStorage();
  g.indexedDB = factory;
  g.IDBKeyRange = IDBKeyRange;
  Object.defineProperty(g, 'localStorage', { configurable: true, writable: true, value: local });
  Object.defineProperty(g, 'sessionStorage', { configurable: true, writable: true, value: session });
  local.setItem('tpg_host_v2', '1');
  const random = Math.random;
  const now = Date.now;
  const crypto = globalThis.crypto as Crypto & { randomUUID: () => string };
  let loading = false;
  let n = 0;
  let m = 0;
  Object.defineProperty(crypto, 'randomUUID', {
    configurable: true,
    writable: true,
    value: () => (loading ? `00000000-0000-4000-9000-${String(++m).padStart(12, '0')}` : `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`),
  });
  const caseRandom = rng(7);
  const loadRandom = rng(11);
  Math.random = () => (loading ? loadRandom() : caseRandom());
  let clock = START;
  Date.now = () => clock;

  // The timers the code sets for a minute or more (the backup's ticks; c.holdFrom, if given) wait for the case; the rest run.
  const holdFrom = c.holdFrom ?? 60_000;
  const timers: SiteSteps<M>['timers'] = [];
  const realTimeout = globalThis.setTimeout;
  const realInterval = globalThis.setInterval;
  const win = (g.window ?? g) as Record<string, unknown>;
  const winTimeout = win.setTimeout;
  const winInterval = win.setInterval;
  const hold =
    (kind: 'timeout' | 'interval', real: (...a: unknown[]) => unknown) =>
    (fn: () => void, ms?: number, ...rest: unknown[]) => {
      if ((ms ?? 0) < holdFrom) return real(fn, ms, ...rest);
      timers.push({ kind, ms: ms ?? 0, run: fn });
      return 0;
    };
  win.setTimeout = hold('timeout', winTimeout as never);
  win.setInterval = hold('interval', winInterval as never);
  if (win !== g) {
    g.setTimeout = hold('timeout', realTimeout as never);
    g.setInterval = hold('interval', realInterval as never);
  }

  // Web Locks: granted at once (one tab), the backup's work kept to await.
  const locked: Promise<unknown>[] = [];
  const nav = g.navigator as Record<string, unknown>;
  const hadLocks = Object.getOwnPropertyDescriptor(nav, 'locks');
  // One browser for the device label the manifests carry (jsdom's names the machine's platform).
  const hadAgent = Object.getOwnPropertyDescriptor(nav, 'userAgent');
  Object.defineProperty(nav, 'userAgent', {
    configurable: true,
    value: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
  });
  Object.defineProperty(nav, 'locks', {
    configurable: true,
    value: {
      request(name: string, a: unknown, b?: unknown) {
        const fn = (typeof a === 'function' ? a : b) as (lock: unknown) => unknown;
        const work = Promise.resolve().then(() => fn({ name, mode: 'exclusive' }));
        if (name === 'tpg-host-backup') locked.push(work.catch(() => undefined));
        return work;
      },
    },
  });

  const { control } = createMockApi({ signedInAs: c.as, startTime: START });
  const user = CAST[c.as];
  g[KEY] = {
    control,
    api: null,
    client: null,
    user: { discord_id: user.id, username: user.username, global_name: user.global_name ?? null },
    servers: createServerRegistry(MOCK_SERVERS.map((s) => ({ id: s.id, label: s.label, name: s.name, aliases: [...s.aliases] }))),
    flags: c.flags ?? {},
  } satisfies CaseSite;

  const tabs: [string, M][] = [];
  let last = new Map<string, string>();
  let lastKv = new Map<string, string>();
  let seen = 0;
  const steps: SiteSteps<M> = {
    control,
    timers,
    advance: (ms) => {
      clock += ms;
    },
    settleLocks: async () => {
      for (let i = 0; i < locked.length; i++) await locked[i];
    },
    tab: async (name) => {
      loading = true;
      let tab: M;
      try {
        tab = await load();
      } finally {
        loading = false;
      }
      await tab.host.startHostStore();
      tabs.push([name, tab]);
      return tab;
    },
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
    step: async (label) => {
      for (let i = 0; i < 4; i++) {
        await Promise.all(tabs.map(([, t]) => t.host.flushHost()));
        await sleep(25);
      }
      lines.push(`-- ${label}`);
      for (const [name, t] of tabs) {
        lines.push(`  ${name}: on ${show(t.host.activeContextId())}, notices ${show(t.host.hostNotices().map((x) => `${x.kind}: ${x.text}`))}`);
      }
      const records = await readRecords(factory);
      for (const [key, value] of records) lines.push(last.get(key) === value ? `  ${key} unchanged` : `  ${key} = ${value}`);
      for (const key of last.keys()) if (!records.has(key)) lines.push(`  ${key} gone`);
      last = records;
      const kv = await readKv(factory);
      for (const [key, value] of kv) if (lastKv.get(key) !== value) lines.push(`  kv ${key} = ${value}`);
      lastKv = kv;
      const requests = control.requests();
      for (const r of requests.slice(seen)) lines.push(`  ${r.method} ${r.url.replace(/^https:\/\/[^/]+/, '')} -> ${r.outcome}`);
      seen = requests.length;
      for (const line of world(control)) lines.push(`  ${line}`);
    },
  };
  try {
    await c.run(steps);
    await steps.step('at the end');
    lines.push(`timers = ${show(timers.map((x) => `${x.kind} ${x.ms}`))}`);
    lines.push(`localStorage = ${show([...local.map])}`, `sessionStorage = ${show([...session.map])}`);
    // A backup's hash of a context's YAML, wherever it shows, as the YAML's without the host's engine stamps (D50).
    return lines.map(unaliasHashes);
  } finally {
    Math.random = random;
    Date.now = now;
    win.setTimeout = winTimeout;
    win.setInterval = winInterval;
    g.setTimeout = realTimeout;
    g.setInterval = realInterval;
    if (hadLocks) Object.defineProperty(nav, 'locks', hadLocks);
    else delete (nav as { locks?: unknown }).locks;
    if (hadAgent) Object.defineProperty(nav, 'userAgent', hadAgent);
    else delete (nav as { userAgent?: unknown }).userAgent;
    delete (crypto as { randomUUID?: unknown }).randomUUID;
    delete g[KEY];
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
  }
}
