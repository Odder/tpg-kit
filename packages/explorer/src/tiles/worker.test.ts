// The handler's own behaviour (D37): one tiler per handler, replies through the post it was given,
// a tile's buffer handed over and nothing else.
import { describe, expect, it } from 'vitest';
import type { Response } from './messages';
import { createTileHandler } from './worker';

const points = { id: 1, op: 'points' as const, lat: Float64Array.from([0, 60]), lng: Float64Array.from([0, 10]) };
const paint = { id: 2, op: 'paint' as const, version: 1, colour: Uint8Array.from([0, 255]), order: Uint8Array.from([5, 0]), palette: ['#a855f7'] };

describe('createTileHandler', () => {
  it('replies through its post: ok, then a tile with its own buffer in the transfer list', () => {
    const sent: [Response, ArrayBufferLike[] | undefined][] = [];
    const handle = createTileHandler((msg, transfer) => sent.push([msg, transfer]));
    handle(points);
    handle(paint);
    handle({ id: 3, op: 'tile', version: 1, z: 0, x: 0, y: 0 });
    handle({ id: 4, op: 'tile', version: 2, z: 0, x: 0, y: 0 });
    expect(sent.map(([m]) => m.id)).toEqual([1, 2, 3, 4]);
    expect(sent[0]).toEqual([{ id: 1, ok: true }, undefined]);
    const [tile, transfer] = sent[2] as [{ id: number; tile: Uint8Array }, ArrayBufferLike[]];
    expect(tile.tile).toBeInstanceOf(Uint8Array);
    expect(transfer).toHaveLength(1);
    expect(transfer[0]).toBe(tile.tile.buffer);
    expect(tile.tile.byteLength).toBe(tile.tile.buffer.byteLength); // an exact-length buffer
    expect(sent[3]).toEqual([{ id: 4, tile: null }, []]); // no such version
  });

  it('keeps one tiler per handler', () => {
    const a: Response[] = [];
    const b: Response[] = [];
    const ha = createTileHandler((m) => a.push(m));
    const hb = createTileHandler((m) => b.push(m));
    ha(points);
    ha(paint);
    hb(points); // new points drop b's versions, not a's
    ha({ id: 5, op: 'tile', version: 1, z: 0, x: 0, y: 0 });
    hb({ id: 5, op: 'tile', version: 1, z: 0, x: 0, y: 0 });
    expect((a.at(-1) as { tile: Uint8Array | null }).tile).not.toBeNull();
    expect((b.at(-1) as { tile: Uint8Array | null }).tile).toBeNull(); // b was never painted
  });

  it('answers a request that throws with its error, and the next one as usual', () => {
    const sent: Response[] = [];
    const handle = createTileHandler((m) => sent.push(m));
    handle({ id: 7, op: 'paint', version: 1, colour: null as never, order: null as never, palette: [] });
    handle(points);
    expect(sent[0]).toMatchObject({ id: 7 });
    expect(typeof (sent[0] as { error: string }).error).toBe('string');
    expect(sent[1]).toEqual({ id: 1, ok: true });
  });
});
