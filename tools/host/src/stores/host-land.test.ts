/**
 * The land check. A formula that reads `isLand` scores a submission at sea as sea everywhere the store
 * scores: the round on screen, the live board's copy, the lock and the lock that starting the next round
 * makes. The store passes the shell's isPointOnLand (HOST_SCORING) to computeRoundOutcome and to
 * @tpg-kit/browser/host's lockRoundIn and startNextRoundIn. Without it every point is land and
 * both submissions below score 1000.
 *
 * The coastline is the equator: north is land, south is sea. The two submissions sit 10° either
 * side of the target, so only the land check tells them apart. The platform is host-sync's: one
 * fake-indexeddb, Map-backed storages, a fresh copy of the store. It runs in the package's own project
 * (jsdom, Solid's browser build).
 */
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ParsedThreadMessage } from '@tpg-kit/import';
import type { HostRound } from '@tpg-kit/scoring';

type Host = typeof import('./host');

vi.mock('@tpg-kit/shell/settings', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isPointOnLand: (lat: number, _lng: number) => lat >= 0,
}));

const storage = (map: Map<string, string>) => ({
  get length() {
    return map.size;
  },
  key: (i: number) => [...map.keys()][i] ?? null,
  getItem: (k: string) => (map.has(k) ? (map.get(k) as string) : null),
  setItem: (k: string, v: string) => void map.set(k, String(v)),
  removeItem: (k: string) => void map.delete(k),
  clear: () => map.clear(),
});

const g = globalThis as Record<string, unknown>;

beforeEach(() => {
  g.indexedDB = new IDBFactory();
  g.IDBKeyRange = IDBKeyRange;
  Object.defineProperty(g, 'localStorage', { configurable: true, writable: true, value: storage(new Map([['tpg_host_v2', '1']])) });
  Object.defineProperty(g, 'sessionStorage', { configurable: true, writable: true, value: storage(new Map()) });
});

const msg = (id: string, player: string, lat: number): ParsedThreadMessage =>
  ({
    id,
    fingerprint: `fp-${id}`,
    username: player,
    timestamp: '2026-07-01T18:00:00Z',
    body: `${lat}, 0`,
    imageUrls: [],
    hasImageIndicator: true,
    entries: [{ player, playerId: '', coord: { lat, lng: 0 }, rawCoord: `${lat}, 0` }],
    excluded: false,
    reviewed: false,
    source: 'thread',
  }) as unknown as ParsedThreadMessage;

/** A context on screen whose formula is 1000 points on land, none at sea, with one submission each side. */
async function landRound(): Promise<{ host: Host; id: string }> {
  vi.resetModules();
  const host: Host = await import('./host');
  await host.startHostStore();
  const { id } = host.createContext('Land');
  await host.flushHost();
  host.switchContext(id);
  host.hostTargets.updateTargetInput(host.hostTargets.targets[0].id, '0, 0');
  host.setFormula({ terms: [{ id: 'land', kind: 'custom', enabled: true, expr: 'isLand * 1000' }] } as never);
  host.setThreadMessages([msg('m-sea', 'player-a', -10), msg('m-land', 'player-b', 10)]);
  await host.flushHost();
  return { host, id };
}

/** Each row's name and points, by name. */
const points = (round: Pick<HostRound, 'outcome'> | null | undefined): string[] => (round?.outcome?.rows ?? []).map((r) => `${r.name}: ${r.points}`).sort();

const SCORED = ['player-a: 0', 'player-b: 1000'];

describe('the host store scores a submission at sea as sea', () => {
  it('on the round on screen and on the live board', async () => {
    const { host } = await landRound();
    expect(points({ outcome: host.viewedRoundOutcome() ?? undefined })).toEqual(SCORED);
    expect(points(host.liveCurrentRound())).toEqual(SCORED);
  });

  it('when the round is locked', async () => {
    const { host, id } = await landRound();
    expect(await host.lockRound()).toBe(true);
    const saved = await host.committedContext(id);
    expect(saved?.config.rounds?.[0].status).toBe('locked');
    expect(points(saved?.config.rounds?.[0])).toEqual(SCORED);
  });

  it('when starting the next round locks it', async () => {
    const { host, id } = await landRound();
    await host.startNextRound();
    const saved = await host.committedContext(id);
    expect(saved?.config.rounds?.map((r) => r.status)).toEqual(['locked', 'active']);
    expect(points(saved?.config.rounds?.[0])).toEqual(SCORED);
  });
});
