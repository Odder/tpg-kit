// The decode worker's equivalence cases. golden.test-utils.ts says how the digests in
// decode.golden.test.ts were taken. The cases give the handler's `libheif` option (D41) a fake
// libheif and the wasm URL; `utif` is the real utif 3.1.0.
//
// - HEIC: libheif's runtime ready before or after its factory returns, a factory or a decoder that
//   throws, a load that fails, no images, one to three images with or without a primary one,
//   display() answering the image, another image or nothing.
// - TIFF: real TIFFs written with utif (one page, a thumbnail before the main page, pages of the
//   same size, a page without a size, RGB, greyscale, RGBA), a palette one without its colour map
//   (utif throws) and ones utif can't size (a bare header, garbage, nothing at all).
// - A request of neither kind (it goes the TIFF way).
// - The canvas: an OffscreenCanvas with or without a 2D context, an ImageData that checks its size
//   as a browser's does, a JPEG encoder that works or fails.
//
// Each case records every posted reply (a JPEG's bytes), the pixels handed to ImageData (their
// SHA-256) and every call to the fakes.

import { createHash } from 'node:crypto';
import UTIF from 'utif';
import { canon, capturingConsole, rng } from '../golden.test-utils';

// biome-ignore lint/suspicious/noExplicitAny: both sides' messages, structurally
type Any = any;

const pick = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
const sha = (u8: Uint8Array) => createHash('sha256').update(u8).digest('hex').slice(0, 16);
const tick = () => new Promise<void>((res) => setImmediate(res));

/** The URL both sides hand libheif's locateFile (the harness's `?url` stand-in exports it). */
export const LIBHEIF_WASM_URL = 'https://example.invalid/libheif.wasm';

export interface DecodeRequestLike {
  kind: 'heif' | 'tiff';
  buffer: ArrayBuffer;
}
/** A handler under test: posts through `post`; resolves when the request is answered. */
export type MakeDecodeHandler = (post: (msg: Any) => void, libheif: LibheifFake) => Promise<(req: DecodeRequestLike) => Promise<void>>;

/** The fake libheif a case scripts: the factory, or a load that fails. */
export interface LibheifFake {
  factory: (opts: { locateFile: () => string; onRuntimeInitialized: () => void }) => unknown;
  /** The load fails with this message (the `libheif` option's promise rejects). */
  loadError: string | null;
}

export const DECODE_SEEDS = Array.from({ length: 120 }, (_, i) => 6101 + i * 23);

const tally = new Map<string, number>();
/** How often each reply came back, over every case so far. */
export const decodeReplies = (): Record<string, number> => Object.fromEntries([...tally].sort());

// ── The canvas, as a Worker has it ──────────────────────────────────────────

function installCanvas(r: () => number, log: (l: string) => void) {
  const g = globalThis as Any;
  const saved = { canvas: g.OffscreenCanvas, data: g.ImageData };
  const has2d = r() < 0.88;
  const encodes = r() < 0.88;
  log(`canvas: 2D ${has2d}, encoder ${encodes}`);
  let drawn = 'nothing';
  g.ImageData = class {
    constructor(
      readonly data: Uint8ClampedArray,
      readonly width: number,
      readonly height: number,
    ) {
      log(
        `new ImageData(${data.constructor.name} ${data.length} sha ${sha(new Uint8Array(data.buffer, data.byteOffset, data.byteLength))}, ${width}, ${height})`,
      );
      // What a browser checks (its texts, roughly): a size, and data of exactly that size.
      if (!width || !height) throw new Error('IndexSizeError: The source width or height is zero.');
      if (data.length !== width * height * 4) throw new Error('IndexSizeError: The input data length is not equal to (4 * width * height).');
    }
  };
  g.OffscreenCanvas = class {
    constructor(
      readonly width: number,
      readonly height: number,
    ) {
      log(`new OffscreenCanvas(${width}, ${height})`);
    }
    getContext(kind: string, opts?: unknown) {
      log(`getContext(${kind}${opts === undefined ? '' : `, ${canon(opts)}`})`);
      if (!has2d) return null;
      return {
        putImageData: (img: { data: Uint8ClampedArray; width: number; height: number }, x: number, y: number) => {
          drawn = `${img.width}x${img.height} ${sha(new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength))}`;
          log(`putImageData ${drawn} at ${x},${y}`);
        },
      };
    }
    async convertToBlob(opts: unknown) {
      log(`convertToBlob ${canon(opts)}`);
      await tick();
      if (!encodes) throw new Error('EncodingError: the image could not be encoded');
      return new Blob([`jpeg of ${drawn}`], { type: 'image/jpeg' });
    }
  };
  return () => {
    if (saved.canvas === undefined) delete g.OffscreenCanvas;
    else g.OffscreenCanvas = saved.canvas;
    if (saved.data === undefined) delete g.ImageData;
    else g.ImageData = saved.data;
  };
}

