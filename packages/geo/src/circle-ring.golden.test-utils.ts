// The golden script for the circle ring (circle-ring.ts), and how it's pinned. The digests in
// circle-ring.test.ts are a recording of this same script run through three reference copies,
// over @turf/turf (7.3.1, as here): MapTools' (circleSegments and ringArcs), the Closest map's,
// and the Host map's (circleSegments and TargetCircle's arcs), each arc read back as its chord. The three
// agreed on every radius above 0; for 0 and less, where MapTools draws nothing, the two circle
// targets agreed and are the reference. So a passing test says: every ring has the same chords,
// to the last bit, and every radius the same segment count.
//
// A section's golden is its line count and the SHA-256 of its text, written with the letters a-p
// for the hex digits 0-f. This file imports types only, so the harness can run it as it is.

import { createHash } from 'node:crypto';
import type { RingChord } from './circle-ring';
import type { Coordinate } from './types';

/** What the script calls: circle-ring.ts, or a reference implementation in the same shape. */
export interface CircleRingApi {
  circleSegments(radiusKm: number): number;
  circleRing(center: Coordinate, radiusKm: number): RingChord[];
}

const letters = (hex: string) => hex.replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[Number.parseInt(c, 16)]);

/** A number to the bit: its IEEE-754 bytes in hex. */
function bits(n: number): string {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, n);
  return Array.from(new Uint8Array(view.buffer), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** mulberry32: a small seeded stream in [0, 1). */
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

/** Radii at every step of the segment count, its rounding edges, its caps, and odd values. */
export const RADII = [
  -Infinity,
  -1000,
  -5,
  -0.001,
  -0,
  0,
  1e-9,
  0.001,
  0.5,
  1,
  10,
  24.999,
  25,
  49.999,
  50,
  74.999,
  75,
  75.001,
  100,
  124.999,
  125,
  400,
  425,
  999,
  1000,
  1575,
  1600,
  1624.999,
  1625,
  1650,
  2000,
  5000,
  10000,
  20015,
  25000,
  40075,
  1e6,
  Infinity,
  Number.NaN,
];

/** The script: segment counts over a sweep of radii, then rings around a spread of centres. */
export function runCircleRingScript(api: CircleRingApi): Record<string, [number, string]> {
  const segments = createHash('sha256');
  const sweep = [...RADII];
  for (let r = -10; r <= 2000; r += 0.5) sweep.push(r);
  for (const r of sweep) segments.update(`${bits(r)} ${bits(api.circleSegments(r))}\n`);

  const r = rng(44_006);
  const centers: Coordinate[] = [
    { lat: 0, lng: 0 },
    { lat: 0, lng: 180 },
    { lat: 0, lng: -180 },
    { lat: 89.9999, lng: 0 },
    { lat: 90, lng: 0 },
    { lat: -90, lng: 45 },
    { lat: 51.5, lng: -0.1 },
    { lat: -33.8568, lng: 151.2153 },
    { lat: 64.1, lng: -179.99 },
    { lat: -0, lng: -0 },
  ];
  for (let k = 0; k < 14; k++) centers.push({ lat: r() * 180 - 90, lng: r() * 360 - 180 });
  const rings = createHash('sha256');
  let ringLines = 0;
  for (const center of centers) {
    for (const radius of [-5, 0, 0.001, 1, 10, 50, 333.3, 1000, 1625, 5000, 20015, 25000, Number.NaN]) {
      const chords = api.circleRing(center, radius);
      const text = chords.map((c) => `${bits(c.start.lat)},${bits(c.start.lng)}>${bits(c.end.lat)},${bits(c.end.lng)}`).join(' ');
      rings.update(`${bits(center.lat)},${bits(center.lng)} ${bits(radius)} ${chords.length}: ${text}\n`);
      ringLines++;
    }
  }
  return {
    segments: [sweep.length, letters(segments.digest('hex'))],
    rings: [ringLines, letters(rings.digest('hex'))],
  };
}
