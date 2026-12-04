// The hash client's golden scripts (../golden.test-utils.ts says how they're pinned): the pool and
// its size, both parts of a tile from one computation, requests MapLibre gives up on, searches
// that jump the queue, the speed readout on a stepped clock, evictions past 256 tiles, fallbacks.
// Targets and photos come from a seed; there are no literal coordinates. Types only from the package.

import type { CellCount, FieldDetail, LatLngBox, NearSpot, Spot } from '@tpg-kit/hash';
import { type Ctx, rng, type Script } from '../golden.test-utils';

/** What a script uses: the client's calls. */
export interface HashApi {
  hashFieldUrls(spec: { targets: { lat: number; lng: number }[]; withinKm: number; fudgeKm: number; detail: FieldDetail }): Record<'wash' | 'marks', string>;
  findBestSpot(targets: { lat: number; lng: number }[], regions: LatLngBox[]): Promise<Spot | null>;
  findNearSpots(
    targets: { lat: number; lng: number }[],
    winKm: number,
    photos: readonly { lat: number; lng: number }[],
    count: number,
    fudgeKm?: number,
  ): Promise<{ spots: NearSpot[]; exhausted: boolean }>;
  countCells(targets: { lat: number; lng: number }[], km: number): Promise<CellCount>;
  hashSpeed(): unknown;
}

const rand = rng(71);
const place = () => ({ lat: Math.round((rand() * 120 - 60) * 1e6) / 1e6, lng: Math.round((rand() * 340 - 170) * 1e6) / 1e6 });
const one = [place()];
const two = [place(), place()];
const photos = [place(), place()];

const tileOf = (t: { lat: number; lng: number }, z: number, dx = 0): string => {
  const s = 2 ** z;
  const sl = Math.sin((t.lat * Math.PI) / 180);
  return `${z}/${Math.floor(((t.lng + 180) / 360) * s) + dx}/${Math.floor((0.5 - Math.log((1 + sl) / (1 - sl)) / (4 * Math.PI)) * s)}`;
};
const part = (template: string, zxy: string) => template.replace('{z}/{x}/{y}', zxy);
const speed = (ctx: Ctx<HashApi>, when: string) => ctx.note(`hashSpeed ${when} ${JSON.stringify(ctx.client.hashSpeed())}`);
const box = (t: { lat: number; lng: number }, d: number) => ({ latMin: t.lat - d, latMax: t.lat + d, lngMin: t.lng - d, lngMax: t.lng + d });

/** Tiles (both parts from one computation), searches that jump them, the readout, a bad URL. */
async function tilesAndSearches(ctx: Ctx<HashApi>) {
  const c = ctx.client;
  const urls = c.hashFieldUrls({ targets: one, withinKm: 50, fudgeKm: 0.002, detail: 6 });
  ctx.note(`urls ${JSON.stringify(urls)}`);
  const again = c.hashFieldUrls({ targets: [{ ...one[0] }], withinKm: 50, fudgeKm: 0.002, detail: 6 });
  ctx.note(`same field, same id: ${JSON.stringify(again)}`);
  const other = c.hashFieldUrls({ targets: two, withinKm: 300, fudgeKm: 0, detail: 7 });
  ctx.note(`another field ${JSON.stringify(other)}`);
  const zs = [tileOf(one[0], 21), tileOf(one[0], 21, 1), tileOf(one[0], 18), tileOf(one[0], 14)];
  const asks = zs.flatMap((zxy) => [ctx.ask(part(urls.wash, zxy)), ctx.ask(part(urls.marks, zxy))]);
  asks.push(ctx.ask(part(other.wash, tileOf(two[0], 20))));
  const searches = [
    ctx.call('findBestSpot', () => c.findBestSpot(one, [box(one[0], 0.2)])),
    ctx.call('countCells', () => c.countCells(two, 0.4)),
    ctx.call('findNearSpots', () => c.findNearSpots(one, 0.1, photos, 2, 0.002)),
  ];
  speed(ctx, 'while busy');
  await Promise.all([...asks.map((a) => a.done), ...searches]);
  speed(ctx, 'after');
  // A part asked for again after it was handed over is drawn afresh.
  await ctx.ask(part(urls.wash, zs[0])).done;
  await ctx.ask('tpghash://f99/1/2/3').done;
  await ctx.ask('tpghash://nonsense').done;
  speed(ctx, 'at the end');
}