// ── libheif, faked ──────────────────────────────────────────────────────────

function fakeLibheif(r: () => number, log: (l: string) => void): LibheifFake {
  const loadError = r() < 0.07 ? 'Failed to fetch dynamically imported module: libheif.js' : null;
  const factoryThrows = r() < 0.06;
  const readyEarly = r() < 0.5;
  const decodeThrows = r() < 0.08;
  const count = pick(r, [0, 1, 1, 2, 3]);
  const primary = count ? pick(r, [-1, 0, count - 1]) : -1;
  const display = pick(r, ['ok', 'ok', 'ok', 'null', 'other', 'mismatched']);
  log(
    `libheif: load ${loadError ? 'fails' : 'ok'}, factory ${factoryThrows ? 'throws' : 'ok'}, ready ${readyEarly ? 'early' : 'late'}, ${count} images, primary ${primary}, display ${display}${decodeThrows ? ', decoder throws' : ''}`,
  );
  const images = Array.from({ length: count }, (_, i) => {
    const w = 1 + Math.floor(r() * 5);
    const h = 1 + Math.floor(r() * 4);
    return {
      handle: { item: i },
      get_width: () => w,
      get_height: () => h,
      display(target: { data: Uint8ClampedArray; width: number; height: number }, done: (out: unknown) => void) {
        log(`display image ${i} into ${target.width}x${target.height} (${target.data.length} bytes)`);
        setImmediate(() => {
          if (display === 'null') return done(null);
          if (display === 'other' || display === 'mismatched') {
            const data = new Uint8ClampedArray(2 * 2 * 4).map((_, k) => (k * 31 + i) & 255);
            return done({ data, width: 2, height: display === 'other' ? 2 : 3 });
          }
          target.data.forEach((_, k) => {
            target.data[k] = (k * 13 + i * 7 + 1) & 255;
          });
          done(target);
        });
      },
    };
  });
  const factory = (opts: { locateFile: () => string; onRuntimeInitialized: () => void }) => {
    log(`factory: locateFile() = ${opts.locateFile()}`);
    if (factoryThrows) throw new Error('libheif: the runtime failed to start');
    const lib = {
      HeifDecoder: class {
        decode(data: Uint8Array) {
          log(`HeifDecoder.decode(${data.constructor.name} ${data.length} bytes)`);
          if (decodeThrows) throw new Error("libheif: Invalid input: No 'ftyp' box");
          return images;
        }
      },
      heif_image_handle_is_primary_image(handle: { item: number }) {
        log(`is_primary(${handle.item})`);
        return handle.item === primary ? 1 : 0;
      },
    };
    if (readyEarly) opts.onRuntimeInitialized();
    else setImmediate(() => opts.onRuntimeInitialized());
    return lib;
  };
  return { factory, loadError };
}

// ── TIFFs, written with utif ────────────────────────────────────────────────

type Ifd = Record<string, number[]>;
const pixels = (n: number, s: number) => new Uint8Array(n).map((_, i) => (i * s + 7) & 255);
const utif = UTIF as unknown as { encode(ifds: Ifd[]): ArrayBuffer };

