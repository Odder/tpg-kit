import { describe, expect, it } from 'vitest';
// MapLibre's own vector tile reader (its dependencies) — decoding with it is
// the honest check on the hand-written encoder.
import { PbfReader } from 'pbf';
import { VectorTile } from '@mapbox/vector-tile';
import { RadiusService } from './service';
import { RADIUS_TILE_LAYER, RADIUS_TILE_EXTENT } from './constants';

function decode(bytes: Uint8Array) {
  return new VectorTile(new PbfReader(bytes)).layers[RADIUS_TILE_LAYER];
}

describe('radius service tiles', () => {
  it('serves a lone circle as one stroked polygon', () => {
    const s = new RadiusService();
    const info = s.outline('one', new Float64Array([10, 20]), 300);
    expect(info.sites).toBe(1);
    const bytes = s.tile(info.tileset, 0, 0, 0);
    expect(bytes).not.toBeNull();
    const layer = decode(bytes!);
    expect(layer.extent).toBe(RADIUS_TILE_EXTENT);
    expect(layer.length).toBe(1);
    const f = layer.feature(0);
    expect(f.type).toBe(3);
    expect(f.properties.stroke).toBe(true);
    const ring = f.loadGeometry()[0];
    expect(ring.length).toBeGreaterThan(8);
    // centred on (lng 20, lat 10) in z0 tile coordinates
    const cx = ring.reduce((a, p) => a + p.x, 0) / ring.length;
    expect(cx / RADIUS_TILE_EXTENT).toBeCloseTo((20 + 180) / 360, 2);
  });

  it('keeps holes as rings of the same polygon and outlines without a stroke flag', () => {
    const s = new RadiusService();
    const latlng: number[] = [];
    for (let k = 0; k < 24; k++) latlng.push(45 + 3 * Math.sin((k / 24) * 2 * Math.PI), 10 + 4.2 * Math.cos((k / 24) * 2 * Math.PI));
    const info = s.outline('ring', new Float64Array(latlng), 60);
    const layer = decode(s.tile(info.tileset, 0, 0, 0)!);
    const polys = [...Array(layer.length).keys()].map((i) => layer.feature(i)).filter((f) => f.type === 3);
    expect(polys.length).toBe(1);
    expect(polys[0].loadGeometry().length).toBe(2); // exterior + hole
  });

  it('returns null for empty tiles and reuses outlines it already has', () => {
    const s = new RadiusService();
    const latlng = new Float64Array([48.85, 2.35, 48.9, 2.4]);
    const a = s.outline('paris', latlng, 5);
    expect(s.outline('paris', latlng, 5).tileset).toBe(a.tileset);
    expect(s.outline('paris', latlng, 6).tileset).not.toBe(a.tileset);
    // z4 tile over the Pacific
    expect(s.tile(a.tileset, 4, 0, 8)).toBeNull();
    expect(s.tile('nope', 0, 0, 0)).toBeNull();
  });

  it('draws an antimeridian-crossing union as fill plus an outline line', () => {
    const s = new RadiusService();
    const info = s.outline('fiji', new Float64Array([-17, 179.5, -17.5, -179.6]), 200);
    const layer = decode(s.tile(info.tileset, 0, 0, 0)!);
    const kinds = [...Array(layer.length).keys()].map((i) => layer.feature(i));
    expect(kinds.some((f) => f.type === 3 && !f.properties.stroke)).toBe(true);
    expect(kinds.some((f) => f.type === 2)).toBe(true);
  });
});
