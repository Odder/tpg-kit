/**
 * What an announcement reads from the site (D60): the settings store's distance unit, the analysisLinks
 * flag (through toolPath) and the site. @tpg-kit/format takes them as options, and the store passes them at its two calls in
 * renderRoundAnnouncement: buildTargetsMapUrl (the round's own {maplink}) and renderAnnouncement
 * (the unit, the site the {leaderboard} link and a preview's {maplink} start with, and where a map
 * link opens). The site is the site's origin (`siteOrigin()`), else this page's.
 *
 * The platform is host-land's: one fake-indexeddb, Map-backed storages, a fresh copy of the store, in
 * the package's own project (jsdom).
 */
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ParsedThreadMessage } from '@tpg-kit/import';

type Host = typeof import('./host');

const site = vi.hoisted(() => ({ origin: 'https://cup.example.invalid' as string | null, unit: 'miles', analysisLinks: false }));

vi.mock('@tpg-kit/shell/api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  siteOrigin: () => site.origin,
}));
vi.mock('@tpg-kit/shell/settings', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  distanceUnit: () => site.unit,
}));
vi.mock('@tpg-kit/shell/flags', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  flagEnabled: (name: string) => name === 'analysisLinks' && site.analysisLinks,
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
  site.origin = 'https://cup.example.invalid';
  site.unit = 'miles';
  site.analysisLinks = false;
  g.indexedDB = new IDBFactory();
  g.IDBKeyRange = IDBKeyRange;
  Object.defineProperty(g, 'localStorage', { configurable: true, writable: true, value: storage(new Map([['tpg_host_v2', '1']])) });
  Object.defineProperty(g, 'sessionStorage', { configurable: true, writable: true, value: storage(new Map()) });
});

const msg = (id: string, player: string, lat: number, lng: number): ParsedThreadMessage =>
  ({
    id,
    fingerprint: `fp-${id}`,
    username: player,
    timestamp: '2026-07-01T18:00:00Z',
    body: `${lat}, ${lng}`,
    imageUrls: [],
    hasImageIndicator: true,
    entries: [{ player, playerId: '', coord: { lat, lng }, rawCoord: `${lat}, ${lng}` }],
    excluded: false,
    reviewed: false,
    source: 'thread',
  }) as unknown as ParsedThreadMessage;

/** A context on screen, published as "cup", its round with a target and a submission 1° east of it (`target`), or none. */
async function round(target: boolean): Promise<Host> {
  vi.resetModules();
  const host: Host = await import('./host');
  await host.startHostStore();
  const { id } = host.createContext('Cup');
  await host.flushHost();
  host.switchContext(id);
  host.setContextPublished({ slug: 'cup', lastUpdated: 1, status: 'live' });
  if (target) {
    host.hostTargets.updateTargetInput(host.hostTargets.targets[0].id, '0, 0');
    host.setThreadMessages([msg('m1', 'player-a', 0, 1)]);
  }
  await host.flushHost();
  return host;
}

const say = (host: Host, template: string, options: { samples?: boolean } = {}): string =>
  host.renderRoundAnnouncement(host.viewedRound(), { template, targetLine: '{coords}', resultLine: '{name}' }, options);

describe("an announcement reads the site's options", () => {
  it("starts the round's {maplink} with the site's origin, opening the classic page", async () => {
    const host = await round(true);
    expect(say(host, '{maplink}')).toMatch(/^https:\/\/cup\.example\.invalid\/closest\/single\?/);
  });

  it('opens Analysis instead with the analysisLinks flag on, from the round and in a preview', async () => {
    site.analysisLinks = true;
    expect(say(await round(true), '{maplink}')).toMatch(/^https:\/\/cup\.example\.invalid\/analysis\/proximity\?/);
    expect(say(await round(false), '{maplink}', { samples: true })).toMatch(/^https:\/\/cup\.example\.invalid\/analysis\/proximity\?/);
  });

  it("starts a preview's {maplink} and the {leaderboard} link with the site's origin", async () => {
    const host = await round(false);
    expect(say(host, '{maplink}', { samples: true })).toMatch(/^https:\/\/cup\.example\.invalid\/closest\/single\?/);
    expect(say(host, '{leaderboard}')).toBe('https://cup.example.invalid/leaderboard/cup');
  });

  it("writes distances in the settings store's unit", async () => {
    const host = await round(true);
    expect(say(host, '{winner:distance}')).toBe('69.1 mi');
    site.unit = 'km';
    expect(say(host, '{winner:distance}')).toBe('111 km');
  });

  it("uses this page's origin on a site that has none", async () => {
    site.origin = null;
    const host = await round(false);
    expect(say(host, '{leaderboard}')).toBe(`${location.origin}/leaderboard/cup`);
  });
});
