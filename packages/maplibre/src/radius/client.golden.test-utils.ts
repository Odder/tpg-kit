// The radius client's golden scripts (../golden.test-utils.ts says how they're pinned). Points
// come from a seed; there are no literal coordinates. Types only from the package.

import type { Deadzone, FieldInfo, OutlineInfo } from '@tpg-kit/geo';
import { type Ctx, rng, type Script } from '../golden.test-utils';

/** What a script uses: the client's calls, and the URL helpers next to them. */
export interface RadiusApi {
  computeRadiusOutline(points: readonly { lat: number; lng: number }[], radiusKm: number): Promise<OutlineInfo>;
  computeDeadzoneRegions(points: readonly { lat: number; lng: number }[], items: { zone: Deadzone; levelKm: number }[]): Promise<OutlineInfo>;
  computeDistanceField(points: readonly { lat: number; lng: number }[]): Promise<FieldInfo>;
  computeDeadzones(points: readonly { lat: number; lng: number }[], limit: number): Promise<Deadzone[]>;
  radiusTileUrl(tileset: string): string;
  radiusFieldUrl(tileset: string): string;
}

const points = (rand: () => number, n: number) =>
  Array.from({ length: n }, () => ({ lat: (Math.asin(2 * rand() - 1) * 180) / Math.PI, lng: rand() * 360 - 180 }));
const at = (template: string, zxy: [number, number, number][]) => zxy.map(([z, x, y]) => template.replace('{z}/{x}/{y}', `${z}/${x}/${y}`));

/** Everything once: outlines, their tiles one by one and at once, fields, deadzones, regions, bad and gone URLs. */
async function everything(ctx: Ctx<RadiusApi>) {
  const c = ctx.client;
  const rand = rng(51);
  const a = points(rand, 40);
  const b = points(rand, 300);
  let outline: OutlineInfo | null = null;
  await ctx.call('computeRadiusOutline', async () => (outline = await c.computeRadiusOutline(a, 400)));
  const tileset = (outline as OutlineInfo | null)?.tileset ?? 'none';
  for (const url of at(c.radiusTileUrl(tileset), [
    [0, 0, 0],
    [1, 0, 0],
    [1, 1, 1],
    [3, 2, 5],
    [9, 0, 0],
  ]))
    await ctx.ask(url).done;
  await Promise.all(
    at(c.radiusTileUrl(tileset), [
      [2, 0, 1],
      [2, 1, 1],
      [2, 2, 1],
      [2, 3, 2],
    ]).map((url) => ctx.ask(url).done),
  );
  let field: FieldInfo | null = null;
  await ctx.call('computeDistanceField', async () => (field = await c.computeDistanceField(a)));
  const fieldset = (field as FieldInfo | null)?.tileset ?? 'none';
  await Promise.all(
    at(c.radiusFieldUrl(fieldset), [
      [0, 0, 0],
      [1, 1, 0],
      [2, 1, 2],
    ]).map((url) => ctx.ask(url).done),
  );
  let zones: Deadzone[] = [];
  await ctx.call('computeDeadzones', async () => (zones = await c.computeDeadzones(a, 3)));
  let regions: OutlineInfo | null = null;
  await ctx.call(
    'computeDeadzoneRegions',
    async () =>
      (regions = await c.computeDeadzoneRegions(
        a,
        zones.map((zone) => ({ zone, levelKm: zone.depthKm * 0.8 })),
      )),
  );
  await Promise.all(
    at(c.radiusTileUrl((regions as OutlineInfo | null)?.tileset ?? 'none'), [
      [0, 0, 0],
      [1, 0, 1],
    ]).map((url) => ctx.ask(url).done),
  );
  // Several calls in flight at once, one of them for points already known.
  await Promise.all([
    ctx.call('computeRadiusOutline b', () => c.computeRadiusOutline(b, 50)),
    ctx.call('computeRadiusOutline a again', () => c.computeRadiusOutline(a, 400)),
    ctx.call('computeDeadzones b', () => c.computeDeadzones(b, 2)),
  ]);
  await ctx.ask('tpgradius://not-a-tile').done;
  await ctx.ask(at(c.radiusFieldUrl('f999'), [[0, 0, 0]])[0]).done;
  await ctx.ask(at(c.radiusTileUrl('t999'), [[0, 0, 0]])[0]).done;
}

export const radiusScripts: Script<RadiusApi>[] = [
  { name: 'through the Worker, field tiles as pixels', images: false, run: everything },
  { name: 'through the Worker, field tiles as ImageBitmaps', images: true, run: everything },
  { name: 'no Worker: everything on the main thread', images: true, spawnFails: [1], run: everything },
  {
    name: 'a Worker that falls over while calls wait, and is kept',
    images: false,
    async run(ctx) {
      const c = ctx.client;
      const a = points(rng(52), 30);
      const waiting = [
        ctx.call('computeRadiusOutline', () => c.computeRadiusOutline(a, 200)),
        ctx.call('computeDistanceField', () => c.computeDistanceField(a)),
      ];
      ctx.env.workers[0]?.fail('the worker fell over');
      await Promise.all(waiting);
      await ctx.settle();
      await ctx.call('computeRadiusOutline after', () => c.computeRadiusOutline(a, 250));
      await ctx.call('computeDeadzones after', () => c.computeDeadzones(a, 2));
    },
  },
];
