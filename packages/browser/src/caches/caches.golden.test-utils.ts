// The caches' equivalence cases. golden.test-utils.ts says how the digests in caches.golden.test.ts
// were taken.
//
// - The Games cache on a fake clock (Date.now is a value the case sets): what the database and
//   localStorage held before the module loaded (old `tpg_games_cache_*` keys, live, expired and
//   malformed entries, a database without the store or at a newer version), the purge and prune at
//   load (with `window`, as in a browser, and without), then a seeded script of reads (one to three
//   at once, loaders that succeed, fail or return a value IndexedDB can't clone), clock jumps past
//   each TTL, invalidations while a read is in flight, clears, reclaims and reloads.
// - The field-strength cache: records with Float64Arrays and Maps, a record with no slug and one
//   that can't be cloned, reads and writes at once, reloads, on the same kinds of database.
//
// Each case records every outcome, which loaders ran, the console and every byte left in storage.

import type { FieldStrength } from '@tpg-kit/board';
import { type Backend, canon, capturingConsole, clearPlatform, dumpPlatform, installPlatform, outcome, rng } from '../golden.test-utils';

export interface GamesCacheModule {
  cached<T>(key: string, ttlMs: number, loader: () => Promise<T>): Promise<T>;
  invalidate(key: string): void;
  clearGamesCache(): Promise<void>;
  reclaimGamesCacheSpace(bytesNeeded?: number): number;
  TTL: { long: number; permanent: number; live: number };
}

export interface CachedFieldRecord {
  slug: string;
  generatedAt: number;
  computedAt: number;
  fs: FieldStrength;
}

export interface FieldCacheModule {
  COOLDOWN_MS: number;
  readField(slug: string): Promise<CachedFieldRecord | null>;
  writeField(rec: CachedFieldRecord): Promise<void>;
}

/** A fresh copy of the module, imported after the platform is installed (a page load). */
export type Load<M> = () => Promise<M>;

export const CACHE_BACKENDS: readonly Backend[] = ['idb', 'local', 'memory'];
export const GAMES_SEEDS = Array.from({ length: 12 }, (_, i) => 4101 + i * 37);
export const FIELD_SEEDS = Array.from({ length: 12 }, (_, i) => 4501 + i * 41);

const T0 = 1_700_000_000_000;
const g = globalThis as { window?: unknown };

/** Lets fake-indexeddb (which schedules with setImmediate) finish what's queued. */
export async function settle(n = 40): Promise<void> {
  for (let i = 0; i < n; i++) await new Promise<void>((r) => setImmediate(r));
}

/** Run `fn` with Date.now reading `clock.now`, which only the case moves. */
async function onClock<T>(fn: (clock: { now: number }) => Promise<T>): Promise<T> {
  const now = Date.now;
  const clock = { now: T0 };
  Date.now = () => clock.now;
  try {
    return await fn(clock);
  } finally {
    Date.now = now;
  }
}

interface StoreSeed {
  name: string;
  keyPath?: string;
  records: Array<[IDBValidKey | undefined, unknown]>;
}

/** Make a database as an older page (or another module) left it. */
async function seedDb(factory: IDBFactory, name: string, version: number, stores: StoreSeed[]): Promise<void> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = factory.open(name, version);
    req.onupgradeneeded = () => {
      for (const s of stores) req.result.createObjectStore(s.name, s.keyPath ? { keyPath: s.keyPath } : undefined);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  for (const s of stores) {
    if (s.records.length === 0) continue;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(s.name, 'readwrite');
      const os = tx.objectStore(s.name);
      for (const [key, value] of s.records) key === undefined ? os.put(value) : os.put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
  db.close();
}

const pick = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];

// ── The Games cache ─────────────────────────────────────────────────────────

const KEYS = ['games', 'players', 'round:1:2', 'round:1:3', 'season:2', 'odd'] as const;

