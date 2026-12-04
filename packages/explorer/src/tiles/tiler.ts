// Cuts the Explorer's submissions into vector tiles. The points arrive once;
// each colouring arrives as a "version" — a palette index and a draw order per
// point — and tiles are cut per version, so the map's layer style never
// changes: a new query or colouring is just new tiles.
//
// Points are plain, so there's no geojson-vt here: a tile is every visible
// point inside it (plus a margin, so a dot on the edge isn't cut in half),
// encoded straight to a one-layer Mapbox Vector Tile with the point's colour
// (`c`) and draw order (`s`) as properties and its row as the feature id.

import { Writer } from '@tpg-kit/base';

export const TILE_LAYER = 'submissions';
export const TILE_EXTENT = 4096;
/** The margin (tile units) a dot of up to ~9 px can spill over a 512 px tile. */
const MARGIN = 80;
/** Paint versions kept: the one on screen and the one loading behind it, plus slack. */
const KEEP = 4;

export interface PaintVersion {
  /** Per point: index into palette, 255 when the point isn't drawn. */
  colour: Uint8Array;
  /** Per point: draw order, higher on top. */
  order: Uint8Array;
  palette: string[];
}

interface Version extends PaintVersion {
  /** The points this version draws. */
  visible: Uint32Array;
}

const zigzag = (n: number) => (n << 1) ^ (n >> 31);

export class PointTiler {
  /** Web Mercator x, y in [0, 1). */
  private mx = new Float64Array(0);
  private my = new Float64Array(0);
  private versions = new Map<number, Version>();

  setPoints(lat: Float64Array, lng: Float64Array): void {
    const n = lat.length;
    this.mx = new Float64Array(n);
    this.my = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      this.mx[i] = (lng[i] + 180) / 360;
      const s = Math.sin((Math.max(-85.0511, Math.min(85.0511, lat[i])) * Math.PI) / 180);
      this.my[i] = 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
    }
    this.versions.clear();
  }

  setPaint(version: number, paint: PaintVersion): void {
    const visible: number[] = [];
    for (let i = 0; i < paint.colour.length; i++) if (paint.colour[i] !== 255) visible.push(i);
    this.versions.set(version, { ...paint, visible: Uint32Array.from(visible) });
    // Old versions go once the map can't ask for them any more.
    for (const v of [...this.versions.keys()].sort((a, b) => a - b).slice(0, Math.max(0, this.versions.size - KEEP))) {
      this.versions.delete(v);
    }
  }

  hasVersion(version: number): boolean {
    return this.versions.has(version);
  }

  tile(version: number, z: number, x: number, y: number): Uint8Array | null {
    const v = this.versions.get(version);
    if (!v) return null;
    const scale = 2 ** z;
    const lo = -MARGIN,
      hi = TILE_EXTENT + MARGIN;

    // Protobuf fields may come in any order, so the keys and the (deduplicated)
    // values are written after the features that discover them.
    const keys = ['c', 's'];
    const values: Uint8Array[] = [];
    const valueIndex = new Map<string, number>();
    const value = (key: string, make: (w: Writer) => void): number => {
      let i = valueIndex.get(key);
      if (i === undefined) {
        i = values.length;
        valueIndex.set(key, i);
        const w = new Writer();
        make(w);
        values.push(w.finish().slice());
      }
      return i;
    };

    const layer = new Writer();
    layer.varint((15 << 3) | 0); // version
    layer.varint(2);
    layer.bytes(1, new TextEncoder().encode(TILE_LAYER));
    let count = 0;
    for (const i of v.visible) {
      const px = Math.round((this.mx[i] * scale - x) * TILE_EXTENT);
      if (px < lo || px > hi) continue;
      const py = Math.round((this.my[i] * scale - y) * TILE_EXTENT);
      if (py < lo || py > hi) continue;
      const colour = v.palette[v.colour[i]] ?? '#888888';
      const c = value(`c${colour}`, (w) => w.bytes(1, new TextEncoder().encode(colour)));
      const order = v.order[i];
      const s = value(`s${order}`, (w) => {
        w.tag(5, 0);
        w.varint(order);
      });
      const feature = new Writer();
      feature.tag(1, 0);
      feature.varint(i); // id: the row
      feature.packed(2, [0, c, 1, s]);
      feature.tag(3, 0);
      feature.varint(1); // POINT
      feature.packed(4, [(1 & 0x7) | (1 << 3), zigzag(px), zigzag(py)]);
      layer.bytes(2, feature.finish());
      count++;
    }
    if (!count) return null;
    for (const k of keys) layer.bytes(3, new TextEncoder().encode(k));
    for (const v of values) layer.bytes(4, v);
    layer.tag(5, 0);
    layer.varint(TILE_EXTENT);
    const out = new Writer();
    out.bytes(3, layer.finish());
    return out.finish().slice(); // own, exact-length buffer — it gets transferred
  }
}
