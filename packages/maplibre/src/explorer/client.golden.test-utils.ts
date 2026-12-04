// The submission tile client's golden scripts (../golden.test-utils.ts says how they're pinned).
// Points and paints come from a seed; there are no literal coordinates. Types only from the package.

import type { PaintVersion } from '@tpg-kit/explorer';
import { type Ctx, rng, type Script } from '../golden.test-utils';

/** What a script uses: the client's calls. */
export interface SubmissionApi {
  submissionTileUrl(version: number): string;
  setSubmissionPoints(lat: Float64Array, lng: Float64Array): Promise<void>;
  setSubmissionPaint(version: number, paint: PaintVersion): Promise<void>;
}

const tileOf = (lat: number, lng: number, z: number): [number, number, number] => {
  const s = 2 ** z;
  const sl = Math.sin((Math.max(-85.05, Math.min(85.05, lat)) * Math.PI) / 180);
  return [z, Math.floor(((lng + 180) / 360) * s), Math.floor((0.5 - Math.log((1 + sl) / (1 - sl)) / (4 * Math.PI)) * s)];
};
const at = (template: string, [z, x, y]: [number, number, number]) => template.replace('{z}/{x}/{y}', `${z}/${x}/${y}`);

async function everything(ctx: Ctx<SubmissionApi>) {
  const c = ctx.client;
  const rand = rng(61);
  const n = 2000;
  const lat = Float64Array.from({ length: n }, () => (Math.asin(2 * rand() - 1) * 180) / Math.PI);
  const lng = Float64Array.from({ length: n }, () => rand() * 360 - 180);
  // A URL first: it registers the protocol, and its tile is asked for before there's any data.
  const first = c.submissionTileUrl(1);
  ctx.note(`url ${first}`);
  await ctx.ask(at(first, [0, 0, 0])).done;
  await ctx.call('setSubmissionPoints', () => c.setSubmissionPoints(lat, lng));
  ctx.note(`points kept by the caller: ${lat.length} ${lng.length}`);
  for (let v = 1; v <= 6; v++) {
    const colour = Uint8Array.from({ length: n }, () => (rand() < 0.2 ? 255 : Math.floor(rand() * 5)));
    const order = Uint8Array.from({ length: n }, () => Math.floor(rand() * 256));
    const palette = ['#ffaabb', '#aabbcc', '#ccddee', '#ddeeff', '#eeffaa'];
    await ctx.call(`setSubmissionPaint ${v}`, () => c.setSubmissionPaint(v, { colour, order, palette }));
    ctx.note(`paint kept by the caller: ${colour.length} ${order.length}`);
  }
  // Versions evicted (1, 2), kept (3, 6) and never made (9); tiles one by one and at once.
  for (const v of [1, 2, 3, 6, 9]) {
    const url = c.submissionTileUrl(v);
    const tiles = [tileOf(0, 0, 0), tileOf(lat[0], lng[0], 3), tileOf(lat[1], lng[1], 7), tileOf(lat[2], lng[2], 12)];
    await Promise.all(tiles.map((t) => ctx.ask(at(url, t)).done));
  }
  await ctx.ask('tpgexplorer://x/0/0/0').done;
}

export const submissionScripts: Script<SubmissionApi>[] = [
  { name: 'points, paints and tiles through the Worker', images: false, run: everything },
  { name: 'no Worker: tiles cut on the main thread', images: false, spawnFails: [1], run: everything },
  {
    name: 'a Worker that falls over while calls wait, and is kept',
    images: false,
    async run(ctx) {
      const c = ctx.client;
      const rand = rng(62);
      const lat = Float64Array.from({ length: 50 }, () => rand() * 120 - 60);
      const lng = Float64Array.from({ length: 50 }, () => rand() * 360 - 180);
      const waiting = ctx.call('setSubmissionPoints', () => c.setSubmissionPoints(lat, lng));
      ctx.env.workers[0]?.fail('');
      await waiting;
      await ctx.settle();
      const colour = new Uint8Array(50);
      await ctx.call('setSubmissionPaint', () => c.setSubmissionPaint(1, { colour, order: new Uint8Array(50), palette: ['#abcdef'] }));
      await ctx.ask(at(c.submissionTileUrl(1), [0, 0, 0])).done;
    },
  },
];
