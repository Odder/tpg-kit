// land.ts through the platform slot, on the real coastline, against the answers
// worked out straight from the files. landVersion (a Readable) ticks when the
// index, the coarse coastline or a tile arrives.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DATA_URL, diskFetch, landReference, seededPoints, type DiskFetch } from './geodata.test-utils';
import type { FetchLike } from './platform';

const ref = landReference();
// Two coastal points in different tiles, and points that need no tile.
const COAST_A = { lat: 43.72, lng: 7.275 };
const COAST_B = { lat: -22.95, lng: -43.28 };
const POINTS = [COAST_A, COAST_B, ...seededPoints(11, 400)];

async function fresh(fetch: FetchLike = diskFetch()) {
  vi.resetModules();
  const platform = await import('./platform');
  platform.setGeocoderPlatform({ baseUrl: DATA_URL, fetch });
  const land = await import('./land');
  const ticks: number[] = [];
  land.landVersion.subscribe((v) => ticks.push(v));
  return { land, ticks };
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('land', () => {
  it('answers null until the coastline is in, then what the files answer', async () => {
    expect(ref.coastal(COAST_A.lat, COAST_A.lng) && ref.coastal(COAST_B.lat, COAST_B.lng)).toBe(true);
    expect(ref.tileAt(COAST_A.lat, COAST_A.lng)).not.toBe(ref.tileAt(COAST_B.lat, COAST_B.lng));
    const fetch = diskFetch();
    const { land } = await fresh(fetch);
    for (const p of POINTS) expect(land.landAt(p.lat, p.lng)).toBeNull();
    // The cells asked about before the index arrived get their tiles without being asked again.
    await vi.waitFor(() => {
      const tiles = new Set(POINTS.filter((p) => ref.coastal(p.lat, p.lng)).map((p) => ref.tileAt(p.lat, p.lng)));
      expect(fetch.urls.filter((u) => /land\/[0-9a-f]{12}\.bin$/.test(u))).toHaveLength(tiles.size);
    });
    await land.loadLandFor(POINTS);
    for (const p of POINTS) expect(land.landAt(p.lat, p.lng)).toBe(ref.precise(p.lat, p.lng));
    for (const p of POINTS) expect(land.preciseLandAt(p.lat, p.lng)).toBe(ref.precise(p.lat, p.lng));
  });

  it('ticks landVersion once for the index, once for the coarse coastline and once per tile', async () => {
    const { land, ticks } = await fresh();
    expect(land.landVersion.get()).toBe(0);
    expect(await land.loadLandCheck()).not.toBeNull();
    expect(ticks).toEqual([1, 2]);
    await land.loadLandFor([COAST_A, COAST_B]);
    expect(ticks).toEqual([1, 2, 3, 4]);
    await land.loadLandFor([COAST_A, COAST_B]); // already in
    expect(ticks).toEqual([1, 2, 3, 4]);
  });

  it('answers with the coarse coastline while a tile loads, and the precise one once it is in', async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const disk = diskFetch();
    const fetch: FetchLike = async (url) => {
      if (/land\/[0-9a-f]{12}\.bin$/.test(url)) await held;
      return disk(url);
    };
    const { land, ticks } = await fresh(fetch);
    await land.loadLandCheck();
    const coastal = POINTS.filter((p) => ref.tileAt(p.lat, p.lng) === ref.tileAt(COAST_A.lat, COAST_A.lng));
    for (const p of coastal) {
      expect(land.landAt(p.lat, p.lng)).toBe(ref.coarseAt(p.lat, p.lng));
      expect(land.preciseLandAt(p.lat, p.lng)).toBeNull();
    }
    expect(ticks).toEqual([1, 2]);
    release();
    await vi.waitFor(() => expect(ticks).toEqual([1, 2, 3]));
    for (const p of coastal) expect(land.landAt(p.lat, p.lng)).toBe(ref.precise(p.lat, p.lng));
  });

  it('gives a synchronous check: precise where a tile is in, coarse elsewhere', async () => {
    const { land } = await fresh();
    const check = await land.loadLandCheck();
    if (!check) throw new Error('no land check');
    await land.loadLandFor([COAST_A]);
    const tileA = ref.tileAt(COAST_A.lat, COAST_A.lng);
    for (const p of POINTS) {
      const want = ref.coastal(p.lat, p.lng) && ref.tileAt(p.lat, p.lng) !== tileA ? ref.coarseAt(p.lat, p.lng) : ref.precise(p.lat, p.lng);
      expect(check(p.lat, p.lng)).toBe(want);
    }
    expect(check(Number.NaN, 0)).toBe(false);
    expect(check(0, Number.POSITIVE_INFINITY)).toBe(false);
  });

  it('preloads the tiles of a few boxes, but not of more than max tiles', async () => {
    const fetch = diskFetch();
    const { land } = await fresh(fetch);
    expect(await land.preloadLandTiles([[-180, -90, 180, 90]])).toBe(false);
    expect(fetch.urls.filter((u) => /land\/[0-9a-f]{12}\.bin$/.test(u))).toEqual([]);
    expect(await land.preloadLandTiles([[7, 43, 8, 44]], 40)).toBe(true);
    for (const p of seededPoints(5, 200).map((q) => ({ lat: 43 + (q.lat + 90) / 180, lng: 7 + (q.lng + 180) / 360 }))) {
      expect(land.preciseLandAt(p.lat, p.lng)).toBe(ref.precise(p.lat, p.lng));
    }
  });

  it('after a failed index, waits 30 s before asking again', async () => {
    let fail = true;
    const fetch = diskFetch(DATA_URL, (url) => (fail && url.includes('index.json') ? 503 : undefined));
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    const { land } = await fresh(fetch);
    expect(await land.loadLandCheck()).toBeNull();
    expect(land.landAt(0, 0)).toBeNull();
    fail = false;
    now.mockReturnValue(1_000_000 + 29_999);
    expect(await land.loadLandCheck()).toBeNull();
    expect(fetch.urls.filter((u) => u.includes('index.json'))).toHaveLength(1);
    now.mockReturnValue(1_000_000 + 30_000);
    expect(await land.loadLandCheck()).not.toBeNull();
    expect(fetch.urls.filter((u) => u.includes('index.json'))).toHaveLength(2);
  });

  it('answers null for points that are not numbers', async () => {
    const { land } = await fresh();
    await land.loadLandFor([COAST_A]);
    expect(land.landAt(Number.NaN, 0)).toBeNull();
    expect(land.preciseLandAt(0, Number.NaN)).toBeNull();
  });
});

describe('the fetch it is given', () => {
  it('is the only way land reaches the network', async () => {
    const fetch: DiskFetch = diskFetch();
    const { land } = await fresh(fetch);
    await land.loadLandFor([COAST_A]);
    expect(fetch.urls.length).toBe(3); // index, coarse, one tile
  });
});
