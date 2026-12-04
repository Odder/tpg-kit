// The golden scripts for the hash Worker's handler, and how what they produce is pinned. The
// digests in worker.golden.test.ts are a recording: these same scripts run through a reference
// worker body, run as a script with its globals (addEventListener, postMessage,
// createImageBitmap, ImageData) stubbed, a fresh copy per script. So a passing test says: the
// same requests give the same replies (tiles, spots, counts, what each cost), transfer lists and
// errors, in the same order.
//
// performance.now steps a fixed amount per call, so every `ms` repeats. Targets and photos come
// from a seed (mulberry32); there are no literal coordinates. A digest is SHA-256 over the
// canonical text, written with the letters a-p for the hex digits 0-f. Two scripts pin error
// messages V8 writes itself (iterating undefined): a Node upgrade that rewords them shows up there.
//
// This file imports types only from the package, so a harness can run it against a reference
// worker body.

import { createHash } from 'node:crypto';
import type { Request, Response } from './worker';

const toLetters = (hex: string) => hex.replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[Number.parseInt(c, 16)]);
const sha = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
export const digest = (text: string): string => toLetters(sha(text));

const bits = (n: number) => {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, n);
  return Array.from(new Uint8Array(view.buffer), (b) => b.toString(16).padStart(2, '0')).join('');
};

/** A fake ImageBitmap: what was drawn into it, and how. */
export interface FakeBitmap {
  bitmap: number;
  width: number;
  height: number;
  pixels: string;
  options: string;
}
const isBitmap = (v: unknown): v is FakeBitmap => typeof v === 'object' && v !== null && 'bitmap' in v && 'pixels' in v;

/** A bit-exact, order-keeping text for a value (numbers as IEEE-754 bits, arrays by SHA-256). */
export function canon(v: unknown): string {
  if (v === null) return 'null';
  if (v === undefined) return 'undef';
  if (typeof v === 'number') return `n:${bits(v)}`;
  if (typeof v === 'string') return `s:${JSON.stringify(v)}`;
  if (typeof v === 'boolean') return `b:${v}`;
  if (ArrayBuffer.isView(v)) {
    const bytes = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
    return `${v.constructor.name}#${v.byteLength}:${sha(bytes)}`;
  }
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .map((k) => `${JSON.stringify(k)}:${canon(o[k])}`)
      .join(',')}}`;
  }
  return `?${typeof v}`;
}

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

type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never;
/** A request without its id (the script numbers them), or one with an op nobody knows. */
export type Body = WithoutId<Request> | { op: 'nope'; targets: { lat: number; lng: number }[] };

export type ImageMode = 'none' | 'ok' | 'reject' | 'reject-string' | 'imagedata-throws';

export interface Script {
  name: string;
  images: ImageMode;
  /** Each step's requests go in together, then everything they started settles. */
  steps: Body[][];
}

/** The image calls a handler gets: they fail as a browser's do when called with a `this`. */
export interface FakeImages {
  ImageData: new (data: Uint8ClampedArray<ArrayBuffer>, width: number, height: number) => unknown;
  createImageBitmap(image: unknown, options: unknown): Promise<FakeBitmap>;
}

export function fakeImages(mode: ImageMode, log: string[]): FakeImages | undefined {
  if (mode === 'none') return undefined;
  let made = 0;
  let drawn = 0;
  class ImageData {
    data: Uint8ClampedArray<ArrayBuffer>;
    width: number;
    height: number;
    constructor(data: Uint8ClampedArray<ArrayBuffer>, width: number, height: number) {
      made++;
      if (mode === 'imagedata-throws' && made % 3 === 2) throw new Error('fake ImageData refused');
      if (data.length !== width * height * 4) throw new RangeError('fake ImageData: wrong size');
      this.data = data;
      this.width = width;
      this.height = height;
    }
  }
  function createImageBitmap(this: unknown, image: unknown, options: unknown): Promise<FakeBitmap> {
    if (this !== undefined) throw new TypeError('Illegal invocation');
    const n = ++drawn;
    const img = image as ImageData;
    if (!(img instanceof ImageData)) return Promise.reject(new TypeError('not an ImageData'));
    log.push(`createImageBitmap #${n} ${img.width}x${img.height} ${JSON.stringify(options)}`);
    const settle = async (): Promise<FakeBitmap> => {
      for (let k = 0; k < n % 3; k++) await Promise.resolve();
      if (mode === 'reject' && n % 3 === 0) throw new Error(`fake bitmap ${n} failed`);
      if (mode === 'reject-string' && n % 3 === 0) throw `fake bitmap ${n} refused`;
      return {
        bitmap: n,
        width: img.width,
        height: img.height,
        pixels: `${img.data.length}:${sha(new Uint8Array(img.data.buffer))}`,
        options: JSON.stringify(options),
      };
    };
    return settle();
  }
  return { ImageData, createImageBitmap };
}