/** IFDs with their strips laid out from byte 1000 on (the header and IFDs fit before it). */
function tiffOf(pages: Array<{ w: number; h: number; samples: 1 | 3 | 4; noSize?: boolean; palette?: boolean }>): ArrayBuffer {
  let at = 1000;
  const strips: Array<[number, Uint8Array]> = [];
  const ifds = pages.map((p, k) => {
    const bytes = pixels(p.w * p.h * p.samples, 3 + k * 8);
    strips.push([at, bytes]);
    const ifd: Ifd = {
      t256: [p.w],
      t257: [p.h],
      t258: Array(p.samples).fill(8),
      t259: [1],
      t262: [p.palette ? 3 : p.samples === 1 ? 1 : 2],
      t273: [at],
      t277: [p.samples],
      t278: [p.h],
      t279: [bytes.length],
      t284: [1],
      ...(p.samples === 4 ? { t338: [1] } : {}),
    };
    if (p.noSize) delete ifd.t256;
    at += bytes.length;
    return ifd;
  });
  const head = new Uint8Array(utif.encode(ifds));
  const out = new Uint8Array(at);
  out.set(head, 0);
  for (const [off, bytes] of strips) out.set(bytes, off);
  return out.buffer;
}

function tiffFile(r: () => number, log: (l: string) => void): ArrayBuffer {
  const kind = pick(r, ['rgba', 'rgb', 'grey', 'thumb-first', 'same-size', 'no-size', 'palette', 'header', 'garbage', 'empty'] as const);
  const w = 1 + Math.floor(r() * 6);
  const h = 1 + Math.floor(r() * 5);
  log(`tiff ${kind} ${w}x${h}`);
  if (kind === 'rgba') return tiffOf([{ w, h, samples: 4 }]);
  if (kind === 'rgb') return tiffOf([{ w, h, samples: 3 }]);
  if (kind === 'grey') return tiffOf([{ w, h, samples: 1 }]);
  if (kind === 'palette') return tiffOf([{ w, h, samples: 1, palette: true }]);
  if (kind === 'thumb-first')
    return tiffOf([
      { w: 1, h: 1, samples: 4 },
      { w: w + 1, h: h + 1, samples: 4 },
    ]);
  if (kind === 'same-size')
    return tiffOf([
      { w, h, samples: 4 },
      { w: h, h: w, samples: 3 },
    ]);
  if (kind === 'no-size')
    return tiffOf([
      { w, h, samples: 4, noSize: r() < 0.5 },
      { w: w + 2, h, samples: 4, noSize: true },
    ]);
  if (kind === 'header') return new Uint8Array([0x49, 0x49, 42, 0, 8, 0, 0, 0]).buffer;
  if (kind === 'garbage') return pixels(12 + Math.floor(r() * 20), 5).buffer;
  return new ArrayBuffer(0);
}

// ── The case ────────────────────────────────────────────────────────────────

export async function decodeCase(make: MakeDecodeHandler, seed: number): Promise<string> {
  const r = rng(seed);
  const lines: string[] = [];
  const log = (l: string) => lines.push(l);
  const restore = installCanvas(r, log);
  try {
    const kind = pick(r, ['heif', 'heif', 'heif', 'tiff', 'tiff', 'jpeg'] as const);
    const libheif =
      kind === 'heif'
        ? fakeLibheif(r, log)
        : {
            factory: () => {
              throw new Error('libheif used for a non-HEIC request');
            },
            loadError: null,
          };
    const handle = await make((msg) => {
      const keys = canon(Object.keys(msg));
      if (msg.blob instanceof Blob) log(`post ${keys} blob ${msg.blob.type} ${msg.blob.size} bytes`);
      else log(`post ${keys} ${canon(msg)}`);
      tally.set(msg.blob ? 'blob' : `error: ${msg.error}`, (tally.get(msg.blob ? 'blob' : `error: ${msg.error}`) ?? 0) + 1);
      if (msg.blob) void msg.blob.text().then((t: string) => log(`  blob text ${JSON.stringify(t)}`));
    }, libheif);
    const buffer = kind === 'heif' ? pixels(10 + Math.floor(r() * 30), 9).buffer : tiffFile(r, log);
    log(`request ${kind}, ${buffer.byteLength} bytes`);
    const { log: consoleLines } = await capturingConsole(async () => {
      // A kind the client never sends ('jpeg') goes the TIFF way.
      await handle({ kind: kind as 'tiff', buffer });
      for (let i = 0; i < 6; i++) await tick();
    });
    lines.push(...consoleLines);
    return lines.join('\n');
  } finally {
    restore();
  }
}