/** Requests MapLibre gives up on: before a Worker gets to them, while one works on them, one part of two. */
async function aborts(ctx: Ctx<HashApi>) {
  const c = ctx.client;
  const urls = c.hashFieldUrls({ targets: two, withinKm: 80, fudgeKm: 0.002, detail: 6 });
  const zs = [0, 1, 2, 3, 4, 5].map((dx) => tileOf(two[0], 21, dx));
  const a = zs.map((zxy) => ctx.ask(part(urls.wash, zxy)));
  const m2 = ctx.ask(part(urls.marks, zs[2]));
  const m3 = ctx.ask(part(urls.marks, zs[3]));
  a[4].abort(); // still queued: dropped before it costs anything
  a[0].abort(); // already with a Worker: it finishes, nobody gets it
  a[2].abort(); // its marks are still wanted: the computation goes on
  m3.abort();
  a[3].abort(); // both parts gone, still queued: dropped
  speed(ctx, 'after the aborts');
  await Promise.all([...a.map((x) => x.done), m2.done, m3.done]);
  speed(ctx, 'settled');
  // a run starts afresh once the pool was idle
  await ctx.ask(part(urls.marks, zs[5])).done;
  speed(ctx, 'next run');
}

/** 260 tiles whose marks nobody asks for: the oldest settled jobs go past 256, their marks closed. */
async function evictions(ctx: Ctx<HashApi>) {
  const c = ctx.client;
  const urls = c.hashFieldUrls({ targets: one, withinKm: 20, fudgeKm: 0, detail: 6 });
  const asks = Array.from({ length: 260 }, (_, k) => ctx.ask(part(urls.wash, tileOf(one[0], 21, k - 130))));
  await Promise.all(asks.map((a) => a.done));
  await ctx.ask(part(urls.wash, tileOf(one[0], 21, 200))).done;
  await ctx.settle();
  await ctx.ask(part(urls.marks, tileOf(one[0], 21, -130))).done;
  await ctx.ask(part(urls.marks, tileOf(one[0], 21, 129))).done;
  speed(ctx, 'after 262 tiles');
}

/** A Worker falls over with a job; the pool carries on. */
async function workerFails(ctx: Ctx<HashApi>) {
  const c = ctx.client;
  const urls = c.hashFieldUrls({ targets: one, withinKm: 50, fudgeKm: 0, detail: 6 });
  const a = [ctx.ask(part(urls.wash, tileOf(one[0], 21))), ctx.ask(part(urls.wash, tileOf(one[0], 21, 1)))];
  const s = ctx.call('countCells', () => c.countCells(one, 0.2));
  ctx.env.workers[0]?.fail('the worker fell over');
  ctx.env.workers[1]?.fail('');
  await Promise.all([...a.map((x) => x.done), s]);
  await ctx.call('findBestSpot', () => c.findBestSpot(one, [box(one[0], 0.1)]));
  speed(ctx, 'after');
}

export const hashScripts: Script<HashApi>[] = [
  { name: 'a pool of 3 (4 cores): tiles as ImageBitmaps, searches, the readout', images: true, cores: 4, run: tilesAndSearches },
  { name: 'a pool of 1 (2 cores): tiles as pixels, drawn on the main thread', images: false, cores: 2, run: tilesAndSearches },
  { name: 'a pool of 4 (16 cores)', images: true, cores: 16, run: tilesAndSearches },
  { name: 'no navigator: a pool of 1', images: true, cores: 'none', run: tilesAndSearches },
  { name: 'aborts with a pool of 1', images: true, cores: 2, run: aborts },
  { name: 'aborts with a pool of 2', images: false, cores: 3, run: aborts },
  { name: 'evictions past 256 tiles', images: true, cores: 4, run: evictions },
  { name: 'no Workers: everything on the main thread', images: true, spawnFails: [1], run: tilesAndSearches },
  { name: 'a pool that fails partway: the first call on the main thread, then 1 Worker', images: true, cores: 4, spawnFails: [2], run: tilesAndSearches },
  { name: 'Workers that fall over', images: true, cores: 3, run: workerFails },
  {
    name: 'a navigator without a core count: no Workers, and calls that never end',
    images: true,
    cores: 'unknown',
    async run(ctx) {
      const c = ctx.client;
      void ctx.call('countCells', () => c.countCells(one, 0.2));
      await ctx.settle();
      speed(ctx, 'stuck');
    },
  },
];
