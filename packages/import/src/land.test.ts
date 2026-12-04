// settleOrder over the real country map: whichever order puts more of the sample on land wins, sure
// when it wins by a quarter with at least half on land. The columns are made from generated points
// sorted by where each order puts them, so every share is exact. locations.golden.test.ts pins
// many more columns to the recording.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DATA_URL, geodataFetch, seededPoints } from './geodata.test-utils';

// Loading the country map takes about 0.5 s alone: leave room under ci:local's parallel load.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

type Land = typeof import('./land');

let land: Land;
let identify: typeof import('./location-identifier')['identifyLocation'];
let fetch: ReturnType<typeof geodataFetch>;
/** Points both orders can read (|lat|, |lng| ≤ 90), by where each order puts them. */
const pools: Record<'landSea' | 'seaLand' | 'seaSea' | 'landLand', { lat: number; lng: number }[]> = {
  landSea: [],
  seaLand: [],
  seaSea: [],
  landLand: [],
};

beforeAll(async () => {
  for (const m of ['log', 'warn', 'error'] as const) vi.spyOn(console, m).mockImplementation(() => {}); // the perf timers
  vi.resetModules();
  const geocoder = await import('@tpg-kit/geocoder');
  fetch = geodataFetch();
  geocoder.setGeocoderPlatform({ baseUrl: DATA_URL, fetch });
  land = await import('./land');
  const id = await import('./location-identifier');
  identify = id.identifyLocation;
  expect(await land.settleOrder([], [])).toEqual({ swap: false, sure: false, onLand: 0, onLandSwapped: 0 });
  expect(fetch.urls).toEqual([]); // nothing to sample, nothing loaded
  for (const p of seededPoints(11, 6000)) {
    if (Math.abs(p.lng) > 90) continue;
    const asIs = (await id.identifyLocation(p.lat, p.lng)) !== null;
    const swapped = (await id.identifyLocation(p.lng, p.lat)) !== null;
    pools[asIs ? (swapped ? 'landLand' : 'landSea') : swapped ? 'seaLand' : 'seaSea'].push(p);
  }
  for (const pool of Object.values(pools)) expect(pool.length).toBeGreaterThan(100);
});

afterAll(() => {
  vi.restoreAllMocks();
});

/** The columns of `counts` points from each pool, interleaved. */
function columns(counts: Partial<Record<keyof typeof pools, number>>) {
  const rows = Object.entries(counts).flatMap(([k, n]) => pools[k as keyof typeof pools].slice(0, n));
  const mixed = rows.map((_, i) => rows[(i * 7) % rows.length]);
  return [mixed.map((p) => p.lat), mixed.map((p) => p.lng)] as const;
}

describe('settleOrder', () => {
  it('keeps the order that puts more on land, sure when it wins clearly', async () => {
    expect(await land.settleOrder(...columns({ landSea: 80, seaSea: 20 }))).toEqual({ swap: false, sure: true, onLand: 0.8, onLandSwapped: 0 });
    expect(await land.settleOrder(...columns({ seaLand: 80, seaSea: 20 }))).toEqual({ swap: true, sure: true, onLand: 0, onLandSwapped: 0.8 });
    expect(await land.settleOrder(...columns({ landSea: 30, landLand: 30, seaLand: 10, seaSea: 30 }))).toEqual({
      swap: false,
      sure: false,
      onLand: 0.6,
      onLandSwapped: 0.4,
    });
  });

  it('is not sure without half the sample on land, and keeps the order on a tie', async () => {
    expect(await land.settleOrder(...columns({ landSea: 40, seaSea: 60 }))).toEqual({ swap: false, sure: false, onLand: 0.4, onLandSwapped: 0 });
    expect(await land.settleOrder(...columns({ landLand: 50, seaSea: 50 }))).toEqual({ swap: false, sure: false, onLand: 0.5, onLandSwapped: 0.5 });
    expect(await land.settleOrder(...columns({ seaSea: 100 }))).toEqual({ swap: false, sure: false, onLand: 0, onLandSwapped: 0 });
  });

  it('leaves out rows one order can’t read (no latitude, or a longitude past 90)', async () => {
    const [lat, lng] = columns({ landSea: 40, seaSea: 10 });
    const oddLat = [Number.NaN, 10, 10, 10, ...lat];
    const oddLng = [10, Number.NaN, 120, -91, ...lng];
    expect(await land.settleOrder(oddLat, oddLng)).toEqual({ swap: false, sure: true, onLand: 0.8, onLandSwapped: 0 });
    expect(await land.settleOrder([Number.NaN, Number.NaN], [10, 10])).toEqual({ swap: false, sure: false, onLand: 0, onLandSwapped: 0 });
  });

  it('reads a longitude of exactly 90 (both orders can)', async () => {
    // (0.5, 90) is in the Indian Ocean and (90, 0.5) at the North Pole: sea both ways
    expect([await identify(0.5, 90), await identify(90, 0.5)]).toEqual([null, null]);
    const [lat, lng] = columns({ landSea: 40, seaSea: 10 });
    const verdict = await land.settleOrder([...lat, ...Array(10).fill(0.5)], [...lng, ...Array(10).fill(90)]);
    expect(verdict).toEqual({ swap: false, sure: true, onLand: 40 / 60, onLandSwapped: 0 });
  });

  it('samples 150 rows evenly from a long column, typed arrays too', async () => {
    // Every tenth row of 1500 is land as it stands; the rest are land only swapped.
    const lat: number[] = [];
    const lng: number[] = [];
    for (let r = 0; r < 1500; r++) {
      const p = r % 10 === 0 ? pools.landSea[(r / 10) % pools.landSea.length] : pools.seaLand[r % pools.seaLand.length];
      lat.push(p.lat);
      lng.push(p.lng);
    }
    expect(await land.settleOrder(lat, lng)).toEqual({ swap: false, sure: true, onLand: 1, onLandSwapped: 0 });
    expect(await land.settleOrder(Float64Array.from(lat), Float64Array.from(lng))).toEqual({ swap: false, sure: true, onLand: 1, onLandSwapped: 0 });
    // 1501 rows: still every tenth (floor(1501 / 150) = 10), and the 150 found by row 1490
    expect(await land.settleOrder([...lat, 0], [...lng, 0])).toEqual({ swap: false, sure: true, onLand: 1, onLandSwapped: 0 });
  });
});
