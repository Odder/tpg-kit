// createHashHandler's own behaviour as a handler (D37), and the field tile's size and depth.
// worker.golden.test.ts pins its replies against the recording.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { prepareTargets } from './invert';
import { HASH_TILE_SIZE, hashFieldMaxZoom } from './tile-size';
import { createHashHandler, type HashImages, type Response } from './worker';

// prepareTargets as it is, counted: a handler prepares targets only when they change.
vi.mock('./invert', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./invert')>();
  return { ...actual, prepareTargets: vi.fn(actual.prepareTargets) };
});

interface Posted {
  data: Response<string>;
  transfer: unknown[];
}

const settle = () => new Promise((r) => setTimeout(r, 0));
const target = { lat: 12, lng: 34 };

function recorder() {
  const posted: Posted[] = [];
  return { posted, post: (data: Response<string>, transfer: unknown[] = []) => void posted.push({ data, transfer }) };
}

afterEach(() => {
  delete (globalThis as { createImageBitmap?: unknown }).createImageBitmap;
});

describe('the field tile', () => {
  it('spans 512 screen pixels, and is drawn to zoom 27 less its detail', () => {
    expect(HASH_TILE_SIZE).toBe(512);
    expect([6, 7, 8].map((d) => hashFieldMaxZoom(d as 6 | 7 | 8))).toEqual([21, 20, 19]);
  });
});

describe('createHashHandler', () => {
  it('answers a tile with its pixels, both buffers handed over, whatever the globals hold', () => {
    (globalThis as { createImageBitmap?: unknown }).createImageBitmap = () => {
      throw new Error('the handler must not reach for the global');
    };
    const r = recorder();
    createHashHandler(r.post)({ id: 7, op: 'tile', targets: [target], withinKm: 80, fudgeKm: 0, detail: 6, z: 21, x: 1, y: 1 });
    const { data, transfer } = r.posted[0];
    const t = data as { washPixels: Uint8ClampedArray; marksPixels: Uint8ClampedArray; size: number; side: number; id: number };
    expect(t.id).toBe(7);
    expect(t.washPixels.length).toBe(t.size * t.size * 4);
    expect(transfer).toEqual([t.washPixels.buffer, t.marksPixels.buffer]);
  });

  it("calls the image calls it's given unbound, premultiplied, and hands both images over", async () => {
    const calls: { self: unknown; options: unknown }[] = [];
    class ImageData {}
    const images: HashImages<string> = {
      ImageData,
      createImageBitmap(this: unknown, _image: unknown, options: unknown) {
        calls.push({ self: this, options });
        return Promise.resolve(`bitmap ${calls.length}`);
      },
    };
    const r = recorder();
    createHashHandler(r.post, images)({ id: 1, op: 'tile', targets: [target], withinKm: 80, fudgeKm: 0, detail: 6, z: 21, x: 1, y: 1 });
    await settle();
    expect(calls).toEqual([
      { self: undefined, options: { premultiplyAlpha: 'premultiply', colorSpaceConversion: 'none' } },
      { self: undefined, options: { premultiplyAlpha: 'premultiply', colorSpaceConversion: 'none' } },
    ]);
    expect(r.posted).toHaveLength(1);
    const { data, transfer } = r.posted[0];
    expect(data).toMatchObject({ id: 1, wash: 'bitmap 1', marks: 'bitmap 2' });
    expect(transfer).toEqual(['bitmap 1', 'bitmap 2']);
  });

  it('keeps its own prepared targets, one cache per handler', () => {
    const a = recorder();
    const b = recorder();
    const ha = createHashHandler(a.post);
    const hb = createHashHandler(b.post);
    const box = { latMin: 10, latMax: 11, lngMin: 20, lngMax: 21 };
    vi.mocked(prepareTargets).mockClear();
    ha({ id: 1, op: 'best', targets: [target], regions: [box] });
    hb({ id: 1, op: 'best', targets: [{ lat: -40, lng: 95 }], regions: [box] });
    ha({ id: 2, op: 'best', targets: [target], regions: [box] });
    hb({ id: 2, op: 'count', targets: [{ lat: -40, lng: 95 }], km: 0.1 });
    hb({ id: 3, op: 'near', targets: [{ lat: -40, lng: 95 }], winKm: 0.1, fudgeKm: 0, photos: Float64Array.of(-41, 96), count: 1 });
    // once per handler and targets: a's second search and b's search near photos reuse theirs
    expect(vi.mocked(prepareTargets).mock.calls.map(([t]) => t)).toEqual([[target], [{ lat: -40, lng: 95 }]]);
    const spot = (p: Posted) => (p.data as { spot: { km: number } }).spot.km;
    expect(spot(a.posted[1])).toBe(spot(a.posted[0]));
    expect(spot(b.posted[0])).not.toBe(spot(a.posted[0]));
  });

  it('sends a failed bitmap as String(err)', async () => {
    const images: HashImages<string> = {
      ImageData: class {},
      createImageBitmap: () => Promise.reject(new Error('no bitmap')),
    };
    const r = recorder();
    createHashHandler(r.post, images)({ id: 3, op: 'tile', targets: [target], withinKm: 80, fudgeKm: 0, detail: 6, z: 21, x: 1, y: 1 });
    await settle();
    expect(r.posted).toEqual([{ data: { id: 3, error: 'Error: no bitmap' }, transfer: [] }]);
  });
});