export async function gamesCase(load: Load<GamesCacheModule>, backend: Backend, seed: number): Promise<string> {
  const r = rng(seed);
  const lines: string[] = [];
  const p = installPlatform(backend);
  const withWindow = r() < 0.8;
  try {
    return await onClock(async (clock) => {
      // What an older page left behind.
      if (p.storage) {
        const n = Math.floor(r() * 4);
        for (let i = 0; i < n; i++) p.storage.setItem(`tpg_games_cache_${pick(r, KEYS)}${i}`, JSON.stringify({ v: i, at: T0 - i }));
        p.storage.setItem('tpg_settings', '{"unit":"km"}');
        if (r() < 0.5) p.storage.setItem('tpg_games_cache', 'not the prefix');
        if (r() < 0.5) p.storage.setItem('tpg_games_cachex_1', 'not the prefix either');
      }
      if (p.factory) {
        const kind = pick(r, ['fresh', 'entries', 'entries', 'no-store', 'newer'] as const);
        lines.push(`database ${kind}`);
        // Two live entries, always; then expired and malformed ones, some of them.
        const live: Array<[IDBValidKey, unknown]> = [
          ['games', { value: ['game-a', 'game-b'], expires: T0 + 60_000 }],
          ['season:2', { value: { rounds: [1, 2] }, expires: T0 + 2 * 60 * 60_000 }],
        ];
        const others: Array<[IDBValidKey, unknown]> = [
          ['players', { value: { n: 2 }, expires: T0 }],
          ['round:1:2', { value: 'stale', expires: T0 - 1 }],
          ['round:1:3', {}],
          ['odd', { value: 1, expires: 'later' }],
          ['zz', null],
          ['zzz', 5],
        ];
        const entries = [...live, ...others];
        if (kind === 'entries') await seedDb(p.factory, 'tpg-games-cache', 1, [{ name: 'entries', records: [...live, ...others.filter(() => r() < 0.7)] }]);
        if (kind === 'no-store') await seedDb(p.factory, 'tpg-games-cache', 1, [{ name: 'other', records: [] }]);
        if (kind === 'newer') await seedDb(p.factory, 'tpg-games-cache', 2, [{ name: 'entries', records: entries.slice(0, 2) }]);
      }
      lines.push(`window ${withWindow}`);
      if (withWindow) g.window = {};

      const loaderCalls: Record<string, number> = {};
      const { value: script, log } = await capturingConsole(async () => {
        let m = await load();
        await settle();
        lines.push(`after load:\n${await dumpPlatform(p)}`);
        const steps = 8 + Math.floor(r() * 8);
        for (let s = 0; s < steps; s++) {
          const op = r();
          if (op < 0.45) {
            const key = pick(r, KEYS);
            const ttl = pick(r, [m.TTL.live, m.TTL.long, m.TTL.permanent, 0, -1, 5000]);
            const fail = r() < 0.15;
            const delay = Math.floor(r() * 3);
            const loader = async () => {
              const n = (loaderCalls[key] = (loaderCalls[key] ?? 0) + 1);
              for (let i = 0; i < delay; i++) await new Promise<void>((res) => setImmediate(res));
              if (fail) throw new Error(`loader for ${key} failed`);
              return key === 'odd' ? { key, n, keep: () => n } : { key, n, at: clock.now, list: [n, n * 2.5, -0] };
            };
            const many = 1 + Math.floor(r() * 3);
            const calls = Array.from({ length: many }, () => m.cached(key, ttl, loader));
            const then = r();
            if (then < 0.15) {
              m.invalidate(key);
              // A read after that starts a load of its own.
              calls.push(m.cached(key, ttl, loader));
              lines.push(`invalidated ${key} in flight, read again`);
            } else if (then < 0.25) {
              clock.now += 120_000;
              lines.push('clock +120000 in flight');
            }
            const outs = await Promise.all(calls.map((c) => outcome(c)));
            lines.push(`cached ${key} ttl=${ttl} x${many} same=${calls.every((c) => c === calls[0])} -> ${outs.join(' | ')}`);
          } else if (op < 0.6) {
            const ms = pick(r, [1, 1000, 60_000, 30 * 60_000, 7 * 24 * 60 * 60_000]);
            clock.now += ms;
            lines.push(`clock +${ms}`);
          } else if (op < 0.72) {
            const key = pick(r, KEYS);
            m.invalidate(key);
            lines.push(`invalidate ${key}`);
          } else if (op < 0.78) {
            lines.push(`clear -> ${await outcome(m.clearGamesCache())}`);
          } else if (op < 0.86) {
            if (p.storage) p.storage.setItem(`tpg_games_cache_late${s}`, 'x'.repeat(s));
            lines.push(`reclaim -> ${m.reclaimGamesCacheSpace(100)}`);
          } else if (op < 0.94) {
            await settle();
            m = await load();
            await settle();
            lines.push(`reloaded:\n${await dumpPlatform(p)}`);
          } else {
            await settle();
            lines.push('settled');
          }
        }
        await settle();
        return lines;
      });
      return [...script, `loaders ${canon(loaderCalls)}`, `console ${canon(log)}`, `stored:\n${await dumpPlatform(p)}`].join('\n');
    });
  } finally {
    delete g.window;
    clearPlatform();
  }
}

