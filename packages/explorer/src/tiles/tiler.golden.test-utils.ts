// The tiler's own golden corpus, next to explorer.golden.test.ts's tiles of real-shaped
// indexes: points where the projection clamps (the poles, ±85.0511° and past it, ±180°),
// colours outside the palette, every paint version kept and evicted, from 0 to 40,000 points.
// It pins the tiler with its Writer, which comes from @tpg-kit/base. The digests in
// tiler.golden.test.ts are a recording of these same cases run through a reference tiler. So a
// passing test says: the same points and paints give the same tiles, byte for byte.
//
// Every input comes from a seed (mulberry32); there are no literal coordinates. A digest is
// SHA-256 over the canonical text, written with the letters a-p for the hex digits 0-f.
//
// This file imports types only from the package, so a harness can run it against a reference
// tiler.

import { createHash } from 'node:crypto';
import type { PointTiler } from './tiler';

const toLetters = (hex: string) => hex.replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[Number.parseInt(c, 16)]);
const sha = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
export const digest = (text: string): string => toLetters(sha(text));

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const SIZES = [0, 1, 7, 300, 5000, 40000];

/**
 * Per point count: the points, seven paint versions (so the oldest go), then versions 0-8 asked
 * for (gone, kept, never made): every tile at z0-2 and the tiles around a few points at z4, 7, 10
 * and 14, each null or its bytes. The canonical text per point count, and the counts.
 */
export function tilerCorpus(Tiler: typeof PointTiler): { sections: Record<string, string>; counts: Record<string, number> } {
  const rand = rng(37);
  const sections: Record<string, string> = {};
  const counts = { tilesAsked: 0, tiles: 0, bytes: 0 };
  for (const n of SIZES) {
    const lines: string[] = [];
    const lat = new Float64Array(n);
    const lng = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const r = rand();
      lat[i] = r < 0.02 ? (rand() < 0.5 ? 90 : -90) : r < 0.04 ? (rand() < 0.5 ? 85.0511 : -86) : (Math.asin(2 * rand() - 1) * 180) / Math.PI;
      lng[i] = r > 0.98 ? (rand() < 0.5 ? 180 : -180) : rand() * 360 - 180;
    }
    const tiler = new Tiler();
    tiler.setPoints(lat, lng);
    for (let v = 1; v <= 7; v++) {
      const k = 1 + Math.floor(rand() * 12);
      const palette = Array.from(
        { length: k },
        () =>
          `#${Math.floor(rand() * 0xffffff)
            .toString(16)
            .padStart(6, '0')}`,
      );
      const colour = new Uint8Array(n);
      const order = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        colour[i] = rand() < 0.2 ? 255 : rand() < 0.03 ? k + 3 : Math.floor(rand() * k);
        order[i] = Math.floor(rand() * 256);
      }
      tiler.setPaint(v, { colour, order, palette });
    }
    for (let v = 0; v <= 8; v++) {
      lines.push(`version ${v} ${tiler.hasVersion(v)}`);
      const list: [number, number, number][] = [];
      for (let z = 0; z <= 2; z++) for (let x = 0; x < 2 ** z; x++) for (let y = 0; y < 2 ** z; y++) list.push([z, x, y]);
      for (let p = 0; p < Math.min(n, 6); p++) {
        const i = Math.floor(rand() * n);
        for (const z of [4, 7, 10, 14]) {
          const s = 2 ** z;
          const tx = Math.floor(((lng[i] + 180) / 360) * s);
          const sl = Math.sin((Math.max(-85.0511, Math.min(85.0511, lat[i])) * Math.PI) / 180);
          const ty = Math.floor((0.5 - Math.log((1 + sl) / (1 - sl)) / (4 * Math.PI)) * s);
          for (const [dx, dy] of [
            [0, 0],
            [1, 0],
            [0, 1],
            [-1, -1],
          ])
            list.push([z, tx + dx, ty + dy]);
        }
      }
      for (const [z, x, y] of list) {
        const t = tiler.tile(v, z, x, y);
        counts.tilesAsked++;
        if (t) {
          counts.tiles++;
          counts.bytes += t.length;
        }
        lines.push(`${v} ${z}/${x}/${y} ${t ? `${t.length}:${sha(t)} own=${t.byteOffset === 0 && t.buffer.byteLength === t.length}` : 'null'}`);
      }
    }
    sections[`${n} points`] = lines.join('\n');
  }
  return { sections, counts };
}
