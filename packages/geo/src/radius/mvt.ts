// Minimal Mapbox Vector Tile (protobuf) encoder for geojson-vt tiles: one
// layer, line + polygon features, boolean properties. Enough for MapLibre to
// read the radius outline as a vector source.

import type { LegacyTile as Tile, LegacyFeature as TileFeature } from 'geojson-vt';
import { Writer } from '@tpg-kit/base';

const zigzag = (n: number) => (n << 1) ^ (n >> 31);
const command = (id: number, count: number) => (id & 0x7) | (count << 3);

/** Geometry command stream for one feature, or null if nothing survives. */
function encodeGeometry(f: TileFeature): number[] | null {
  const polygon = f.type === 3;
  const out: number[] = [];
  let cx = 0;
  let cy = 0;
  for (const part of f.geometry as [number, number][][]) {
    let n = part.length;
    // Polygon rings arrive closed; MVT closes them with ClosePath instead
    if (polygon && n > 1 && part[0][0] === part[n - 1][0] && part[0][1] === part[n - 1][1]) n--;
    if (n < (polygon ? 3 : 2)) continue;
    out.push(command(1, 1), zigzag(part[0][0] - cx), zigzag(part[0][1] - cy));
    cx = part[0][0];
    cy = part[0][1];
    out.push(command(2, n - 1));
    for (let k = 1; k < n; k++) {
      out.push(zigzag(part[k][0] - cx), zigzag(part[k][1] - cy));
      cx = part[k][0];
      cy = part[k][1];
    }
    if (polygon) out.push(command(7, 1));
  }
  return out.length ? out : null;
}

/** Encode a geojson-vt tile as a one-layer vector tile. Boolean-true
 *  properties become feature tags; everything else is dropped. */
export function encodeTile(tile: Tile, layerName: string, extent: number): Uint8Array {
  const keys: string[] = [];
  const keyIndex = new Map<string, number>();
  const layer = new Writer();
  layer.varint((15 << 3) | 0); // version
  layer.varint(2);
  layer.bytes(1, new TextEncoder().encode(layerName));

  for (const f of tile.features) {
    if (f.type === 1) continue;
    const geometry = encodeGeometry(f);
    if (!geometry) continue;
    const tags: number[] = [];
    for (const [k, v] of Object.entries(f.tags ?? {})) {
      if (v !== true) continue;
      let ki = keyIndex.get(k);
      if (ki === undefined) {
        ki = keys.length;
        keys.push(k);
        keyIndex.set(k, ki);
      }
      tags.push(ki, 0); // value 0 is the shared `true`
    }
    const feature = new Writer();
    if (tags.length) feature.packed(2, tags);
    feature.tag(3, 0);
    feature.varint(f.type);
    feature.packed(4, geometry);
    layer.bytes(2, feature.finish());
  }

  for (const k of keys) layer.bytes(3, new TextEncoder().encode(k));
  if (keys.length) {
    const value = new Writer();
    value.tag(7, 0); // bool_value
    value.varint(1);
    layer.bytes(4, value.finish());
  }
  layer.tag(5, 0);
  layer.varint(extent);

  const out = new Writer();
  out.bytes(3, layer.finish());
  return out.finish().slice(); // own, exact-length buffer — it gets transferred
}