/** Where a transfer list's entries sit in the reply (by identity). */
function transferNames(msg: unknown, transfer: readonly unknown[]): string[] {
  const o = msg as Record<string, unknown>;
  return transfer.map((t) => {
    for (const k of Object.keys(o)) {
      const v = o[k];
      if (v === t) return isBitmap(t) ? `image ${k}` : `value ${k}`;
      if (ArrayBuffer.isView(v) && v.buffer === t) return `buffer of ${k}`;
    }
    return `? ${canon(t)}`;
  });
}

/** What a handler is made of: createHashHandler, or a reference worker body under stubs. */
export type MakeHandler = (post: (data: Response<FakeBitmap>, transfer?: unknown[]) => void, images: FakeImages | undefined) => (req: Request) => void;

const settle = async () => {
  for (let k = 0; k < 4; k++) await new Promise((r) => setTimeout(r, 0));
};

/**
 * Runs a script with performance.now stepping 0.25 ms per call: every request, every reply with
 * its transfer list (detached once posted, as postMessage does), every bitmap drawn, in order.
 */
export async function runScript(make: MakeHandler, script: Script): Promise<{ text: string; replies: number }> {
  const log: string[] = [];
  let replies = 0;
  const now = performance.now;
  let clock = 1000;
  performance.now = () => (clock += 0.25);
  try {
    const handle = make(
      (data, transfer = []) => {
        log.push(`reply ${canon(data)} transfer=[${transferNames(data, transfer).join('; ')}]`);
        replies++;
        const buffers = transfer.filter((t): t is ArrayBuffer => t instanceof ArrayBuffer);
        if (buffers.length) structuredClone(buffers, { transfer: buffers });
      },
      fakeImages(script.images, log),
    );
    let id = 1;
    for (const step of script.steps) {
      for (const body of step) {
        const req = { ...body, id: id++ } as Request;
        log.push(`request ${canon(req)}`);
        try {
          handle(req);
        } catch (err) {
          log.push(`threw ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      await settle();
      log.push('--');
    }
  } finally {
    performance.now = now;
  }
  return { text: log.join('\n'), replies };
}

/** The tile z/x/y over a point. */
function tileOf(lat: number, lng: number, z: number): [number, number] {
  const s = 2 ** z;
  const sl = Math.sin((Math.max(-85.05, Math.min(85.05, lat)) * Math.PI) / 180);
  return [Math.floor(((lng + 180) / 360) * s), Math.floor((0.5 - Math.log((1 + sl) / (1 - sl)) / (4 * Math.PI)) * s)];
}

/** The handler's scripts. */
export function scripts(): Script[] {
  const rand = rng(43);
  const place = () => ({ lat: Math.round((rand() * 140 - 70) * 1e6) / 1e6, lng: Math.round((rand() * 360 - 180) * 1e6) / 1e6 });
  const one = [place()];
  const two = [place(), place()];
  const three = [place(), place(), place()];
  const photos = (n: number) => Float64Array.from({ length: 2 * n }, (_, i) => (i % 2 ? rand() * 360 - 180 : rand() * 140 - 70));
  const box = (t: { lat: number; lng: number }, d: number) => ({ latMin: t.lat - d, latMax: t.lat + d, lngMin: t.lng - d, lngMax: t.lng + d });
  const tile = (
    targets: { lat: number; lng: number }[],
    z: number,
    detail: 6 | 7 | 8,
    withinKm: number,
    fudgeKm: number,
    dx = 0,
  ): Extract<Body, { op: 'tile' }> => {
    const [x, y] = tileOf(targets[0].lat, targets[0].lng, z);
    return { op: 'tile', targets, withinKm, fudgeKm, detail, z, x: x + dx, y };
  };

  const basics: Body[][] = [
    [
      tile(one, 0, 6, 200, 0),
      tile(one, 0, 6, 200, 0),
      tile(one, 3, 7, 50, 0.002),
      tile(one, 18, 8, 5, 0.002),
      tile(one, 21, 6, 1, 0),
      tile(one, 14, 7, 30, 0.002, 1),
    ],
    [tile(two, 10, 6, 500, 0.002), tile(one, 10, 6, 500, 0.002), tile(two, 10, 6, 500, 0.002)],
    [
      { op: 'best', targets: one, regions: [box(one[0], 0.5)] },
      { op: 'best', targets: one, regions: [{ latMin: -90, latMax: 90, lngMin: -180, lngMax: 180 }] },
      { op: 'best', targets: three, regions: [box(three[1], 0.2), box(three[2], 0.01)] },
      { op: 'best', targets: three, regions: [] },
    ],
    [
      { op: 'near', targets: one, winKm: 0.1, fudgeKm: 0, photos: photos(1), count: 3 },
      { op: 'near', targets: one, winKm: 0.1, fudgeKm: 0.002, photos: photos(3), count: 1 },
      { op: 'near', targets: two, winKm: 1, fudgeKm: 0.002, photos: photos(2), count: 4 },
    ],
    [
      { op: 'count', targets: one, km: 0.5 },
      { op: 'count', targets: two, km: 2 },
      { op: 'count', targets: three, km: 0.1 },
    ],
  ];

  const interleaved: Body[][] = [
    [
      tile(one, 2, 7, 300, 0),
      { op: 'count', targets: one, km: 0.3 },
      tile(one, 12, 6, 20, 0.002),
      { op: 'best', targets: one, regions: [box(one[0], 0.3)] },
      tile(two, 16, 8, 2, 0.002),
      tile(two, 5, 6, 800, 0),
      { op: 'near', targets: two, winKm: 0.5, fudgeKm: 0, photos: photos(2), count: 2 },
      tile(one, 20, 7, 0.5, 0.002),
    ],
    [tile(three, 9, 6, 100, 0.002), tile(three, 9, 6, 100, 0.002, 1)],
  ];

  return [
    { name: 'tiles, best spots, nearest spots and counts, as pixels', images: 'none', steps: basics },
    { name: 'the same with ImageBitmaps', images: 'ok', steps: basics },
    { name: 'bitmaps finishing out of order between other replies', images: 'ok', steps: interleaved },
    { name: 'bitmaps that fail', images: 'reject', steps: interleaved },
    { name: 'bitmaps that fail with a string', images: 'reject-string', steps: interleaved },
    { name: 'an ImageData that refuses', images: 'imagedata-throws', steps: interleaved },
    {
      name: 'odd requests and errors',
      images: 'none',
      steps: [
        [
          { op: 'nope', targets: one },
          { op: 'best', targets: [], regions: [box(one[0], 1)] },
          { op: 'near', targets: one, winKm: 0.1, fudgeKm: 0, photos: new Float64Array(0), count: 3 },
          { op: 'near', targets: one, winKm: 0.1, fudgeKm: 0, photos: photos(1), count: 0 },
          { op: 'count', targets: one, km: 0 },
          { op: 'count', targets: [], km: 1 },
        ],
        [
          { ...tile(one, 4, 6, 100, 0), targets: [] },
          { ...tile(one, 4, 6, 100, 0), detail: 5 as 6 },
          tile(one, 4, 6, 0, 0),
          tile(one, 4, 6, -1, 0),
          { ...tile(one, 3, 6, 100, 0), x: -1 },
          { ...tile(one, 3, 6, 100, 0), y: 99 },
        ],
      ],
    },
    {
      name: 'odd requests and errors, with ImageBitmaps',
      images: 'ok',
      steps: [[{ op: 'nope', targets: two }, { ...tile(two, 4, 6, 100, 0), targets: [] }, tile(two, 4, 6, 0, 0), { ...tile(two, 3, 7, 100, 0), y: 99 }]],
    },
  ];
}
