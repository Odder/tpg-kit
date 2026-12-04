// createRadiusHandler's own behaviour as a handler (D37). worker.golden.test.ts pins the rest.
import { afterEach, describe, expect, it } from 'vitest';
import { FIELD_TILE_SIZE } from './constants';
import type { Response } from './messages';
import { createRadiusHandler, type RadiusImages } from './worker';

interface Posted {
  data: Response<string>;
  transfer: unknown[];
}

const points = Float64Array.of(10, 20, -30, 40, 50, -60);
const settle = () => new Promise((r) => setTimeout(r, 0));

function recorder() {
  const posted: Posted[] = [];
  return { posted, post: (data: Response<string>, transfer: unknown[] = []) => void posted.push({ data, transfer }) };
}

afterEach(() => {
  delete (globalThis as { createImageBitmap?: unknown }).createImageBitmap;
});

describe('createRadiusHandler', () => {
  it('keeps one RadiusService per handler, as each Worker had its own', () => {
    const a = recorder();
    const b = recorder();
    const ha = createRadiusHandler(a.post);
    const hb = createRadiusHandler(b.post);
    ha({ id: 1, op: 'outline', key: 'k', latlng: points.slice(), radiusKm: 450 });
    ha({ id: 2, op: 'outline', key: 'k', latlng: points.slice(), radiusKm: 750 });
    hb({ id: 1, op: 'outline', key: 'k', latlng: points.slice(), radiusKm: 750 });
    const tilesets = (r: ReturnType<typeof recorder>) => r.posted.map((p) => ('outline' in p.data ? p.data.outline.tileset : null));
    expect(tilesets(a)).toEqual(['t1', 't2']);
    expect(tilesets(b)).toEqual(['t1']);
    hb({ id: 2, op: 'tile', tileset: 't2', z: 0, x: 0, y: 0 });
    expect(b.posted[1].data).toEqual({ id: 2, tile: null });
  });

  it('hands a tile over with its own buffer', () => {
    const r = recorder();
    const handle = createRadiusHandler(r.post);
    handle({ id: 1, op: 'outline', key: 'k', latlng: points.slice(), radiusKm: 450 });
    handle({ id: 2, op: 'tile', tileset: 't1', z: 0, x: 0, y: 0 });
    const { data, transfer } = r.posted[1];
    expect('tile' in data && data.tile).toBeInstanceOf(Uint8Array);
    const tile = (data as { tile: Uint8Array }).tile;
    expect(transfer).toEqual([tile.buffer]);
    expect(tile.byteOffset).toBe(0);
    expect(tile.buffer.byteLength).toBe(tile.length);
  });

  it('without image calls answers a field tile with its pixels, whatever the globals hold', () => {
    // Only the entry looks for createImageBitmap; the handler never does.
    (globalThis as { createImageBitmap?: unknown }).createImageBitmap = () => {
      throw new Error('the handler must not reach for the global');
    };
    const r = recorder();
    const handle = createRadiusHandler(r.post);
    handle({ id: 1, op: 'field', key: 'k', latlng: points.slice() });
    handle({ id: 2, op: 'field-tile', tileset: 'f1', z: 0, x: 0, y: 0 });
    const { data, transfer } = r.posted[1];
    const pixels = (data as { pixels: Uint8ClampedArray<ArrayBuffer> }).pixels;
    expect(pixels).toBeInstanceOf(Uint8ClampedArray);
    expect(pixels.length).toBe(FIELD_TILE_SIZE * FIELD_TILE_SIZE * 4);
    expect(transfer).toEqual([pixels.buffer]);
  });

  it("calls the image calls it's given unbound, as globals are called", async () => {
    const calls: { self: unknown; options: unknown; size: [number, number] }[] = [];
    class ImageData {
      width: number;
      height: number;
      constructor(_data: Uint8ClampedArray<ArrayBuffer>, width: number, height: number) {
        this.width = width;
        this.height = height;
      }
    }
    const images: RadiusImages<string> = {
      ImageData,
      createImageBitmap(this: unknown, image: unknown, options: unknown) {
        const img = image as ImageData;
        calls.push({ self: this, options, size: [img.width, img.height] });
        return Promise.resolve(`bitmap ${calls.length}`);
      },
    };
    const r = recorder();
    const handle = createRadiusHandler(r.post, images);
    handle({ id: 1, op: 'field', key: 'k', latlng: points.slice() });
    handle({ id: 2, op: 'field-tile', tileset: 'f1', z: 1, x: 1, y: 0 });
    await settle();
    expect(calls).toEqual([{ self: undefined, options: { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }, size: [FIELD_TILE_SIZE, FIELD_TILE_SIZE] }]);
    expect(r.posted[1]).toEqual({ data: { id: 2, image: 'bitmap 1' }, transfer: ['bitmap 1'] });
  });

  it("gives no reply to an op it doesn't know, and an error to a field that's gone", () => {
    const r = recorder();
    const handle = createRadiusHandler(r.post);
    handle({ id: 1, op: 'nope' } as never);
    handle({ id: 2, op: 'field-tile', tileset: 'f9', z: 0, x: 0, y: 0 });
    expect(r.posted).toEqual([{ data: { id: 2, error: 'field f9 is gone' }, transfer: [] }]);
  });
});