// ── The field-strength cache ────────────────────────────────────────────────

function fieldStrength(r: () => number, n: number): FieldStrength {
  const keys = Array.from({ length: n }, (_, i) => `player-${'abcdefgh'[i]}`);
  const seeds = Array.from({ length: 3 }, () => ({ lat: (r() * 2 - 1) * 80, lng: (r() * 2 - 1) * 179 }));
  const square = () => Float64Array.from({ length: n * n }, () => r());
  return {
    seeds,
    keys,
    rows: keys.map((_, i) => (i % 3 === 2 ? null : Float64Array.from(seeds, () => r() * 20_000))),
    strength: Float64Array.from(keys, () => r()),
    win: square(),
    draw: square(),
    seedByKey: new Map(keys.map((k, i) => [k, i + 1])),
    seedMetric: new Map(keys.map((k) => [k, r() * 100])),
    seedKind: 'points',
    matched: n,
    poolSource: 'land',
  } as unknown as FieldStrength;
}

export async function fieldCase(load: Load<FieldCacheModule>, backend: Backend, seed: number): Promise<string> {
  const r = rng(seed);
  const lines: string[] = [];
  const p = installPlatform(backend);
  try {
    const record = (slug: string): CachedFieldRecord => ({
      slug,
      generatedAt: T0 + Math.floor(r() * 1000),
      computedAt: T0 + 5000 + Math.floor(r() * 1000),
      fs: fieldStrength(r, 1 + Math.floor(r() * 5)),
    });
    if (p.factory) {
      const kind = pick(r, ['fresh', 'records', 'records', 'no-store', 'newer'] as const);
      lines.push(`database ${kind}`);
      if (kind === 'records')
        await seedDb(p.factory, 'tpg-leaderboard', 1, [{ name: 'field-cache', keyPath: 'slug', records: [[undefined, record('board-b')]] }]);
      if (kind === 'no-store') await seedDb(p.factory, 'tpg-leaderboard', 1, [{ name: 'other', records: [] }]);
      if (kind === 'newer') await seedDb(p.factory, 'tpg-leaderboard', 2, [{ name: 'field-cache', keyPath: 'slug', records: [] }]);
    }
    const { value: script, log } = await capturingConsole(async () => {
      let m = await load();
      lines.push(`cooldown ${m.COOLDOWN_MS}`);
      const steps = 6 + Math.floor(r() * 6);
      for (let s = 0; s < steps; s++) {
        const op = r();
        const slug = pick(r, ['board-a', 'board-b', 'board-c']);
        if (op < 0.3) {
          lines.push(`write ${slug} -> ${await outcome(m.writeField(record(slug)))}`);
        } else if (op < 0.55) {
          lines.push(`read ${slug} -> ${await outcome(m.readField(slug))}`);
        } else if (op < 0.65) {
          const { slug: _slug, ...noSlug } = record(slug);
          lines.push(`write without a slug -> ${await outcome(m.writeField(noSlug as CachedFieldRecord))}`);
        } else if (op < 0.72) {
          const rec = record(slug);
          (rec.fs as unknown as { cb: () => void }).cb = () => {};
          lines.push(`write uncloneable ${slug} -> ${await outcome(m.writeField(rec))}`);
        } else if (op < 0.88) {
          const ops = [
            m.writeField(record('board-a')),
            m.readField('board-a'),
            m.writeField(record('board-c')),
            m.readField('board-c'),
            m.readField('board-a'),
          ];
          lines.push(`at once -> ${(await Promise.all(ops.map((o) => outcome(o)))).join(' | ')}`);
        } else {
          await settle();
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
