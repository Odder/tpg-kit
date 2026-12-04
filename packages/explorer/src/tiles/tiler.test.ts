import { describe, expect, it } from 'vitest';
import { PbfReader } from 'pbf';
import { VectorTile } from '@mapbox/vector-tile';
import { PointTiler, TILE_EXTENT, TILE_LAYER } from './tiler';

const decode = (bytes: Uint8Array) => new VectorTile(new PbfReader(bytes)).layers[TILE_LAYER];

function tiler() {
  const t = new PointTiler();
  // Oslo, Lima, Tokyo, and a point a hair east of the antimeridian.
  t.setPoints(Float64Array.from([59.9, -12.05, 35.68, 10]), Float64Array.from([10.75, -77.04, 139.69, -179.99]));
  return t;
}

describe('PointTiler', () => {
  it('draws the visible points with their colour, order and row', () => {
    const t = tiler();
    t.setPaint(1, { colour: Uint8Array.from([0, 255, 1, 0]), order: Uint8Array.from([200, 0, 50, 7]), palette: ['#a855f7', '#6b7280'] });
    const layer = decode(t.tile(1, 0, 0, 0)!);
    expect(layer.extent).toBe(TILE_EXTENT);
    const feats = Array.from({ length: layer.length }, (_, i) => layer.feature(i));
    expect(feats.map((f) => f.id).sort()).toEqual([0, 2, 3]); // Lima is hidden
    const tokyo = feats.find((f) => f.id === 2)!;
    expect(tokyo.properties).toEqual({ c: '#6b7280', s: 50 });
    expect(tokyo.type).toBe(1);
  });

  it('puts a point only in the tiles it falls in (plus the margin)', () => {
    const t = tiler();
    t.setPaint(1, { colour: Uint8Array.from([0, 0, 0, 0]), order: new Uint8Array(4), palette: ['#fff'] });
    // z1 quadrants: Oslo and Tokyo north-east, Lima south-west, the
    // antimeridian point north-west.
    const ids = (x: number, y: number) => {
      const bytes = t.tile(1, 1, x, y);
      if (!bytes) return [];
      const l = decode(bytes);
      return Array.from({ length: l.length }, (_, i) => l.feature(i).id).sort();
    };
    expect(ids(0, 0)).toEqual([3]);
    expect(ids(1, 0)).toEqual([0, 2]);
    expect(ids(0, 1)).toEqual([1]);
    expect(ids(1, 1)).toEqual([]);
  });

  it('keeps only recent versions and says when a tile is empty', () => {
    const t = tiler();
    for (let v = 1; v <= 6; v++) t.setPaint(v, { colour: new Uint8Array(4).fill(255), order: new Uint8Array(4), palette: [] });
    expect(t.hasVersion(1)).toBe(false);
    expect(t.hasVersion(6)).toBe(true);
    expect(t.tile(6, 0, 0, 0)).toBeNull();
  });
});
